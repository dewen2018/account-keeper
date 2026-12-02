<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { browser } from 'wxt/browser';
import { MIN_MASTER_LENGTH } from '../../core/constants';
import { parsePasswordCsv } from '../../core/csv';
import { computeSiteKey, resolveDisplay } from '../../core/domain';
import { VaultError, call } from '../../core/messaging/client';
import type {
  AccountDraft,
  AccountView,
  AuditEntry,
  Settings,
  VaultStatus,
} from '../../core/types';
import { colorIndex, firstChar, relativeTime } from '../../core/utils';

type TabKey = 'accounts' | 'settings' | 'audit';

interface EditState {
  id: string | null;
  siteUrl: string;
  pageTitle: string;
  titleOverride: string;
  orgName: string;
  personName: string;
  remark: string;
  loginName: string;
  password: string;
  tagsText: string;
  favorite: boolean;
}

const tab = ref<TabKey>('accounts');
const status = ref<VaultStatus | null>(null);
const accounts = ref<AccountView[]>([]);
const audit = ref<AuditEntry[]>([]);
const settings = ref<Settings | null>(null);
const keyword = ref('');
const masterPassword = ref('');
const confirmPassword = ref('');
const error = ref('');
const toast = ref('');
const busy = ref(false);
const editing = ref<EditState | null>(null);
const domainsText = ref('');
const fileInput = ref<HTMLInputElement | null>(null);
const csvInput = ref<HTMLInputElement | null>(null);
const showPwd = ref(false);
const pwdCurrent = ref('');
const pwdNext = ref('');
const pwdConfirm = ref('');
const pwdBusy = ref(false);
/** 勾选后表示「不使用密码」 */
const pwdDisabled = ref(false);
const minMasterLength = MIN_MASTER_LENGTH;
const version = browser.runtime.getManifest().version;

const initialized = computed(() => status.value?.initialized ?? false);
const unlocked = computed(() => status.value?.unlocked ?? false);

const filtered = computed(() => {
  const k = keyword.value.trim().toLowerCase();
  if (!k) return accounts.value;
  return accounts.value.filter((a) =>
    [a.orgName, a.personName, a.remark, a.loginName, a.titleOverride, a.pageTitle]
      .join(' ')
      .toLowerCase()
      .includes(k),
  );
});

const groups = computed(() => {
  const map = new Map<string, AccountView[]>();
  for (const account of filtered.value) {
    const key = account.orgName || '未分组';
    const list = map.get(key);
    if (list) list.push(account);
    else map.set(key, [account]);
  }
  return Array.from(map, ([name, items]) => ({ name, items }));
});

const accountMap = computed(() => {
  const map = new Map<string, AccountView>();
  for (const account of accounts.value) map.set(account.id, account);
  return map;
});

/** 审计只存 UUID，公司/账号在展示时回查（删掉的账号显示已删除） */
function accountLabel(id?: string): { org: string; login: string } {
  if (!id) return { org: '-', login: '-' };
  const account = accountMap.value.get(id);
  return account
    ? { org: account.orgName, login: account.loginName }
    : { org: '（已删除）', login: '-' };
}

const auditLabel: Record<string, string> = {
  init: '创建保险库',
  unlock: '解锁',
  lock: '锁定',
  'change-password': '修改主密码',
  create: '新增账号',
  update: '修改账号',
  delete: '删除账号',
  copy: '复制密码',
  fill: '填充账号',
  view: '查看密码',
  import: '导入',
  export: '导出备份',
};

function iconOf(account: AccountView): string {
  return resolveDisplay(account).icon;
}

function titleOf(account: AccountView): string {
  return resolveDisplay(account).title;
}

function colorOf(account: AccountView): string {
  return `hsl(${(colorIndex(account.siteKey) * 47) % 360} 58% 50%)`;
}

function onImgError(event: Event): void {
  (event.target as HTMLImageElement).style.display = 'none';
}

async function bootstrap(): Promise<void> {
  try {
    status.value = await call({ type: 'STATUS' });
    settings.value = await call({ type: 'SETTINGS_GET' });
    domainsText.value = (settings.value.enabledDomains ?? []).join('\n');
    pwdDisabled.value = status.value.noPassword;
    if (status.value.unlocked) await loadAll();
  } catch {
    error.value = '无法连接后台，请刷新页面重试';
  }
}

async function loadAll(): Promise<void> {
  await Promise.all([loadAccounts(), loadAudit()]);
}

