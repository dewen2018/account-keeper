/**
 * 领域模型。与 runtime 无关，可被 background / content / popup / options 共用。
 */

/** 站点元信息：捕获时从页面采集，用于列表展示 */
export interface SiteMeta {
  /** 页面地址（已剔除 token 类 query/hash） */
  siteUrl: string;
  /** document.title（已清洗） */
  pageTitle: string;
  /** 图标来源地址，仅兜底；渲染优走 Chrome 缓存 */
  faviconUrl: string;
}

export interface Account {
  id: string;
  /** 站点主键：eTLD+1，或 IP[:port] */
  siteKey: string;
  /** 捕获时的精确 origin */
  origin: string;
  siteUrl: string;
  pageTitle: string;
  /** 用户自定义系统名，非空时优先展示 */
  titleOverride: string;
  faviconUrl: string;
  metaUpdatedAt: number;
  /** 公司 / 组织（必填） */
  orgName: string;
  /** 姓名（必填） */
  personName: string;
  remark: string;
  loginName: string;
  /** 明文，仅在 background 解密后的内存中出现 */
  password: string;
  tags: string[];
  favorite: boolean;
  createdAt: number;
  updatedAt: number;
  passwordUpdatedAt: number;
  lastUsedAt: number | null;
  useCount: number;
}

/** 新增/编辑时提交的字段集合 */
export type AccountDraft = Pick<
  Account,
  | 'siteKey'
  | 'origin'
  | 'siteUrl'
  | 'pageTitle'
  | 'titleOverride'
  | 'faviconUrl'
  | 'orgName'
  | 'personName'
  | 'remark'
  | 'loginName'
  | 'password'
  | 'tags'
  | 'favorite'
>;

/** 列表返回给 UI 的视图，永不含密码 */
export type AccountView = Omit<Account, 'password'> & { hasPassword: boolean };

/** 待确认的捕获：只存内存态（storage.session），用于页面跳转后回到页面再补录 */
export interface PendingCapture {
  siteKey: string;
  loginName: string;
  password: string;
  meta: SiteMeta;
  at: number;
}

export interface VaultData {
  version: 1;
  accounts: Account[];
}

export interface VaultRecord {
  version: 1;
  kdf: {
    algo: 'PBKDF2-SHA256';
    iterations: number;
    /** base64，16 字节 */
    salt: string;
  };
  /** base64，12 字节 */
  iv: string;
  /** base64 */
  ciphertext: string;
  updatedAt: number;
  /**
   * 无密码模式标记。
   * 只影响「是否自动解锁 / 是否自动锁定」，不是安全边界：
   * 去掉该标记也无法用空密码解出有密码的库（密钥仍由 PBKDF2 派生）。
   */
  noPassword?: boolean;
}

export interface Settings {
  /** 无操作自动锁定分钟数，0 = 不自动锁定 */
  idleMinutes: number;
  /** 填充后自动提交 */
  autoSubmit: boolean;
  /** 允许注入 / 捕获的域名，空数组 = 全部禁用 */
  enabledDomains: string[];
  /** 复制密码后自动清空剪贴板的秒数，0 = 不清空 */
  clipboardClearSeconds: number;
  /** 首次打开面板是否显示所有站点的账号 */
  showAllByDefault: boolean;
}

export type AuditAction =
  | 'init'
  | 'unlock'
  | 'lock'
  | 'change-password'
  | 'create'
  | 'update'
  | 'delete'
  | 'copy'
  | 'fill'
  | 'view'
  | 'import'
  | 'export';

/**
 * 审计只落「元数据」：动作 + 时间 + 账号 UUID + 站点域名。
 * 公司名、账号名可能含客户信息，一律不落明文，展示时用 accountId 回查账号库。
 */
export interface AuditEntry {
  id: string;
  ts: number;
  action: AuditAction;
  accountId?: string;
  siteKey?: string;
  tabId?: number;
}

export interface VaultStatus {
  initialized: boolean;
  unlocked: boolean;
  accountCount: number;
  /** 无密码模式：打开即用，不弹锁 */
  noPassword: boolean;
}

/** 统一的错误码，前端据此决定 UI（而不是猜文案） */
export type ErrorCode =
  | 'LOCKED'
  | 'BAD_PASSWORD'
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'EXISTS'
  | 'NOT_INITIALIZED'
  | 'INVALID'
  | 'INTERNAL';

export type Result<T> =
  | { ok: true; data: T }
  | { ok: false; code: ErrorCode; message: string };
