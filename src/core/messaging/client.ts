import { browser } from 'wxt/browser';
import type { ErrorCode, Result } from '../types';
import type { Request, RequestOf, ResponseMap } from './protocol';

export class VaultError extends Error {
  code: ErrorCode;

  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = 'VaultError';
    this.code = code;
  }
}

/**
 * 类型安全的 background 调用。
 * 约定：异常只在「通信层」抛出，业务错误统一走 Result，前端靠 code 分支。
 */
export async function call<T extends Request['type']>(
  req: RequestOf<T>,
): Promise<ResponseMap[T]> {
  let raw: unknown;
  try {
    raw = await browser.runtime.sendMessage(req as Request);
  } catch (error) {
    throw new VaultError('INTERNAL', (error as Error)?.message || '与后台通信失败');
  }
  const res = raw as Result<ResponseMap[T]> | undefined;
  if (!res) throw new VaultError('INTERNAL', '后台无响应');
  if (!res.ok) throw new VaultError(res.code, res.message);
  return res.data;
}

export async function safeCall<T extends Request['type']>(
  req: RequestOf<T>,
): Promise<{ data?: ResponseMap[T]; error?: VaultError }> {
  try {
    return { data: await call(req) };
  } catch (error) {
    if (error instanceof VaultError) return { error };
    return { error: new VaultError('INTERNAL', (error as Error)?.message ?? '未知错误') };
  }
}