async function loadAccounts(): Promise<void> {
  try {
    accounts.value = await call({ type: 'LIST', query: { scope: 'all' } });
  } catch (e) {
    handleError(e);
  }
}

async function loadAudit(): Promise<void> {
  try {
    audit.value = await call({ type: 'AUDIT_LIST' });
  } catch (e) {
    handleError(e);
  }
}

async function submitInit(): Promise<void> {
  error.value = '';
  if (masterPassword.value !== confirmPassword.value) {
    error.value = '两次输入不一致';
    return;
  }
  busy.value = true;
  try {
    status.value = await call({ type: 'INIT', masterPassword: masterPassword.value });
    masterPassword.value = '';
    confirmPassword.value = '';
    await loadAll();
  } catch (e) {
    handleError(e);
  } finally {
    busy.value = false;
  }
}

async function initWithoutPassword(): Promise<void> {
  const ok = window.confirm(
    '不设密码后，这台电脑上任何打开浏览器的人都能查看这些客户账号。确认继续？',
  );
  if (!ok) return;
  busy.value = true;
  try {
    status.value = await call({ type: 'INIT', masterPassword: '' });
    pwdDisabled.value = true;
    masterPassword.value = '';
    confirmPassword.value = '';
    await loadAll();
  } catch (e) {
    handleError(e);
  } finally {
    busy.value = false;
  }
}

async function submitUnlock(): Promise<void> {
  error.value = '';
  if (!masterPassword.value) return;
  busy.value = true;
  try {
    status.value = await call({ type: 'UNLOCK', masterPassword: masterPassword.value });
    masterPassword.value = '';
    await loadAll();
  } catch (e) {
    handleError(e);
  } finally {
    busy.value = false;
  }
}

async function lock(): Promise<void> {
  status.value = await call({ type: 'LOCK' });
  accounts.value = [];
  audit.value = [];
  editing.value = null;
}

function openNew(): void {
  editing.value = {
    id: null,
    siteUrl: '',
    pageTitle: '',
    titleOverride: '',
    orgName: '',
    personName: '',
    remark: '',
    loginName: '',
    password: '',
    tagsText: '',
    favorite: false,
  };
  showPwd.value = false;
}

async function openEdit(account: AccountView): Promise<void> {
  editing.value = {
    id: account.id,
    siteUrl: account.siteUrl,
    pageTitle: account.pageTitle,
    titleOverride: account.titleOverride,
    orgName: account.orgName,
    personName: account.personName,
    remark: account.remark,
    loginName: account.loginName,
    password: '',
    tagsText: account.tags.join(', '),
    favorite: account.favorite,
  };
  showPwd.value = false;
  // 编辑时带出现有密码（默认遮罩，点「显」才可见），并记一条 view 审计
  try {
    const data = await call({ type: 'REVEAL', id: account.id, purpose: 'view' });
    if (editing.value?.id === account.id) editing.value.password = data.password;
  } catch (e) {
    handleError(e);
  }
}

function buildDraft(state: EditState): AccountDraft {
  const tags = state.tagsText
    .split(/[,，\s]/)
    .map((t) => t.trim())
    .filter(Boolean);
  return {
    siteKey: computeSiteKey(state.siteUrl) || state.siteUrl,
    origin: state.siteUrl,
    siteUrl: state.siteUrl,
    pageTitle: state.pageTitle,
    titleOverride: state.titleOverride,
    faviconUrl: '',
    orgName: state.orgName,
    personName: state.personName,
    remark: state.remark,
    loginName: state.loginName,
    password: state.password,
    tags,
    favorite: state.favorite,
  };
}

async function save(): Promise<void> {
  const state = editing.value;
  if (!state) return;
  error.value = '';
  if (!state.orgName.trim() || !state.personName.trim() || !state.loginName.trim()) {
    error.value = '公司、姓名、账号为必填项';
    return;
  }
  busy.value = true;
  try {
    if (state.id) {
      const patch: Partial<AccountDraft> = {
        orgName: state.orgName,
        personName: state.personName,
        remark: state.remark,
        loginName: state.loginName,
        titleOverride: state.titleOverride,
        siteUrl: state.siteUrl,
        tags: buildDraft(state).tags,
        favorite: state.favorite,
      };
      if (state.password) patch.password = state.password;
      await call({ type: 'PATCH', id: state.id, patch });
      showToast('已保存');
    } else {
      await call({ type: 'UPSERT', draft: buildDraft(state), conflict: 'new' });
      showToast('已新增');
    }
    editing.value = null;
    await loadAll();
  } catch (e) {
    handleError(e);
  } finally {
    busy.value = false;
  }
}

