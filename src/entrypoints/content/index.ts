import { defineContentScript } from 'wxt/utils/define-content-script';
import { isHostEnabled } from '../../core/domain';
import { getSettings } from '../../core/settings';
import { initFlow } from './actions';
import { mountUi } from './ui-host';

/**
 * 内容脚本：只在「用户配置的站点」上工作。
 * 未启用的站点里脚本会立刻 return，不挂 UI、不监听事件。
 */
export default defineContentScript({
  matches: ['<all_urls>'],
  runAt: 'document_idle',
  main() {
    void (async () => {
      const settings = await getSettings();
      if (!isHostEnabled(location.hostname, settings.enabledDomains)) return;
      mountUi();
      await initFlow(settings);
    })();
  },
});
