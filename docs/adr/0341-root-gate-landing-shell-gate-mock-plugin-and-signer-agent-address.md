---
status: accepted
date: 2026-11-19
supersedes: []
amends:
  - 0323-trading-kernel-platform-runtime-trading-signer-single-source-and-root-gate
superseded_by: []
amended_by: []
codified_in:
  - AGENTS.md
---

# 0341. ADR-0323 落地修订：壳非渲染代码开 `/shell` 门、壳 mock 闸落为本地 ESLint 插件、交易 signer 契约带 `agentAddress`

Date: 2026-11-19

## Status

Accepted（2026-11-19）。SIG-49 子票 SIG-104 / SIG-105 / SIG-111 落地时偏离了 [ADR-0323](./0323-trading-kernel-platform-runtime-trading-signer-single-source-and-root-gate.md) 原文的三处，当时以「落地注」追加在 0323 正文里；[ADR-0333](./0333-adr-immutable-after-merge-living-docs-hold-current-rules.md) 起合入后正文冻结、修订一律写新 ADR，合 develop 时（SIG-109）把三段落地注原样移到本文，0323 正文恢复原状。

- **修订** `0323-trading-kernel-platform-runtime-trading-signer-single-source-and-root-gate` §4（交易 signer 契约）与 §5（包根门与壳测试 mock 闸）。

## 背景

ADR-0323 §5 只给 context 包留了 `.`（两壳 headless，只放 `use*` / `*Provider` / 运行时装配名）、`/server`（Worker）与 `/testing` 三扇门；§5 写明壳测试 mock 包根由 ESLint `no-restricted-syntax` 拦；§4 的 `TradingSigner` 契约只写了 `exchange` / `dispatchL1` 与 nonce 重试。三处在落地时都撞上了原文没想到的事实，见下。

## 决定

1. **壳的非渲染代码走第四扇门 `./shell`**（SIG-111）。boot 装配工厂、事件回调 / 命令式流程里的纯函数、壳要 `instanceof` 的错误类不是 `use*` 能承载的形态，也不该去吃 Worker 门 `/server`（门后有 D1 / SIWE 等 Worker 实现，会拖进壳的类型检查与 bundle）。context 包按需开 `./shell`：只给 `apps/web` / `apps/mobile` 的非渲染代码，`arch-headless-purity` 按 `/server` 同规格禁 react 与 web 栈、另禁 `cloudflare:`，只放壳确有消费的名字；渲染期派生仍一律走 `.` 门 hook。`/server` 收回到 Worker 壳与其它 context 的 infrastructure；本地 ESLint 插件 `shell-no-server-gate` 拦 web / mobile 壳生产代码 import `@sigla/<pkg>/server`（测试 / fixture 放行；`apps/desktop` 的 Electron main / 执行器是 node 运行时，不罩）。
2. **壳测试 mock 包根闸落为本地插件 `shell-context-root-mock`**（SIG-104，`tooling/eslint-rules/`），不用 `no-restricted-syntax`：该 key 在本仓多处覆写，选择器也表达不了逐文件 baseline。baseline 按「文件 → 包根」冻结（落地时 273 文件，非 context 包的 mock 不计），罩面 `apps/**` 全部 TS 源（测试 helper 也写 `vi.mock`），`vi.doMock` / `vi.mock(import())` 同咬。两份 baseline（包根导出 + 壳 mock）的过期与只减不增由 `pnpm arch:root-gate` 对账（对照 `origin/develop`）。
3. **`TradingSigner` 契约多一个 `agentAddress`**（SIG-105）：写口回执要报签名者（ADR-0187），收走 `agentWallet` 后各 repo 无处读地址。registry 由 `useTradingSigner` 按 platform runtime 一份（`WeakMap`，网络 / 过期取自 `platformRuntimeSlot`），不另立 account runtime slot。壳展示下单费率用 `@sigla/account` 的 `useOrderBuilderFee()`；非 React 的壳代码（mobile 配对、e2e 替身）与浏览器侧交易 context 的 infrastructure 经 `/server` 门调 `builderFeeField`（`.` 门只放 `use*`，纯函数进不去）。闸用 ESLint `no-restricted-properties`。nonce 重试包住 `exchange` 全部方法（user-signed action 同按 nonce 去重，冲突即未执行，包进来同样安全），`dispatchL1` 额外认 `{status:"err"}` body 里的 nonce 冲突原句；会话无交易身份（登出 / 断开）时 registry 清空，同 agent 重登按新 provider 重建。bot 的 order gateway 入参没有 venue，按 HL asset-id 号段反推（[asset-ids](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/asset-ids)）；bot 目前只下 perp / spot、两者策略相同，接 outcome 前须改成调用方显式传 venue。