async function removeById(id: string): Promise<void> {
  const account = accounts.value.find((a) => a.id === id);
  if (!account) return;
  if (!window.confirm(`删除「${account.orgName} · ${account.loginName}」？此操作不可撤销。`)) return;
  try {
    await call({ type: 'DELETE', id });
    if (editing.value?.id === id) editing.value = null;
    showToast('已删除');
    await loadAll();
  } catch (e) {
    handleError(e);
  }
}

async function toggleFavorite(account: AccountView): Promise<void> {
  try {
    await call({ type: 'PATCH', id: account.id, patch: { favorite: !account.favorite } });
    await loadAccounts();
  } catch (e) {
    handleError(e);
  }
}

function parseDomains(text: string): string[] {
  return text
    .split('\n')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

/** 域名单是否与已保存的一致（用于「未保存」提示与失焦自动保存） */
const domainsDirty = computed(() => {
  if (!settings.value) return false;
  const next = [...new Set(parseDomains(domainsText.value))].sort().join(',');
  const saved = [...settings.value.enabledDomains].sort().join(',');
  return next !== saved;
});

async function saveSettings(silent = false): Promise<void> {
  if (!settings.value) return;
  try {
    settings.value = await call({
      type: 'SETTINGS_SET',
      patch: { ...settings.value, enabledDomains: parseDomains(domainsText.value) },
    });
    domainsText.value = settings.value.enabledDomains.join('\n');
    showToast(
      silent ? '域名已保存，已打开的页面需刷新后生效' : '设置已保存，已打开的页面需刷新后生效',
    );
  } catch (e) {
    handleError(e);
  }
}

/** 失焦即保存，避免「填了域名但忘了点保存」 */
async function onDomainsBlur(): Promise<void> {
  if (domainsDirty.value) await saveSettings(true);
}

async function changePassword(): Promise<void> {
  error.value = '';
  const targetPasswordless = pwdDisabled.value;
  const alreadyPasswordless = !!status.value?.noPassword;

  if (!targetPasswordless) {
    if (pwdNext.value.length < MIN_MASTER_LENGTH) {
      error.value = `新主密码至少 ${MIN_MASTER_LENGTH} 位`;
      return;
    }
    if (pwdNext.value !== pwdConfirm.value) {
      error.value = '两次输入的新密码不一致';
      return;
    }
  } else if (alreadyPasswordless) {
    error.value = '当前已经是不使用密码的状态';
    return;
  }

  // 已有密码时，任何修改都要先验证当前密码；本来就无密码则不需要
  if (!alreadyPasswordless && !pwdCurrent.value) {
    error.value = '请输入当前主密码';
    return;
  }

  pwdBusy.value = true;
  try {
    await call({
      type: 'CHANGE_PASSWORD',
      currentPassword: alreadyPasswordless ? '' : pwdCurrent.value,
      newPassword: targetPasswordless ? '' : pwdNext.value,
    });
    if (status.value) status.value = { ...status.value, noPassword: targetPasswordless };
    pwdCurrent.value = '';
    pwdNext.value = '';
    pwdConfirm.value = '';
    showToast(
      targetPasswordless ? '已去掉密码，之后打开插件直接进入' : '主密码已修改，下次解锁请使用新密码',
    );
    await loadAudit();
  } catch (e) {
    handleError(e);
  } finally {
    pwdBusy.value = false;
  }
}

async function exportBackup(): Promise<void> {
  const passphrase = window.prompt('设置一个备份口令（至少 8 位），用于将来恢复：');
  if (!passphrase) return;
  try {
    const result = await call({ type: 'EXPORT', passphrase });
    const blob = new Blob([result.content], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = result.filename;
    link.click();
    URL.revokeObjectURL(url);
    showToast('已导出加密备份');
  } catch (e) {
    handleError(e);
  }
}

function pickImportFile(): void {
  fileInput.value?.click();
}

async function onImportFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  const text = await file.text();
  input.value = '';
  const passphrase = window.prompt('输入该备份文件的备份口令：');
  if (!passphrase) return;
  try {
    const result = await call({ type: 'IMPORT', payload: text, passphrase });
    showToast(`导入完成：新增 ${result.imported} 条，更新 ${result.updated} 条`);
    await loadAll();
  } catch (e) {
    handleError(e);
  }
}

function pickCsvFile(): void {
  csvInput.value?.click();
}

async function onCsvFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  const text = await file.text();
  input.value = '';
  error.value = '';

  const parsed = parsePasswordCsv(text);
  if (!parsed.items.length) {
    error.value = '没有解析到有效账号，请确认是浏览器导出的密码 CSV（需包含 url / username 列）';
    return;
  }
  const skippedTip = parsed.skipped ? `，另有 ${parsed.skipped} 行无法识别将跳过` : '';
  const ok = window.confirm(
    `解析到 ${parsed.items.length} 条账号${skippedTip}。\n\n` +
      'CSV 的 note 列会写入「备注」；公司、姓名留空，导入后归入「未分组」，逐条点开补全即可。\n\n继续导入？',
  );
  if (!ok) return;

  try {
    const result = await call({ type: 'IMPORT_CSV', payload: text });
    const skipped = result.skipped ? `，跳过 ${result.skipped} 行` : '';
    showToast(`CSV 导入完成：新增 ${result.imported} 条，更新 ${result.updated} 条${skipped}`);
    await loadAll();
  } catch (e) {
    handleError(e);
  }
}

