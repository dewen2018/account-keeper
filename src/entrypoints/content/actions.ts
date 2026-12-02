import { browser } from 'wxt/browser';
import { computeSiteKey, collectSiteMeta } from '../../core/domain';
import { VaultError, call } from '../../core/messaging/client';
import { saveSettings } from '../../core/settings';
import type { AccountView, Settings } from '../../core/types';
import { findLoginForm, readFormValues, type LoginForm } from './detector';
import { fillLogin } from './filler';
import { showToast, ui } from './state';

let currentForm: LoginForm | null = null;
let pendingForm: HTMLFormElement | null = null;
let bypassIntercept = false;
let resumeTimer: number | undefined;
let scanTimer: number | undefined;

/** 当前站点已收录的账号（小写归一），命中就不再弹捕获条 */
let knownLogins = new Set<string>();
let knownAt = 0;
const KNOWN_TTL_MS = 5_000;

/** 提示条最多挡 20 秒就放行，避免页面卡在登录处 */
const AUTO_RESUME_MS = 20_000;

export async function initFlow(settings: Settings): Promise<void> {
  ui.autoSubmit = settings.autoSubmit;
  ui.siteKey = computeSiteKey(location.href);
  ui.origin = location.origin;

  await refreshStatus();
  scan();
  bindEvents();
  observeDom();
  listenRuntime();
  await refreshKnownLogins(true);
  await restorePendingCapture();
  // 排查用：F12 控制台能看到本页是否被接管
  console.info(`[account-keeper] 已接管 ${ui.siteKey || location.hostname}，等待登录表单`);
}

function normalizeLogin(value: string): string {
  return value.trim().toLowerCase();
}

async function refreshKnownLogins(force = false): Promise<void> {
  if (!ui.unlocked) return;
  if (!force && Date.now() - knownAt < KNOWN_TTL_MS) return;
  knownAt = Date.now();
  try {
    const list = await call({ type: 'LIST', query: { scope: 'site', siteKey: ui.siteKey } });
    knownLogins = new Set(list.map((a) => normalizeLogin(a.loginName)));
    ui.unlocked = true;
  } catch (error) {
    knownLogins = new Set();
    if (error instanceof VaultError && error.code === 'LOCKED') ui.unlocked = false;
  }
}

function alreadyKnown(loginName: string): boolean {
  return knownLogins.has(normalizeLogin(loginName));
}

async function refreshStatus(): Promise<void> {
  try {
    const status = await call({ type: 'STATUS' });
    ui.initialized = status.initialized;
    ui.unlocked = status.unlocked;
  } catch {
    /* 后台未就绪时静默，打开面板会再次校验 */
  }
}

function scan(): void {
  const found = findLoginForm();
  if (found && !ui.hasForm) console.info('[account-keeper] 已识别到登录表单');
  currentForm = found;
  ui.hasForm = !!found;
  if (!found) {
    ui.panelOpen = false;
  }
}

function observeDom(): void {
  const rescan = () => {
    window.clearTimeout(scanTimer);
    scanTimer = window.setTimeout(scan, 350);
  };
  const observer = new MutationObserver(rescan);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  // SPA 路由变化
  window.addEventListener('popstate', rescan);
  window.addEventListener('hashchange', rescan);
  window.addEventListener('focusin', () => {
    if (!currentForm) rescan();
    // 用户切回页面时校准一次状态与「已收录账号」：可能刚在弹窗里解锁/锁定了
    void (async () => {
      if (!ui.unlocked) await refreshStatus();
      await refreshKnownLogins();
    })();
  });
}

function bindEvents(): void {
  document.addEventListener('submit', onSubmit, true);
  document.addEventListener('click', onClick, true);
  document.addEventListener('keydown', onKeyDown, true);
}

function debug(...args: unknown[]): void {
  // 排查用：F12 控制台把日志级别切到「详细/Verbose」即可看到
  console.debug('[account-keeper]', ...args);
}

function onSubmit(event: Event): void {
  if (bypassIntercept) {
    bypassIntercept = false;
    return;
  }
  const form = findLoginForm();
  if (!form) {
    debug('submit：没识别到登录表单');
    return;
  }
  const { loginName, password } = readFormValues(form);
  if (!loginName || !password) {
    debug('submit：账号或密码为空');
    return;
  }

  // 已弹过提示：阻止再次提交，等用户处理
  if (ui.captureOpen) {
    event.preventDefault();
    if (!pendingForm && form.pass.form) pendingForm = form.pass.form;
    return;
  }

  // 同站点同账号已收录：静默放行，不再弹条
  if (alreadyKnown(loginName)) {
    debug('submit：账号已收录，放行');
    return;
  }

  const nativeForm = form.pass.form;
  if (nativeForm && ui.unlocked) {
    event.preventDefault();
    pendingForm = nativeForm;
    startCapture(loginName, password);
    scheduleResume();
    return;
  }

  // 未解锁或不是标准表单：不拦登录，仍尝试弹条（页面若跳转由后台暂存兜底）
  startCapture(loginName, password);
}

