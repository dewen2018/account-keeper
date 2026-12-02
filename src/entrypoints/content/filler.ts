import type { LoginForm } from './detector';

/**
 * 填充实现要点：
 * 1. 必须走原型上的 value setter，否则 React 的 value tracker 会把赋值当成「没变」而清空；
 * 2. 必须补发 input + change，Vue/老框架才认；
 * 3. 先 focus 再赋值，部分组件库（受控输入）要焦点才更新内部 state。
 */
function setNativeValue(el: HTMLInputElement, value: string): void {
  const proto = Object.getPrototypeOf(el) as object;
  const descriptor =
    Object.getOwnPropertyDescriptor(proto, 'value') ??
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  const setter = descriptor?.set;
  if (!setter) {
    el.value = value;
  } else {
    setter.call(el, value);
  }
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

function flash(el: HTMLElement): void {
  const original = el.style.boxShadow;
  el.style.boxShadow = '0 0 0 2px #4f7cff';
  window.setTimeout(() => {
    el.style.boxShadow = original;
  }, 600);
}

function submitForm(form: LoginForm): void {
  const nativeForm = form.pass.form;
  if (nativeForm?.requestSubmit) {
    nativeForm.requestSubmit();
    return;
  }
  const button = form.container.querySelector<HTMLElement>(
    'button[type="submit"], input[type="submit"], button:not([type])',
  );
  if (button) {
    button.click();
    return;
  }
  form.pass.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
}

export function fillLogin(
  form: LoginForm,
  loginName: string,
  password: string,
  autoSubmit: boolean,
): void {
  form.user.focus();
  setNativeValue(form.user, loginName);
  form.pass.focus();
  setNativeValue(form.pass, password);
  flash(form.user);
  flash(form.pass);

  if (autoSubmit) {
    window.setTimeout(() => submitForm(form), 150);
  }
}