function showToast(text: string): void {
  toast.value = text;
  window.setTimeout(() => {
    toast.value = '';
  }, 2400);
}

function handleError(e: unknown): void {
  if (e instanceof VaultError) {
    error.value = e.code === 'BAD_PASSWORD' ? '主密码错误' : e.message;
    return;
  }
  error.value = '操作失败，请重试';
}

onMounted(() => {
  void bootstrap();
});
</script>

<template>
  <div class="app">
    <aside class="side">
      <div class="brand">
        <span class="logo">V</span>
        <div class="brand-text">
          <p class="brand-name">账号管家</p>
          <p class="brand-sub">Account Keeper</p>
          <p class="brand-meta">v{{ version }} · Mark DU</p>
        </div>
      </div>
      <nav class="nav">
        <button :class="{ on: tab === 'accounts' }" @click="tab = 'accounts'">账号库</button>
        <button :class="{ on: tab === 'settings' }" @click="tab = 'settings'">设置</button>
        <button :class="{ on: tab === 'audit' }" @click="tab = 'audit'">使用记录</button>
      </nav>
      <div class="side-foot">
        <span v-if="unlocked" class="state on">已解锁</span>
        <span v-else class="state">已锁定</span>
        <button v-if="unlocked && !status?.noPassword" class="link" @click="lock">锁定</button>
      </div>
    </aside>

    <main class="main">
      <section v-if="!initialized" class="gate">
        <h1>创建保险库</h1>
        <p class="muted">
          主密码用于本地加密账号库，不会上传、无法找回。至少 {{ minMasterLength }} 位，建议 10 位以上且与客户账号不同。
        </p>
        <input v-model="masterPassword" class="ipt" type="password" placeholder="主密码" />
        <input v-model="confirmPassword" class="ipt" type="password" placeholder="确认主密码" />
        <button class="btn" :disabled="busy" @click="submitInit">创建</button>
        <button class="btn ghost" :disabled="busy" @click="initWithoutPassword">
          不设密码，直接使用
        </button>
      </section>

      <section v-else-if="!unlocked" class="gate">
        <h1>保险库已锁定</h1>
        <p class="muted">输入主密码解锁。浏览器关闭后会自动回到锁定状态。</p>
        <input
          v-model="masterPassword"
          class="ipt"
          type="password"
          placeholder="主密码"
          @keyup.enter="submitUnlock"
        />
        <button class="btn" :disabled="busy" @click="submitUnlock">
          {{ busy ? '解锁中…' : '解锁' }}
        </button>
      </section>

      <template v-else>
        <p v-if="error" class="banner err">{{ error }}</p>

        <section v-if="tab === 'accounts'" class="pane">
          <header class="toolbar">
            <input v-model="keyword" class="ipt search" placeholder="搜索 公司 / 姓名 / 备注 / 账号" />
            <div class="spacer" />
            <button class="btn ghost" @click="pickImportFile">导入备份</button>
            <button class="btn ghost" @click="pickCsvFile">导入密码 CSV</button>
            <button class="btn ghost" @click="exportBackup">导出</button>
            <button class="btn" @click="openNew">新建账号</button>
          </header>

          <div class="content">
            <div class="list">
              <p v-if="!filtered.length" class="empty">
                还没有账号。登录客户系统时插件会自动捕获，也可以点「新建账号」手动添加。
              </p>
              <template v-for="group in groups" :key="group.name">
                <p class="group">{{ group.name }}<span class="count">{{ group.items.length }}</span></p>
                <div v-for="item in group.items" :key="item.id" class="item" @click="openEdit(item)">
                  <span class="ico" :style="{ background: colorOf(item) }">
                    <span class="ico-letter">{{ firstChar(titleOf(item)) }}</span>
                    <img
                      v-if="iconOf(item)"
                      class="ico-img"
                      :src="iconOf(item)"
                      alt=""
                      @error="onImgError"
                    />
                  </span>
                  <div class="item-main">
                    <p class="item-title">
                      {{ titleOf(item) }}
                      <!-- 系统名回落到域名时，别再重复显示一遍徽标 -->
                      <span v-if="item.siteKey && item.siteKey !== titleOf(item)" class="badge">
                        {{ item.siteKey }}
                      </span>
                    </p>
                    <p class="item-sub">
                      {{ item.personName ? item.personName + ' · ' : '' }}{{ item.loginName }}
                    </p>
                    <p v-if="item.remark" class="item-remark">{{ item.remark }}</p>
                  </div>
                  <span class="item-time">{{ relativeTime(item.lastUsedAt) }}</span>
                  <button class="star" :class="{ on: item.favorite }" @click.stop="toggleFavorite(item)">
                    ★
                  </button>
                </div>
              </template>
            </div>

            <aside v-if="editing" class="editor">
              <header class="editor-head">
                <h2>{{ editing.id ? '编辑账号' : '新建账号' }}</h2>
                <button class="icon" @click="editing = null">×</button>
              </header>
              <div class="editor-body">
                <label class="field">
                  <span>公司 / 组织 <b>*</b></span>
                  <input v-model="editing.orgName" class="ipt" placeholder="如：杭州艾克米科技" />
                </label>
                <label class="field">
                  <span>姓名 <b>*</b></span>
                  <input v-model="editing.personName" class="ipt" placeholder="如：张伟" />
                </label>
                <label class="field">
                  <span>账号 <b>*</b></span>
                  <input v-model="editing.loginName" class="ipt" placeholder="登录账号" />
                </label>
                <label class="field">
                  <span>密码</span>
                  <div class="row">
                    <input
                      v-model="editing.password"
                      class="ipt"
                      :type="showPwd ? 'text' : 'password'"
                      :placeholder="editing.id ? '已带出当前密码，可直接修改' : '登录密码'"
                    />
                    <button class="icon" :title="showPwd ? '隐藏密码' : '显示密码'" @click="showPwd = !showPwd">
                      {{ showPwd ? '隐' : '显' }}
                    </button>
                  </div>
                </label>
                <label class="field">
                  <span>系统名 / 标题</span>
                  <input v-model="editing.titleOverride" class="ipt" placeholder="留空则用页面标题" />
                </label>
                <label class="field">
                  <span>登录页地址</span>
                  <input v-model="editing.siteUrl" class="ipt" placeholder="https://..." />
                </label>
                <label class="field">
                  <span>备注</span>
                  <input v-model="editing.remark" class="ipt" placeholder="主账号 / 只读 / 有全量权限…" />
                </label>
                <label class="field">
                  <span>标签（逗号分隔）</span>
                  <input v-model="editing.tagsText" class="ipt" placeholder="生产, 管理员" />
                </label>
                <label class="field checkbox">
                  <input v-model="editing.favorite" type="checkbox" />
                  <span>加入收藏（列表置顶）</span>
                </label>
              </div>
              <footer class="editor-foot">
                <button
                  v-if="editing.id"
                  class="btn danger"
                  :disabled="busy"
                  @click="removeById(editing.id)"
                >
                  删除
                </button>
                <div class="spacer" />
                <button class="btn ghost" @click="editing = null">取消</button>
                <button class="btn" :disabled="busy" @click="save">{{ busy ? '保存中…' : '保存' }}</button>
              </footer>
            </aside>
          </div>
        </section>

        <section v-else-if="tab === 'settings' && settings" class="pane">
          <header class="toolbar">
            <h2 class="h2">设置</h2>
            <div class="spacer" />
            <button class="btn" @click="saveSettings()">保存设置</button>
          </header>
          <div class="settings">
            <div class="card">
              <p class="card-title">
                启用站点
                <span v-if="domainsDirty" class="dirty">未保存（失焦自动保存）</span>
              </p>
              <p class="muted">
                只有这里列出的域名，插件才会注入并捕获登录。一行一个，支持
                <code>example.com</code>（含子域）、<code>*.example.com</code>、<code>192.168.1.10:8080</code>。
              </p>
              <textarea
                v-model="domainsText"
                class="ipt area"
                rows="6"
                placeholder="saas.example.com&#10;*.customer-admin.com"
                @blur="onDomainsBlur"
              />
            </div>

            <div class="card">
              <p class="card-title">安全</p>
              <label class="field inline">
                <span>无操作自动锁定（分钟，0 表示不锁）</span>
                <input v-model.number="settings.idleMinutes" class="ipt small" type="number" min="0" />
              </label>
              <label class="field inline">
                <span>复制密码后清空剪贴板（秒，0 表示不清）</span>
                <input
                  v-model.number="settings.clipboardClearSeconds"
                  class="ipt small"
                  type="number"
                  min="0"
                />
              </label>
              <p v-if="status?.noPassword" class="muted warn-text">
                当前为无密码模式，自动锁定不会生效。
              </p>
            </div>

            <div class="card">
              <p class="card-title">填充</p>
              <label class="field checkbox">
                <input v-model="settings.autoSubmit" type="checkbox" />
                <span>填充后自动提交登录表单（部分站点可能需要手动点登录）</span>
              </label>
            </div>

            <div class="card">
              <p class="card-title">保险库密码</p>
              <p class="muted">
                账号库始终以密文保存。设置主密码后，打开插件需先解锁；不使用密码则打开即用。
              </p>

              <label v-if="!status?.noPassword" class="field">
                <span>当前主密码</span>
                <input
                  v-model="pwdCurrent"
                  class="ipt"
                  type="password"
                  autocomplete="current-password"
                  placeholder="请输入当前主密码"
                />
              </label>

              <label class="field checkbox">
                <input v-model="pwdDisabled" type="checkbox" />
                <span>不使用密码（打开即用，本机任何人都能看到账号）</span>
              </label>

              <template v-if="!pwdDisabled">
                <label class="field">
                  <span>新主密码（至少 {{ minMasterLength }} 位）</span>
                  <input
                    v-model="pwdNext"
                    class="ipt"
                    type="password"
                    autocomplete="new-password"
                    placeholder="新主密码"
                  />
                </label>
                <label class="field">
                  <span>确认新主密码</span>
                  <input
                    v-model="pwdConfirm"
                    class="ipt"
                    type="password"
                    autocomplete="new-password"
                    placeholder="再输一次"
                    @keyup.enter="changePassword"
                  />
                </label>
              </template>

              <p v-if="pwdDisabled" class="muted warn-text">
                去掉密码后数据仍加密落盘，但密钥由空密码派生，只相当于“防误看”，挡不住能操作这台电脑的人。
              </p>

              <div class="card-foot">
                <button class="btn" :disabled="pwdBusy" @click="changePassword">
                  {{ pwdBusy ? '处理中…' : pwdDisabled ? '去掉密码' : '保存密码设置' }}
                </button>
              </div>
            </div>
          </div>
        </section>

        <section v-else-if="tab === 'audit'" class="pane">
          <header class="toolbar">
            <h2 class="h2">使用记录</h2>
            <div class="spacer" />
            <button class="btn ghost" @click="loadAudit">刷新</button>
          </header>
          <div class="audit-wrap">
            <table class="table">
              <thead>
                <tr>
                  <th>时间</th>
                  <th>动作</th>
                  <th>公司</th>
                  <th>账号</th>
                  <th>站点</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="entry in audit" :key="entry.id">
                  <td class="muted">{{ new Date(entry.ts).toLocaleString() }}</td>
                  <td>{{ auditLabel[entry.action] ?? entry.action }}</td>
                  <td>{{ accountLabel(entry.accountId).org }}</td>
                  <td>{{ accountLabel(entry.accountId).login }}</td>
                  <td class="muted">{{ entry.siteKey ?? '-' }}</td>
                </tr>
                <tr v-if="!audit.length">
                  <td colspan="5" class="empty">暂无记录</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </template>

      <p v-if="toast" class="toast">{{ toast }}</p>
      <input ref="fileInput" type="file" accept=".json,application/json" hidden @change="onImportFile" />
      <input ref="csvInput" type="file" accept=".csv,text/csv" hidden @change="onCsvFile" />
    </main>
  </div>
