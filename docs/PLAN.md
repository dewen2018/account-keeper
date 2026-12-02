# 账号管家（Account Keeper）· 设计方案

> 浏览器扩展（Chrome / Edge，Manifest V3）
> 一句话定位：**给「客户账号」加业务标签的本地保险库**——登录时自动记录账号密码，并强制补全「公司 / 姓名 / 备注」，下次登录按标签挑账号一键填充。

版本：v1.0.1｜日期：2026-11-18｜作者：Mark DU

> **实现状态（2026-11-18）**：M0–M4 已落地，M5 部分完成（图标、打包、暗色模式、键盘操作）。构建 `npm run build`，产物在 `.output/chrome-mv3`，使用说明见 `README.md`。
>
> 实施中与本文档的偏差（以代码为准）：
>
> | 规划 | 实际 | 原因 |
> | --- | --- | --- |
> | popup / options 用 Element Plus | 手写轻量组件 + CSS 变量 | 减少包体积与首屏开销；当前页面复杂度不需要组件库 |
> | 动态注册 content script | 静态注入 + 运行时白名单拦截 | 实现简单可靠；未启用的站点直接 return，不挂 UI、不监听事件 |
> | 审计记录公司/账号名 | 只存 `accountId` + 域名，展示时回查 | 单测发现业务明文落盘，违背「库里不留明文」的初衷 |
> | `_favicon` | 额外声明 `web_accessible_resources` | 内容脚本里的 `<img>` 由页面加载，需显式放行 |
> | 捕获时机 | 提交时 `preventDefault` → 保存后 `requestSubmit()` 恢复 | 否则页面跳走，捕获条必然丢失；20 秒无操作自动放行 |

---

## 1. 需求理解

### 1.1 场景

我们是 SaaS 平台，一个平台下有很多组织（租户）。运营/实施/客服需要**用客户自己的账号登录**进去看数据、复现问题。

现状痛点：

| 痛点 | 说明 |
| --- | --- |
| 记不住账号 | 每个客户一个账号，几十上百个 |
| 记不住对应关系 | Chrome 密码管理器能存密码，但只按域名聚合，**看不出这条账号属于哪个公司、哪个人** |
| 选不出来 | 自动填充列表里一堆同名/相似账号，靠时间排序猜，容易登错客户（数据串号风险） |
| 认不出系统 | 一个客户常有多个系统，光看域名分不清是「数据平台」还是「报表中心」 |

### 1.2 解法

在原有 Chrome 密码能力之上，补一层**业务维度**：

1. **记录**：用户提交登录表单时，捕获「账号 + 密码」，同时抓取**网址 / 页面标题 / favicon**（用于列表展示与区分系统）；
2. **打标签**：捕获后弹填写条，要求补充 `公司`、`姓名`、`备注`（公司/姓名可从历史值里联想，避免手打不一致）；
3. **选择**：下次进入登录页，浮层面板按「站点 + 公司/姓名/备注」搜索过滤，点一条即填充，可选择自动提交；
4. **管理**：Popup 快查 + 独立管理页（列表、分组、搜索、编辑、导入导出、审计）。

### 1.3 明确不做（v1 边界）

- 不做「破解式」抓包登录，只做**用户主动提交时捕获**；
- 不接第三方密码库（1Password/Bitwarden），仅提供导入导出；
- 不做云端同步、多端共享（列为 P2，架构上预留）；
- 不处理验证码、短信、扫码、生物识别——这些仍需人工完成（填充后停在那一步）。

---

## 2. 产品方案

### 2.1 核心用户旅程

