import { browser } from 'wxt/browser';
import { z } from 'zod';
import { AUDIT_LIMIT, KDF_ITERATIONS, MIN_MASTER_LENGTH, STORAGE_KEYS } from '../constants';
import { decryptJson, deriveKey, encryptJson, importRawB64, randomSalt } from '../crypto';
import { parsePasswordCsv } from '../csv';
import { cleanTitle, computeSiteKey, matchesSite, sanitizeUrl } from '../domain';
import { VaultError } from '../errors';
import type { ListQuery } from '../messaging/protocol';
import { getSettings } from '../settings';
import type {
  Account,
  AccountDraft,
  AccountView,
  AuditEntry,
  SiteMeta,
  VaultData,
  VaultRecord,
  VaultStatus,
} from '../types';
import { fromB64, toB64, uid } from '../utils';
import { clearSession, loadSession, saveSession, touchSession } from './session';

/**
 * 保险库：唯一持有明文与密钥的地方。
 * 并发约定：所有读写都经 serialize() 排队，避免「读-改-写」互相覆盖。
 */

let data: VaultData | null = null;
let record: VaultRecord | null = null;
let key: CryptoKey | null = null;
let tail: Promise<unknown> = Promise.resolve();

function serialize<T>(fn: () => Promise<T>): Promise<T> {
  const run = tail.then(fn, fn);
  tail = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function readRecord(force = false): Promise<VaultRecord | null> {
  if (record && !force) return record;
  const res = await browser.storage.local.get(STORAGE_KEYS.vault);
  record = (res[STORAGE_KEYS.vault] as VaultRecord | undefined) ?? null;
  return record;
}

async function ensureKey(): Promise<CryptoKey | null> {
  if (key) return key;
  const session = await loadSession();
  if (session) {
    try {
      key = await importRawB64(session.rawKeyB64);
      return key;
    } catch {
      await clearSession();
    }
  }
  // 无密码模式：不打扰用户，直接用空密码派生并恢复会话
  const rec = await readRecord();
  if (rec?.noPassword) {
    const derived = await deriveKey('', fromB64(rec.kdf.salt), rec.kdf.iterations);
    key = derived.key;
    const ts = Date.now();
    await saveSession({ rawKeyB64: toB64(derived.raw), unlockedAt: ts, lastActivityAt: ts });
    return key;
  }
  return null;
}

async function requireUnlocked(): Promise<{ vault: VaultData; cryptoKey: CryptoKey }> {
  const rec = await readRecord();
  if (!rec) throw new VaultError('NOT_INITIALIZED', '尚未创建保险库');
  const cryptoKey = await ensureKey();
  if (!cryptoKey) throw new VaultError('LOCKED', '保险库已锁定');
  if (!data) {
    try {
      data = await decryptJson<VaultData>(rec.ciphertext, rec.iv, cryptoKey);
    } catch {
      key = null;
      data = null;
      await clearSession();
      throw new VaultError('LOCKED', '解密失败，请重新解锁');
    }
  }
  return { vault: data, cryptoKey };
}

async function commit(next: VaultData): Promise<void> {
  const cryptoKey = key;
  if (!cryptoKey) throw new VaultError('LOCKED', '保险库已锁定');
  const rec = await readRecord();
  if (!rec) throw new VaultError('NOT_INITIALIZED', '尚未创建保险库');
  const blob = await encryptJson(next, cryptoKey);
  const updated: VaultRecord = {
    ...rec,
    iv: blob.iv,
    ciphertext: blob.ciphertext,
    updatedAt: Date.now(),
  };
  await browser.storage.local.set({ [STORAGE_KEYS.vault]: updated });
  record = updated;
  data = next;
}

async function addAudit(entry: Omit<AuditEntry, 'id' | 'ts'>): Promise<void> {
  const res = await browser.storage.local.get(STORAGE_KEYS.audit);
  const list = (res[STORAGE_KEYS.audit] as AuditEntry[] | undefined) ?? [];
  list.unshift({ id: uid(), ts: Date.now(), ...entry });
  await browser.storage.local.set({ [STORAGE_KEYS.audit]: list.slice(0, AUDIT_LIMIT) });
}

function toView(account: Account): AccountView {
  const { password, ...rest } = account;
  return { ...rest, hasPassword: password.length > 0 };
}

function compareAccounts(a: Account, b: Account): number {
  if (a.favorite !== b.favorite) return a.favorite ? -1 : 1;
  const aUsed = a.lastUsedAt ?? 0;
  const bUsed = b.lastUsedAt ?? 0;
  if (aUsed !== bUsed) return bUsed - aUsed;
  return a.orgName.localeCompare(b.orgName, 'zh-Hans-CN');
}

function normalizeDraft(draft: AccountDraft): AccountDraft {
  const siteUrl = draft.siteUrl?.trim() ?? '';
  const loginName = draft.loginName?.trim() ?? '';
  const orgName = draft.orgName?.trim() ?? '';
  const personName = draft.personName?.trim() ?? '';
  if (!loginName) throw new VaultError('INVALID', '账号不能为空');
  if (!orgName) throw new VaultError('INVALID', '公司不能为空');
  if (!personName) throw new VaultError('INVALID', '姓名不能为空');

  let origin = draft.origin?.trim() ?? '';
  try {
    origin = origin ? new URL(origin).origin : new URL(siteUrl).origin;
  } catch {
    origin = '';
  }
  const siteKey = draft.siteKey?.trim() || computeSiteKey(siteUrl) || origin;

  return {
    ...draft,
    siteUrl,
    origin,
    siteKey,
    loginName,
    orgName,
    personName,
    remark: (draft.remark ?? '').trim(),
    titleOverride: (draft.titleOverride ?? '').trim(),
    pageTitle: (draft.pageTitle ?? '').trim(),
    faviconUrl: (draft.faviconUrl ?? '').trim(),
    password: draft.password ?? '',
    tags: (draft.tags ?? []).map((t) => t.trim()).filter(Boolean),
    favorite: !!draft.favorite,
  };
}

function findIndex(accounts: Account[], id: string): number {
  const index = accounts.findIndex((a) => a.id === id);
  if (index < 0) throw new VaultError('NOT_FOUND', '账号不存在或已被删除');
  return index;
}

/** ---------------- 对外 API ---------------- */

export function status(): Promise<VaultStatus> {
  return serialize(async () => {
    const rec = await readRecord();
    if (!rec) return { initialized: false, unlocked: false, accountCount: 0, noPassword: false };
    const noPassword = !!rec.noPassword;
    const cryptoKey = await ensureKey();
    if (!cryptoKey) {
      return { initialized: true, unlocked: false, accountCount: 0, noPassword };
    }
    try {
      const { vault } = await requireUnlocked();
      return { initialized: true, unlocked: true, accountCount: vault.accounts.length, noPassword };
    } catch {
      return { initialized: true, unlocked: false, accountCount: 0, noPassword };
    }
  });
}

export function init(masterPassword: string): Promise<VaultStatus> {
  return serialize(async () => {
    const passwordless = masterPassword === '';
    if (!passwordless && masterPassword.length < MIN_MASTER_LENGTH) {
      throw new VaultError('INVALID', `主密码至少 ${MIN_MASTER_LENGTH} 位，或直接选择不使用密码`);
    }
    if (await readRecord(true)) throw new VaultError('EXISTS', '保险库已存在');
    const salt = randomSalt();
    const derived = await deriveKey(masterPassword, salt, KDF_ITERATIONS);
    key = derived.key;
    data = { version: 1, accounts: [] };
    record = {
      version: 1,
      kdf: { algo: 'PBKDF2-SHA256', iterations: KDF_ITERATIONS, salt: toB64(salt) },
      iv: '',
      ciphertext: '',
      updatedAt: Date.now(),
      noPassword: passwordless || undefined,
    };
    await commit(data);
    const ts = Date.now();
    await saveSession({ rawKeyB64: toB64(derived.raw), unlockedAt: ts, lastActivityAt: ts });
    await addAudit({ action: 'init' });
    return { initialized: true, unlocked: true, accountCount: 0, noPassword: passwordless };
  });
}

export function unlock(masterPassword: string): Promise<VaultStatus> {
  return serialize(async () => {
    const rec = await readRecord(true);
    if (!rec) throw new VaultError('NOT_INITIALIZED', '尚未创建保险库');
    const { key: cryptoKey, raw } = await deriveKey(
      masterPassword,
      fromB64(rec.kdf.salt),
      rec.kdf.iterations,
    );
    let vault: VaultData;
    try {
      vault = await decryptJson<VaultData>(rec.ciphertext, rec.iv, cryptoKey);
    } catch {
      throw new VaultError('BAD_PASSWORD', '主密码错误');
    }
    key = cryptoKey;
    data = vault;
    const ts = Date.now();
    await saveSession({ rawKeyB64: toB64(raw), unlockedAt: ts, lastActivityAt: ts });
    await addAudit({ action: 'unlock' });
    return {
      initialized: true,
      unlocked: true,
      accountCount: vault.accounts.length,
      noPassword: !!rec.noPassword,
    };
  });
}

export function lock(): Promise<VaultStatus> {
  return serialize(async () => {
    key = null;
    data = null;
    await clearSession();
    const rec = await readRecord();
    await addAudit({ action: 'lock' });
    return { initialized: !!rec, unlocked: false, accountCount: 0, noPassword: !!rec?.noPassword };
  });
}

/**
 * 修改主密码 = 换 salt、换密钥、整库重新加密。
 * 先用「当前密码」完整解密一次，既校验身份，也保证新密码不会把库写坏。
 * newPassword 传空串表示「不使用密码」，此时库仍加密（密钥由空密码派生），只是打开即用。
 */
export function changeMasterPassword(
  currentPassword: string,
  newPassword: string,
): Promise<{ changed: boolean }> {
  return serialize(async () => {
    const passwordless = newPassword === '';
    if (!passwordless && newPassword.length < MIN_MASTER_LENGTH) {
      throw new VaultError('INVALID', `新主密码至少 ${MIN_MASTER_LENGTH} 位`);
    }
    if (!passwordless && currentPassword === newPassword) {
      throw new VaultError('INVALID', '新密码不能与当前密码相同');
    }
    const rec = await readRecord(true);
    if (!rec) throw new VaultError('NOT_INITIALIZED', '尚未创建保险库');

    let vault: VaultData;
    try {
      const oldKey = await deriveKey(
        currentPassword,
        fromB64(rec.kdf.salt),
        rec.kdf.iterations,
      );
      vault = await decryptJson<VaultData>(rec.ciphertext, rec.iv, oldKey.key);
    } catch {
      throw new VaultError('BAD_PASSWORD', '当前主密码错误');
    }

    const salt = randomSalt();
    const nextKey = await deriveKey(newPassword, salt, KDF_ITERATIONS);
    const blob = await encryptJson(vault, nextKey.key);
    const updated: VaultRecord = {
      version: 1,
      kdf: { algo: 'PBKDF2-SHA256', iterations: KDF_ITERATIONS, salt: toB64(salt) },
      iv: blob.iv,
      ciphertext: blob.ciphertext,
      updatedAt: Date.now(),
      noPassword: passwordless || undefined,
    };
    await browser.storage.local.set({ [STORAGE_KEYS.vault]: updated });

    record = updated;
    data = vault;
    key = nextKey.key;
    const ts = Date.now();
    await saveSession({ rawKeyB64: toB64(nextKey.raw), unlockedAt: ts, lastActivityAt: ts });
    await addAudit({ action: 'change-password' });
    return { changed: true };
  });
}

export function list(query: ListQuery = {}): Promise<AccountView[]> {
  return serialize(async () => {
    const { vault } = await requireUnlocked();
    await touchSession();
    const keyword = (query.keyword ?? '').trim().toLowerCase();
    const scope = query.scope ?? 'all';
    return vault.accounts
      .filter((a) => {
        if (scope === 'site' && query.siteKey && !matchesSite(a, query.siteKey)) return false;
        if (!keyword) return true;
        return [a.orgName, a.personName, a.remark, a.loginName, a.titleOverride, a.pageTitle, a.tags.join(' ')]
          .join(' ')
          .toLowerCase()
          .includes(keyword);
      })
      .sort(compareAccounts)
      .map(toView);
  });
}

export function upsert(
  draft: AccountDraft,
  conflict: 'update' | 'new' = 'update',
): Promise<{ id: string; created: boolean }> {
  return serialize(async () => {
    const { vault } = await requireUnlocked();
    const norm = normalizeDraft(draft);
    const duplicate = vault.accounts.find(
      (a) =>
        a.siteKey === norm.siteKey && a.loginName.toLowerCase() === norm.loginName.toLowerCase(),
    );

    if (duplicate && conflict !== 'new') {
      const passwordChanged = !!norm.password && norm.password !== duplicate.password;
      const merged: Account = {
        ...duplicate,
        ...norm,
        id: duplicate.id,
        createdAt: duplicate.createdAt,
        updatedAt: Date.now(),
        password: norm.password || duplicate.password,
        passwordUpdatedAt: passwordChanged ? Date.now() : duplicate.passwordUpdatedAt,
        pageTitle: norm.pageTitle || duplicate.pageTitle,
        faviconUrl: norm.faviconUrl || duplicate.faviconUrl,
        siteUrl: norm.siteUrl || duplicate.siteUrl,
        metaUpdatedAt: Date.now(),
      };
      const accounts = [...vault.accounts];
      accounts[findIndex(accounts, duplicate.id)] = merged;
      await commit({ ...vault, accounts });
      await addAudit({
        action: 'update',
        accountId: merged.id,
        siteKey: merged.siteKey,
      });
      return { id: merged.id, created: false };
    }

    const ts = Date.now();
    const account: Account = {
      ...norm,
      id: uid(),
      createdAt: ts,
      updatedAt: ts,
      passwordUpdatedAt: ts,
      metaUpdatedAt: ts,
      lastUsedAt: null,
      useCount: 0,
      favorite: norm.favorite ?? false,
    };
    await commit({ ...vault, accounts: [account, ...vault.accounts] });
    await addAudit({
      action: 'create',
      accountId: account.id,
      siteKey: account.siteKey,
    });
    return { id: account.id, created: true };
  });
}

export function patch(id: string, patchData: Partial<AccountDraft>): Promise<AccountView> {
  return serialize(async () => {
    const { vault } = await requireUnlocked();
    const accounts = [...vault.accounts];
    const index = findIndex(accounts, id);
    const current = accounts[index]!;
    const mergedDraft: AccountDraft = {
      siteKey: patchData.siteKey ?? current.siteKey,
      origin: patchData.origin ?? current.origin,
      siteUrl: patchData.siteUrl ?? current.siteUrl,
      pageTitle: patchData.pageTitle ?? current.pageTitle,
      titleOverride: patchData.titleOverride ?? current.titleOverride,
      faviconUrl: patchData.faviconUrl ?? current.faviconUrl,
      orgName: patchData.orgName ?? current.orgName,
      personName: patchData.personName ?? current.personName,
      remark: patchData.remark ?? current.remark,
      loginName: patchData.loginName ?? current.loginName,
      password: patchData.password ?? current.password,
      tags: patchData.tags ?? current.tags,
      favorite: patchData.favorite ?? current.favorite,
    };
    const norm = normalizeDraft(mergedDraft);
    const passwordChanged = !!patchData.password && patchData.password !== current.password;
    const next: Account = {
      ...current,
      ...norm,
      id: current.id,
      createdAt: current.createdAt,
      updatedAt: Date.now(),
      passwordUpdatedAt: passwordChanged ? Date.now() : current.passwordUpdatedAt,
    };
    accounts[index] = next;
    await commit({ ...vault, accounts });
    await addAudit({
      action: 'update',
      accountId: next.id,
      siteKey: next.siteKey,
    });
    return toView(next);
  });
}

export function remove(id: string): Promise<{ id: string }> {
  return serialize(async () => {
    const { vault } = await requireUnlocked();
    const index = findIndex(vault.accounts, id);
    const [removed] = vault.accounts.splice(index, 1);
    await commit({ ...vault, accounts: [...vault.accounts] });
    await addAudit({
      action: 'delete',
      accountId: id,
      siteKey: removed?.siteKey,
    });
    return { id };
  });
}

/** 供后台做来源校验：填充前确认账号确实属于当前站点 */
export function siteKeyOf(id: string): Promise<string> {
  return serialize(async () => {
    const { vault } = await requireUnlocked();
    return vault.accounts[findIndex(vault.accounts, id)]!.siteKey;
  });
}

/** 唯一会把明文密码交给调用方的入口，必须由用户手势触发 */
export function reveal(
  id: string,
  purpose: 'copy' | 'fill' | 'view',
  tabId?: number,
): Promise<{ id: string; loginName: string; password: string; orgName: string; siteUrl: string }> {
  return serialize(async () => {
    const { vault } = await requireUnlocked();
    const accounts = [...vault.accounts];
    const index = findIndex(accounts, id);
    const account = accounts[index]!;
    if (purpose === 'fill') {
      accounts[index] = {
        ...account,
        lastUsedAt: Date.now(),
        useCount: account.useCount + 1,
      };
      await commit({ ...vault, accounts });
    }
    await touchSession();
    await addAudit({
      action: purpose,
      accountId: account.id,
      siteKey: account.siteKey,
      tabId,
    });
    return {
      id: account.id,
      loginName: account.loginName,
      password: account.password,
      orgName: account.orgName,
      siteUrl: account.siteUrl,
    };
  });
}

/** 填充成功后顺手刷新元信息，只补空值，不动用户改过的系统名 */
export function refreshMeta(id: string, meta: SiteMeta): Promise<{ id: string }> {
  return serialize(async () => {
    const { vault } = await requireUnlocked();
    const accounts = [...vault.accounts];
    const index = findIndex(accounts, id);
    const current = accounts[index]!;
    accounts[index] = {
      ...current,
      siteUrl: meta.siteUrl || current.siteUrl,
      pageTitle: current.pageTitle || meta.pageTitle,
      faviconUrl: meta.faviconUrl || current.faviconUrl,
      metaUpdatedAt: Date.now(),
    };
    await commit({ ...vault, accounts });
    return { id };
  });
}

export function auditList(): Promise<AuditEntry[]> {
  return serialize(async () => {
    const res = await browser.storage.local.get(STORAGE_KEYS.audit);
    return ((res[STORAGE_KEYS.audit] as AuditEntry[] | undefined) ?? []).slice(0, AUDIT_LIMIT);
  });
}

/** format 标识保持 tenant-vault 不变：老备份文件必须还能导入，改名不追溯历史数据 */
const TransferSchema = z.object({
  format: z.literal('tenant-vault'),
  version: z.number().int(),
  exportedAt: z.number().optional(),
  kdf: z.object({
    algo: z.literal('PBKDF2-SHA256'),
    iterations: z.number().int().positive(),
    salt: z.string(),
  }),
  iv: z.string(),
  ciphertext: z.string(),
});

export async function exportVault(
  passphrase: string,
): Promise<{ filename: string; content: string }> {
  if (passphrase.length < 8) throw new VaultError('INVALID', '备份口令至少 8 位');
  const { vault } = await requireUnlocked();
  const salt = randomSalt();
  const { key: cryptoKey } = await deriveKey(passphrase, salt, KDF_ITERATIONS);
  const blob = await encryptJson(vault, cryptoKey);
  const payload = {
    format: 'tenant-vault' as const,
    version: 1,
    exportedAt: Date.now(),
    kdf: { algo: 'PBKDF2-SHA256' as const, iterations: KDF_ITERATIONS, salt: toB64(salt) },
    iv: blob.iv,
    ciphertext: blob.ciphertext,
  };
  await addAudit({ action: 'export' });
  const d = new Date();
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(
    d.getDate(),
  ).padStart(2, '0')}`;
  return { filename: `account-keeper-${stamp}.json`, content: JSON.stringify(payload, null, 2) };
}

export function importVault(
  payloadText: string,
  passphrase: string,
): Promise<{ imported: number; updated: number; total: number }> {
  return serialize(async () => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(payloadText);
    } catch {
      throw new VaultError('INVALID', '备份文件不是合法 JSON');
    }
    const check = TransferSchema.safeParse(parsed);
    if (!check.success) throw new VaultError('INVALID', '备份文件格式不正确');
    const transfer = check.data;

    const { raw } = await deriveKey(passphrase, fromB64(transfer.kdf.salt), transfer.kdf.iterations);
    let incoming: VaultData;
    try {
      const cryptoKey = await importRawB64(toB64(raw));
      incoming = await decryptJson<VaultData>(transfer.ciphertext, transfer.iv, cryptoKey);
    } catch {
      throw new VaultError('BAD_PASSWORD', '备份口令错误');
    }
    if (!Array.isArray(incoming?.accounts)) throw new VaultError('INVALID', '备份内容损坏');

    const { vault } = await requireUnlocked();
    const accounts = [...vault.accounts];
    let imported = 0;
    let updated = 0;
    for (const item of incoming.accounts) {
      const existingIndex = accounts.findIndex(
        (a) =>
          a.siteKey === item.siteKey &&
          a.loginName.toLowerCase() === (item.loginName ?? '').toLowerCase(),
      );
      const ts = Date.now();
      if (existingIndex >= 0) {
        accounts[existingIndex] = {
          ...accounts[existingIndex]!,
          ...item,
          id: accounts[existingIndex]!.id,
          createdAt: accounts[existingIndex]!.createdAt,
          updatedAt: ts,
        };
        updated += 1;
      } else {
        accounts.push({ ...item, id: item.id || uid(), createdAt: item.createdAt ?? ts, updatedAt: ts });
        imported += 1;
      }
    }
    await commit({ ...vault, accounts });
    await addAudit({ action: 'import' });
    return { imported, updated, total: accounts.length };
  });
}

/**
 * 导入浏览器（Chrome / Edge）导出的密码 CSV。
 * 映射：url → 网址，username → 账号，password → 密码，note → **备注**，name → 系统名。
 * CSV 没有公司/姓名，新记录这两项留空（列表归入「未分组」，编辑保存时强制补全）；
 * 同站点 + 同账号视为已存在，只补密码与空字段，不覆盖已填好的公司/姓名/备注。
 */
export function importCsv(
  payloadText: string,
): Promise<{ imported: number; updated: number; skipped: number; total: number }> {
  return serialize(async () => {
    const parsed = parsePasswordCsv(payloadText);
    if (!parsed.items.length) {
      throw new VaultError('INVALID', '没有解析到有效账号，请确认文件是浏览器导出的密码 CSV');
    }

    const { vault } = await requireUnlocked();
    const accounts = [...vault.accounts];
    const now = Date.now();
    let imported = 0;
    let updated = 0;
    let skipped = parsed.skipped;

    for (const item of parsed.items) {
      const siteUrl = sanitizeUrl(item.url);
      const siteKey = computeSiteKey(siteUrl);
      if (!siteKey) {
        skipped += 1;
        continue;
      }

      const loginName = item.username;
      const index = accounts.findIndex(
        (a) => a.siteKey === siteKey && a.loginName.toLowerCase() === loginName.toLowerCase(),
      );

      if (index >= 0) {
        const current = accounts[index]!;
        const passwordChanged = !!item.password && item.password !== current.password;
        accounts[index] = {
          ...current,
          password: item.password || current.password,
          passwordUpdatedAt: passwordChanged ? now : current.passwordUpdatedAt,
          remark: current.remark || item.note,
          pageTitle: current.pageTitle || cleanTitle(item.name, siteKey),
          siteUrl: current.siteUrl || siteUrl,
          updatedAt: now,
        };
        updated += 1;
        continue;
      }

      let origin = '';
      try {
        origin = new URL(siteUrl).origin;
      } catch {
        origin = '';
      }
      const title =
        item.name && item.name.toLowerCase() !== loginName.toLowerCase()
          ? cleanTitle(item.name, siteKey)
          : siteKey;

      accounts.push({
        id: uid(),
        siteKey,
        origin,
        siteUrl,
        pageTitle: title,
        titleOverride: '',
        faviconUrl: '',
        metaUpdatedAt: now,
        orgName: '',
        personName: '',
        remark: item.note,
        loginName,
        password: item.password,
        tags: [],
        favorite: false,
        createdAt: now,
        updatedAt: now,
        passwordUpdatedAt: now,
        lastUsedAt: null,
        useCount: 0,
      });
      imported += 1;
    }

    if (imported || updated) {
      await commit({ ...vault, accounts });
      await addAudit({ action: 'import' });
    }
    return { imported, updated, skipped, total: accounts.length };
  });
}

/** 定时任务调用：超时未操作则锁库，返回是否刚刚锁定 */
export async function enforceIdle(): Promise<boolean> {
  // 无密码模式没有意义地“锁上再自动解开”，直接跳过
  const rec = await readRecord();
  if (rec?.noPassword) return false;
  const session = await loadSession();
  if (!session) return false;
  const settings = await getSettings();
  if (!settings.idleMinutes) return false;
  if (Date.now() - session.lastActivityAt < settings.idleMinutes * 60_000) return false;
  await lock();
  return true;
}