</template>

<style>
html,
body {
  margin: 0;
  padding: 0;
  height: 100%;
  background: #e9ecf2;
}

/*
 * 页面整体收窄居中：超宽屏下不再从最左铺到最右。
 * 侧边栏 + 内容一起被收进 1240px 的“应用框”，两侧留出背景色。
 */
#app {
  height: 100%;
  width: 100%;
  max-width: 1240px;
  margin: 0 auto;
  background: #f6f7f9;
  box-shadow: 0 0 0 1px rgba(15, 23, 42, 0.06);
}

@media (prefers-color-scheme: dark) {
  html,
  body {
    background: #0e1015;
  }

  #app {
    background: #16181d;
    box-shadow: none;
  }
}
</style>

<style scoped>
.app {
  --bg: #f6f7f9;
  --panel: #ffffff;
  --text: #1f2430;
  --text-2: #6b7280;
  --line: #e6e8ee;
  --soft: #f6f7f9;
  --primary: #3b6cf6;
  display: flex;
  min-height: 100vh;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei',
    sans-serif;
  font-size: 13.5px;
  color: var(--text);
  background: var(--bg);
}

@media (prefers-color-scheme: dark) {
  .app {
    --bg: #16181d;
    --panel: #1c1f26;
    --text: #e8eaf0;
    --text-2: #9aa1ae;
    --line: #2f333c;
    --soft: #23262e;
    --primary: #6d94ff;
  }
  :global(body) {
    background: #0e1015;
  }
}

