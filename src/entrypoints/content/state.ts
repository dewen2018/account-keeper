import { reactive } from 'vue';
import type { AccountView, SiteMeta } from '../../core/types';

export interface CaptureState {
  loginName: string;
  password: string;
  meta: SiteMeta;
  /** 命中的已有账号（同站点 + 同账号），用于提示「将更新密码」 */
  duplicateId: string | null;
}

export const ui = reactive({
  hasForm: false,
  panelOpen: false,
  captureOpen: false,
  unlocked: false,
  initialized: true,
  accounts: [] as AccountView[],
  scope: 'site' as 'site' | 'all',
  keyword: '',
  activeId: '' as string,
  toast: '',
  autoSubmit: false,
  siteKey: '',
  origin: '',
  capture: null as CaptureState | null,
  orgOptions: [] as string[],
  personOptions: [] as string[],
  saving: false,
});

let toastTimer: number | undefined;

export function showToast(text: string, ms = 2600): void {
  ui.toast = text;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    ui.toast = '';
  }, ms);
}