```
① 首次安装
   设置主密码（解锁保险库）→ 配置启用域名（默认本平台域名）

② 登录客户账号
   打开登录页 → 输入账号密码 → 点登录
        ↓
   页面右下角弹出捕获条（不打断登录）
   ┌────────────────────────────────────────┐
   │ 网址  https://acme.example.com/login   │
   │ 系统  ▣ 艾克米数据平台      [改名]     │
   │ 账号  admin@acme.com       [👁]         │
   │ 密码  ••••••••             [👁]         │
   │ 公司* [ 杭州艾克米科技         ▾ ]     │
   │ 姓名* [ 杜大大                 ▾ ]     │
   │ 备注  [ 主账号，有全量权限     ]       │
   │              [ 忽略 ]  [ 保存 ]        │
   └────────────────────────────────────────┘

③ 下次登录
   聚焦用户名输入框 / 点浮标 → 面板
   ┌───────────────────────────────────────────────┐
   │ 🔍 [ 艾克米                            ]      │
   │ ── 杭州艾克米科技 ────────────────────────    │
   │ ▣ 艾克米数据平台                        生产  │
   │   杜大大  admin@acme.com        3天前   ★     │
   │   李娜    ops@acme.com          昨天          │
   │ ▣ 艾克米报表中心                              │
   │   杜大大  admin@acme.com        上周          │
   │ ── 深圳北辰数据 ──────────────────────────    │
   │ ▣ 北辰 BI                                     │
   │   熊大    admin@beichen.cn                    │
   │ [ ] 填充后自动提交        [显示全部站点]      │
   └───────────────────────────────────────────────┘
   点击即填充；↑↓ 选择，Enter 确认，Esc 关闭
```

### 2.2 关键交互规则

| 场景 | 规则 |
| --- | --- |
| 同域名同账号再次登录 | **不弹条、不拦截，静默放行**（当前站点已收录的账号在打开页面时就缓存好，提交时同步判断）。密码变更在管理页改 |
| 账号名不同但同公司 | 允许，列表按公司分组展示 |
| 面板默认过滤 | 只显示**与当前站点匹配**的账号，跨站点需手动开「显示全部」 |
| 填充范围 | 仅填充当前页可见的账号/密码框，隐藏域（`type=hidden`）跳过 |
| 复制密码 | 单条「复制」按钮，剪贴板 30s 后自动清空（可关） |
| 自动锁定 | 默认 15 分钟无操作锁定；浏览器关闭即锁定（内存密钥失效） |
| 元信息刷新 | 每次捕获、每次填充成功后顺手刷新「网址 / 标题 / 图标」，避免过期 |
| 标题清洗 | 剥离「登录 / 请登录 / Login / Sign in」等通用词，过短或为空则回落域名 |

### 2.3 列表信息层级（视觉规范）

一行三层，保证几十条里一眼定位：

```
[18px 图标]  系统名（标题清洗后，单行省略）                    [★]
             公司 chip · 姓名    账号（等宽、弱化）        3 天前
```

| 元素 | 处理 |
| --- | --- |
| 图标 | Chrome favicon 缓存取 32px，展示 18px、圆角 4px；取不到用**首字母色块**（`siteKey` 哈希到 8 色板，颜色稳定不闪） |
| 系统名 | 优先 `titleOverride`（用户可改，客户站标题常是「登录」）→ `pageTitle` → `siteKey` |
| 公司 | chip 样式，是分组主键；颜色由公司名哈希，同一公司全应用一致 |
| 账号 | 等宽字体、次要色；鼠标悬停才显示「复制 / 编辑」操作 |
| 时间 | 相对时间（今天 / 昨天 / 3 天前），超 30 天显示日期 |
| 分组 | 默认按**公司**分组、组头吸顶；可切「按系统 / 不分组」 |
| 密度 | 默认 46px 行高，管理页有「紧凑」开关（32px） |
| 深色 | 跟随 `prefers-color-scheme`，Shadow DOM 内独立 CSS 变量，不受宿主页影响 |

---

## 3. 技术选型

### 3.1 结论

