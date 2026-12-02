<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { browser } from 'wxt/browser';
import { MIN_MASTER_LENGTH } from '../../core/constants';
import { computeSiteKey, isHostEnabled, resolveDisplay } from '../../core/domain';
import { VaultError, call } from '../../core/messaging/client';
import { addEnabledDomain, getSettings } from '../../core/settings';
import type { AccountView, Settings, VaultStatus } from '../../core/types';
import { colorIndex, firstChar, relativeTime } from '../../core/utils';

/** 内容脚本自检回包 */
interface ProbeResult {
  siteKey: string;
  hasForm: boolean;
  frame: string;
  unlocked: boolean;
}

const status = ref<VaultStatus | null>(null);
const accounts = ref<AccountView[]>([]);
const settings = ref<Settings | null>(null);
const keyword = ref('');
const scope = ref<'site' | 'all'>('site');
const tabUrl = ref('');
const tabTitle = ref('');
const tabId = ref<number | null>(null);
const probe = ref<ProbeResult | null>(null);
const probing = ref(false);
const masterPassword = ref('');
const confirmPassword = ref('');
const error = ref('');
const busy = ref(false);
const toast = ref('');

const initialized = computed(() => status.value?.initialized ?? false);
const unlocked = computed(() => status.value?.unlocked ?? false);
const siteKey = computed(() => (tabUrl.value ? computeSiteKey(tabUrl.value) : ''));
const host = computed(() => {
  try {
    const url = new URL(tabUrl.value);
    // chrome:// 、扩展页等没有真实站点，别把扩展 ID 当域名显示
    if (!/^https?:$/.test(url.protocol)) return '';
    return url.host;
  } catch {
    return '';
  }
});

const version = browser.runtime.getManifest().version;
const enabled = computed(() =>
  host.value ? isHostEnabled(host.value, settings.value?.enabledDomains ?? []) : false,
);

const filtered = computed(() => {
  const k = keyword.value.trim().toLowerCase();
  const list = accounts.value.filter((a) => {
    if (scope.value === 'site' && siteKey.value && a.siteKey !== siteKey.value) return false;
    if (!k) return true;
    return [a.orgName, a.personName, a.remark, a.loginName, a.titleOverride, a.pageTitle]
      .join(' ')
      .toLowerCase()
      .includes(k);
  });
  return list;
});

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
    const [st, tabs, cfg] = await Promise.all([
      call({ type: 'STATUS' }),
      browser.tabs.query({ active: true, currentWindow: true }),
      getSettings(),
    ]);
    status.value = st;
    settings.value = cfg;
    tabUrl.value = tabs[0]?.url ?? '';
    tabTitle.value = tabs[0]?.title ?? '';
    tabId.value = tabs[0]?.id ?? null;
    if (st.unlocked) await loadAccounts();
    void pingContent();
  } catch {
    error.value = '无法连接后台，请关闭弹窗后重试';
  }
}

/** 问一下内容脚本：本页到底有没有被接管 */
async function pingContent(retry = true): Promise<void> {
  if (!tabId.value) return;
  probing.value = true;
  try {
    const res = (await browser.tabs.sendMessage(tabId.value, { type: 'TV_PING' })) as
      | ProbeResult
      | undefined;
    probe.value = res ?? null;
  } catch {
    probe.value = null;
    // 页面刚打开时脚本可能还没注入完，稍等再试一次
    if (retry) window.setTimeout(() => void pingContent(false), 600);
  } finally {
    probing.value = false;
  }
}

async function reloadTab(): Promise<void> {
  if (!tabId.value) return;
  await browser.tabs.reload(tabId.value);
  window.close();
}

const probeState = computed<'off' | 'loading' | 'missing' | 'noform' | 'ready'>(() => {
  if (!enabled.value || !host.value) return 'off';
  if (probing.value) return 'loading';
  if (!probe.value) return 'missing';
  return probe.value.hasForm ? 'ready' : 'noform';
});

const probeText = computed(() => {
  switch (probeState.value) {
    case 'loading':
      return '正在检测本页…';
    case 'missing':
      return '本页未注入脚本：安装或更新扩展后需要刷新页面';
    case 'noform':
      return '脚本已生效，但没识别到登录框（可能在 iframe 或自定义控件里）';
    case 'ready':
      return '已在本页生效，看右下角浮标即可选账号';
    default:
      return '';
  }
});

