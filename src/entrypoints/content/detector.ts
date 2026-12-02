/**
 * 登录表单识别。
 * 判定口径（故意保守）：页面上存在「可见的 password 输入框」+ 同一容器内「可见的账号输入框」。
 * 不用 URL/文案猜，避免在改密页、注册页乱弹。
 */

export interface LoginForm {
  user: HTMLInputElement;
  pass: HTMLInputElement;
  form: HTMLFormElement | null;
  container: HTMLElement;
}

const USER_TYPES = new Set(['text', 'email', 'tel', 'number', '']);

export function isVisible(el: HTMLElement): boolean {
  if (!el.isConnected) return false;
  const rect = el.getBoundingClientRect();
  if (rect.width < 4 || rect.height < 4) return false;
  const style = window.getComputedStyle(el);
  if (style.visibility === 'hidden' || style.display === 'none') return false;
  if (Number(style.opacity) === 0) return false;
  return el.closest('[aria-hidden="true"]') === null;
}

function inputType(el: HTMLInputElement): string {
  return (el.getAttribute('type') ?? '').toLowerCase();
}

function isCandidateUser(el: HTMLInputElement): boolean {
  if (el.disabled) return false;
  if (!USER_TYPES.has(inputType(el))) return false;
  const autocomplete = el.getAttribute('autocomplete')?.toLowerCase() ?? '';
  if (autocomplete.includes('password')) return false;
  return isVisible(el);
}

function containerOf(el: HTMLElement): HTMLElement {
  return (
    el.closest('form') ??
    el.closest('[class*="login" i], [id*="login" i]') ??
    el.parentElement ??
    document.body
  );
}

/** 从容器里找账号框：优先 autocomplete=username，其次密码框之前的最后一个可见文本框 */
function findUserInput(container: HTMLElement, pass: HTMLInputElement): HTMLInputElement | null {
  const inputs = Array.from(container.querySelectorAll<HTMLInputElement>('input'));
  const preferred = inputs.find((el) => {
    const ac = el.getAttribute('autocomplete')?.toLowerCase() ?? '';
    return ac.includes('username') && isCandidateUser(el);
  });
  if (preferred) return preferred;

  const before = inputs.filter(
    (el) => isCandidateUser(el) && (pass.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING) !== 0,
  );
  return before.length ? before[before.length - 1]! : null;
}

/** 组件库常把登录框放在 shadow DOM 里，querySelector 穿不过去，做一层兜底遍历 */
function deepPasswordInputs(): HTMLInputElement[] {
  const found: HTMLInputElement[] = [];
  const walk = (node: ParentNode, depth: number): void => {
    if (depth > 4) return;
    node.querySelectorAll<HTMLElement>('*').forEach((el) => {
      if (el.shadowRoot) walk(el.shadowRoot, depth + 1);
    });
    node.querySelectorAll<HTMLInputElement>('input[type="password"]').forEach((el) => found.push(el));
  };
  walk(document, 0);
  return found;
}

export function findLoginForm(): LoginForm | null {
  let candidates = Array.from(
    document.querySelectorAll<HTMLInputElement>('input[type="password"]'),
  );
  // 只有常规查询一个都找不到时才穿透 shadow DOM，避免大页面每次都全量遍历
  if (!candidates.length) candidates = deepPasswordInputs();

  const passwords = candidates.filter((el) => !el.disabled && isVisible(el));

  for (const pass of passwords) {
    const container = containerOf(pass);
    const user = findUserInput(container, pass);
    if (user && user !== pass) {
      return {
        user,
        pass,
        form: pass.form ?? (container as HTMLFormElement | null),
        container,
      };
    }
  }
  return null;
}

export function readFormValues(form: LoginForm): { loginName: string; password: string } {
  return {
    loginName: form.user.value.trim(),
    password: form.pass.value,
  };
}