## 考虑过的选项

- **壳非渲染代码继续吃 `/server`**：Worker 实现被拖进壳的类型检查与 bundle，门的语义（Worker 消费）也被稀释。否决。
- **纯函数包成 `use*` 塞进 `.` 门**：boot 期与事件回调里不能调 hook，且名字合规不等于语义合规（ADR-0323 §5 判据按名字，不建类型程序）。否决。
- **`no-restricted-syntax` 拦 mock**：多处块覆写同一 key，后写的块会吞掉前面的选择器，也做不了逐文件 baseline。否决。

## 后果

- context 包的门从三扇变四扇，`AGENTS.md`「落点判据」段写明各门给谁用。
- 两份 baseline 只减不增，批次票清零后删机制（ADR-0323 §5「先扩后收」不变）。
- bot 接 outcome 下单前须先改 order gateway 入参，否则 venue 反推会错。

## SIG-112 落地补记：bot / social 包根收窄

- bot 包根 507 行、social 193 行 baseline 清零，两包新开 `./shell` 门。壳用到的常量、错误类、协议编解码、view-model 纯函数迁入；零消费者的名字直接从包根删除（不留转发）。
- **渲染期纯函数暂经 `/shell`**：本批 bot 266 个 / social 93 个壳用名里绝大多数是 web / mobile 两壳各调一次的渲染期派生，按第 1 条应收进 `.` 门读模型 hook；体量太大（约 770 处调用点），本批只做门的收窄，逐屏收进读模型 hook 另票（收完后 `/shell` 随之变薄）。
- `/shell` 须 React-free：带订阅 hook 的内存 store 拆成 React-free 的 store（`application/`，导出动作）与订阅 hook（`headless/`）；`ThreadSync` 组件改名 `ThreadSyncProvider` 留在 `.` 门；`customMcpFailureOf` 归 `infrastructure/client/customMcpApi`，`dmOpenKey` 归 `application/dm/dmOpenKey`。
- 壳测试里 mock bot / social 包根的 53 个文件已改绑 fake runtime：新增 `createTestBotRuntime`（路由表驱动的假 apps/bot，真 hook 跑在上面）与 `createTestSocialRuntime`（假私信 / 群聊传输端口）；对非 hook 名字的替身改为 mock `/shell` 门。`@sigla/social/testing` 门后的 `node:sqlite` 夹具改经 `createRequire` 取，免得壳 tsc 依赖 `@types/node` 版本。

## SIG-113 落地补记：prediction 包根收窄