| 层 | 选型 | 理由 |
| --- | --- | --- |
| 扩展框架 | **WXT** `^0.20` | 目前 MV3 生态最活跃的框架：多入口约定式、HMR、自动生成 manifest、多浏览器构建、typed `browser` API。相比 Plasmo：构建更快、对 Vue 支持更好、无运行时包袱 |
| UI 框架 | **Vue 3 + TypeScript** | 与团队既有 yudao-admin-vue3 技术栈一致，后续交接/扩展成本最低 |
| 组件库 | **Element Plus**（popup / options） | 列表、表单、弹窗、分页开箱即用；与团队现有习惯一致 |
| 注入 UI | 原生 Vue 组件 + **Shadow DOM**（WXT `createShadowRootUi`） | 隔离宿主页样式，避免与客户系统 CSS 打架 |
| 样式 | **UnoCSS**（content 面板）+ Element Plus | content 面板要轻；管理页要快 |
| 状态 | **Pinia** | 仅 popup/options 内部使用；content 与 background 用消息通信，不共享 store |
| 校验 | **Zod** | 消息协议 + 存储结构 + 导入文件三重校验，运行时兜底 |
| 域名解析 | **tldts** | 正确取 eTLD+1（`a.b.acme.com.cn` → `acme.com.cn`），自研正则必错 |
| 测试 | **Vitest** + `@webext-core/fake-browser` | 纯逻辑（匹配/加密/去重）单测，无需起浏览器 |
| 规范 | ESLint 9 flat config + Prettier + TS strict | 统一风格；`vue-tsc` 类型检查进 CI |
| 包管理 | pnpm（Node ≥ 20，现环境 nvm `v22.21.1`） | 快、锁文件稳定 |

### 3.2 备选与取舍

- **Plasmo（React）**：生态不错，但 React 与团队栈不符，构建产物偏大 → 不选。
- **原生 MV3 + 手写 manifest**：可控但开发体验差（无 HMR、多入口手配）→ 仅在极端轻量场景考虑。
- **仅用 `chrome.storage.local` 不加密**：实现最简，但这是客户账号密码，一旦本机被他人使用/插件被读取即全量泄露 → **必须加密**。

---

## 4. 架构设计

### 4.1 入口与职责

```
┌──────────────────────────────────────────────────────────────┐
│ Browser Extensions Runtime                                   │
│                                                              │
│  content script (登录页注入)                                 │
│   ├─ LoginDetector   识别登录表单（含 iframe / SPA 路由）    │
│   ├─ SiteInfo        采集网址/标题/图标，清洗后随捕获上报    │
│   ├─ CaptureToast    「保存本次登录」浮条                    │
│   ├─ PickerPanel     「选择账号」浮层面板                    │
│   └─ Filler          原生 setter + input/change 事件填充     │
│              │  typed message (zod 校验)                     │
│              ▼                                               │
│  background (service worker)  ★唯一持有明文与密钥            │
│   ├─ MessageRouter   协议路由 + 来源校验（sender.tab.id）    │
│   ├─ VaultService    增删改查 / 去重 / 审计                  │
│   ├─ CryptoService   PBKDF2 + AES-GCM                        │
│   ├─ SessionManager  解锁态 + 自动锁定（storage.session）    │
│   └─ Repository      storage.local（可换 Server/IndexedDB）  │
│                                                              │
│  popup (360×480)          快查 / 解锁 / 复制 / 直达管理页    │
│  options (管理页)         全量列表 / 编辑 / 导入导出 / 设置  │
│  sidepanel (可选 P1)      常驻侧边栏，边看数据边切账号       │
└──────────────────────────────────────────────────────────────┘
```

**安全边界（硬性）**：密码明文只存在于 background 的运行时内存 + 每次「用户点击填充」这一次消息里；列表接口一律不返回密码。禁止在日志、DOM 属性、URL 中携带密码。

### 4.2 目录结构

