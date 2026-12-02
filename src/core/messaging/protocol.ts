import type {
  AccountDraft,
  AccountView,
  AuditEntry,
  PendingCapture,
  Settings,
  SiteMeta,
  VaultStatus,
} from '../types';

/**
 * background <-> UI 的唯一通信协议。
 * 所有消息都必须是 { type, ...payload } 的纯对象，方便校验与后续加签。
 */

export interface ListQuery {
  scope?: 'site' | 'all';
  siteKey?: string;
  keyword?: string;
}

export interface RevealResult {
  id: string;
  loginName: string;
  password: string;
  orgName: string;
  siteUrl: string;
}

export interface UpsertResult {
  id: string;
  created: boolean;
}

export type Request =
  | { type: 'STATUS' }
  | { type: 'INIT'; masterPassword: string }
  | { type: 'UNLOCK'; masterPassword: string }
  | { type: 'LOCK' }
  | { type: 'LIST'; query?: ListQuery }
  | { type: 'UPSERT'; draft: AccountDraft; conflict?: 'update' | 'new' }
  | { type: 'PATCH'; id: string; patch: Partial<AccountDraft> }
  | { type: 'DELETE'; id: string }
  // purpose: fill = 填充到页面；copy = 复制；view = 管理页编辑时带出已有密码
  | { type: 'REVEAL'; id: string; purpose: 'copy' | 'fill' | 'view' }
  | { type: 'REFRESH_META'; id: string; meta: SiteMeta }
  | { type: 'AUDIT_LIST' }
  | { type: 'SETTINGS_GET' }
  | { type: 'SETTINGS_SET'; patch: Partial<Settings> }
  | { type: 'EXPORT'; passphrase: string }
  | { type: 'IMPORT'; payload: string; passphrase: string }
  // 浏览器（Chrome/Edge）导出的密码 CSV：note 列写入备注
  | { type: 'IMPORT_CSV'; payload: string }
  | { type: 'CHANGE_PASSWORD'; currentPassword: string; newPassword: string }
  // 页面跳转会把捕获条一起冲掉：先暂存到内存态，回到同站点再取出来补录
  | { type: 'CAPTURE_PUT'; capture: PendingCapture }
  | { type: 'CAPTURE_TAKE'; siteKey: string }
  | { type: 'CAPTURE_CLEAR' };

const REQUEST_TYPES = new Set<Request['type']>([
  'STATUS',
  'INIT',
  'UNLOCK',
  'LOCK',
  'LIST',
  'UPSERT',
  'PATCH',
  'DELETE',
  'REVEAL',
  'REFRESH_META',
  'AUDIT_LIST',
  'SETTINGS_GET',
  'SETTINGS_SET',
  'EXPORT',
  'IMPORT',
  'IMPORT_CSV',
  'CHANGE_PASSWORD',
  'CAPTURE_PUT',
  'CAPTURE_TAKE',
  'CAPTURE_CLEAR',
]);

export function isRequest(value: unknown): value is Request {
  if (!value || typeof value !== 'object') return false;
  const type = (value as { type?: unknown }).type;
  return typeof type === 'string' && REQUEST_TYPES.has(type as Request['type']);
}

/** 每个请求的返回类型（编译期提示，运行时靠 Result 包一层） */
export interface ResponseMap {
  STATUS: VaultStatus;
  INIT: VaultStatus;
  UNLOCK: VaultStatus;
  LOCK: VaultStatus;
  LIST: AccountView[];
  UPSERT: UpsertResult;
  PATCH: AccountView;
  DELETE: { id: string };
  REVEAL: RevealResult;
  REFRESH_META: { id: string };
  AUDIT_LIST: AuditEntry[];
  SETTINGS_GET: Settings;
  SETTINGS_SET: Settings;
  EXPORT: { filename: string; content: string };
  IMPORT: { imported: number; updated: number; total: number };
  IMPORT_CSV: { imported: number; updated: number; skipped: number; total: number };
  CHANGE_PASSWORD: { changed: boolean };
  CAPTURE_PUT: { saved: boolean };
  CAPTURE_TAKE: PendingCapture | null;
  CAPTURE_CLEAR: { cleared: boolean };
}

export type RequestOf<T extends Request['type']> = Extract<Request, { type: T }>;