.side {
  width: 208px;
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 18px;
  padding: 18px 14px;
  background: var(--panel);
  border-right: 1px solid var(--line);
}

.brand {
  display: flex;
  align-items: center;
  gap: 9px;
}

.logo {
  width: 30px;
  height: 30px;
  border-radius: 9px;
  display: grid;
  place-items: center;
  color: #fff;
  font-weight: 700;
  background: linear-gradient(135deg, #4f7cff, #2f5ce0);
}

.brand-name {
  margin: 0;
  font-weight: 600;
}

.brand-text {
  min-width: 0;
}

.brand-sub,
.brand-meta {
  margin: 1px 0 0;
  font-size: 11px;
  line-height: 1.35;
  color: var(--text-2);
  white-space: nowrap; /* 每行独立，不再从中间断成 "by Mark / DU" */
}

.brand-meta {
  font-size: 10.5px;
  opacity: 0.75;
}

.nav {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.nav button {
  height: 34px;
  padding: 0 10px;
  text-align: left;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--text-2);
  font: inherit;
  cursor: pointer;
}

.nav button.on {
  color: var(--primary);
  background: color-mix(in srgb, var(--primary) 12%, transparent);
  font-weight: 600;
}

.side-foot {
  margin-top: auto;
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 11.5px;
  color: var(--text-2);
}

.state {
  padding: 2px 7px;
  border-radius: 20px;
  background: var(--soft);
}

.state.on {
  color: #16a34a;
  background: color-mix(in srgb, #16a34a 14%, transparent);
}

.link {
  margin-left: auto;
  border: none;
  background: none;
  color: var(--primary);
  cursor: pointer;
  font: inherit;
  font-size: 11.5px;
}

.main {
  flex: 1;
  min-width: 0;
  padding: 18px 24px 28px;
  box-sizing: border-box;
  position: relative;
}

.gate {
  max-width: 380px;
  margin: 12vh auto 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 14px;
  padding: 22px;
}

.gate h1 {
  margin: 0;
  font-size: 17px;
}

.muted {
  color: var(--text-2);
  font-size: 12px;
  line-height: 1.6;
  margin: 0;
}

.ipt {
  height: 34px;
  padding: 0 10px;
  font: inherit;
  color: var(--text);
  background: var(--soft);
  border: 1px solid var(--line);
  border-radius: 8px;
  outline: none;
  box-sizing: border-box;
}

.ipt:focus {
  border-color: var(--primary);
  background: var(--panel);
}

.ipt.small {
  width: 90px;
}

.ipt.area {
  height: auto;
  padding: 8px 10px;
  resize: vertical;
  font-family: ui-monospace, Menlo, Consolas, monospace;
  font-size: 12.5px;
  line-height: 1.7;
}

.btn {
  height: 34px;
  padding: 0 14px;
  border: none;
  border-radius: 8px;
  background: var(--primary);
  color: #fff;
  font: inherit;
  cursor: pointer;
}

.btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.btn.ghost {
  background: var(--soft);
  color: var(--text);
  border: 1px solid var(--line);
}

.btn.danger {
  background: #dc2626;
}

.pane {
  display: flex;
  flex-direction: column;
  gap: 12px;
  height: calc(100vh - 46px);
}

.toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
}

.toolbar .search {
  width: 320px;
}

.h2 {
  margin: 0;
  font-size: 15px;
}

.spacer {
  flex: 1;
}

.content {
  flex: 1;
  min-height: 0;
  display: flex;
  gap: 14px;
}

.list {
  flex: 1;
  min-width: 0;
  overflow-y: auto;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 12px;
  padding: 6px 8px 10px;
}

.group {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 12px 4px 4px;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text-2);
}