/** 登录类按钮的文案特征，兼容「按钮不在 form 里」的自定义登录页 */
const LOGIN_LABEL = /(登录|登陆|log\s?in|sign\s?in|submit|提交)/i;
const CLICKABLE = 'button, input[type="submit"], input[type="button"], [role="button"], a';

function looksLikeLoginButton(el: HTMLElement): boolean {
  const text = (el.textContent || (el as HTMLInputElement).value || '').trim();
  return LOGIN_LABEL.test(text);
}

function onClick(event: Event): void {
  const target = event.target as HTMLElement | null;
  if (!target || typeof target.closest !== 'function') return;
  const button = target.closest<HTMLElement>(CLICKABLE);
  if (!button) return;
  const form = findLoginForm();
  if (!form) return;
  if (!form.container.contains(button) && !looksLikeLoginButton(button)) return;

  const { loginName, password } = readFormValues(form);
  if (!loginName || !password) {
    debug('click：账号或密码为空');
    return;
  }
  if (ui.captureOpen) return;
  if (alreadyKnown(loginName)) {
    debug('click：账号已收录，放行');
    return;
  }
  startCapture(loginName, password);
}

/** 没有 <form> 的登录页（纯 div + 回车提交）走这里 */
function onKeyDown(event: KeyboardEvent): void {
  if (event.key !== 'Enter') return;
  const target = event.target as HTMLElement | null;
  if (!(target instanceof HTMLInputElement)) return;
  const form = findLoginForm();
  if (!form || form.pass.form) return; // 有 form 时交给 submit 事件，避免重复
  if (target !== form.pass && target !== form.user) return;

  const { loginName, password } = readFormValues(form);
  if (!loginName || !password) return;
  if (ui.captureOpen || alreadyKnown(loginName)) return;
  startCapture(loginName, password);
}

function startCapture(loginName: string, password: string): void {
  const meta = collectSiteMeta();
  ui.capture = { loginName, password, meta, duplicateId: null };
  ui.captureOpen = true;
  ui.panelOpen = false;
  // 页面可能立刻跳转/重载把浮条冲掉，先暂存到后台（内存态），回来再补录
  void call({
    type: 'CAPTURE_PUT',
    capture: { siteKey: ui.siteKey, loginName, password, meta, at: Date.now() },
  }).catch(() => undefined);
  void loadSuggestions(loginName);
}

/** 登录成功后整页跳转，回到同站点时把暂存的账号密码捞出来继续补录 */
async function restorePendingCapture(): Promise<void> {
  try {
    const pending = await call({ type: 'CAPTURE_TAKE', siteKey: ui.siteKey });
    if (!pending) return;
    if (alreadyKnown(pending.loginName)) {
      debug('恢复暂存：账号已收录，丢弃');
      return;
    }
    ui.capture = {
      loginName: pending.loginName,
      password: pending.password,
      meta: pending.meta,
      duplicateId: null,
    };
    ui.captureOpen = true;
    ui.panelOpen = false;
    console.info('[account-keeper] 检测到刚登录过的账号，回到页面后待补录');
    void loadSuggestions(pending.loginName);
  } catch {
    /* 暂存只是锦上添花，失败不影响主流程 */
  }
}

async function loadSuggestions(loginName: string): Promise<void> {
  try {
    const all = await call({ type: 'LIST', query: { scope: 'all' } });
    ui.unlocked = true;
    const duplicate = all.find(
      (a) => a.siteKey === ui.siteKey && a.loginName.toLowerCase() === loginName.toLowerCase(),
    );
    if (ui.capture && ui.capture.loginName === loginName) {
      ui.capture.duplicateId = duplicate?.id ?? null;
    }
    ui.orgOptions = unique(all.map((a) => a.orgName));
    ui.personOptions = unique(all.map((a) => a.personName));
  } catch (error) {
    handleError(error);
  }
}

function unique(values: string[]): string[] {
  return Array.from(new Set(values.filter(Boolean)));
}

function scheduleResume(): void {
  window.clearTimeout(resumeTimer);
  resumeTimer = window.setTimeout(() => {
    if (ui.captureOpen) {
      ui.captureOpen = false;
      ui.capture = null;
      void call({ type: 'CAPTURE_CLEAR' }).catch(() => undefined);
      showToast('已超时，继续登录（本次未保存）');
    }
    resumeLogin();
  }, AUTO_RESUME_MS);
}