```
browser-plug-in/
├─ docs/
│  ├─ PLAN.md                    # 本文档
│  └─ CHANGELOG-YYYY-MM-DD-*.md  # 每次改动记录（沿用团队习惯）
├─ src/
│  ├─ entrypoints/
│  │  ├─ background/index.ts     # 注册路由、alarms、onInstalled
│  │  ├─ content/
│  │  │  ├─ index.tsx            # 定义 content script（all_frames）
│  │  │  ├─ detector.ts          # 登录表单识别 + SPA 路由监听
│  │  │  ├─ filler.ts            # 填充实现（React/Vue 兼容）
│  │  │  └─ ui/
│  │  │     ├─ PickerPanel.vue
│  │  │     ├─ CaptureToast.vue
│  │  │     └─ FloatingTrigger.vue
│  │  ├─ popup/       (index.html, main.ts, App.vue)
│  │  └─ options/     (index.html, main.ts, App.vue, views/*)
│  ├─ core/
│  │  ├─ crypto/      # kdf.ts, cipher.ts
│  │  ├─ vault/       # types.ts, schema.ts, repository.ts,
│  │  │               # local-repository.ts, vault-service.ts, session.ts
│  │  ├─ messaging/   # protocol.ts, router.ts, client.ts
│  │  ├─ domain/      # site-key.ts, matcher.ts
│  │  ├─ site-meta/   # title.ts(清洗), icon.ts(解析 + _favicon URL 生成)
│  │  └─ settings/    # types.ts, settings-service.ts
│  ├─ shared/         # constants.ts, logger.ts(脱敏), utils/time.ts
│  ├─ components/     # VaultLockPanel.vue, AccountEditor.vue, AccountList.vue
│  └─ styles/
├─ tests/             # matcher.spec.ts, crypto.spec.ts, vault-service.spec.ts
├─ wxt.config.ts
├─ package.json
├─ tsconfig.json
├─ eslint.config.js
└─ vitest.config.ts
```

原则：`core/` 是**与 runtime 无关的纯逻辑**（可单测、可移植到将来的管理后台），`entrypoints/` 只做胶水。

### 4.3 数据流（填充为例）

```
用户点面板某条
  → content 发 {type:'ACCOUNT_FILL', payload:{id}}
  → background: 校验已解锁 → 校验 id 属于当前站点 → 取明文
  → 返回 {password, loginName} → content 立即写入输入框并丢弃引用
  → background: lastUsedAt/useCount++，写审计日志
```

**为什么填充要绕一圈 background**：密钥和明文只在 background 解密，content 只能「按需拿一次」，即使页面被 XSS 也拿不到全库。

---

## 5. 数据模型与加密

### 5.1 存储结构

`chrome.storage.local`（不加密的只有元信息；账号库整体作为一个密文 blob，保证原子写入）：

```ts
// storage.local
{
  'tv.vault': {
    version: 1,
    kdf: { algo: 'PBKDF2-SHA256', iterations: 600_000, salt: string /*b64,16B*/ },
    iv: string,              // AES-GCM 12B
    ciphertext: string,      // 加密后的 VaultData JSON（b64）
    updatedAt: number
  },
  'tv.settings': Settings,   // 明文（不含任何密码）
  'tv.audit': AuditLog[]     // 明文（仅操作元数据，默认保留 500 条）
}
```

### 5.2 领域模型

```ts
interface Account {
  id: string;                 // UUID v4
  siteKey: string;            // 站点主键：eTLD+1 或 IP:port
  origin: string;             // 捕获时的精确 origin，如 https://acme.example.com
  siteUrl: string;            // 捕获时页面地址（已剔除 token 类 query/hash，用于「打开登录页」）
  pageTitle: string;          // 捕获时 document.title（已清洗，≤ 60 字）
  titleOverride: string;      // 用户自定义系统名，非空时优先展示（客户站标题常是「登录」）
  faviconUrl: string;         // 图标来源地址，仅作 _favicon 取不到时的兜底（不存图片二进制）
  metaUpdatedAt: number;      // 元信息最近刷新时间
  orgName: string;            // 公司 / 组织（必填）
  personName: string;         // 姓名（必填）
  remark: string;             // 备注（可空）
  loginName: string;          // 登录账号
  password: string;           // 明文仅存在于解密后的内存
  tags: string[];             // 预留：环境/角色标签（生产/测试、管理员/普通）
  favorite: boolean;
  createdAt: number;
  updatedAt: number;
  passwordUpdatedAt: number;
  lastUsedAt: number | null;
  useCount: number;
}

interface VaultData { version: 1; accounts: Account[]; }
```

