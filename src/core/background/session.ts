import { browser } from 'wxt/browser';
import { STORAGE_KEYS } from '../constants';

/**
 * 解锁态：
 *  - 派生密钥的原始字节存 chrome.storage.session（内存态，浏览器退出即清空）
 *  - content script 读不到（setAccessLevel TRUSTED_CONTEXTS）
 *  - service worker 被挂起再唤醒时可从这里恢复，不必重新输主密码
 */

export interface SessionState {
  rawKeyB64: string;
  unlockedAt: number;
  lastActivityAt: number;
}

let memory: SessionState | null = null;
let loaded = false;

function sessionArea(): any | null {
  const area = (browser.storage as any)?.session;
  return area && typeof area.get === 'function' ? area : null;
}

export async function initSessionScope(): Promise<void> {
  const area = sessionArea();
  try {
    await area?.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' });
  } catch {
    // 老版本浏览器不支持，忽略：此时 session 默认也只对扩展上下文开放
  }
}

export async function loadSession(): Promise<SessionState | null> {
  if (loaded) return memory;
  loaded = true;
  const area = sessionArea();
  if (!area) return null;
  try {
    const res = await area.get(STORAGE_KEYS.session);
    memory = (res?.[STORAGE_KEYS.session] as SessionState | undefined) ?? null;
  } catch {
    memory = null;
  }
  return memory;
}

export async function saveSession(state: SessionState): Promise<void> {
  memory = state;
  loaded = true;
  const area = sessionArea();
  if (area) await area.set({ [STORAGE_KEYS.session]: state });
}

export async function clearSession(): Promise<void> {
  memory = null;
  loaded = true;
  const area = sessionArea();
  if (area) await area.remove(STORAGE_KEYS.session);
}

/** 刷新活跃时间（填充 / 列表 / 编辑都算活跃） */
export async function touchSession(): Promise<void> {
  const state = await loadSession();
  if (!state) return;
  state.lastActivityAt = Date.now();
  memory = state;
  const area = sessionArea();
  if (area) await area.set({ [STORAGE_KEYS.session]: state });
}

export async function sessionAgeMs(): Promise<number | null> {
  const state = await loadSession();
  return state ? Date.now() - state.lastActivityAt : null;
}
