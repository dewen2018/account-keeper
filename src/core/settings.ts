import { browser } from 'wxt/browser';
import { DEFAULT_SETTINGS, STORAGE_KEYS } from './constants';
import type { Settings } from './types';

export function normalizeDomains(domains: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of domains ?? []) {
    const item = String(raw)
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/\/.*$/, '');
    if (!item || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

export async function getSettings(): Promise<Settings> {
  const res = await browser.storage.local.get(STORAGE_KEYS.settings);
  const stored = (res[STORAGE_KEYS.settings] as Partial<Settings>) ?? {};
  return {
    ...DEFAULT_SETTINGS,
    ...stored,
    enabledDomains: normalizeDomains(stored.enabledDomains ?? DEFAULT_SETTINGS.enabledDomains),
  };
}

export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const next = { ...(await getSettings()), ...patch };
  next.enabledDomains = normalizeDomains(next.enabledDomains);
  await browser.storage.local.set({ [STORAGE_KEYS.settings]: next });
  return next;
}

export async function addEnabledDomain(host: string): Promise<Settings> {
  const current = await getSettings();
  return saveSettings({ enabledDomains: [...current.enabledDomains, host] });
}

export async function removeEnabledDomain(host: string): Promise<Settings> {
  const current = await getSettings();
  return saveSettings({ enabledDomains: current.enabledDomains.filter((d) => d !== host) });
}
