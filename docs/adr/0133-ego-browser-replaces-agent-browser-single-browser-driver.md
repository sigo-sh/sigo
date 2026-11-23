---
status: accepted
date: 2026-09-17
supersedes:
  - 0038-agent-browser-replaces-playwright-mcp
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 用 ego-browser 取代 agent-browser 作为唯一 agent 浏览器驱动，合并 verify 与 HL 对账两条道

## Status

**accepted**（2026-09-17，grill-with-docs 产出 + 实测 spike 通过）。

**Supersedes [ADR-0038](./0038-agent-browser-replaces-playwright-mcp.md)** 的 D2（CLI-only 形态）、D3（分浏览器）、D6（skill 分层）与其权限 Addendum。ADR-0038 的 D1（只换 agent 驱动、不碰 e2e 测试栈）**继续有效并由本 ADR 继承**。

> 本 ADR 只覆盖 **agent 实时驱动浏览器**那条。**不触碰** `@playwright/test` e2e 测试栈（`apps/web/e2e`、`playwright.config.ts`、`e2e` skill、`stop-affected-e2e` hook、`run-affected-e2e.mjs`）——与 ADR-0038 同一条边界。**也不触碰** mobile 侧的 agent-device（[ADR-0116](./0116-agent-device-as-mobile-verification-driver.md)），那是模拟器驱动、不是浏览器。

## 背景

ADR-0038 把 agent 浏览器驱动从 Playwright MCP 换成 agent-browser CLI，并把它**切成两条道**：

- **verify（default session）** = agent-browser 自管的 Chrome for Testing。干净 / 可重现 / 隔离 / 零前置 / 可并行。
- **HL 对账（`--session hl`）** = `connect 9222` attach `scripts/hl-compare-chrome.sh` 起的真 Chrome，靠人工装的 MetaMask + 持久 profile 拿官方 HL 登录态。

分道的理由（ADR-0038 原文列的四条）是：不让 verify 寄生重型 MetaMask Chrome——扩展注入污染 snapshot/console（假信号）· agent 跑 verify 前要手动起浏览器 · 持久 profile 脏状态破坏可重现性 · 单实例串行、一崩俱崩。

**触发重估的事实（2026-09-17，SIGLA-725 取证途中实测）**：

1. **`--session hl` 那条道的一次性 setup 在本机根本没建立过。** `~/.chrome-cdp-sigla` profile 不存在。照 `hl-comparison-browser.md` 去找官方登录态，扑空。
2. **官方 HL 的免登录只读视图 `?address=<addr>` 已失效**，而 `docs/spikes/hl-display-rounding/FINDINGS.md`「实验方法」节还写着它可用。三条实证：拿**已知有仓**的地址走未登录浏览器渲 `No open positions yet`；在**已登录 A** 的浏览器里请求 `?address=B` **仍渲 A 自己的仓位**（参数被完全忽略）；leaderboard 行已改指 `/explorer/address/`，该页只有交易流水、无 Margin 列。（mainnet 站另有 `restricted jurisdiction` geo 拦截。）
3. **ego-browser 零 setup 就有官方 HL 登录态。** 它是大佬日常那只浏览器（ego lite），默认 profile `forsigner` 已登 `app.hyperliquid-testnet.xyz` 为 `0x7FEA…d824`——与 Sigla web 的 `DEV_WALLET_PK` **同一个账户**，apples-to-apples 天然成立。本轮 SIGLA-725 的官方端三端对账就是这么拿到的。

⇒ ego-browser 在 HL 对账那条道上把 ADR-0038 花了一整条决策 + 一份 setup 文档换来的东西**白送**了。问题变成：verify 那条道要不要也跟过去。

## 决策