去重键：`siteKey + loginName`（忽略大小写），冲突时走「更新 / 另存」。命中已有账号时**顺带刷新** `siteUrl / pageTitle / faviconUrl / metaUpdatedAt`（只补空值，绝不覆盖用户已改的 `titleOverride`）。

展示取值链统一收敛到一个纯函数 `resolveDisplay(account)`，列表、popup、编辑页都调它，避免多处写分支：

| 展示位 | 取值顺序 |
| --- | --- |
| 系统名 | `titleOverride` → `pageTitle` → `siteKey` |
| 图标 | Chrome `_favicon/?pageUrl=siteUrl` → `faviconUrl`（`onerror` 兜底）→ 首字母色块 |

### 5.3 加密方案

| 项 | 方案 |
| --- | --- |
| 密钥派生 | PBKDF2-SHA256，600,000 次，16B 随机 salt（WebCrypto，无需第三方库） |
| 加密 | AES-GCM-256，每次写入生成新 12B IV |
| 密钥驻留 | 派生密钥（原始字节）放 `chrome.storage.session`，并 `setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'})` 使 content script 不可读；浏览器退出自动清空 |
| 落盘 | 只有密文；`tv.settings` 中不含任何有效载荷 |
| 忘记主密码 | 无后门、不可恢复（首启明确警告）+ 提供「导出加密备份」作为唯一兜底 |

**为什么不逐条加密**：整库一个 blob 实现简单、写入原子、搜索时一次性解密到内存；逐条加密的收益（大库按需解密）在当前量级（<500 条）不成立。Repository 接口已隔离，将来换 IndexedDB 分片加密不影响上层。

---

## 6. 关键技术点

### 6.1 消息协议（typed + zod）

```ts
type Req =
  | { type: 'VAULT_STATUS' }
  | { type: 'VAULT_INIT';    payload: { masterPassword: string } }
  | { type: 'VAULT_UNLOCK';  payload: { masterPassword: string } }
  | { type: 'VAULT_LOCK' }
  | { type: 'ACCOUNT_LIST';  payload: { siteKey?: string; keyword?: string; scope: 'site' | 'all' } }
  | { type: 'ACCOUNT_UPSERT';payload: { draft: AccountDraft; conflict: 'update' | 'new' } }
  | { type: 'ACCOUNT_DELETE';payload: { id: string } }
  | { type: 'ACCOUNT_FILL';  payload: { id: string } }   // 返回 password，仅此一处
  | { type: 'CAPTURE_DETECTED'; payload: { loginName: string; password: string; meta: SiteMeta } }
  | { type: 'SITE_META_REFRESH'; payload: { id: string; meta: SiteMeta } };  // 填充成功后顺手刷新

// SiteMeta 由 content 侧清洗后上报，background 只做校验兜底
type SiteMeta = { siteUrl: string; pageTitle: string; faviconUrl: string };

type Res<T> = { ok: true; data: T } | { ok: false; code: 'LOCKED' | 'BAD_PASSWORD' | 'NOT_FOUND' | 'FORBIDDEN'; message: string };
```

约定：
- 所有 payload 过 zod，失败直接拒绝（防 content script 被页面劫持后乱发）；
- `ACCOUNT_FILL` 额外校验 `sender.tab` 的 origin 与该账号 `siteKey` 匹配；
- 统一 `{ok, code, data}` 返回，前端不 try/catch 猜状态。

### 6.2 登录捕获（可靠优先，不求全自动）

