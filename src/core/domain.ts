import { getDomain } from 'tldts';
import type { Account, SiteMeta } from './types';

/** ---- 站点主键 ---- */

export function computeSiteKey(url: string): string {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase().replace(/\.$/, '');
    if (!host) return '';
    const isIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':');
    if (isIp || host === 'localhost') return u.port ? `${host}:${u.port}` : host;
    return getDomain(host) ?? host;
  } catch {
    return '';
  }
}

export function isHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

const SENSITIVE_PARAM = /^(access_token|id_token|token|code|auth|session|sid|ticket|password)$/i;

/** 去掉地址里的凭据类参数，避免把 SSO token 存进库 */
export function sanitizeUrl(raw: string): string {
  try {
    const u = new URL(raw);
    if (!/^https?:$/i.test(u.protocol)) return '';
    const drop: string[] = [];
    u.searchParams.forEach((_v, k) => {
      if (SENSITIVE_PARAM.test(k)) drop.push(k);
    });
    drop.forEach((k) => u.searchParams.delete(k));
    if (u.hash && /(access_token|id_token|code=|token=)/i.test(u.hash)) u.hash = '';
    const out = u.toString();
    return out.length > 2048 ? out.slice(0, 2048) : out;
  } catch {
    return '';
  }
}

/** ---- 标题清洗 ---- */

const TITLE_NOISE = /(请?登录|登陆|log\s?in|sign\s?in|欢迎使用|欢迎)/gi;
const EDGE_JUNK = /^[\s\-_|·—–:：,，.。]+|[\s\-_|·—–:：,，.。]+$/g;

export function cleanTitle(raw: string, siteKey = ''): string {
  const text = (raw || '')
    .replace(/\s+/g, ' ')
    .replace(TITLE_NOISE, '')
    .replace(EDGE_JUNK, '')
    .trim();
  if (text.length >= 2) return text.slice(0, 60);
  return siteKey;
}

/** ---- 图标 ---- */

export function faviconUrlFor(siteUrl: string, size = 32): string {
  if (!siteUrl) return '';
  try {
    const runtime = (globalThis as any).chrome?.runtime ?? (globalThis as any).browser?.runtime;
    if (!runtime?.getURL) return '';
    return runtime.getURL(`_favicon/?pageUrl=${encodeURIComponent(siteUrl)}&size=${size}`);
  } catch {
    return '';
  }
}

/** ---- 展示取值链 ---- */

export interface DisplayInfo {
  title: string;
  icon: string;
}

export function resolveDisplay(
  account: Pick<Account, 'titleOverride' | 'pageTitle' | 'siteKey' | 'siteUrl'>,
  size = 32,
): DisplayInfo {
  return {
    title: account.titleOverride || account.pageTitle || account.siteKey,
    icon: faviconUrlFor(account.siteUrl, size),
  };
}

/** ---- 域名白名单 ---- */

function normalizePattern(pattern: string): string {
  return pattern
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '');
}

export function matchHostPattern(hostWithPort: string, pattern: string): boolean {
  const host = hostWithPort.toLowerCase();
  const p = normalizePattern(pattern);
  if (!p) return false;
  const hostNoPort = host.replace(/:\d+$/, '');
  const pNoPort = p.replace(/:\d+$/, '');
  const exact = p.includes(':') ? host === p : hostNoPort === pNoPort;
  if (exact) return true;
  if (p.startsWith('*.')) {
    const base = p.slice(2);
    return hostNoPort === base || hostNoPort.endsWith(`.${base}`);
  }
  return hostNoPort.endsWith(`.${pNoPort}`);
}

export function isHostEnabled(host: string, patterns: string[]): boolean {
  if (!patterns?.length) return false;
  return patterns.some((p) => matchHostPattern(host, p));
}

/** 账号与当前站点是否同一站点（siteKey 已按 eTLD+1 归一） */
export function matchesSite(account: Pick<Account, 'siteKey'>, siteKey: string): boolean {
  return !!siteKey && account.siteKey === siteKey;
}

/** ---- 采集 ---- */

export function collectSiteMeta(): SiteMeta {
  const siteUrl = sanitizeUrl(location.href);
  const siteKey = computeSiteKey(location.href);
  const link = document.querySelector<HTMLLinkElement>(
    'link[rel~="icon" i], link[rel="shortcut icon" i], link[rel="apple-touch-icon" i]',
  );
  let faviconUrl = '';
  if (link?.href) {
    faviconUrl = isHttpUrl(link.href) ? link.href.slice(0, 2048) : '';
  }
  if (!faviconUrl) {
    try {
      faviconUrl = new URL('/favicon.ico', location.origin).toString();
    } catch {
      faviconUrl = '';
    }
  }
  return {
    siteUrl,
    pageTitle: cleanTitle(document.title, siteKey),
    faviconUrl,
  };
}
