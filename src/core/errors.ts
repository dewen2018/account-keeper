import type { ErrorCode } from './types';

/** 业务异常：只用 code 驱动 UI，文案仅作兜底 */
export class VaultError extends Error {
  code: ErrorCode;

  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = 'VaultError';
    this.code = code;
  }
}
