# 账号管家 (Account Keeper)

给「客户账号」加业务标签的本地密码保险库。Chrome/Edge 扩展（Manifest V3）。

Chrome 的密码管理器只按域名归堆，看不出这条账号属于**哪个公司、哪个人**。本扩展在登录提交时自动捕获账号密码，并要求补全「公司 / 姓名 / 备注」，下次登录时按标签搜索、一键填充。

设计方案见 [`docs/PLAN.md`](docs/PLAN.md)。

## 功能

- **捕获**：登录提交时右下角弹出捕获条，账号密码已自动填好，补公司/姓名/备注即可保存。
  **同站点 + 同账号已收录时不再弹条，直接放行登录**（避免重复打扰）；保险库未解锁时也不拦登录，只提示一次。
  已收录账号的密码变更请到管理页修改。
- **选择**：登录页右下角浮标 → 面板按公司分组、支持关键字搜索、↑↓ 回车操作，点选即填充（可选自动提交）。
- **展示**：列表展示 Chrome 缓存的站点图标 + 清洗后的系统名 + 公司 + 姓名 + 账号 + 最近使用时间。
- **管理**：独立管理页支持搜索、编辑、收藏、删除、导出/导入加密备份、**导入浏览器密码 CSV**（Chrome/Edge 导出文件，`note` 列写入「备注」）、启用站点、自动锁定设置、**修改主密码**（换 salt + 整库重新加密，旧密码立即失效），也可以**切换为「不使用密码」**（打开即用）。编辑账号时会带出现有密码（默认遮罩，点「显」查看），并记一条「查看密码」审计。
- **审计**：记录填充/复制等动作（只存时间、动作、账号 UUID、域名，不存业务明文）。

## 技术栈

WXT 0.21 + Vue 3 + TypeScript + Pinia 无关（后台用模块单例）+ Vite + Vitest + ESLint/Prettier。
加密：WebCrypto（PBKDF2-SHA256 600k → AES-GCM-256），无第三方加密库。
发布包：构建时先由 Vite 压缩，再用 `javascript-obfuscator` 混淆（标识符重命名 + 字符串数组 base64）。

## 开发

```bash
# Node >= 20（本机可用 nvm）
source ~/.nvm/nvm.sh && nvm use 22

npm install
npm run dev        # 自动打开 Chrome 开发模式（dev 不混淆，保留可调试性）
npm run build      # 压缩 + 混淆，产物在 .output/chrome-mv3
npm test           # 单测（加密、域名匹配、保险库全链路）
npm run lint
npx vue-tsc --noEmit
```

出未混淆的包（排查线上问题时用）：

```bash
npm run build:plain   # = cross-env NO_OBFUSCATE=1 wxt build，产物仍在 .output/chrome-mv3
```

### 安装到浏览器

1. `npm run build`
2. 打开 `chrome://extensions`，开启「开发者模式」
3. 「加载已解压的扩展程序」→ 选择 `.output/chrome-mv3`
4. Edge 同理（`edge://extensions`），或 `npm run build:edge`

## 首次使用

1. 点工具栏图标 → 设置主密码（至少 6 位、建议 10 位以上，**无法找回**）；嫌麻烦可点「不设密码，直接使用」
2. 在你自己的 SaaS 登录页点「立即启用」把域名加入白名单（刷新页面生效）
3. 正常登录客户账号 → 右下角补全公司/姓名/备注 → 保存
4. 下次进登录页点浮标即可选择账号

> 白名单为空时扩展在**任何**站点都不注入，避免误抓个人站点的密码。支持 `example.com`（含子域）、`*.example.com`、`192.168.1.10:8080`。

## 安全模型

| 项 | 做法 |
| --- | --- |
| 存储 | `chrome.storage.local` 只存密文；账号库整体一个 AES-GCM blob，每次写入换新 IV |
| 派生 | 主密码 + 16B 随机 salt，PBKDF2-SHA256 600,000 次 |
| 解锁态 | 派生密钥存 `chrome.storage.session`（内存态，浏览器退出清空），`TRUSTED_CONTEXTS` 使内容脚本读不到 |
| 无密码模式 | 库仍是密文，但密钥由空密码派生，等于「防误看、不防有本机权限的人」；此时不做自动锁定，也不显示锁定入口 |
| 明文边界 | 明文只在 background 内存；列表接口不含密码；填充时按次下发，且校验 `sender.tab` 与账号同站点 |
| 网络 | 扩展不发起任何网络请求；图标走 Chrome 本地 `_favicon` 缓存 |
| 审计 | 只记录动作/时间/账号 UUID/域名，公司名与账号名展示时回查账号库 |

