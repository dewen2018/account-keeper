// @vitest-environment node
import { fakeBrowser } from '@webext-core/fake-browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountDraft } from '../src/core/types';

vi.mock('wxt/browser', () => ({ browser: fakeBrowser }));

const MASTER = 'master-password-123';

async function loadVault() {
  vi.resetModules();
  fakeBrowser.reset();
  return import('../src/core/background/vault');
}

const draft: AccountDraft = {
  siteKey: 'acme.com.cn',
  origin: 'https://acme.com.cn',
  siteUrl: 'https://acme.com.cn/login',
  pageTitle: '艾克米数据平台',
  titleOverride: '',
  faviconUrl: 'https://acme.com.cn/favicon.ico',
  orgName: '杭州艾克米科技',
  personName: '张伟',
  remark: '主账号',
  loginName: 'admin@acme.com',
  password: 'p@ssw0rd',
  tags: [],
  favorite: false,
};

describe('保险库生命周期', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it('创建 → 新增 → 列表 → 锁定 → 解锁 → 取密码', async () => {
    const vault = await loadVault();
    const created = await vault.init(MASTER);
    expect(created.initialized).toBe(true);
    expect(created.unlocked).toBe(true);

    const saved = await vault.upsert(draft);
    expect(saved.created).toBe(true);

    const list = await vault.list({ scope: 'site', siteKey: 'acme.com.cn' });
    expect(list).toHaveLength(1);
    expect(list[0]!.orgName).toBe('杭州艾克米科技');
    expect(list[0]).not.toHaveProperty('password');
    expect(list[0]!.hasPassword).toBe(true);

    await vault.lock();
    await expect(vault.list({})).rejects.toThrow(/锁定/);

    await vault.unlock(MASTER);
    const revealed = await vault.reveal(saved.id, 'fill');
    expect(revealed.password).toBe('p@ssw0rd');
  });

  it('同站点同账号默认更新密码而不是新增', async () => {
    const vault = await loadVault();
    await vault.init(MASTER);
    const first = await vault.upsert(draft);
    const second = await vault.upsert({ ...draft, password: 'new-password' });
    expect(second.created).toBe(false);
    expect(second.id).toBe(first.id);
    const list = await vault.list({});
    expect(list).toHaveLength(1);
    expect((await vault.reveal(first.id, 'copy')).password).toBe('new-password');
  });

  it('编辑时查看密码：能取到明文、不计使用次数、留审计', async () => {
    const vault = await loadVault();
    await vault.init(MASTER);
    const saved = await vault.upsert(draft);

    const revealed = await vault.reveal(saved.id, 'view');
    expect(revealed.password).toBe('p@ssw0rd');

    const list = await vault.list({});
    expect(list[0]!.useCount).toBe(0);
    expect(list[0]!.lastUsedAt).toBeNull();

    const audit = await vault.auditList();
    expect(audit[0]!.action).toBe('view');
  });

  it('修改主密码：旧密码失效、新密码可解锁、数据不丢', async () => {
    const vault = await loadVault();
    await vault.init(MASTER);
    const saved = await vault.upsert(draft);

    const result = await vault.changeMasterPassword(MASTER, '123456');
    expect(result.changed).toBe(true);

    await vault.lock();
    await expect(vault.unlock(MASTER)).rejects.toThrow(/主密码/);

    await vault.unlock('123456');
    expect(await vault.list({})).toHaveLength(1);
    expect((await vault.reveal(saved.id, 'copy')).password).toBe('p@ssw0rd');
  });

  it('修改主密码：当前密码错误时不改动保险库', async () => {
    const vault = await loadVault();
    await vault.init(MASTER);
    await expect(vault.changeMasterPassword('not-the-password', '123456')).rejects.toThrow(
      /当前主密码/,
    );
    await vault.lock();
    await vault.unlock(MASTER); // 原密码仍然有效
  });

  it('修改主密码：新密码太短直接拒绝', async () => {
    const vault = await loadVault();
    await vault.init(MASTER);
    await expect(vault.changeMasterPassword(MASTER, '123')).rejects.toThrow(/至少/);
  });

  it('无密码模式：建库即用，重启后仍然免解锁', async () => {
    const first = await loadVault();
    const created = await first.init('');
    expect(created.noPassword).toBe(true);
    expect(created.unlocked).toBe(true);
    const saved = await first.upsert(draft);

    await first.lock(); // 模拟关掉浏览器：内存态与会话密钥都没了
    vi.resetModules();
    const second = await import('../src/core/background/vault');

    const status = await second.status();
    expect(status.noPassword).toBe(true);
    expect(status.unlocked).toBe(true);
    expect(await second.list({})).toHaveLength(1);
    expect((await second.reveal(saved.id, 'copy')).password).toBe('p@ssw0rd');
  });

  it('无密码 → 设置密码：之后需要解锁', async () => {
    const vault = await loadVault();
    await vault.init('');
    await vault.changeMasterPassword('', 'abcdef');

    await vault.lock();
    const locked = await vault.status();
    expect(locked.noPassword).toBe(false);
    expect(locked.unlocked).toBe(false);

    await vault.unlock('abcdef');
    expect((await vault.status()).unlocked).toBe(true);
  });

  it('有密码 → 去掉密码：打开即用', async () => {
    const vault = await loadVault();
    await vault.init(MASTER);
    await vault.changeMasterPassword(MASTER, '');

    await vault.lock();
    const status = await vault.status();
    expect(status.noPassword).toBe(true);
    expect(status.unlocked).toBe(true);
  });

  it('主密码错误无法解锁', async () => {
    const vault = await loadVault();
    await vault.init(MASTER);
    await vault.lock();
    await expect(vault.unlock('wrong-password')).rejects.toThrow(/主密码/);
  });

  it('锁定后落盘内容不含明文密码', async () => {
    const vault = await loadVault();
    await vault.init(MASTER);
    await vault.upsert(draft);
    await vault.lock();
    const raw = JSON.stringify(await fakeBrowser.storage.local.get(null));
    expect(raw).not.toContain('p@ssw0rd');
    expect(raw).not.toContain('杭州艾克米科技');
    expect(raw).not.toContain('admin@acme.com');
  });

  it('列表按收藏与最近使用排序', async () => {
    const vault = await loadVault();
    await vault.init(MASTER);
    const a = await vault.upsert({ ...draft, loginName: 'a@acme.com', orgName: 'A 公司' });
    const b = await vault.upsert({
      ...draft,
      loginName: 'b@acme.com',
      orgName: 'B 公司',
      favorite: true,
    });
    const list = await vault.list({});
    expect(list[0]!.id).toBe(b.id);
    expect(list[1]!.id).toBe(a.id);
  });

  it('导入浏览器密码 CSV：note 写入备注，公司/姓名留空待补全', async () => {
    const vault = await loadVault();
    await vault.init(MASTER);
    const csv = [
      'name,url,username,password,note',
      'aicms.example.com,https://aicms.example.com/login,13800000001,DemoPwd#1,张三',
      'aicms.example.com,https://aicms.example.com/login,13800000002,DemoPwd#2,李四',
    ].join('\n');

    const first = await vault.importCsv(csv);
    expect(first.imported).toBe(2);
    expect(first.updated).toBe(0);

    const hit = await vault.list({ keyword: '张三' });
    expect(hit).toHaveLength(1);
    expect(hit[0]!.remark).toBe('张三');
    expect(hit[0]!.orgName).toBe('');
    expect(hit[0]!.personName).toBe('');
    expect(hit[0]!.siteKey).toBe('example.com');
    expect(hit[0]!.pageTitle).toBe('aicms.example.com');
    expect((await vault.reveal(hit[0]!.id, 'view')).password).toBe('DemoPwd#1');

    // 再导一次：同站点同账号只更新，不重复新增
    const second = await vault.importCsv(csv);
    expect(second.imported).toBe(0);
    expect(second.updated).toBe(2);
    expect(await vault.list({})).toHaveLength(2);
  });

  it('CSV 导入不覆盖已补全的公司/姓名/备注，但会更新密码', async () => {
    const vault = await loadVault();
    await vault.init(MASTER);
    const saved = await vault.upsert(draft);

    const csv = [
      'name,url,username,password,note',
      'acme,https://acme.com.cn/login,admin@acme.com,new-password,新备注',
    ].join('\n');
    const result = await vault.importCsv(csv);
    expect(result.updated).toBe(1);

    const list = await vault.list({});
    expect(list).toHaveLength(1);
    expect(list[0]!.orgName).toBe('杭州艾克米科技');
    expect(list[0]!.remark).toBe('主账号');
    expect((await vault.reveal(saved.id, 'view')).password).toBe('new-password');
  });
});
