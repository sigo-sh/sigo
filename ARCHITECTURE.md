# ARCHITECTURE

**闸 ↔ 规则 ↔ ADR 的对照表。** 两个使用时机：

1. **架构闸报红看不懂** —— 在下表按闸名查它守的是什么、出自哪份 ADR。
2. **要改架构边界本身** —— 先看有哪些 ADR 管着这块，再动。

日常写代码用不到本文：铁律、落点判据、已裁决不做的设计都常驻在 [`AGENTS.md`](./AGENTS.md)，其余由闸在你犯错那一刻直接打印。

## 系统边界

```
apps/web ─┐                                    平台壳（薄）：路由 / layout /
apps/mobile┤                                   providers / 拼页 + 全部 JSX
           ▼
      contexts/*  (见 CONTEXT-MAP.md)      React-free 业务内核，两壳共享
      domain / application / infrastructure
      + headless（仅 react，零 JSX）
           ▼
      packages/shared-kernel + 横向运行时包     HL SDK ACL · 单一 WS 连接
           │                                   Money/BigNumber · NetworkConfig
   ┌───────┼───────────┐
   ▼       ▼           ▼
Hyperliquid  Polymarket  apps/server
   L1        (Polygon)   Hono on CF Workers
```

金融状态的权威源永远是 HL / Polymarket，客户端直连；`apps/server` 只碰密钥、公开读聚合、非金融用户数据。两壳与它跨源通信，dev 与 prod 同构（vite 不代理 `/api/*`），本地默认 web `:7001` / api `:8787`。