## 数据存在哪

数据全部在扩展自己的 `chrome.storage.local`，不上传服务器、不写进任何网站的 `localStorage` 或 cookie。

| 键 | 内容 | 是否加密 |
| --- | --- | --- |
| `tv.vault` | 整个账号库（公司/姓名/备注/账号/密码/网址/标题…） | **整体 AES-GCM 密文**，解开才是一整段 JSON |
| `tv.settings` | 启用域名、空闲锁定分钟数、自动提交开关 | 明文（不含任何密码） |
| `tv.audit` | 使用记录：时间 + 动作 + 账号 UUID + 域名 | 明文（不含公司名、账号名、密码） |
| `tv.session` | 解锁用的派生密钥 | 内存态（`storage.session`），浏览器关闭即消失 |

主密码**不落盘**，只存 PBKDF2 的 salt 与迭代次数，因此无法找回。

### 磁盘位置

按扩展 ID 存在 Chrome 用户数据目录下的 LevelDB：

```
Windows  %LOCALAPPDATA%\Google\Chrome\User Data\Default\Local Extension Settings\<扩展ID>\
macOS    ~/Library/Application Support/Google/Chrome/Default/Local Extension Settings/<扩展ID>\
Linux    ~/.config/google-chrome/Default/Local Extension Settings/<扩展ID>/
Edge     ...\Microsoft\Edge\User Data\Default\Local Extension Settings\<扩展ID>\
```

扩展 ID 在 `chrome://extensions` 的卡片上查看。

### 自查是否真的加密

`chrome://extensions` → 本扩展 →「Service Worker」→ Console：

```js
chrome.storage.local.get(null).then((d) => console.log(Object.keys(d), d['tv.vault']))
```

`tv.vault` 应只有 `kdf / iv / ciphertext` 三个字段，搜不到任何公司名或密码。

### 注意

1. **卸载扩展会连同 storage 一起删除**，管理页导出的加密备份是唯一保底（换电脑也能导入）。
2. 数据属于当前 Chrome 用户配置：不在无痕窗口、其他 Chrome 账号或其他浏览器中。
3. 磁盘上的库是密文，没有主密码打不开；但 `tv.settings` / `tv.audit` 为明文，可见「在哪些域名用过本工具」这类元信息。

## 已知限制

- 提交拦截：只有**新账号**才会拦截提交（`preventDefault` 后由插件恢复提交）；已收录账号不拦截。SPA 点完登录就跳转/重载的场景，捕获会先暂存到内存（5 分钟、锁库即清），跳到该站点任意页面后自动弹出补录条。
- 已收录账号再次登录**不会自动更新密码**：这是刻意设计，避免手误把正确密码覆盖成错的。客户改密后请到管理页更新，或先在管理页删掉该账号、再登录一次重新捕获。
- CSV 导入：只带 `url / username / password / note`，公司、姓名留空并归入「未分组」，需逐条点开补全；同站点同账号重复导入只更新密码与空字段，不会覆盖已填好的公司/姓名/备注。
- 二次验证、短信、扫码仍需人工完成。
- 登录表单在跨域 iframe 内时不处理（当前只注入顶层 frame）。
- Firefox 未验证（WXT 可一条命令出包，但 MV3 行为有差异）。

## 目录

```
src/
├─ core/                     # 与运行时无关的纯逻辑（可单测）
│  ├─ crypto.ts              # PBKDF2 + AES-GCM
│  ├─ domain.ts              # siteKey / 标题清洗 / 域名白名单 / 展示取值链
│  ├─ background/            # vault（保险库）、session（解锁态）、router（消息）
│  ├─ messaging/             # 协议定义 + 类型安全客户端
│  ├─ settings.ts            # 设置读写
│  └─ types.ts               # 领域模型
└─ entrypoints/
   ├─ background.ts          # 注册路由 + 每分钟检查空闲锁定
   ├─ content/               # 表单识别、捕获浮条、选择面板、填充
   ├─ popup/                 # 快查 + 复制 + 解锁
   └─ options/               # 管理页（账号库 / 设置 / 使用记录）
```

---

作者：Mark DU ｜ 版本：v1.0.1