async function loadAccounts(): Promise<void> {
  try {
    accounts.value = await call({ type: 'LIST', query: { scope: 'all' } });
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
  if (masterPassword.value.length < 10) {
    error.value = `主密码至少 ${MIN_MASTER_LENGTH} 位`;
    return;
  }
  busy.value = true;
  try {
    status.value = await call({ type: 'INIT', masterPassword: masterPassword.value });
    masterPassword.value = '';
    confirmPassword.value = '';
    await loadAccounts();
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
    masterPassword.value = '';
    confirmPassword.value = '';
    await loadAccounts();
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
    await loadAccounts();
  } catch (e) {
    handleError(e);
  } finally {
    busy.value = false;
  }
}

async function lock(): Promise<void> {
  status.value = await call({ type: 'LOCK' });
  accounts.value = [];
}

async function copyPassword(account: AccountView): Promise<void> {
  try {
    const data = await call({ type: 'REVEAL', id: account.id, purpose: 'copy' });
    await navigator.clipboard.writeText(data.password);
    showToast('密码已复制，30 秒后自动清空');
    const seconds = settings.value?.clipboardClearSeconds ?? 30;
    if (seconds > 0) {
      window.setTimeout(() => {
        void navigator.clipboard.writeText('').catch(() => undefined);
      }, seconds * 1000);
    }
  } catch (e) {
    handleError(e);
  }
}

async function copyLoginName(account: AccountView): Promise<void> {
  await navigator.clipboard.writeText(account.loginName);
  showToast('账号已复制');
}

function openLoginPage(account: AccountView): void {
  if (account.siteUrl) void browser.tabs.create({ url: account.siteUrl });
}

async function enableHere(): Promise<void> {
  if (!host.value) return;
  settings.value = await addEnabledDomain(host.value);
  showToast('已启用本站点，刷新页面后生效');
}

function openOptions(): void {
  void browser.runtime.openOptionsPage();
}

function showToast(text: string): void {
  toast.value = text;
  window.setTimeout(() => {
    toast.value = '';
  }, 2200);
}

function handleError(e: unknown): void {
  if (e instanceof VaultError) {
    error.value = e.message;
    if (e.code === 'BAD_PASSWORD') error.value = '主密码错误';
    if (e.code === 'LOCKED') {
      status.value = status.value ? { ...status.value, unlocked: false } : status.value;
    }
    return;
  }
  error.value = '操作失败，请重试';
}

onMounted(() => {
  void bootstrap();
});
</script>

<template>
  <div class="pop">
    <header class="pop-head">
      <div class="brand">
        <span class="logo">V</span>
        <div class="brand-text">
          <p class="brand-name">账号管家</p>
          <p class="brand-host">{{ host || '当前页面不可用' }}</p>
        </div>
      </div>
      <div class="brand-meta">
        <span>v{{ version }}</span>
        <span>Mark DU</span>
      </div>
      <div class="head-actions">
        <button v-if="unlocked && !status?.noPassword" class="icon-btn" title="锁定" @click="lock">
          锁
        </button>
        <button class="icon-btn" title="管理" @click="openOptions">⚙</button>
      </div>
    </header>

    <p v-if="error" class="banner err">{{ error }}</p>

    <template v-if="!initialized">
      <div class="pane">
        <p class="pane-title">设置主密码</p>
        <p class="hint">主密码只在本机校验，用于加密账号库。忘记后无法找回。</p>
        <input
          v-model="masterPassword"
          class="ipt"
          type="password"
          :placeholder="`主密码（至少 ${MIN_MASTER_LENGTH} 位）`"
        />
        <input v-model="confirmPassword" class="ipt" type="password" placeholder="再输一次" />
        <button class="btn" :disabled="busy" @click="submitInit">
          {{ busy ? '创建中…' : '创建保险库' }}
        </button>
        <button class="text-btn" :disabled="busy" @click="initWithoutPassword">
          不设密码，直接使用
        </button>
      </div>
    </template>

    <template v-else-if="!unlocked">
      <div class="pane">
        <p class="pane-title">保险库已锁定</p>
        <input
          v-model="masterPassword"
          class="ipt"
          type="password"
          placeholder="输入主密码解锁"
          @keyup.enter="submitUnlock"
        />
        <button class="btn" :disabled="busy" @click="submitUnlock">
          {{ busy ? '解锁中…' : '解锁' }}
        </button>
      </div>
    </template>

    <template v-else>
      <div v-if="!enabled && host" class="banner warn">
        当前站点未启用账号管家
        <button class="link" @click="enableHere">立即启用</button>
      </div>

      <div v-if="probeState !== 'off'" class="probe" :class="`probe-${probeState}`">
        <span class="probe-dot" />
        <span class="probe-text">{{ probeText }}</span>
        <button v-if="probeState === 'missing'" class="link" @click="reloadTab">刷新页面</button>
        <button v-else-if="probeState === 'noform'" class="link" @click="pingContent()">重新检测</button>
      </div>

      <div class="search-row">
        <input v-model="keyword" class="ipt" placeholder="搜索 公司 / 姓名 / 备注 / 账号" />
      </div>

      <div class="seg">
        <button :class="{ on: scope === 'site' }" @click="scope = 'site'">本站点</button>
        <button :class="{ on: scope === 'all' }" @click="scope = 'all'">全部</button>
      </div>

      <div class="list">
        <p v-if="!filtered.length" class="hint center">没有匹配的账号</p>
        <div v-for="item in filtered" :key="item.id" class="row">
          <span class="ico" :style="{ background: colorOf(item) }">
            <span class="ico-letter">{{ firstChar(titleOf(item)) }}</span>
            <img v-if="iconOf(item)" class="ico-img" :src="iconOf(item)" alt="" @error="onImgError" />
          </span>
          <div class="row-main">
            <p class="row-title">{{ titleOf(item) }}</p>
            <p class="row-sub">{{ item.orgName }} · {{ item.personName }}</p>
            <p class="row-account">{{ item.loginName }}</p>
          </div>
          <div class="row-side">
            <span class="row-time">{{ relativeTime(item.lastUsedAt) }}</span>
            <div class="row-actions">
              <button class="mini" title="复制密码" @click="copyPassword(item)">密码</button>
              <button class="mini ghost" title="复制账号" @click="copyLoginName(item)">账号</button>
              <button
                v-if="item.siteUrl"
                class="mini ghost"
                title="打开登录页"
                @click="openLoginPage(item)"
              >
                去
              </button>
            </div>
          </div>
        </div>
      </div>
    </template>

    <div v-if="toast" class="toast">{{ toast }}</div>
  </div>
</template>

<style>
html,
body {
  margin: 0;
  padding: 0;
  background: #fff;
}

#app {
  width: 372px;
  min-height: 220px;
  max-height: 560px;
}
</style>