.count {
  padding: 0 6px;
  border-radius: 10px;
  background: var(--soft);
  font-weight: 500;
}

.item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 8px;
  border-radius: 9px;
  cursor: pointer;
}

.item:hover {
  background: var(--soft);
}

.ico {
  position: relative;
  flex: none;
  width: 24px;
  height: 24px;
  border-radius: 6px;
  overflow: hidden;
  display: grid;
  place-items: center;
}

.ico-letter {
  color: #fff;
  font-size: 11px;
  font-weight: 700;
}

.ico-img {
  position: absolute;
  inset: 0;
  width: 24px;
  height: 24px;
  object-fit: cover;
}

.item-main {
  flex: 1;
  min-width: 0;
}

.item-title {
  margin: 0;
  font-weight: 600;
  display: flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.badge {
  padding: 1px 6px;
  border-radius: 20px;
  font-size: 10.5px;
  font-weight: 400;
  color: var(--text-2);
  background: var(--soft);
  border: 1px solid var(--line);
}

.item-sub {
  margin: 2px 0 0;
  font-size: 12px;
  color: var(--text-2);
}

.item-remark {
  margin: 2px 0 0;
  font-size: 11.5px;
  color: var(--text-2);
  opacity: 0.85;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.item-time {
  flex: none;
  font-size: 11px;
  color: var(--text-2);
}

.star {
  flex: none;
  width: 26px;
  height: 26px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--line);
  cursor: pointer;
  font-size: 13px;
}

.star.on {
  color: #f59e0b;
}

.editor {
  flex: none;
  width: 340px;
  display: flex;
  flex-direction: column;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 12px;
  overflow: hidden;
}

.editor-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 14px;
  border-bottom: 1px solid var(--line);
}