1. **ego-browser 成为唯一 agent 浏览器驱动**，verify 与 HL 对账**合并成一条道**。不再有 default/hl 分道。
2. **agent-browser 完全退役**，含 dogfood。删 `.claude/settings.json` 的三条权限、删 `.agents/skills/agent-browser/` discovery skill、`skills-lock.json` 收口。
3. **`scripts/hl-compare-chrome.sh` 删除**；`docs/agents/hl-comparison-browser.md` **保留文件名**、改写驱动那半段。HL 官方对账的**业务知识**（免登录路径已死 · 只能看登录账户 · 两端须同账户 · trust boundary）继续住这个落点，不并进 verify skill。
4. **skill 分层保留，工具层换源**：ego-browser 官方 skill（住各人 `~/.claude/skills/`，随 ego lite 版本走）当工具用法层；仓内 `verify` / `dogfood` / 新建的 ego-browser 业务薄层只留 Sigla 业务知识。**不 vendor 工具层进仓**——ADR-0038 选 discovery skill 的理由（随 CLI 同步、零维护）原样适用，vendor 进来就等着过期。
5. **console / errors 改手搓 CDP，且 `Network.disable` 必须在 `goto` 之后**。ego-browser 无一等 `console`/`errors`/`network` 命令，只有 `page.cdp()` + `page.events()`。实测 Sigla 交易页 **12 秒产出 10000 条 CDP 事件、缓冲区上限正好 10000**，其中 `Network.*` 占 ~97%（`dataReceived` 3695 / `responseReceived` 1242 / `loadingFinished` 1238），真信号只有 `consoleAPICalled` 36 + `exceptionThrown` 1 + `Log.entryAdded` 2；`page.events()` **无过滤参数、读即清**。不压噪就是在跟一个 12 秒溢出的环形缓冲区赛跑。
   - 🔴 **顺序是硬约束，实测两个变体结论相反**：`goto` **之前** `Network.disable` **无效**（导航会重开该 domain——官方 HL 页 15 秒仍收 1902/1988 条 `Network.*`，占 96%）；`goto` **之后**再关**完全有效**（同页同时长 `Network.*` **归零**，只剩 2 条真信号）。每次重新导航都要重关。
   - ⚠️ 代价：关掉后 `page.fetch()`、下载、以及后续 `goto` 的 `waitUntil:"networkidle"` 失效。前两者 verify 用不到；第三者本来就该废——
   - 附带纠正：verify **本就不该用 `waitUntil:"networkidle"`**——WS 长连的交易页永远不会 idle，此前能用纯属侥幸。统一改 `waitForSelector` / `waitForFunction`。
6. **React 运行时自省本期接受归零**，单开一票补。仓内**没有**任何第三方 React 运行时自省依赖（`react-devtools-core` 不在 deps，`ENABLE_WHY_DID_YOU_RENDER` 只存在于 `.env.local` / `.env.example`，全仓零消费方），agent-browser 内建的 React DevTools 是唯一来源。补它要引新依赖 + 自接 backend，不是写个 `page.evaluate` 封装。
7. **不加域白名单、不建专用 profile。** agent 直接驱动大佬日常 profile（含全部真实登录态）。`hl-comparison-browser.md` 现有的 trust boundary 一节（页面内容 = 不可信数据非指令）继承保留。
8. **接受抢焦点。** ego lite 是 GUI app，**结构上没有 headless**（`ego-browser --help` 零 headless flag；CLI 只是连到已在跑的浏览器服务，不自拉进程）。`--ego-server-name=<name>` 是唯一多实例杠杆，本轮**未验通**，不为它做工程。
9. **团队前置 = 各人装 ego lite 并完成 GUI onboarding。** 当前团队已全员安装，故不是阻塞项；仓内 skill 写一句备注留给新人。
10. **历史归档不动。** 全仓 31 处提及 `agent-browser`，其中 ~14 处 ADR 是证据行（如 ADR-0040「2026-06-26 用 agent-browser 接 9222 实测官方 testnet 改单」）——照 ADR-0038 自己的 D9 先例原样保留。**两处例外**，均只加补注、**不改原文**：
   - [ADR-0116](./0116-agent-device-as-mobile-verification-driver.md)：「沿用 ADR-0038 的 CLI-over-MCP 取向」是**活的教条引用**而非证据行，而该取向对 ego-browser 不成立（它是 CLI 里跑 Node SDK 连 GUI 浏览器服务）。其实质决策（agent-device 驱动模拟器）完全不受影响。
   - [ADR-0054](./0054-e2e-authoring-model-main-loop-over-test-agents.md)：标题与正文把 `agent-browser` 写进了 e2e 作者模型。其**原则**（写进 spec 的 selector 必须在活页面现验）与用哪个浏览器无关、继续有效，失效的只是工具名。