- prediction 包根 116 行 baseline 清零，至此 arch-root-gate 两份 baseline（包根导出 / 壳 mock 包根）皆空，批次票清零后删机制的条件满足。包新开 `./shell` 与 `./testing` 两扇门。
- `./shell` 收 43 个壳在用的 domain 常量 / 校验 / 投影 / 纯函数 / `PredictionPositionsTruncatedError`；21 个零壳消费者的名字直接从包根删除。**渲染期纯函数暂经 `/shell`**（同 SIG-112 的偏差：约百处调用点，逐屏收进读模型 hook 另票）。
- 实体类（`PredictionEvent` 等 11 个）壳生产代码只当类型用，包根改 `export type`；壳测试造夹具要 `new`，改从 `./testing` 取。
- `./testing` 的 `createTestPredictionRuntime`：装配与生产同一个 `createPredictionRuntime`，WS 四条 transport 换内存替身（`livePrices` 订阅后推一帧 `bid = ask = 价`）、链上只读可逐方法覆盖、REST 经 `routes` + `installFetch()` 按 pathname 摆线上 JSON。实时概率有发布节流，断言要 `waitFor` / `findBy*`；第一方 BFF 的相对 URL 在 jsdom 须先 `apiConfig.setBaseUrl`。`seedWithdrawalRecord` / `readWithdrawalRecord` 按 owner 摆 / 读提现 tracker（`withdrawalTrackerStore` 不出门）。
- 6 个 `vi.mock("@sigla/prediction")` 壳测试全部改绑 fake runtime；其中 `CommentsTab` 的「默认档」断言由「spy 住 hook 入参」改为「真 hook 打出的首个请求查询串」。

## SIG-177 落地补记：`apiConfig` 收进平台运行时与三处收敛

- 第一方 API origin 不再是 shared-kernel 进程单例：`PlatformRuntime` 多一项 `api: ApiConfig`，shared-kernel 只出类（`ApiConfig` 构造时可播种）。web 在 `boot/platformRuntime.ts` 按构建期 `apiBaseUrl` 出生即定；mobile 的 origin 依赖本模块的网络，故先建空实例，由 `RootLayout` 顶层 `configureApiBaseUrl()` 播种。`platform-runtime-gates` 的 kernel 实例导出白名单删掉 `apiConfig`。
- 读侧：context `headless/` 经 `usePlatformRuntime().api` 取，`infrastructure/` 的 BFF 取数函数（prediction 的 surface / comments / search / trending / crypto-window / series-windows、签名端点与钱包会话，spot 的市值覆盖表）**显式收 `api` 作首参**，不读隐式全局。壳的非 React 代码直接读壳模块的 `platformRuntime.api`。`api` 是页面常量，不进 queryKey（`@tanstack/query/exhaustive-deps` 逐处带理由豁免，同 funds `io` 的先例）。
- 测试：`createTestPlatformRuntime()` 默认 `api` 未注入（同源）；jsdom 下要绝对 URL 的测试传 `{ api: new ApiConfig("https://api.test") }`，不再改进程单例。上节「须先 `apiConfig.setBaseUrl`」的说法由此作废。
- SIG-107 review 的三处收敛：`runtime-registry` 新增 `useCurrentNetwork()`（`usePlatformRuntime().network.getCurrentNetwork()` 链全仓改用）；`trade-settings` 新增绑定网络的 `useHideWarning()`，壳 / headless 不再自己取网络调 `hideWarning(network, id)`（非 hook 的 `hideWarning` 留给测试与非组件场景）；spot 在途互斥键收进 `domain/order/spotWritePendingKey`，键值与收敛前逐字节一致。

## SIG-114 落地补记：baseline 机制删除、壳 mock 闸扩到 `/shell` 门、runtime 必绑