.editor-head h2 {
  margin: 0;
  font-size: 14px;
}

.editor-body {
  flex: 1;
  overflow-y: auto;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.field > span {
  font-size: 11.5px;
  color: var(--text-2);
}

.field b {
  color: #ef4444;
}

.field.inline {
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}

.field.checkbox {
  flex-direction: row;
  align-items: center;
  gap: 7px;
}

.field.checkbox span {
  font-size: 12px;
  color: var(--text);
}

.row {
  display: flex;
  gap: 6px;
}

.row .ipt {
  flex: 1;
}

.icon {
  width: 30px;
  height: 30px;
  flex: none;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--soft);
  color: var(--text-2);
  cursor: pointer;
  font-size: 12px;
}

.editor-foot {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 14px;
  border-top: 1px solid var(--line);
}

.settings {
  display: flex;
  flex-direction: column;
  gap: 12px;
  max-width: 620px;
}

.card {
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 12px;
  padding: 14px 16px;
}

.card-title {
  margin: 0 0 6px;
  font-weight: 600;
}

.dirty {
  margin-left: 8px;
  font-size: 11px;
  font-weight: 400;
  color: #b45309;
}

.card-foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 12px;
}

.warn-text {
  margin-top: 8px;
  color: #b45309;
}

code {
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--soft);
  font-size: 11.5px;
}

/* 与账号库一致：内容区自己滚动，表头吸顶 */
.audit-wrap {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 12px;
}

.table {
  width: 100%;
  border-collapse: collapse;
}

.table th,
.table td {
  padding: 8px 12px;
  text-align: left;
  font-size: 12.5px;
  border-bottom: 1px solid var(--line);
}

.table th {
  position: sticky;
  top: 0;
  z-index: 1;
  color: var(--text-2);
  font-weight: 500;
  background: var(--soft);
}

.empty {
  padding: 26px 12px;
  text-align: center;
  color: var(--text-2);
  font-size: 12.5px;
}

.banner {
  margin: 0 0 8px;
  padding: 8px 12px;
  border-radius: 8px;
  font-size: 12px;
}

.banner.err {
  color: #b42318;
  background: #fef3f2;
}

.toast {
  position: fixed;
  right: 22px;
  bottom: 22px;
  margin: 0;
  padding: 9px 14px;
  border-radius: 9px;
  background: rgba(17, 24, 39, 0.92);
  color: #fff;
  font-size: 12px;
}
</style>