1. **识别表单**：`input[type=password]` 且可见（`offsetParent` 非空 + `getBoundingClientRect` 有尺寸）→ 找同 `form` 或最近容器里的 `text/email/tel` 输入作为账号框；
2. **触发时机**：`submit` 捕获阶段 + 登录按钮 `click`（部分站点 `type=button` 自行发请求）+ `keydown Enter`；
3. **不判断"登录成功"**：捕获即在右下角弹条（`position: fixed` + Shadow DOM，`z-index: 2147483646`），由用户点「保存」。理由：判断登录成功要靠 URL 变化/错误提示文案，误判率高，且错存密码无害、漏存才痛；
4. **防打断**：弹条不 `preventDefault`、不夺焦点，10s 无操作自动收起（草稿留在面板可恢复）；
5. **多账号/多步登录**（先输账号再输密码、SSO 跳转）：同一次「页面会话」内记住上一个账号框的值，密码框出现时补齐；跨域跳转丢失则退化为只捕获密码框 + 手动填账号。

### 6.3 填充（框架兼容）

```ts
function setValue(el: HTMLInputElement, v: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  setter.call(el, v);                       // 绕过 React 的 value tracker
  el.dispatchEvent(new Event('input', { bubbles: true }));   // Vue v-model
  el.dispatchEvent(new Event('change', { bubbles: true }));  // 部分老框架
}
```
外加：先 `focus()` + 清空再赋值（部分组件库受控）；填充后若开启「自动提交」则点击同容器内 `button[type=submit]` 或派发 `form.requestSubmit()`；填完给 200ms 视觉高亮作为反馈。

### 6.4 站点匹配

```
siteKey 计算：tldts.getDomain(url.hostname) ?? url.host  （IP 直连时保留 host:port）
匹配优先级：① 完全同 origin ＞ ② 同 eTLD+1 且子域相同 ＞ ③ 同 eTLD+1
面板默认只列 ①②；「显示全部」才放开 ③ 与跨站点。
```
同时支持「账号可绑定多个 origin」（同一客户系统有多个域名时，编辑页可追加）。

### 6.5 站点元信息（网址 / 标题 / 图标）

**采集时机**：捕获登录时 + 每次填充成功后（顺手刷新，成本仅一次 DOM 读取）。

| 字段 | 来源 | 清洗规则 |
| --- | --- | --- |
| `siteUrl` | `location.href` | 剔除 `?token=` `?code=` `#access_token=` 等凭据参数；≤ 2048；仅 http(s) |
| `pageTitle` | `document.title` | 压缩空白 → 剥离噪声词（登录/登陆/Login/Sign in/欢迎）与首尾分隔符 → ≤ 60 字；结果 < 2 字回落 `siteKey` |
| `faviconUrl` | `link[rel~="icon"]` 绝对化 → 回落 `/favicon.ico` | 仅 http(s)；≤ 2048；**不转 base64** |

```ts
// core/site-meta/title.ts
const NOISE = /(请?登录|登陆|log ?in|sign ?in|欢迎)/gi;   // 噪声词表可配置，别剥「系统」这类可能是产品名一部分的词
export function cleanTitle(raw: string, siteKey: string): string {
  const t = raw.replace(/\s+/g, ' ')
               .replace(NOISE, '')
               .replace(/^[\s\-_|·—]+|[\s\-_|·—]+$/g, '')
               .trim();
  return t.length >= 2 ? t.slice(0, 60) : siteKey;
}

// core/site-meta/icon.ts —— 图标一律走 Chrome 缓存，不自己发请求
export const iconUrl = (siteUrl: string, size = 32) =>
  chrome.runtime.getURL(`_favicon/?pageUrl=${encodeURIComponent(siteUrl)}&size=${size}`);
```

> 需在 manifest 声明 `"permissions": ["favicon"]`。该接口返回的是浏览器**已缓存**的图标，不产生网络请求、无 CORS/防盗链问题，站点换 logo 也会自动跟上。

**为什么只存图标地址、不存图片**：

- base64 会让单条记录膨胀 2–20KB，1000 条可达 20MB，撑爆 `storage.local` 且每次解锁都要解密一大坨；
- 图标会变，存快照必然过期；
- Chrome 缓存已经解决了「取图」问题，我们只需要记住「从哪个页面取」。