export function resumeLogin(): void {
  window.clearTimeout(resumeTimer);
  const form = pendingForm;
  pendingForm = null;
  if (!form) return;
  bypassIntercept = true;
  try {
    if (typeof form.requestSubmit === 'function') form.requestSubmit();
    else form.submit();
  } catch {
    form.submit();
  }
}

export function cancelCapture(): void {
  ui.captureOpen = false;
  ui.capture = null;
  void call({ type: 'CAPTURE_CLEAR' }).catch(() => undefined);
  resumeLogin();
}

export async function saveCapture(payload: {
  orgName: string;
  personName: string;
  remark: string;
  conflict: 'update' | 'new';
}): Promise<void> {
  const capture = ui.capture;
  if (!capture) return;
  if (!payload.orgName.trim() || !payload.personName.trim()) {
    showToast('公司、姓名不能为空');
    return;
  }
  ui.saving = true;
  try {
    const result = await call({
      type: 'UPSERT',
      conflict: payload.conflict,
      draft: {
        siteKey: ui.siteKey,
        origin: ui.origin,
        siteUrl: capture.meta.siteUrl,
        pageTitle: capture.meta.pageTitle,
        titleOverride: '',
        faviconUrl: capture.meta.faviconUrl,
        orgName: payload.orgName.trim(),
        personName: payload.personName.trim(),
        remark: payload.remark.trim(),
        loginName: capture.loginName,
        password: capture.password,
        tags: [],
        favorite: false,
      },
    });
    ui.unlocked = true;
    // 记进缓存，避免恢复提交（或用户再登一次）时又弹一遍
    knownLogins.add(normalizeLogin(capture.loginName));
    knownAt = Date.now();
    void call({ type: 'CAPTURE_CLEAR' }).catch(() => undefined);
    ui.captureOpen = false;
    ui.capture = null;
    showToast(result.created ? '已保存，继续登录' : '密码已更新，继续登录');
    resumeLogin();
  } catch (error) {
    handleError(error);
  } finally {
    ui.saving = false;
  }
}

export async function openPanel(): Promise<void> {
  ui.panelOpen = true;
  ui.captureOpen = false;
  ui.keyword = '';
  ui.activeId = '';
  await loadAccounts();
}

export function closePanel(): void {
  ui.panelOpen = false;
}

export async function toggleScope(): Promise<void> {
  ui.scope = ui.scope === 'site' ? 'all' : 'site';
  await loadAccounts();
}

async function loadAccounts(): Promise<void> {
  try {
    const list = await call({
      type: 'LIST',
      query: { scope: ui.scope, siteKey: ui.siteKey },
    });
    ui.accounts = list;
    ui.unlocked = true;
    ui.activeId = '';
    if (ui.scope === 'site') {
      knownLogins = new Set(list.map((a) => normalizeLogin(a.loginName)));
      knownAt = Date.now();
    }
  } catch (error) {
    handleError(error);
  }
}

export async function fillAccount(account: AccountView): Promise<void> {
  try {
    const data = await call({ type: 'REVEAL', id: account.id, purpose: 'fill' });
    const form = findLoginForm() ?? currentForm;
    if (!form) {
      showToast('未找到登录表单，请刷新页面重试');
      return;
    }
    fillLogin(form, data.loginName, data.password, ui.autoSubmit);
    ui.panelOpen = false;
    showToast(ui.autoSubmit ? '已填充并提交' : '已填充，请点击登录');
    void call({
      type: 'REFRESH_META',
      id: account.id,
      meta: collectSiteMeta(),
    }).catch(() => undefined);
  } catch (error) {
    handleError(error);
  }
}

export async function persistAutoSubmit(value: boolean): Promise<void> {
  ui.autoSubmit = value;
  await saveSettings({ autoSubmit: value });
}

function listenRuntime(): void {
  browser.runtime.onMessage.addListener(
    (message: unknown, _sender, sendResponse?: (value: unknown) => void) => {
      const type = (message as { type?: string } | null)?.type;
      if (type === 'EVENT_LOCKED') {
        ui.unlocked = false;
        ui.panelOpen = false;
        showToast('保险库已自动锁定');
        return undefined;
      }
      // 供 popup 自检：本页脚本是否已注入、是否识别到登录框
      if (type === 'TV_PING') {
        sendResponse?.({
          siteKey: ui.siteKey,
          hasForm: ui.hasForm,
          initialized: ui.initialized,
          unlocked: ui.unlocked,
          frame: window.top === window ? 'top' : 'child',
        });
        return undefined;
      }
      return undefined;
    },
  );
}

function handleError(error: unknown): void {
  if (error instanceof VaultError) {
    if (error.code === 'LOCKED') {
      ui.unlocked = false;
      showToast('保险库已锁定，请点击工具栏图标解锁');
      return;
    }
    showToast(error.message);
    return;
  }
  showToast('操作失败，请重试');
}
