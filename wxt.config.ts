import JavaScriptObfuscator from 'javascript-obfuscator';
import type { ObfuscatorOptions } from 'javascript-obfuscator';
import type { Plugin } from 'vite';
import { defineConfig } from 'wxt';

/**
 * 混淆参数（在 esbuild/rolldown 压缩之后再跑一遍）。
 * 只启用「标识符重命名 + 字符串数组 + base64」，关闭会拖慢运行时或容易踩坑的重型变换：
 * controlFlowFlattening / deadCodeInjection / selfDefending / debugProtection。
 */
const OBFUSCATOR_OPTIONS: ObfuscatorOptions = {
  compact: true,
  target: 'browser',
  identifierNamesGenerator: 'hexadecimal',
  // 顶层声明也改名；ESM 的 import/export 名由混淆器保留，已用跨 chunk 用例验证
  renameGlobals: true,
  renameProperties: false,
  stringArray: true,
  // 1 = 所有可搬移的字符串都塞进编码数组，避免界面文案以明文留在包里
  stringArrayThreshold: 1,
  stringArrayEncoding: ['base64'],
  stringArrayRotate: true,
  stringArrayShuffle: true,
  splitStrings: false,
  controlFlowFlattening: false,
  deadCodeInjection: false,
  selfDefending: false,
  debugProtection: false,
  // 保留 console.error，排障时还能看到后台日志
  disableConsoleOutput: false,
  transformObjectKeys: false,
  unicodeEscapeSequence: false,
};

/**
 * 跳过混淆：
 *  - `npm run build:plain`（= cross-env NO_OBFUSCATE=1 wxt build），跨平台，推荐
 *  - 直接 `NO_OBFUSCATE=1 npm run build` 也行
 * 注意不要用 `--mode plain`：mode 变了 Vue 会走 dev 分支，产物和正式包不一致。
 */
const nodeEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
const skipByEnv = nodeEnv?.NO_OBFUSCATE === '1' || nodeEnv?.NO_OBFUSCATE === 'true';

/**
 * 混淆插件：enforce=post，保证拿到的是压缩后的 chunk；apply=build，dev 模式不混淆（保留可调试性）。
 * 只处理 JS，manifest.json / html / css 原样输出。
 */
function createObfuscatorPlugin(enabled: boolean): Plugin {
  return {
    name: 'account-keeper:obfuscator',
    apply: 'build',
    enforce: 'post',
    renderChunk(code, chunk) {
      if (!enabled || !chunk.fileName.endsWith('.js') || !code.trim()) return null;
      const output = JavaScriptObfuscator.obfuscate(code, OBFUSCATOR_OPTIONS).getObfuscatedCode();
      console.log(
        `[obfuscator] ${chunk.fileName}：${Math.round(code.length / 1024)} KB → ${Math.round(
          output.length / 1024,
        )} KB`,
      );
      return { code: output, map: null };
    },
  };
}

export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-vue'],
  vite: () => ({
    plugins: [createObfuscatorPlugin(!skipByEnv)],
  }),
  manifest: {
    name: '账号管家',
    description: 'Account Keeper · 给客户账号打上「公司 / 姓名 / 备注」标签，下次登录直接选',
    version: '1.0.1',
    // favicon：读取 Chrome 已缓存的站点图标，不产生网络请求
    permissions: ['storage', 'alarms', 'tabs', 'favicon', 'clipboardWrite'],
    action: {
      // 与 popup 页面标题保持一致（WXT 会用 popup 的 <title> 覆盖这里）
      default_title: '账号管家 · Account Keeper',
    },
    // 内容脚本里 <img src="chrome-extension://.../_favicon/..."> 需要声明可访问
    web_accessible_resources: [{ resources: ['_favicon/*'], matches: ['<all_urls>'] }],
    options_ui: {
      page: 'options.html',
      open_in_tab: true,
    },
    minimum_chrome_version: '102',
  },
  hooks: {
    // WXT 默认把 options 打开成弹窗，管理页信息量大，改成独立标签页
    'build:manifestGenerated': (_wxt, manifest) => {
      if (manifest.options_ui) manifest.options_ui.open_in_tab = true;
    },
  },
});
