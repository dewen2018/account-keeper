import { browser, type Browser } from 'wxt/browser';
import { computeSiteKey } from '../domain';
import { VaultError } from '../errors';
import { isRequest, type Request } from '../messaging/protocol';
import { getSettings, saveSettings } from '../settings';
import type { ErrorCode, Result } from '../types';
import { clearCapture, putCapture, takeCapture } from './pending';
import * as vault from './vault';

function fail(code: ErrorCode, message: string): Result<never> {
  return { ok: false, code, message };
}

function toErrorResult(error: unknown): Result<never> {
  if (error instanceof VaultError) return fail(error.code, error.message);
  console.error('[account-keeper] 未预期错误', error);
  return fail('INTERNAL', (error as Error)?.message ?? '内部错误');
}

async function handle(req: Request, sender: Browser.runtime.MessageSender): Promise<unknown> {
  switch (req.type) {
    case 'STATUS':
      return vault.status();
    case 'INIT':
      return vault.init(req.masterPassword);
    case 'UNLOCK':
      return vault.unlock(req.masterPassword);
    case 'LOCK':
      // 锁库时把未确认的捕获一起丢掉，明文不留在内存里
      await clearCapture();
      return vault.lock();
    case 'LIST':
      return vault.list(req.query ?? {});
    case 'UPSERT':
      return vault.upsert(req.draft, req.conflict ?? 'update');
    case 'PATCH':
      return vault.patch(req.id, req.patch);
    case 'DELETE':
      return vault.remove(req.id);
    case 'REVEAL': {
      // 硬性校验：来自网页的请求必须与账号同站点，避免 A 站脚本读走 B 站密码。
      // 扩展自己的页面（popup / options）不是真实站点，跳过校验。
      const tabUrl = sender.tab?.url;
      const fromOwnPage = !tabUrl || /^(chrome|moz|safari-web)-extension:\/\//.test(tabUrl);
      if (!fromOwnPage) {
        const target = computeSiteKey(tabUrl as string);
        const owner = await vault.siteKeyOf(req.id);
        if (!target || target !== owner) {
          throw new VaultError('FORBIDDEN', '该账号不属于当前站点');
        }
      }
      return vault.reveal(req.id, req.purpose, sender.tab?.id);
    }
    case 'REFRESH_META':
      return vault.refreshMeta(req.id, req.meta);
    case 'AUDIT_LIST':
      return vault.auditList();
    case 'SETTINGS_GET':
      return getSettings();
    case 'SETTINGS_SET':
      return saveSettings(req.patch);
    case 'EXPORT':
      return vault.exportVault(req.passphrase);
    case 'IMPORT':
      return vault.importVault(req.payload, req.passphrase);
    case 'IMPORT_CSV':
      return vault.importCsv(req.payload);
    case 'CHANGE_PASSWORD':
      return vault.changeMasterPassword(req.currentPassword, req.newPassword);
    case 'CAPTURE_PUT':
      return putCapture(req.capture);
    case 'CAPTURE_TAKE':
      return takeCapture(req.siteKey);
    case 'CAPTURE_CLEAR':
      return clearCapture();
    default:
      throw new VaultError('INVALID', '未知请求');
  }
}

export function registerMessageRouter(): void {
  // 用 sendResponse + return true，而不是 return Promise：
  // 老版本 Chrome 的 onMessage 不认 Promise 返回值，会直接丢消息。
  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!isRequest(message)) return false;
    // 只接受本扩展自己的页面 / 内容脚本
    if (sender.id !== browser.runtime.id) {
      sendResponse(fail('FORBIDDEN', '非法来源'));
      return false;
    }
    handle(message, sender)
      .then((data): Result<unknown> => ({ ok: true, data }), toErrorResult)
      .then((result) => sendResponse(result))
      .catch((error) => sendResponse(toErrorResult(error)));
    return true;
  });
}