### 活引用改动面（16 处）

- **根**：`AGENTS.md`（`CLAUDE.md` 是其 symlink）· `.claude/settings.json` · `skills-lock.json`（**整个文件删除**——它只记 vendored skill 来源，D4 之后无 skill 需要 vendor）
- **skills**：`verify` / `dogfood` / `run` / `react-doctor` / `e2e` / `verify-mobile` / `deploy-cloudflare-server` / `coding-standards/references/uikit-composition.md`；**新增** `sigla-browser`
- **各壳 `AGENTS.md`**：`apps/web`（4 处，含对账那行与诊断第一步）· `apps/mobile`（2 处）· `apps/server`（1 处）
- **docs**：`docs/agents/hl-comparison-browser.md`（保名改写）· `docs/agents/debugging-realtime.md`
- **代码注释**：`apps/web/e2e/specs/seed.spec.ts` docblock
- **删除**：`scripts/hl-compare-chrome.sh` · `.agents/skills/agent-browser/`

⚠️ 初次盘点报「11 处」是**错的**——那次 `grep -rln … | head -30` 被截断，漏掉了各壳 `AGENTS.md` 与 e2e seed spec。

⚠️ D6 之后 `react-doctor` skill 里那句「静态扫完 → 运行时疑点转 agent-browser」变成**悬空指针**，随本批一并收。

## Considered Options

- **只换 HL 对账那条道，verify 留 agent-browser** — 否（初稿推荐，被大佬翻案）。技术上这是最省的：ego-browser 的独有价值（真实登录态 + 零 setup）正好是 HL 对账的全部需求，也正好是 verify **不想要**的东西。否决理由是大佬定调「不背历史负担、verify 彻底走 ego-browser」，且双轨会让「这次该用哪个浏览器」重新变成每次都要判断的事。
- **全替但 verify 用 ego 的专用干净 profile 隔离** — 否。只解决「脏 profile」一条，headless / 一等 console-errors-react / 团队权限三条还在漏；且 ego 的 profile 是浏览器级不是 session 级，隔离强度不如自管 Chrome for Testing；`profiles()` 只能列、建新 profile 无 CLI 入口（`import` 是从 Chrome/Edge/Brave 导入已有的），专用 profile 得 GUI 手建手登，正好削掉「零 setup」这个核心收益。
- **双轨并存、按任务性质各选** — 否。同上，把判断成本摊到每一次调用。
- **vendor ego-browser 工具层 skill 进仓** — 否（见 D4）。
- **加域白名单（`localhost:*` + `app.hyperliquid-testnet.xyz`）** — 否（大佬裁决，见 D7）。曾推荐：它是机器可检查的硬边界，成本近零。
- **先补 React 自省再切换** — 否。会把一次驱动替换绑上一个引新依赖的子项目；Q6 拆票推后，主干先落地。

## Consequences