**标题的实际价值**：同一客户常有多个系统（数据平台 / 报表中心 / 管理后台），`eTLD+1` 相同、`siteKey` 相同，靠「图标 + 系统名」才能区分——正好补上「公司 → 人 → 系统」的第三层维度。客户站标题常常只有「登录」，所以允许 `titleOverride` 手工改名（编辑页一个输入框，留空即用自动值）。

**兜底策略**：`_favicon` 拿不到（站点用非常规图标且未被缓存）→ `<img :src="faviconUrl" @error="fallback">` → 首字母色块。色块颜色 = `hash(siteKey) % 8`，同一站点永远同色，不会刷新一次换一个颜色。

### 6.6 自动锁定

- `chrome.alarms` 每 1 分钟检查 `now - lastActivityAt > idleMinutes` → 清 `storage.session` 中的密钥；
- `lastActivityAt` 在 unlock / fill / upsert / list 时刷新；
- 浏览器重启：`storage.session` 天然清空 → 冷启动必锁；
- popup / options / content 面板都监听 `VAULT_LOCKED` 广播，UI 立即切到解锁页。

### 6.7 权限最小化

| 权限 | 用途 | 备注 |
| --- | --- | --- |
| `storage` | 保险库 / 设置 / 审计 | 必需 |
| `alarms` | 自动锁定 | 必需 |
| `favicon` | 读 Chrome 缓存的站点图标（`_favicon/`） | 不产生网络请求 |
| `tabs` | 读当前 tab URL 做匹配、跳登录页 | 仅读 URL |
| `scripting` | 动态注册 content script（按启用域名） | 见下 |
| `host_permissions` | `<all_urls>`（用户可配置缩小） | 上架审核敏感点 |

**降低审核与风险的做法**：默认**不**静态注入全站，首次安装引导用户填写「启用域名」（默认填本公司 SaaS 域名 + `*.域名`），通过 `chrome.scripting.registerContentScripts` 动态注册；同时提供「全站启用（不推荐）」开关。这样插件在客户系统之外不存在，避免误抓个人网站密码。

---

## 7. 安全与合规要点

1. **零网络**：v1 不发任何请求（CSP 收紧为 `default-src 'self'`），代码里不引入任何埋点 SDK。
2. **脱敏日志**：`logger` 统一过滤 `password`/`secret` 字段，生产构建关闭 debug。
3. **用户手势才填充**：不接受页面脚本主动 `postMessage` 触发填充；content 只监听自身 UI 的点击。
4. **剪贴板**：复制密码后 30s 自动覆写空串。
5. **导出**：只导出加密 JSON（用户再设一个备份口令），不提供明文 CSV 导出；导入兼容 Bitwarden/Chrome 明文 CSV（导入后立即加密落盘）。
6. **审计**：记录 `{时间, 账号id, 公司, 站点, 动作(fill/copy/edit), tabId}`，本地保留 500 条，管理页可查「谁在什么时候用了哪个客户账号」——这也是本需求除了省事之外的合规价值。
7. **主密码策略**：≥10 位、禁止与账号密码相同；连续 5 次错误锁 5 分钟（防暴力）。
8. **发布形态**：先内部加载（`chrome://extensions` 开发者模式 / 企业策略强制安装），确认稳定后再考虑商店；商店审核对「密码类扩展」要求较严，需准备隐私说明（数据仅本地存储、不上传）。

---

## 8. 里程碑

| 阶段 | 内容 | 产出 | 预估 |
| --- | --- | --- | --- |
| **M0 脚手架** | WXT + Vue3 + TS + ESLint/Prettier + Vitest；四入口跑通；`pnpm dev` 可加载 | 可运行的空白扩展 | 0.5d |
| **M1 保险库** | CryptoService、Repository、SessionManager；首启设主密码 / 解锁 / 锁定 / 自动锁定 | 安全底座 + 单测 | 1.5d |
| **M2 捕获** | 表单识别、捕获浮条、公司/姓名联想、去重冲突处理、**网址/标题/图标采集与清洗** | 能存下第一条带图标与标签的账号 | 2d |
| **M3 选择与填充** | 浮标 + 面板（搜索/分组/键盘操作）、填充引擎、自动提交、iframe/SPA 适配 | 核心闭环可用 | 2d |
| **M4 管理端** | options：列表（图标+系统名+公司分组、搜索、排序、密度切换）、编辑（可改系统名）、删除、导入导出、设置、审计 | 可交付内部使用 | 2d |
| **M5 打磨发布** | popup 快查、插件图标、i18n(中/英)、错误兜底、性能（大库虚拟滚动）、打包与安装说明 | v1.0 内部发布 | 1.5d |

