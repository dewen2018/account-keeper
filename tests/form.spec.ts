// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { findLoginForm, readFormValues } from '../src/entrypoints/content/detector';
import { fillLogin } from '../src/entrypoints/content/filler';

function stubRect(): void {
  // jsdom 里 getBoundingClientRect 恒为 0，会被可见性判断过滤掉
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    width: 160,
    height: 34,
    top: 0,
    left: 0,
    right: 160,
    bottom: 34,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  } as DOMRect);
}

describe('登录表单识别与填充', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <div class="login-box">
        <form id="login">
          <input id="user" type="text" autocomplete="username" />
          <input id="pass" type="password" />
          <button type="submit">登录</button>
        </form>
      </div>`;
    stubRect();
  });

  it('识别到账号框与密码框', () => {
    const form = findLoginForm();
    expect(form).not.toBeNull();
    expect(form!.user.id).toBe('user');
    expect(form!.pass.id).toBe('pass');
  });

  it('能识别 shadow DOM 里的登录框', () => {
    document.body.innerHTML = '<div id="host"></div>';
    const host = document.getElementById('host')!;
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = '<form id="f"><input id="su" type="text" /><input id="sp" type="password" /></form>';

    const form = findLoginForm();
    expect(form).not.toBeNull();
    expect(form!.pass.id).toBe('sp');
    expect(form!.user.id).toBe('su');
  });

  it('隐藏的密码框不参与识别', () => {
    document.querySelector<HTMLInputElement>('#pass')!.style.display = 'none';
    expect(findLoginForm()).toBeNull();
  });

  it('读取账号时去掉首尾空白', () => {
    const form = findLoginForm()!;
    form.user.value = '  admin@acme.com  ';
    form.pass.value = 'secret';
    expect(readFormValues(form).loginName).toBe('admin@acme.com');
  });

  it('填充会派发 input/change 事件（兼容 Vue/React 受控输入）', () => {
    const form = findLoginForm()!;
    const onInput = vi.fn();
    const onChange = vi.fn();
    form.user.addEventListener('input', onInput);
    form.user.addEventListener('change', onChange);

    fillLogin(form, 'admin@acme.com', 'p@ssw0rd', false);

    expect(form.user.value).toBe('admin@acme.com');
    expect(form.pass.value).toBe('p@ssw0rd');
    expect(onInput).toHaveBeenCalled();
    expect(onChange).toHaveBeenCalled();
  });

  it('自动提交时才触发表单提交', () => {
    const form = findLoginForm()!;
    const submitted = vi.fn();
    form.form!.addEventListener('submit', (e) => {
      e.preventDefault();
      submitted();
    });

    fillLogin(form, 'u', 'p', false);
    expect(submitted).not.toHaveBeenCalled();

    vi.useFakeTimers();
    fillLogin(form, 'u', 'p', true);
    vi.advanceTimersByTime(200);
    expect(submitted).toHaveBeenCalled();
    vi.useRealTimers();
  });
});