<style scoped>
.pop {
  --text: #1f2430;
  --text-2: #6b7280;
  --line: #e6e8ee;
  --soft: #f6f7f9;
  --primary: #3b6cf6;
  display: flex;
  flex-direction: column;
  max-height: 560px;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei',
    sans-serif;
  font-size: 13px;
  color: var(--text);
  background: #fff;
}

@media (prefers-color-scheme: dark) {
  .pop {
    --text: #e8eaf0;
    --text-2: #9aa1ae;
    --line: #2f333c;
    --soft: #23262e;
    --primary: #6d94ff;
    background: #1c1f26;
  }
}

.pop-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--line);
}

.brand {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1;
  min-width: 0;
}

.brand-text {
  min-width: 0;
}

/* 右侧元信息固定两行：版本 / 作者 */
.brand-meta {
  flex: none;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 1px;
  font-size: 10px;
  line-height: 1.3;
  color: var(--text-2);
  opacity: 0.75;
  white-space: nowrap;
}

.logo {
  width: 26px;
  height: 26px;
  border-radius: 8px;
  display: grid;
  place-items: center;
  font-weight: 700;
  color: #fff;
  background: linear-gradient(135deg, #4f7cff, #2f5ce0);
}

.brand-name {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
}

.brand-host {
  margin: 1px 0 0;
  font-size: 11px;
  color: var(--text-2);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.head-actions {
  display: flex;
  gap: 4px;
  flex: none;
}

.icon-btn {
  width: 26px;
  height: 26px;
  border: 1px solid var(--line);
  border-radius: 7px;
  background: var(--soft);
  color: var(--text-2);
  cursor: pointer;
  font-size: 11px;
}

.pane {
  padding: 16px 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.pane-title {
  margin: 0 0 2px;
  font-size: 14px;
  font-weight: 600;
}

.hint {
  margin: 0;
  font-size: 11.5px;
  color: var(--text-2);
  line-height: 1.5;
}

.center {
  text-align: center;
  padding: 24px 0;
}

.ipt {
  height: 32px;
  padding: 0 10px;
  font: inherit;
  color: var(--text);
  background: var(--soft);
  border: 1px solid var(--line);
  border-radius: 8px;
  outline: none;
}

.ipt:focus {
  border-color: var(--primary);
  background: transparent;
}

.btn {
  height: 32px;
  border: none;
  border-radius: 8px;
  color: #fff;
  background: var(--primary);
  font: inherit;
  cursor: pointer;
}

.btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.text-btn {
  height: 26px;
  border: none;
  background: none;
  color: var(--text-2);
  font-size: 11.5px;
  text-decoration: underline;
  cursor: pointer;
}

.text-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.probe {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 8px 12px 0;
  padding: 6px 9px;
  border-radius: 8px;
  font-size: 11px;
  line-height: 1.45;
  background: var(--soft);
  color: var(--text-2);
}

.probe-dot {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}

.probe-text {
  flex: 1;
}

.probe-ready {
  color: #16a34a;
  background: color-mix(in srgb, #16a34a 12%, transparent);
}

.probe-missing {
  color: #b45309;
  background: color-mix(in srgb, #f59e0b 16%, transparent);
}

.probe-noform {
  color: #b45309;
  background: color-mix(in srgb, #f59e0b 12%, transparent);
}

.search-row {
  padding: 8px 12px 4px;
}

.search-row .ipt {
  width: 100%;
  box-sizing: border-box;
}

.seg {
  display: flex;
  gap: 4px;
  padding: 0 12px 6px;
}

.seg button {
  flex: 1;
  height: 26px;
  border: 1px solid var(--line);
  border-radius: 7px;
  background: var(--soft);
  color: var(--text-2);
  font-size: 12px;
  cursor: pointer;
}

.seg button.on {
  color: var(--primary);
  border-color: var(--primary);
  background: transparent;
  font-weight: 600;
}

.list {
  flex: 1;
  overflow-y: auto;
  padding: 0 8px 8px;
}

.row {
  display: flex;
  gap: 8px;
  padding: 8px;
  border-radius: 9px;
}

.row:hover {
  background: var(--soft);
}

.ico {
  position: relative;
  flex: none;
  width: 22px;
  height: 22px;
  margin-top: 2px;
  border-radius: 6px;
  overflow: hidden;
  display: grid;
  place-items: center;
}

.ico-letter {
  font-size: 11px;
  font-weight: 700;
  color: #fff;
}

.ico-img {
  position: absolute;
  inset: 0;
  width: 22px;
  height: 22px;
  object-fit: cover;
}

.row-main {
  flex: 1;
  min-width: 0;
}

.row-title {
  margin: 0;
  font-size: 12.5px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.row-sub {
  margin: 1px 0 0;
  font-size: 11px;
  color: var(--text-2);
}

.row-account {
  margin: 1px 0 0;
  font-size: 11px;
  color: var(--text-2);
  font-family: ui-monospace, Menlo, Consolas, monospace;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.row-side {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  justify-content: space-between;
  gap: 4px;
}

.row-time {
  font-size: 10.5px;
  color: var(--text-2);
}

.row-actions {
  display: flex;
  gap: 4px;
}

.mini {
  height: 22px;
  padding: 0 8px;
  border-radius: 6px;
  border: 1px solid var(--primary);
  background: var(--primary);
  color: #fff;
  font-size: 11px;
  cursor: pointer;
}

.mini.ghost {
  background: transparent;
  color: var(--text-2);
  border-color: var(--line);
}

.banner {
  margin: 8px 12px 0;
  padding: 7px 10px;
  border-radius: 8px;
  font-size: 11.5px;
  display: flex;
  align-items: center;
  gap: 6px;
}

.banner.err {
  color: #b42318;
  background: #fef3f2;
}

.banner.warn {
  color: #b45309;
  background: #fff7e6;
}

.link {
  margin-left: auto;
  padding: 0;
  border: none;
  background: none;
  color: var(--primary);
  font-size: 11.5px;
  cursor: pointer;
  text-decoration: underline;
}

.toast {
  position: fixed;
  left: 12px;
  right: 12px;
  bottom: 10px;
  padding: 8px 10px;
  border-radius: 8px;
  background: rgba(17, 24, 39, 0.92);
  color: #fff;
  font-size: 11.5px;
  text-align: center;
}
</style>