- **baseline 机制删除**：两份 baseline（`scripts/arch-root-gate.baseline.json`、`tooling/eslint-rules/shell-context-root-mock.baseline.json`）、`pnpm arch:root-gate:update`、`ARCH_ROOT_GATE_BASE_REF` 只减对账一并删除，上文第 2 条「baseline 按文件 → 包根冻结」与后果第 2 条至此失效。例外只走豁免白名单，逐条写理由、过期即红：包根门在 `scripts/arch-root-gate.mjs` 的 `EXEMPTIONS`（每包 cap 5），壳 mock 在规则里的 `SHELL_MOCK_EXEMPTIONS`（每个说明符 cap 5）。
- **包根门豁免**：首批四条，`perp` / `spot` / `outcome` / `watchedTraders` 的收藏条目描述符（`*FavoriteMarketEntry`，交给 `@sigla/users` `bindFavoriteMarkets` 的市场类型 / 持久化 key / store）。SIG-110 曾把它们写成不绑定任何东西的 `bind*()` 函数过闸，现改回名副其实的值导出、按豁免放行；为它们各开 `/shell` 门要把带 hook 的 store 模块拆出 React-free 一份，不换来别的约束。
- **壳 mock 闸扩到 `/shell` 门**：`shell-context-root-mock` 同咬 `vi.mock("@sigla/<ctx>/shell")`（`/testing`、`/server` 不咬）。`/shell` 门后是纯函数 / 常量 / 错误类，壳测试用真实现摆真输入；存量 11 处随本票改掉，不留 baseline。
- **runtime 必绑**：`@sigla/runtime-registry` 删 `useOptionalRuntime`，只剩未注入即抛的 `useRuntime`。funds 的 `useFundsIo()` 改为必绑（`FundsRuntime.io` 必填），漏注入的测试 / story 直接报错而不是静默打生产网络；壳测试走 `@sigla/funds/testing` 的 `createTestFundsRuntime` / `TestFundsProvider`。funds 包内 `vi.mock` 掉 `infrastructure/*` 的 hook 单测经 `headless/testing/bindModuleMockedFundsRuntime` 显式绑「测试 runtime + 生产 I/O 构造」，让 I/O 落到被替身的模块上。
- **仍未收的灰区**：渲染期派生经 `/shell` 取纯函数（bot / social / prediction 约 870 处调用点）与「只转调一个纯函数的 `use*`」（SIG-110 点名的 `useOutcomeCard` 等）另开 SIG-217 按屏收进读模型 hook，不阻塞本 ADR 的门形态。

## SIG-49 review 补记：包根伪 hook 清零与机检

- **判据**：包根 `use*` 必须是真 hook——函数体内至少调用一个 hook。不调用 hook 的纯读模型函数（纯参数入、纯值出）走 `/shell`，用普通函数名（不带 `use` 前缀），渲染期与回调里都是普通调用；**不得以 `use` 前缀过包根门**。调用方都是先取本 context 数据再原样喂进来的，收成真读模型 hook（内部取数 + 调 `domain/` 公式返回结果）。本条修正第 1 条「渲染期派生一律走 `.` 门 hook」：那句话的意思是渲染期要的**订阅 + 派生**走 `.` 门，纯函数不因为在渲染期被调就要包成 `use*`。
- **机检**：`scripts/arch-root-gate.mjs` 的 `fakeHookViolations`（TS compiler API，沿相对路径再导出 / import 追到声明，体内无 `useX(…)` / `obj.useX(…)` / `use(…)` 调用即红；声明形态判不了的放行）。无 baseline、无豁免；`--self-test` 含伪 hook 红例。
- **存量**：落地时 15 个包 221 个伪 hook 全部清零。绝大多数改成 `/shell` 纯函数 / 常量（`useXxxOptions()` 这类无参固定值改为导出常量）；收成真读模型的少数几个：perps `usePerpTicker` / `useResolvedPerpLocator`、funds `useTrackedUnitDeposit`、strategy `useLiveDeploymentOn`、leaderboard `useLeaderboardTraderRank`。prediction 的 `useIsEventFavorite` / `useToggleEventFavorite` 本来就在订阅 zustand 绑定 store（调用名不带 `use` 前缀，闸认不出），改为 `zustand/vanilla` `createStore` + 显式 `useStore`。vaults / outcome / staking / lending / spot 新开 `/shell` 门。
- **context 之间不走 `/shell`**：perps `positionMarginView` 给 portfolio 用，经 perps `/server` 门（portfolio headless 吃 `/server` 属首例，purity 闸放行）。
- 上节「仍未收的灰区」里「只转调一个纯函数的 `use*`」一项随本补记关闭；渲染期经 `/shell` 取纯函数（bot / social / prediction）按本条判据已属合规形态，SIG-217 余下的是「该收成读模型的收成读模型」。
