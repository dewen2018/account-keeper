import { browser } from 'wxt/browser';
import type { PendingCapture } from '../types';

/**
 * 捕获暂存：SPA 登录成功后整页重载/跳转，捕获条会被一起销毁。
 * 先把账号密码放这里（storage.session，内存态，浏览器关闭即消失），
 * 回到同站点的任意页面时取出来补录。
 */

const KEY = 'tv.pending';
const TTL_MS = 5 * 60_000;

let cache: PendingCapture | null = null;
let loaded = false;

function sessionArea(): any | null {
  const area = (browser.storage as any)?.session;
  return area && typeof area.get === 'function' ? area : null;
}

async function ensureLoaded(): Promise<void> {
  if (loaded) return;
  loaded = true;
  const area = sessionArea();
  if (!area) return;
  try {
    const res = await area.get(KEY);
    cache = (res?.[KEY] as PendingCapture | undefined) ?? null;
  } catch {
    cache = null;
  }
}

export async function putCapture(capture: PendingCapture): Promise<{ saved: boolean }> {
  cache = capture;
  loaded = true;
  const area = sessionArea();
  if (area) await area.set({ [KEY]: capture });
  return { saved: true };
}

export async function takeCapture(siteKey: string): Promise<PendingCapture | null> {
  await ensureLoaded();
  if (!cache) return null;
  const expired = Date.now() - cache.at > TTL_MS;
  if (expired) {
    await clearCapture();
    return null;
  }
  if (siteKey && cache.siteKey !== siteKey) return null;
  const result = cache;
  await clearCapture();
  return result;
}

export async function clearCapture(): Promise<{ cleared: boolean }> {
  const had = !!cache;
  cache = null;
  loaded = true;
  const area = sessionArea();
  if (area) await area.remove(KEY);
  return { cleared: had };
}
