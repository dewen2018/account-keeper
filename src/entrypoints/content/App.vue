<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { resolveDisplay } from '../../core/domain';
import type { AccountView } from '../../core/types';
import { colorIndex, firstChar, relativeTime, truncate } from '../../core/utils';
import {
  cancelCapture,
  closePanel,
  fillAccount,
  openPanel,
  persistAutoSubmit,
  saveCapture,
  toggleScope,
} from './actions';
import { ui } from './state';

const masked = ref(true);
const asNew = ref(false);
const orgName = ref('');
const personName = ref('');
const remark = ref('');

watch(
  () => ui.captureOpen,
  (open) => {
    if (!open) return;
    masked.value = true;
    asNew.value = false;
    orgName.value = '';
    personName.value = '';
    remark.value = '';
  },
);

const filtered = computed(() => {
  const keyword = ui.keyword.trim().toLowerCase();
  if (!keyword) return ui.accounts;
  return ui.accounts.filter((a) =>
    [a.orgName, a.personName, a.remark, a.loginName, a.titleOverride, a.pageTitle]
      .join(' ')
      .toLowerCase()
      .includes(keyword),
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

const canSave = computed(
  () => !!orgName.value.trim() && !!personName.value.trim() && !ui.saving,
);

const conflict = computed<'update' | 'new'>(() =>
  ui.capture?.duplicateId && !asNew.value ? 'update' : 'new',
);

function titleOf(account: AccountView): string {
  return truncate(resolveDisplay(account).title, 26);
}

function iconOf(account: AccountView): string {
  return resolveDisplay(account).icon;
}

function colorOf(account: AccountView): string {
  return `hsl(${(colorIndex(account.siteKey) * 47) % 360} 58% 50%)`;
}

function letterOf(account: AccountView): string {
  return firstChar(resolveDisplay(account).title);
}

function onImgError(event: Event): void {
  (event.target as HTMLImageElement).style.display = 'none';
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function onSave(): void {
  void saveCapture({
    orgName: orgName.value,
    personName: personName.value,
    remark: remark.value,
    conflict: conflict.value,
  });
}

function onAutoSubmit(event: Event): void {
  void persistAutoSubmit((event.target as HTMLInputElement).checked);
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    if (ui.panelOpen) closePanel();
    return;
  }
  if (!ui.panelOpen || !ui.unlocked) return;
  const list = filtered.value;
  if (!list.length) return;

  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    const index = list.findIndex((a) => a.id === ui.activeId);
    const next =
      event.key === 'ArrowDown'
        ? Math.min(index + 1, list.length - 1)
        : Math.max(index - 1, 0);
    ui.activeId = list[next < 0 ? 0 : next]!.id;
  } else if (event.key === 'Enter') {
    const target = list.find((a) => a.id === ui.activeId) ?? list[0];
    if (target) {
      event.preventDefault();
      void fillAccount(target);
    }
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown, true));
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown, true));
</script>

