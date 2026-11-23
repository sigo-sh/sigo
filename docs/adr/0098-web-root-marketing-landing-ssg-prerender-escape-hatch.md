---
status: accepted
date: 2026-08-16
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0098: `sigla.pro/` 落地页化 —— prerender 白名单从「只预热 head」升级为「真渲染」+ 根壳 ClientOnly 逃生口

- 状态：Accepted
- 日期：2026-08-16
- 决策者：founder / web shell
- 关联 spec：[berthlab/berth#140](https://github.com/berthlab/berth/issues/140)（实现票 #141~#146）
- 关联：**部分 supersede** [ADR-0064](./0064-web-deploy-cloudflare-mainnet-production-develop-testnet-staging.md)（仅 §7 的「testnet 传 `PRERENDER_PAGES=0` = 全站不预渲染」这一条被 D6 取代——白名单从此两档，`/` 恒预渲染；0064 的其余决策——双环境两 Worker / Workers Builds / 构建期 env / robots 分支 / 并发崩根治——全部继续有效）、[ADR-0070](./0070-web-server-runtime-dev-prod-parity-shared-handler.md)（**不做运行时 SSR** 的否决继续成立，本决策是它的边界内解法）、[ADR-0061](./0061-mockup-restoration-contract.md)（mockup 两轴还原契约）、[ADR-0049](./0049-jsx-back-to-shells.md)（整页归壳）

> **2026-08-23 修订**：[ADR-0105](./0105-landing-ready-locale-release-contract.md) 取代 D8 的
> 「V1 纯英文限制」，建立 Landing-ready Locale 发布契约；本 ADR 的静态 landing、独立 SPA shell
> 与构建期 prerender 方向不变。

## 背景

`sigla.pro/` 此前是一条裸 redirect：`/` → `/en-US/trade/ETH`。产品因此**没有门面**——没有一个页面回答「Sigla 是什么、为什么用它」，没有可被搜索引擎收录、可被社交分享、可承载增长转化的入口。

要做落地页，第一个问题是**怎么渲染**。三个目标（SEO 收录 / OG 分享卡 / 首屏速度）都要求「响应 HTML 里直接有内容」，而本壳自 ADR-0083 D2 起是**纯静态**：`apps/web` 没有 Worker 脚本、没有 SSR 运行时。

直觉答案是「上 SSR」。ADR-0070 已经从四个角度否决过运行时 SSR，其根因是**交易面的模块图假定浏览器环境**（Privy / wagmi / WS transport 在模块顶层就碰 `window`/`navigator`），把它搬上服务端是一场全 app 的 client/server 边界工程。这个理由今天一字未变。

但它**只对交易面成立**。marketing 落地页是一张零 web3 依赖的静态页面——它没有理由被交易面的约束绑架。

## 决策

**`/` 换成 marketing landing，渲染走构建期 prerender（SSG）；复用存量 TanStack Start prerender 管道，白名单加 `/`，并在根壳开一个按 routeId 生效的 `ClientOnly` 逃生口，让 landing 路由（且只有它）被服务端真的渲染出来。**

### D1. 拓扑：只有裸根变，`/{locale}` 及以下一律不变

`/` = landing。`/{locale}` 根仍重定向进默认交易页，所有 app 深链行为逐字不变。不建 `app.` 子域（零存量用户，2026-08-09 确认，无迁移垫片需求）。

### D2. 渲染 = SSG，不是 SSR

`vite.config.mts` 的 `pages` 白名单加 `{ path: "/", prerender: { enabled: true, outputPath: "/landing" } }`（落点见 D5）。

**白名单的语义因此分成了两档**，这是 ADR-0064 §7 之后的新事实：

| 档 | 页 | 产物里有什么 |
|---|---|---|
| 只预热 `head` | 8 个 `/{locale}/trade/{coin}-USDC` | route 级 title/description/OG；`<body>` 是 BootFallback（正文照旧 client 挂载） |
| **真渲染** | `/` | 完整 hero / 板块 DOM，零 JS 可读 |

差别不在白名单，在**根壳有没有让这一条路由通过**。

### D3. 逃生口 = 按 routeId + 非壳模式的双条件

`routes/__root.tsx` 的 `RootDocument` 此前无条件渲 `<ClientOnly><Suspense><AppRoot/></Suspense></ClientOnly>`——AppRoot 是 lazy 且带整张 web3 模块图，服务端永远只吐 BootFallback。现在加一条判断：**匹配到 landing routeId 且不处于 SPA 壳渲染**时，直接渲 `<Outlet/>`。

两个条件缺一不可：

1. **按 routeId**，不是按「有没有 web3 依赖」这种测不出来的性质。landing 零 web3 依赖是它**能**走这条路的前提（写进 `LandingPage.tsx` 的硬约束注释），不是判据本身。
2. **`!router.isShell()`**。SPA 壳（`_shell.html`）是所有未预渲染路由的静态回退，必须停在「ClientOnly fallback」那一态——客户端首渲对任何路由都是这一态，两边逐字相同才没有 hydration mismatch。壳模式下子 match 的 `ssr` 被 router-core 强制为 `false`，`<Outlet/>` 会渲成空：漏掉这条判断，壳里既没有 landing 也没有 BootFallback，deep link 首屏黑窗（ADR-0019 治过的那个）直接复发。

### D4. `spa.maskPath` 必须离开 `/`

TanStack Start 的 post-build 把 SPA 壳当作一个 page **追加**进 `pages`，而 prerender 的任务去重键是 **path**。`spa.maskPath` 默认值恰好是 `/`——与 landing 同路径 ⇒ 先入队的 landing 把壳整个吞掉 ⇒ `_shell.html` 根本不生成。改成 `/en-US/trade/ETH`：壳内容与路径无关（子 match 一律 `ssr:false`），只有 `<head>` 跟着走，deep link 引导期的标题因此与改动前一致。

### D5. landing 产物落 `/landing/`，`/` 由 Worker 侧 rewrite 接过去（`_redirects` 走不通）

静态宿主上 `/` 只会去取根 `index.html`，而 CF 的 `not_found_handling: "single-page-application"` **硬编码**也回退到 `/index.html`——两者只能有一个赢，且没有指定别的文件的配置口。

**根 `index.html` 留给 SPA 回退壳**（`cf-postbuild` 照旧 `_shell.html → index.html`，与 landing 化之前逐字节相同）；**landing 产物改落 `/landing/index.html`**（vite prerender 的 `outputPath`；渲染的仍是路由 `/`，`outputPath` 只改产物落点）；`/` 由 Worker 侧的一条 rewrite 接过去。

🔴 **`_redirects` 的 200 代理在 Workers Static Assets 上不生效——两次 staging 实测，两种写法都退化成 3xx**（2026-08-16，记在这里防止有人再试）：

| 试法 | 结果 |
|---|---|
| `/{locale}/*  /_shell.html  200`（landing 占根 index.html） | `307 → /_shell`；地址栏被改写 ⇒ client router 拿到不存在的 `/_shell` ⇒ **每条 app 深链都废** |
| `/  /landing  200`（本节这版） | `307 → /landing/`；**首页 URL 变成 `/landing/`** |

CF 文档的支持表把 Proxying(200) 标 ✅，实际行为不是。故 `_redirects` 整个从方案里拿掉（`cf-postbuild` 不再写它，有单测钉住）。

**接线改由一个极薄 Worker 做真 rewrite**（`assets.binding` + `main`，全部逻辑只有「`/` → `/landing/` 后交给 `env.ASSETS`」）。这不与 ADR-0083 D2「`apps/web` 回归纯静态」冲突：那条决策要防的是**web 壳承载 API 面 / 密钥 / 服务端状态**，一个 URL rewrite 一样都不沾，且 `apps/web` 本来就跑在 Workers 上、只是没有脚本。深链继续走 `not_found_handling`（已实测正确的那条路径），Worker 不碰。

另外两条纪律仍然成立：**绝不能写 `/* → …`**（CF 明文「Redirects are always followed, regardless of whether or not an asset matches」，通配会连 `/assets/*.js` 一起吞）；`/landing/` 自身可达但无任何入口指向，`robots.txt` 加 `Disallow: /landing`、`/` 自带 `rel="canonical"`，不构成重复内容。

⚠️ **这一条只能在 CF 上验**，本地与 e2e 都观察不到。每次部署到新环境后的三条反向断言（见「后果」节）是它唯一的闸——上面那两次事故都是被它抓住的。

### D6. `/` 恒预渲染，**不受 `PRERENDER_PAGES` 管**（修订 ADR-0064 §7）

白名单从此有两档，判据不同：

| 档 | 受 `PRERENDER_PAGES=0` 影响？ | 为什么 |
|---|---|---|
| `/` landing | **否，恒开** | 预渲染期**一次 HL 都不打**（行情是 ClientOnly + lazy 的客户端岛，服务端不求值），成本约等于零 |
| 8 个 trade 页 | 是，staging 摘掉 | 纯 SEO 资产，staging 本就 noindex ⇒ 零损失 |

`PRERENDER_PAGES=0` 当初立的理由是**「省 8 个 trade 页的构建时间 + 消掉多页 burst 打 HL」**（ADR-0064 §7），这条理由对 landing 一条都不成立。把 landing 一并摘掉换来三个纯损失：staging 首页退化成 CSR（先转一圈 loading）、staging 与生产不同构、以及 D7 那道构建门在**最常跑的那条构建路径上没有产物可断**（CI 的 production-build 步骤也传 `PRERENDER_PAGES=0`）。

因此 staging 与生产在 `/` 上**同构**：两边都产出 `/landing/` + `cf-postbuild` 写那一条 `_redirects`。附带收益（已兑现）：D5 那套「只能在 CF 上验」的代理，先在 staging 上被真实流量走一遍——第一版设计正是这样在 staging 上暴露的，而不是 mainnet 首发即首炸。

（**testnet 仍 noindex**：`cf-postbuild` 照旧写 `X-Robots-Tag: noindex` + 覆盖 `robots.txt`，与预渲染开关正交。）

### D7. 一道新缝：产物层构建门

`scripts/assert-landing-prerender.mjs`（`postbuild` 自动跑，**无跳过分支**）断两件事：landing 产物 `dist/client/landing/index.html` 含真实 hero 文案 + 路由级 SEO meta 且不含 BootFallback 槽；`_shell.html` 反过来。

**为什么必须是产物层**：给 landing 加一个碰 `window` 的 import、或把逃生口改回 `ClientOnly`，**页面在浏览器里照样好好的**（CSR 会渲出来）——e2e 抓不到，SEO 悄悄归零，没人会发现。这是本 spec 唯一一条新缝（其余靠既有 e2e + unit 两层）。带 `--self-test` 红绿环证明闸咬得动。

### D8. 视觉与文案

视觉权威 = `docs/design-system/mockups/Sigla/Home.html`（源文件；根目录 `mockups/Home.html` 是同一页的自包含打包产物）。按 ADR-0061 两轴：结构/层级照稿高保真，色彩/px/字体译成 theme.css 语义 token + uikit 既有件。**V1 纯英文、不进 Lingui catalog**（首页 i18n 是独立议题）。

### D9. THE BOARD：真数据或省略

hero 右侧行情板在客户端 hydrate 后接真实数据——perp 行走 HL `/info` HTTP 轮询（~3s，**不上 WS**：`HyperliquidTransport` 不进 landing chunk），event 行走既有 BFF trending 端点前 3 条，sparkline 走一次性 candle 快照。删掉设计稿的 "sample data" 角标。**不上假数据**（团队既往口径）。数据消费只走各 context / shared-kernel 的 published 门；金融算术全程 BigNumber。

## 考虑过的方案

- **运行时 SSR / server functions**：ADR-0070 的四角度否决继续成立，且 landing 根本不需要 per-request 渲染——它的内容对所有访客相同。弃。
- **`not_found_handling: "404-page"`**（`404.html` = SPA 壳）：能让 `index.html` 干净地留给 landing，但所有未预渲染的 app 路由会返回 **404 状态**——包括不在白名单里的 `/{locale}/trade/{coin}`。给正常页面撒谎的状态码，弃。
- **让 SPA 壳直接当 landing**（壳里就渲落地页正文）：一份 HTML 同时服务 `/` 与所有 deep link ⇒ 每条深链先闪一屏落地页 + hydration mismatch。弃。
- **`_redirects` 写 `/* → /_shell.html`**：见 D5，会吞掉静态资源。弃。
- **`app.sigla.pro` 子域拆分**：为一张落地页付一整套域名 / CORS / Privy allowed origins 的代价。弃（spec 显式 out of scope）。

## 后果

- ✅ `/` 有了零 JS 可读的真实 HTML：SEO / OG / 首屏三个目标一次满足，且没碰 ADR-0070 的否决根因。
- ✅ 白名单从此有两档语义，扩到别的静态页（未来的 docs / about）只是加一条 + 让路由通过逃生口。
- ⚠️ 根壳多了一条按 routeId 的分支——**它是唯一的逃生口**，再加页要走同一条判断，别在别处复制第二套。
- ⚠️ 回退链从「CF 单条 `not_found_handling`」变成「`not_found_handling` +（只管 `/` 的）一条 `_redirects`」，多了一个只能在 CF 上验的环节。**每次部署到新环境都必须跑这三条反向断言**（第一版设计就是被第 2 条抓住的）：
  1. `curl -s <origin>/` 含 `Trade everything.`、不含 `data-boot-slot="client-only"`；
  2. `curl -sI <origin>/{locale}/portfolio` 返回 **200**（不是 3xx、`location` 不出现）、body 含 BootFallback；
  3. `curl -sI <origin>/assets/<任一>.js` 返回 `content-type: text/javascript`（没被代理成 HTML）。
- ⚠️ landing 走在 `AppRoot` 之外 ⇒ 没有 I18nProvider / React Query / auth provider / 观测埋点。要用其中任何一个，必须自己在 landing 侧显式装配（THE BOARD 的客户端岛就是这么做的），不能指望壳。
