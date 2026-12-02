import { createApp } from 'vue';
import panelCss from './panel.css?inline';
import App from './App.vue';

const HOST_ID = 'account-keeper-host';
/** 老版本用过的宿主 id：扩展刚更新但页面还没刷新时，避免同一页挂两套 UI */
const LEGACY_HOST_ID = 'tenant-vault-host';

/**
 * 用 Shadow DOM 隔离宿主页样式：
 * 优先 Constructable Stylesheet（不被页面 CSP 的 style-src 拦），失败再退回 <style>。
 */
export function mountUi(): void {
  if (document.getElementById(HOST_ID) || document.getElementById(LEGACY_HOST_ID)) return;

  const host = document.createElement('div');
  host.id = HOST_ID;
  const shadow = host.attachShadow({ mode: 'open' });

  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(panelCss);
    shadow.adoptedStyleSheets = [sheet];
  } catch {
    const style = document.createElement('style');
    style.textContent = panelCss;
    shadow.appendChild(style);
  }

  const mount = document.createElement('div');
  shadow.appendChild(mount);
  document.documentElement.appendChild(host);
  createApp(App).mount(mount);
}
