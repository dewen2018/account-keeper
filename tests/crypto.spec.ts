// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { decryptJson, deriveKey, encryptJson, randomSalt } from '../src/core/crypto';

describe('保险库加密', () => {
  it('同主密码可往返解密', async () => {
    const salt = randomSalt();
    const { key } = await deriveKey('correct horse battery', salt, 10_000);
    const payload = { version: 1, accounts: [{ loginName: 'admin', password: 'p@ss' }] };
    const blob = await encryptJson(payload, key);
    const restored = await decryptJson<typeof payload>(blob.ciphertext, blob.iv, key);
    expect(restored).toEqual(payload);
  });

  it('不同 salt 派生出的密钥无法解密', async () => {
    const { key } = await deriveKey('master-password', randomSalt(), 10_000);
    const blob = await encryptJson({ secret: 1 }, key);
    const { key: other } = await deriveKey('master-password', randomSalt(), 10_000);
    await expect(decryptJson(blob.ciphertext, blob.iv, other)).rejects.toBeTruthy();
  });

  it('每次加密 IV 都不同', async () => {
    const { key } = await deriveKey('master-password', randomSalt(), 10_000);
    const a = await encryptJson({ x: 1 }, key);
    const b = await encryptJson({ x: 1 }, key);
    expect(a.iv).not.toBe(b.iv);
    expect(a.ciphertext).not.toBe(b.ciphertext);
  });

  it('密文里不出现明文', async () => {
    const { key } = await deriveKey('master-password', randomSalt(), 10_000);
    const blob = await encryptJson({ password: 'SuperSecret123' }, key);
    expect(JSON.stringify(blob)).not.toContain('SuperSecret123');
  });
});
