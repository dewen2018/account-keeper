import { fromB64, toB64 } from './utils';

/**
 * 加密方案（与 docs/PLAN.md 一致）：
 *   主密码 --PBKDF2-SHA256/iterations--> 256bit 原始密钥 --AES-GCM-256--> 密文
 * 整库一个 blob：写入原子、搜索时一次性解密，量级（< 1000 条）下最划算。
 */

const enc = new TextEncoder();
const dec = new TextDecoder();

export interface DerivedKey {
  /** 用于加解密，extractable=false */
  key: CryptoKey;
  /** 原始字节，存 chrome.storage.session 以便 SW 重启后恢复 */
  raw: Uint8Array;
}

export async function deriveKey(
  password: string,
  salt: Uint8Array,
  iterations: number,
): Promise<DerivedKey> {
  const baseKey = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations, hash: 'SHA-256' },
    baseKey,
    256,
  );
  const raw = new Uint8Array(bits);
  return { key: await importRaw(raw), raw };
}

export async function importRaw(raw: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', raw as BufferSource, 'AES-GCM', false, [
    'encrypt',
    'decrypt',
  ]);
}

export async function importRawB64(b64: string): Promise<CryptoKey> {
  return importRaw(fromB64(b64));
}

export interface CipherBlob {
  iv: string;
  ciphertext: string;
}

export async function encryptJson(value: unknown, key: CryptoKey): Promise<CipherBlob> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = enc.encode(JSON.stringify(value));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);
  return { iv: toB64(iv), ciphertext: toB64(new Uint8Array(cipher)) };
}

export async function decryptJson<T>(
  ciphertextB64: string,
  ivB64: string,
  key: CryptoKey,
): Promise<T> {
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromB64(ivB64) as BufferSource },
    key,
    fromB64(ciphertextB64) as BufferSource,
  );
  return JSON.parse(dec.decode(plain)) as T;
}

export function randomSalt(bytes = 16): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(bytes));
}