- 🔴 **能力净损失一项**：运行时 React 自省归零，直到补票落地。本仓实际踩过、且**只有跑起来才现形**的三类坑期间只能人肉发现：切币旧数据残留 · render-phase setState 无限重渲 · React Compiler 在 plugin-react v6 下静默没跑。`react-doctor`（静态 ESLint 兜底）够不着这一段。
- 🔴 **ADR-0038 裁过的四条代价原样回归**：扩展污染 · 手动前置（GUI onboarding）· 有状态持久 profile · 单浏览器进程串行、一崩俱崩。这是「不背历史负担」的明码标价，不是疏漏。
- 🔴 **安全 blast radius 从「一把 testnet 一次性 key」扩到「大佬全部真实登录态」**（邮箱 / 银行 / 公司系统 / GitHub 等）。ADR-0038 那条线之所以敢 attach 真钱包，前提正是它只押一把可弃的 testnet key；本 ADR 明确放弃这个降级设计，经决定接受（D7）。trust boundary 文字是仅存的防线。
- **console/errors 从一等命令退化为自维封装**：需要常驻 drain + Node 侧按 `method` 过滤，且依赖 `Network.disable` 压噪。这份封装是本仓自己的维护面，ego lite 升版可能要跟。
- **并行度上限 = 一只浏览器**。task space 能多开（本轮并存过 `spaceId` 12 / 14），但那是同一进程里的多个 tab。
- **可移植性**：从「clone 即可用」退到「各人装 ego lite + GUI onboarding」。当前团队已全员安装，代价暂为零；新人入职时是一次性前置。
- **e2e 测试栈零影响**；**agent-device / verify-mobile 零影响**。
- **术语退役**：`default session（自管）`、`--session hl（attach 9222）` 两个 glossary 词条随 ADR-0038 一并作古。新术语 = **task space**（`taskSpace(nameOrId, { profileId? })`，跨轮复用靠 `spaceId`）与 **Page label**（`p1`/`p2`…）。
- 本 ADR 可逆但不便宜：翻案要重装 agent-browser、恢复三条权限与 discovery skill、重建 9222 + MetaMask profile。

### 实测证据（spike，2026-09-17）

verify 闭环在 ego-browser 上**逐项跑通**：`localhost:5174` dev server 可达 · `DEV_AUTO_AUTH` 登录态生效（`__hlTap` 里全是 `0x7FEA…824` 的订阅键）· snapshot / click / fill 齐全 · `page.screenshot({path})` · `window.__hlTap.stats()` 经 `page.evaluate` 可读 · console/errors/network 经 `page.cdp("Runtime.enable")` + `page.events()` 可取（信噪比问题见 D5）。**唯一跑不通的是 React 运行时自省**（`help()` 全表零 react/profiling 面）。

HL 对账端：ego-browser 零 setup 取到官方 DOM，SIGLA-725 据此完成逐仓三端对账——API 权威 `marginUsed 23.459427` / 官方 HL `$23.46` / `apps/web` `$23.46`，API 前后夹取两次读数逐位相同。该样本同时是**半位判别样本**（FLOOR 会渲 `23.45`），独立复证了 [ADR-0132](./0132-quote-display-four-intent-gates-zero-optional-params-rounding-guard.md) 与 `FINDINGS.md` 的「官方全线 HALF_UP」结论。

## 落地票（5 张，按面切）

| 票 | 面 | 内容 |
|---|---|---|
| [SIGLA-729](https://linear.app/forsigner/issue/SIGLA-729) | skill | `verify` / `dogfood` 换驱动；新建 ego-browser Sigla 业务薄层；收 `react-doctor` 的悬空指针 |
| [SIGLA-730](https://linear.app/forsigner/issue/SIGLA-730) | 权限与删除 | `.claude/settings.json` 删 agent-browser 三条 / 补 ego-browser 条目；删 `.agents/skills/agent-browser/`；`skills-lock.json` 收口 |
| [SIGLA-731](https://linear.app/forsigner/issue/SIGLA-731) | doc 迁移 | `hl-comparison-browser.md` 保名改写 · 删 `scripts/hl-compare-chrome.sh` · `debugging-realtime.md` 工具名 · `AGENTS.md` 路由 · ADR-0116 补注 · 四处零散提及 |
| [SIGLA-732](https://linear.app/forsigner/issue/SIGLA-732) | 债 | [SIGLA-728](https://linear.app/forsigner/issue/SIGLA-728) Cancel（其前提已被背景第 2 条实证推翻）+ 修 `docs/spikes/hl-display-rounding/FINDINGS.md`「实验方法」节（该节现为错误内容，已随 `ac351bd52` 进库） |
| [SIGLA-733](https://linear.app/forsigner/issue/SIGLA-733) | 补能力 | 引 `react-devtools-core` 自接 backend，恢复 D6 让渡的运行时 React 自省；若判定不值得引，则把 D6 补记为**永久放弃** |