合计约 **9.5 人日**。M0–M3 完成即可找 2–3 个实施同事试用收集反馈。

### P0 验收标准

- [ ] 在目标 SaaS 登录页输入账号密码并登录，右下角出现捕获条，填公司/姓名/备注后保存成功；
- [ ] 关闭浏览器重开，插件处于锁定态，输错主密码无法进入，输对后列表完整；
- [ ] 同一站点再登录，面板能按公司/姓名/备注关键字筛出该账号，点击后账号密码均被正确填充且能登录成功（含 Vue/React 受控输入）；
- [ ] 跨站点账号默认不出现在面板（除非开「显示全部」）；
- [ ] 同一客户的两个系统（如「数据平台」与「报表中心」）在列表中靠图标 + 系统名可区分；
- [ ] 站点无图标时显示首字母色块，且刷新多次颜色不变；
- [ ] 查看 `chrome.storage.local` 原始内容，**找不到任何明文密码，也没有 base64 图片**；
- [ ] 15 分钟无操作后自动锁定，面板/管理页同步变为锁定态。

---

## 9. 后续扩展（架构已预留）

| 方向 | 落点 |
| --- | --- |
| 团队共享客户账号 | `Repository` 实现切换为 `ServerRepository`：密文 blob 上传后端，客户端用「团队密钥」二次加密（服务端零知识）；`Account` 已有 `orgName`/`tags` 可直接做权限维度 |
| 与 SaaS 组织数据联动 | 用 `orgId` 替换/补充 `orgName`，拉取组织列表做下拉，避免手打不一致 |
| 账号健康度 | `passwordUpdatedAt` + 客户改密后登录失败提示「密码可能已更新」；弱密码/重复密码检测 |
| 多人协作审计 | 审计日志改为上报后端，形成「客户账号使用台账」 |
| 多看板 | sidepanel 常驻，列表 + 一键切换 + 当前是谁 |
| 自动登录（含二次验证） | 填充策略插件化（`FillStrategy`），按站点注册脚本适配特殊登录流程 |
| 多浏览器 | WXT 一条命令出 Firefox/Edge 包（Firefox 需验证 MV3 差异） |

---

## 10. 待确认（不影响开工，按默认值先做）

| # | 问题 | 默认假设 |
| --- | --- | --- |
| 1 | 客户系统域名是否固定？（决定权限能否收窄到 `*.你们的域名`） | 固定，但允许用户自行添加域名/IP:端口 |
| 2 | 是否需要同事之间共享同一客户账号？ | v1 不做，仅本地；预留 Repository 切换点 |
| 3 | 浏览器范围 | Chrome + Edge（Chromium 内核）；Firefox 后续 |
| 4 | 是否需要「填充后自动提交」 | 支持，但默认关闭，用户可勾选 |
| 5 | 账号数量级 | < 1000 条（仅存图标 URL 不存图片，约 1–2KB/条，总量 < 2MB），`storage.local` 足够；超过再换 IndexedDB |
| 6 | 是否要审计台账（谁用过哪个客户账号） | v1 本地记录，够用；后续上报 |

---

## 附：主要依赖

```
wxt@^0.20  @wxt-dev/module-vue
vue@^3.5   vue-router@^4   pinia@^2
element-plus@^2
zod@^3  tldts@^6  nanoid  dayjs
tailwindcss/unocss
typescript@^5  eslint@^9  prettier  vitest  @webext-core/fake-browser
```