<template>
  <div class="tv-root">
    <button
      v-if="ui.hasForm && !ui.panelOpen && !ui.captureOpen"
      class="tv-fab"
      title="账号管家：选择客户账号"
      @click="openPanel"
    >
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
        <path
          fill="currentColor"
          d="M12.65 10A5.99 5.99 0 1 0 7 16c.9 0 1.75-.2 2.5-.55V18l2 2 2-2h2v-2h1.5l1.5-1.5V12h-1.05a6.02 6.02 0 0 0-2.8-2ZM6.5 14a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Z"
        />
      </svg>
    </button>

    <section v-if="ui.panelOpen" class="tv-panel">
      <header class="tv-head">
        <input v-model="ui.keyword" class="tv-search" placeholder="搜索 公司 / 姓名 / 备注 / 账号" />
        <button class="tv-x" title="关闭" @click="closePanel">×</button>
      </header>

      <div v-if="!ui.unlocked" class="tv-empty">
        <p class="tv-empty-title">{{ ui.initialized ? '保险库已锁定' : '还没创建保险库' }}</p>
        <p class="tv-sub">
          {{
            ui.initialized
              ? '点击浏览器工具栏的插件图标解锁后，即可选择账号'
              : '点击浏览器工具栏的插件图标，设置主密码后开始使用'
          }}
        </p>
      </div>

      <div v-else-if="!filtered.length" class="tv-empty">
        <p class="tv-empty-title">没有匹配的账号</p>
        <p class="tv-sub">当前只显示本站点的账号</p>
        <button class="tv-link" @click="toggleScope">
          {{ ui.scope === 'site' ? '显示全部站点的账号' : '只看当前站点' }}
        </button>
      </div>

      <div v-else class="tv-list">
        <template v-for="group in groups" :key="group.name">
          <div class="tv-group">{{ group.name }}</div>
          <button
            v-for="item in group.items"
            :key="item.id"
            class="tv-item"
            :class="{ 'tv-item-active': item.id === ui.activeId }"
            @mouseenter="ui.activeId = item.id"
            @click="fillAccount(item)"
          >
            <span class="tv-ico" :style="{ background: colorOf(item) }">
              <span class="tv-ico-letter">{{ letterOf(item) }}</span>
              <img
                v-if="iconOf(item)"
                class="tv-ico-img"
                :src="iconOf(item)"
                alt=""
                @error="onImgError"
              />
            </span>
            <span class="tv-main">
              <span class="tv-title">{{ titleOf(item) }}</span>
              <span class="tv-sub">{{ item.personName }} · {{ item.loginName }}</span>
            </span>
            <span class="tv-time">{{ relativeTime(item.lastUsedAt) }}</span>
          </button>
        </template>
      </div>

      <footer class="tv-foot">
        <label class="tv-check">
          <input type="checkbox" :checked="ui.autoSubmit" @change="onAutoSubmit" />
          填充后自动提交
        </label>
        <button class="tv-link" @click="toggleScope">
          {{ ui.scope === 'site' ? '显示全部站点' : '只看当前站点' }}
        </button>
      </footer>
    </section>

    <section v-if="ui.captureOpen && ui.capture" class="tv-capture">
      <header class="tv-cap-head">
        <span class="tv-dot" />
        <span class="tv-cap-title">已捕获登录信息</span>
        <span class="tv-cap-site">{{ hostOf(ui.capture.meta.siteUrl) }}</span>
      </header>

      <div class="tv-cap-row">
        <span class="tv-label">网址</span>
        <span class="tv-value tv-ellipsis" :title="ui.capture.meta.siteUrl">
          {{ ui.capture.meta.siteUrl }}
        </span>
      </div>
      <div class="tv-cap-row">
        <span class="tv-label">系统</span>
        <span class="tv-value tv-ellipsis">{{ ui.capture.meta.pageTitle }}</span>
      </div>
      <div class="tv-cap-row">
        <span class="tv-label">账号</span>
        <span class="tv-value tv-mono">{{ ui.capture.loginName }}</span>
      </div>
      <div class="tv-cap-row">
        <span class="tv-label">密码</span>
        <span class="tv-value tv-mono">{{ masked ? '••••••••' : ui.capture.password }}</span>
        <button class="tv-link" @click="masked = !masked">{{ masked ? '显示' : '隐藏' }}</button>
      </div>

      <div class="tv-field">
        <label>公司 <b>*</b></label>
        <input v-model="orgName" list="tv-orgs" placeholder="客户公司 / 组织" />
      </div>
      <div class="tv-field">
        <label>姓名 <b>*</b></label>
        <input v-model="personName" list="tv-people" placeholder="账号使用人" />
      </div>
      <div class="tv-field">
        <label>备注</label>
        <input v-model="remark" placeholder="如：主账号，有全量权限" />
      </div>

      <datalist id="tv-orgs">
        <option v-for="item in ui.orgOptions" :key="item" :value="item" />
      </datalist>
      <datalist id="tv-people">
        <option v-for="item in ui.personOptions" :key="item" :value="item" />
      </datalist>

      <p v-if="!ui.unlocked" class="tv-warn">
        保险库已锁定：点工具栏图标解锁后再保存，本次登录会等你操作
      </p>
      <label v-else-if="ui.capture.duplicateId" class="tv-check tv-warn-check">
        <input v-model="asNew" type="checkbox" />
        该账号已存在，勾选则另存为新账号
      </label>

      <footer class="tv-cap-foot">
        <button class="tv-btn tv-ghost" @click="cancelCapture">忽略并继续</button>
        <button class="tv-btn" :disabled="!canSave" @click="onSave">
          {{ ui.saving ? '保存中…' : '保存并继续' }}
        </button>
      </footer>
    </section>

    <div v-if="ui.toast" class="tv-toast">{{ ui.toast }}</div>
  </div>
</template>