`apps/ops`（运营台，ADR-0283）是唯一不面向用户的壳：静态 SPA，只调同源 `/api/ops/v1/*`（`apps/server` 的运营路由，挂在运营台主机名上，自建邮箱 OTP + TOTP 会话保护、origin 每请求验 `__Host-sigla_ops` cookie + 现查运营人员目录，ADR-0369）。它不 import 任何 context（运营用例走 context 的 `/server` 门、由 `apps/server` 承接），消费者壳也不含运营代码——eslint block 4a''' 守。

## 闸 ↔ 规则 ↔ ADR

**闸报红时会自己打印规则与修法**，本表用于反查与全局定位。`pnpm arch:audit` 一次跑完下表所有 `arch:*` 审计（CI gates job 与 `pnpm check` 同一入口）；lint 类由 CI lint job（`turbo run lint`）全仓跑，error 即红、无 baseline 档位。

| 闸 | 守什么 | ADR |
|---|---|---|
| `no-restricted-imports`（lint） | 跨 context 只走包根，禁 `@sigla/*/src/*` 深路径 | [0007](./docs/adr/0007-bounded-context-per-package-vertical-slice.md) |
| `no-restricted-imports`（lint） | context 三层 React-free；`apps/server` / `apps/bot` 禁 `.` 门与 React | [0049](./docs/adr/0049-pure-headless-kernel-jsx-in-shells.md) · [0083](./docs/adr/0083-apps-server-standalone-hono-cross-origin-api.md) |
| `no-restricted-syntax`（lint） | 金融算术全程 BigNumber（唯一例外：策略引擎信号层 `contexts/strategy/src/domain/signal/**`，block 11a） | [0226](./docs/adr/0226-strategy-engine-precision-boundary-float-signal-bignumber-ledger.md) |
| `no-restricted-imports`（lint，block 12d） | `packages/conversation-store` React-free、不 import 任何 `@sigla/*` / 壳：连接器、副本端口、`ConversationSummary` 由 bot / social 注入、两壳合并（`bot ⊥ social` 只经本包契约相遇） | [0237](./docs/adr/0237-unified-conversation-protocol-and-store-package.md) |
| `pnpm arch:headless-purity` | `.` 门传递闭包零 web UI 栈；`/server` 门另禁 react；`/shell` 门另禁 react 与 `cloudflare:` | [0049](./docs/adr/0049-pure-headless-kernel-jsx-in-shells.md) · [0323](./docs/adr/0323-trading-kernel-platform-runtime-trading-signer-single-source-and-root-gate.md) |
| `pnpm arch:root-gate` | context `.` 门只放类型 / `use*` / `*Provider` / `create*Runtime` · `*RuntimeSlot` · `bind*`，禁 `export *`；`use*` 体内须调 hook（伪 hook 报红，纯函数走 `/shell`）；壳测试不 `vi.mock` context 包根与 `/shell` 门（同一规则亦为 lint `shell-context-root-mock`）。无 baseline，例外只走逐条带理由的豁免白名单（每包 / 每说明符 cap 5），过期即红 | [0323](./docs/adr/0323-trading-kernel-platform-runtime-trading-signer-single-source-and-root-gate.md) §5 · [0341](./docs/adr/0341-root-gate-landing-shell-gate-mock-plugin-and-signer-agent-address.md) |
| `pnpm arch:kernel-admission` | shared-kernel 子目录只被交易集值消费即该迁 `@sigla/trading-kernel`；交易集外的包不得值依赖 trading-kernel（`import type` 放行） | [0323](./docs/adr/0323-trading-kernel-platform-runtime-trading-signer-single-source-and-root-gate.md) §2 · [0360](./docs/adr/0360-trade-execution-joins-trading-set.md) · [0113](./docs/adr/0113-trading-kernel-package-and-shared-kernel-admission-rule.md) |
| `pnpm arch:contract-door` | ① 有 `/server` 门且被 Worker 壳挂成路由的 context 必须开 `/contract` 门；② 契约门导出的线上形状，context 之外一律不得经 `.` / `/server` / `/shell` 取（只经 `/contract`）；③ Worker 壳不得有手写 `X.all/get/post(...)` 端点（存量已由 SIG-228 迁完、棘轮基线已删；不适用 mountEndpoint 的走逐条带理由的豁免，cap 8，过期即红）；④ `mountEndpoint` 的 handler 里不得直接鉴权（`userSession` / `userActor` / `.authenticate`），鉴权走挂载的 `before` | [0319](./docs/adr/0319-contract-door-v1-routes-tolerant-rpc-and-min-client-version.md) §1 |
| `contract-boundary`（lint，error，无 baseline） | `contexts/*/src/contract/**` 只 import `zod`、`@sigla/contract-kit` `.` 门、其它 context 的 `/contract` 与树内相对路径 | [0319](./docs/adr/0319-contract-door-v1-routes-tolerant-rpc-and-min-client-version.md) |
| `shell-no-server-gate`（lint） | web / mobile 壳生产代码不 import `@sigla/<pkg>/server`：渲染期派生走 `.` 门 hook，非渲染代码走 `/shell` | [0323](./docs/adr/0323-trading-kernel-platform-runtime-trading-signer-single-source-and-root-gate.md) |
| `@sigla/server-gate-probe` 的 `test` | 只吃 perps / spot / portfolio `/server` 门的 Worker bundle 不含 react / zustand；门公式在 workerd 里与单测夹具逐字相等 | [0083](./docs/adr/0083-apps-server-standalone-hono-cross-origin-api.md) |
| `pnpm arch:context-layer-root` | context 四层层根直挂文件 ≤10 | [0102](./docs/adr/0102-directory-four-buckets-and-slicing-constitution.md) |
| `pnpm arch:thin-routes` | `routes/` 零业务；lazy route 只接 `createLazyFileRoute` | [0102](./docs/adr/0102-directory-four-buckets-and-slicing-constitution.md) |
| `pnpm arch:bundle-budget` | web 交易首屏（应用入口 + `/trade` lazy 路由的静态闭包）gzip JS 超 `tooling/bundle-budget.json` 记录值 3% 红；闭包里出现 bot 线程模块红。读 build:web 产物，build job 内跑；有意变更 `--update` 并在 PR 写理由 | [0331](./docs/adr/0331-two-shell-convergence-mirror-logic-in-context-headless-and-symmetric-feature-tree.md) §6 |
| `pnpm arch:dir-shape` | 壳区块根只住跨面共享件，单层文件数上限 | [0053](./docs/adr/0053-shell-directory-structure-role-buckets.md) |
| `package-by-feature`（lint） | 壳内兄弟面禁互引、禁类型桶目录 | [0053](./docs/adr/0053-shell-directory-structure-role-buckets.md) |
| `pnpm arch:order-ticket` | 交易 context 公开门的 **ticket / draft 名单**只准收窄到 `useOrderTicket`（展示投影 / 读模型派生不计入；ADR-0115 的成品 snapshot 与 selection 接口按来源和名称精确排除；`.` 门只准具名 re-export） | 0107（order-ticket-controller，含 Addendum A1）、0115 |
| `pnpm arch:context-map` | `CONTEXT-MAP.md` 覆盖全部 context | [0007](./docs/adr/0007-bounded-context-per-package-vertical-slice.md) |
| `pnpm arch:adr-numbers` | 无新增 ADR 编号撞号 | [约定](./docs/adr/README.md) |
| `pnpm adr:immutable` | ADR 合入后正文不变、不删不改名；frontmatter 合法、关系双向一致；≥ 0333 的 accepted 有 `codified_in` | [0333](./docs/adr/0333-adr-immutable-after-merge-living-docs-hold-current-rules.md) |
| `pnpm adr:index --check` | `docs/adr/README.md` 索引段与 frontmatter 一致 | [0333](./docs/adr/0333-adr-immutable-after-merge-living-docs-hold-current-rules.md) |
| `pnpm arch:adr-citations` | 引证未指向 `superseded` / `deprecated`（读 frontmatter）的 ADR；新增行不对撞号裸写编号 | 0080（repo-legibility）、[0333](./docs/adr/0333-adr-immutable-after-merge-living-docs-hold-current-rules.md) |
| `pnpm typecheck` | 全仓类型覆盖（**不是** `tsc -b`） | [typecheck.md](./docs/architecture/typecheck.md) |
| `quote-format-gate`（lint） | 两壳 + context 非 domain 层禁手搓金额舍位（`.toFixed(N)` / `.toFormat(N)` / 裸 `BigNumber.ROUND_*`）；出口 = kernel 四门 / `formatPercent(value, decimals)` / 带理由的 disable | [0132](./docs/adr/0132-quote-display-four-intent-gates-zero-optional-params-rounding-guard.md) |
| `pnpm quote-gate:baseline` | 上条的存量清单（52 处 / 23 文件）只减不增，修掉了要同批收缩 | [0132](./docs/adr/0132-quote-display-four-intent-gates-zero-optional-params-rounding-guard.md) |
| `mobile-type-ramp`（lint） | `apps/mobile` 字号只准来自阶梯（`text-caption` … `text-display-lg` / `typeRamp.<档>.size`）：禁任意值字号 `text-[Npx]`、rem 字号类 `text-xs` …、`fontSize` 数字字面量；零白名单 | [0186](./docs/adr/0186-mobile-type-ramp-in-design-tokens-zero-arbitrary-font-size.md) |
| `web-design-scale`（lint）· `pnpm design:lint` 的 web 屏整体性闸 | `apps/web` / `packages/widgets` / `packages/uikit` 的 `src` 字号只准角色梯 `text-caption` … `text-display-lg`（禁 `text-[Npx]`、`text-xs` … 默认档与 `text-2xs`），圆角只准 `rounded-control` / `-container` / `-surface` / `-full`（禁 `rounded-[…]`、`rounded` / `-sm` / `-md` / `-lg` / `-xl` / `-2xl` 等派生档）；web artboard 禁写死 hex、字号与圆角只走 token。全仓 error、零白名单（迁移期的目录清单已随 SIGLA-1860 删除）；营销面目录常设豁免字号规则 | [0223](./docs/adr/0223-web-design-system-coherence-roles-patterns-templates.md) |
| `mobile-ui-entry`（lint） | `apps/mobile` 的 `src/ui` 之外只准从入口 `…/ui` 引组件库（测试替身走 `…/ui/testing`，仅测试文件）；深 import `ui/<层>/…`（静态 / 类型 / 动态 / require / export-from）一律 error；零白名单，vitest 模块寻址 API（`vi.mock` / `vi.importActual`）的路径实参放行 | [0185](./docs/adr/0185-mobile-component-library-layers-api-contract-and-gallery.md) |
| `mobile-color`（lint） | `apps/mobile/{src,app}` 运行时源码禁 hex 颜色字面量；色源只准 `palette.generated.ts` 与 `ui/foundation/fixedColors.ts`，具名豁免二维码（`QrCard`）与主题加载前兜底面（`RootErrorFallback` / `AppLockGate`），名单写死在规则模块、不走行内 disable | [0185](./docs/adr/0185-mobile-component-library-layers-api-contract-and-gallery.md) |
| `gallerySync.test.tsx`（vitest） | `apps/mobile/src/ui/index.ts` 每个组件导出都有 `*.gallery.tsx` 认领；非组件导出进显式豁免表 | [0185](./docs/adr/0185-mobile-component-library-layers-api-contract-and-gallery.md) |
| `no-direct-id-lib`（lint） | `apps/*` / `contexts/*` / `packages/*`（含测试）禁直接 import `ulid` / `ulidx` / `uuid` / `nanoid`：新业务 ID 一律 kernel `newUlid()`、幂等命令 `operationId` 经 `withOperationId`；只有 shared-kernel 自身白名单；平台 `crypto.randomUUID()` 不咬（既有 UUID 列不迁）。红绿环 `pnpm arch:id-lib-fixtures` | [CONVENTIONS](./docs/data/CONVENTIONS.md) 约定 4 / 9 |
| `sentry-import-fence`（lint） | `apps/*` / `contexts/*` / `packages/*`（含测试）禁 import `@sentry/*`：只准 `packages/observability/**` 与各壳唯一的 `src/platform/observability/sentry.ts`，脱敏白名单（`buildSentryOptions`）才绕不开。红绿环 `pnpm arch:sentry-import-fixtures` | [ADR-0317](./docs/adr/0317-sentry-error-reporting-scrub-allowlist-and-explicit-rpc-trace-carrier.md) §3 |
| `pnpm arch:data-dictionaries` | 每个 wrangler 声明的 D1 / SQLite DO / R2 / KV 绑定都在 `scripts/schema-docs/stores.mjs` 登记并出现在 [`docs/data/README.md`](./docs/data/README.md) 总览；登记了字典的存储与迁移一致、语义层 check 通过。新表 / 新存储的其余约定（存储选型、环境轴、时间、金额、枚举、墓碑、计数、幂等、跨库引用、主体）靠 review 对照 | [CONVENTIONS](./docs/data/CONVENTIONS.md) 约定 12 · 0080 |
| `pnpm lint:repo` | 全仓 ESLint 零 error（存量已清零的规则一律配 error，不设 baseline） | — |
| `node scripts/build-env-allowlist.mjs` | 构建期 env 双白名单同步 | — |
| `pnpm agents:budget` | 每份 `AGENTS.md` 在体积预算内（根 8000 / 其余 6000 字符，单行 ≤600）、相对链接可达、同目录有 `CLAUDE.md` symlink；超了下沉到模块旁嵌套 `AGENTS.md` | — |

闸拦不住、只能靠 review 的两条：**派生归读模型**（对 DTO 算业务派生要建 entity，见 [`entity-of-ddd.md`](./docs/architecture/entity-of-ddd.md)）· **`.` 门只发 headless controller，不发零件**。

## 包的门

`index.ts` 的导出 = 该 context 的 Published Language。**只有 `.` 门恒在**，另两道按需开、不预置：

| 门 | 消费者 | 装什么 | 现状 |
|---|---|---|---|
| `.` | `apps/web` + `apps/mobile` | 纯 headless，零 web UI 栈 | 全部 context |
| `/server` | `apps/server` · `apps/bot` · `apps/strategy` | 读 repository / 自带取数的函数 + domain 公式 / 服务端用例与装配，无 React / 无 zustand；门后 kernel 依赖走 `@sigla/shared-kernel/server` | `prediction` · `perps` · `spot` · `outcome` · `portfolio` · `leaderboard` · `users` · `social` · `billing` · `bot` · `strategy`（以各包 `package.json` 的 `exports` 为准） |
| `/contract` | 两壳 · Worker 壳 · 其它 context 的 `/contract` | 线上形状：端点 / 跨 Worker RPC / WS 描述符 + 样例（`@sigla/contract-kit` 构造），只 import zod / contract-kit / 别的 `/contract`；调用方与实现方共用 | `users`（SIG-73 曳光弹）· `spot`（market 面）· `notifications`（订阅端点 + 推送意图）· `prediction`（读聚合 + builder sign）· `billing`（加密预付）；`social` 群 / 私信端点见 SIG-75 偏差（后续票），bot / strategy 见 SIG-76 |
| `/testing` | 测试 | 场景摆设 / fake | `perps` · `spot` · `outcome` · `funds` · `wallet` · `bot` · `strategy` · `social` |

`apps/server` / `apps/bot` 要用的 context 若没有 `/server` 门，**先开门**（照 `contexts/prediction/src/server.ts` 的先例），不要改用 `.` 门——那是 lint error，且 barrel 会把 React/zustand 拖进 Worker bundle。

## 禁止的设计

`AGENTS.md`「已裁决不做」列了名字，这里是替代方案与出处。要推翻其中任何一条，先写新 ADR。

| 禁止 | 替代 | 出处 |
|---|---|---|
| 自有撮合 / 自有金融权威源 | 客户端直连 HL / Polymarket | [0083](./docs/adr/0083-apps-server-standalone-hono-cross-origin-api.md) |
| 统一 `Market` 实体 / 全局 market store / Market Data 上帝 context | `/trade/$` 按 coin 语法 `classifyMarket` 派发到 owning context；选择器的投影/筛选/排序走壳内单一 `MarketDiscovery` 纯函数 | [0024](./docs/adr/0024-trade-single-coin-namespace-splat-url.md) · [0025](./docs/adr/0025-classify-market-in-shared-kernel-app-dispatch.md) · [0018](./docs/adr/0018-active-market-as-platform-neutral-state-url-as-adapter.md) · [0110](./docs/adr/0110-market-discovery-as-selector-projection-interface.md) |
| 内部 domain-event 总线 | published 读模型（Conformist）+ Supplier 契约；「事件」本质是 WS 流 | [0009](./docs/adr/0009-downstream-client-tactical-ddd.md) |
| context 包里放 JSX 渲染器 | 包只发 headless，两壳各自渲染 | [0049](./docs/adr/0049-pure-headless-kernel-jsx-in-shells.md) |
| SSR | 静态 SPA | [0064](./docs/adr/0064-web-deploy-cloudflare-mainnet-production-develop-testnet-staging.md) |
| 每 context 各开 WS 连接 | shared-kernel 单连接 refcount fan-out（HL 有每 IP 连接与每连接订阅上限） | [0008](./docs/adr/0008-shared-ws-transport-per-context-decode.md) |
| 在 kernel 集中解码 | 解码归各 context，kernel 零领域整形 | [0008](./docs/adr/0008-shared-ws-transport-per-context-decode.md) |
| `staking` 并进 `vaults` | 语言 disjoint，刻意分立 | [CONTEXT-MAP](./CONTEXT-MAP.md) |
| `outcome` 并进 `perps` | 形状互斥（无杠杆无清算） | [0025](./docs/adr/0025-classify-market-in-shared-kernel-app-dispatch.md) |

## 找 ADR

**文件名即摘要**——`ls docs/adr/` 就是索引（份数以目录为准），按关键词 grep 比读目录快：

```bash
ls docs/adr/ | grep -i prediction      # 某个主题
grep -rl "OrderSession" docs/adr/      # 某个概念被哪些决策碰过
```

编号约定与 8 组歧义号见 [`docs/adr/README.md`](./docs/adr/README.md)。承重的十二份：

| ADR | 定了什么 |
|---|---|
| [0007](./docs/adr/0007-bounded-context-per-package-vertical-slice.md) | 每个 bounded context 一个包，垂直切片 + 三层 React-free |
| [0008](./docs/adr/0008-shared-ws-transport-per-context-decode.md) | 共享 WS 传输层 + 各 context 自解码 |
| [0009](./docs/adr/0009-downstream-client-tactical-ddd.md) | 下游客户端战术 DDD，唯一真聚合是 `OrderSession` |
| [0024](./docs/adr/0024-trade-single-coin-namespace-splat-url.md) | `/trade` 单命名空间路由，URL 逐字镜像 HL coin |
| [0025](./docs/adr/0025-classify-market-in-shared-kernel-app-dispatch.md) | `classifyMarket` 归 shared-kernel + 壳 lazy 派发，无统一 `Market` |
| [0033](./docs/adr/0033-native-mobile-app-react-native-reusing-react-free-core.md) | 原生 App = RN/Expo 独立壳，复用 React-free 内核 |
| [0049](./docs/adr/0049-pure-headless-kernel-jsx-in-shells.md) | context 收敛为纯 headless，单一 `.` 门，JSX 回壳 |
| [0051](./docs/adr/0051-test-layering-unit-integration-e2e-and-shared-test-kit.md) | 测试三层贴架构缝 + 分层 test-kit |
| [0053](./docs/adr/0053-shell-directory-structure-role-buckets.md) | 壳目录：web 职责五桶 + mobile screens 域制 |
| [0064](./docs/adr/0064-web-deploy-cloudflare-mainnet-production-develop-testnet-staging.md) | web 部署 Cloudflare 双环境，壳保持纯静态 |
| [0083](./docs/adr/0083-apps-server-standalone-hono-cross-origin-api.md) | `apps/server` 独立 Hono + 跨源 API 面 |
| [0102](./docs/adr/0102-directory-four-buckets-and-slicing-constitution.md) | 四桶目录与切片宪法 |

## 其余参考

| 主题 | 去 |
|---|---|
| context 有哪些 / 谁跟谁说话 / 业务术语 | [`CONTEXT-MAP.md`](./CONTEXT-MAP.md) → 各 `contexts/<ctx>/CONTEXT.md` |
| 读模型 entity 怎么建 | [`entity-of-ddd.md`](./docs/architecture/entity-of-ddd.md) |
| 类型检查体系 | [`typecheck.md`](./docs/architecture/typecheck.md) |
| 壳内目录判据 | [`apps/web/AGENTS.md`](./apps/web/AGENTS.md) · [`apps/mobile/AGENTS.md`](./apps/mobile/AGENTS.md) · [`apps/server/AGENTS.md`](./apps/server/AGENTS.md) |
| 编码规范 | [`CODING_STANDARDS.md`](./CODING_STANDARDS.md) |
