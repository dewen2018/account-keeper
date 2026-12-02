import type { Settings } from './types';

export const STORAGE_KEYS = {
  vault: 'tv.vault',
  settings: 'tv.settings',
  audit: 'tv.audit',
  session: 'tv.session',
} as const;

/** 与规划一致：PBKDF2-SHA256 60 万次 */
export const KDF_ITERATIONS = 600_000;

/** 主密码最短长度：本地库，允许比 10 位宽松，但至少 6 位 */
export const MIN_MASTER_LENGTH = 6;

/** 审计日志本地保留条数 */
export const AUDIT_LIMIT = 500;

export const ALARM_IDLE = 'tv:idle-check';

export const DEFAULT_SETTINGS: Settings = {
  idleMinutes: 15,
  autoSubmit: false,
  // 空 = 不启用。首次安装引导用户填自己的 SaaS 域名，避免误抓个人站点密码
  enabledDomains: [],
  clipboardClearSeconds: 30,
  showAllByDefault: false,
};
