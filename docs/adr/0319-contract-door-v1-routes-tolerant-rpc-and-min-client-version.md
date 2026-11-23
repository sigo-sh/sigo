---
status: accepted
date: 2026-11-17
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0357-min-client-version-gate-transport-injection-per-network-policy
  - 0368-mobile-version-reuse-explicit-bump-on-ship
  - 0371-contract-compat-waives-declared-breaking-changes
codified_in: []
---

# 0319. 契约门 `/contract`、全部 Worker 路由 `/v1`、跨 Worker RPC 宽进、对线上版本跑契约兼容测试、最低客户端版本闸

Date: 2026-11-17

## Status

Accepted（2026-11-17，SIG-46 子会话按大佬授权代拍板）。与 [ADR-0318](./0318-ordered-release-pipeline-gradual-mainnet-and-auto-rollback.md)（发布管线）配套；RPC 方法签名遵守 [ADR-0317](./0317-sentry-error-reporting-scrub-allowlist-and-explicit-rpc-trace-carrier.md) §4 的末位 `TraceCarrier`。

## Context

2026-11-17 评审（SIG-46）实测：

- `apps/server/src/app.ts` 只有 `user` / `social` / `ops` 路由带 `/v1`，其余 server 路由与 bot、strategy 的路由都没有版本。
- 客户端调用的入参 / 出参类型手写在各 context 的 infrastructure 里，与 Worker 端校验 schema 不是同一份。
- 跨 Worker RPC 入参用 `z.strictObject`（如 `contexts/strategy/src/application/requests.ts` 的 `LiveWriteRequestSchema`），任何一侧先发多一个字段，另一侧就回 `denied`。
- 全仓没有最低版本 / 强制升级机制。现有的 426 `UPGRADE_REQUIRED` 全是「该走 WebSocket 升级」的意思（如 `apps/server/src/routes/social/dmRoutes.ts`），与版本无关。
- `X-Sigla-Client` 已被签名收件箱用作会话客户端标识（`apps/server/src/routes/users/sign-requests/signInboxRpc.ts`），不能复用。
- mobile 用 expo-updates，`runtimeVersion.policy = appVersion`：OTA 只更新同一原生版本内的 JS。

## Decision

1. **契约门**：每个有服务端面（对客户端的 HTTP / WS 端点，或跨 Worker RPC）的 context 在 `package.json` `exports` 开 `./contract`，源码在 `src/contract/`。内容只有：端点描述符（方法、路径、请求 / 响应 zod schema、错误码）、RPC 接口类型与入参 schema、每个描述符至少一份请求与响应**样例**（`examples`）。`src/contract/**` 只许 import `zod`、`@sigla/contract-kit` 与其它 context 的 `/contract`（ESLint 闸）。
   - 与 `/server` 的关系：`/contract` 是线上形状，调用方与实现方共用；`/server` 是实现（用例、仓储），内部 import 自己的 contract。跨 Worker 调用方与两壳只经 `/contract` 拿形状，不经 `/server`。
   - 第一批（按现有 `/server` 门与路由盘点，首张子票逐文件核对）：`users`、`billing`、`social`、`prediction`、`leaderboard`、`portfolio`、`strategy`、`bot`；SIG-47 的 `trade-execution`、SIG-52 的 `notifications` 出生即带。
2. **`packages/contract-kit`**（跨 context 复用、无领域不变量）：`defineEndpoint` / `defineRpc` / `defineSocket` 描述符构造器；Hono 侧 `mountEndpoint(app, descriptor, handler)` 从描述符注册路由并校验入参；客户端 `createContractClient(ky, descriptors)` 由描述符派生调用函数类型并用 schema 解析响应；`assertCompatible(old, next)` 兼容测试工具。两壳与 Worker 不再手写端点类型。
3. **全部 Worker 路由带 `/v1`**：server 为 `/api/<ctx>/v1/*`，bot / strategy / execution 为 `/v1/*`（含 WS 与第三方回调地址，如 Telegram webhook——无存量，直接换）。唯一例外：`/version`。破坏性改动开 `/v2` 并存，等最低版本线越过最后一个只会说 `/v1` 的客户端再删 `/v1`。
4. **宽进严出分两类**：
   - **跨 Worker RPC 与客户端解析服务端响应**：宽进——`z.object`（未知字段剥掉不拒），新增字段必须可缺省。动钱的写意图 RPC 新增**收紧型**字段（会让被调方更保守的字段）时，依赖 ADR-0318 §3 被调方先发保证被调方先认识它；兼容测试（§5）双向跑兜底。
   - **客户端输入（服务端解析客户端请求）**：保持严格（`z.strictObject`），挡注入与拼写错误。
   - 机检：contract-kit 的 `defineRpc` 拒收 strict schema（构造时断言）；`defineEndpoint` 的响应 schema 同样不许 strict。
5. **契约兼容测试**（vitest node 层，CI job `contract-compat` 进 `ci-ok`，同时是 ADR-0318 管线的发布前一步）：比较对象 = 本提交的 contract 与「线上版本集合」的 contract——ADR-0318 §1 GitHub Deployments 当前成功记录的 sha，加上仍在支持窗口内（§6）的每个 mobile / desktop 发布版本的 sha（记在 `packages/client-version/releases.json`）。对每个描述符：
   - 旧调用方 → 新被调方：旧 `examples.request` 能被新请求 schema 解析；新 `examples.response` 能被旧响应 schema 解析；
   - 新调用方 → 旧被调方（仅 Worker 间 RPC，覆盖渐进部署混跑）：新 `examples.request` 能被旧 schema 解析，旧 `examples.response` 能被新 schema 解析；
   - 描述符被删除而支持窗口内仍有客户端版本引用它 = 红。
   红了不许合、不许发。
6. **最低客户端版本闸**：
   - 请求头 `X-Sigla-App-Version: <platform>/<version>`，`platform ∈ web | ios | android | desktop`；mobile / desktop 的 `version` = 原生 app 版本（semver），web = ADR-0318 的发布序号 `release`。WS 握手（浏览器无法设头）用查询参数 `sigla_app=<同值>`。头由 contract-kit 客户端统一附加，取值经 `packages/runtime-registry` 由壳注入。
   - 线存 `packages/client-version/policy.json`（`{ ios, android, desktop }` 三个 semver 下限 + 可选 `emergency: { reason }`），改动走 PR，CODEOWNERS = 大佬，git 历史即留痕。web 不存线：Worker 部署时注入当前 `release`，web 下限 = `release - 1`（当前与上一版可用）。
   - 支持窗口：mobile / desktop「最近 2 个发布版本或 45 天，取长」——下限不得高于「最近第 2 个发布版本」与「45 天前及更早里最新的那个发布版本」中较旧者。CI 闸按 `releases.json` 校验 `policy.json`，越界仅在写了 `emergency.reason` 时放行。`releases.json` 由 `ship:build` 提交 App Store / TestFlight 时与 desktop release workflow 追加（版本、日期、sha、网络）。
   - 不带头或低于线：server / bot / strategy / execution 统一中间件（`packages/client-version` 的 Hono 中间件）回 `426` + `{ error: "CLIENT_VERSION_UNSUPPORTED", platform, minVersion }`；不带头只对非浏览器的第三方回调与 `/version` 豁免（豁免表在中间件里显式列出）。错误码与现有 WS 升级的 `UPGRADE_REQUIRED` 区分。
   - 客户端：mobile 显示阻断式强制升级页（mainnet 跳 App Store、testnet 跳 TestFlight），不再发请求；web 收到即整页刷新，每个 `release` 最多自动刷新一次（`sessionStorage` 守门），刷新后仍 426 显示静态提示页；desktop 触发 electron-updater 检查下载，弹阻断框「更新并重启」。

## Considered Options

- **契约派生：Hono RPC（`hc<AppType>`）** vs **描述符对象**：前者把 server 应用类型拖进客户端与其它 Worker、只有编译期没有运行期校验，且 bot / strategy 不是同一个 Hono app；描述符是纯数据，可序列化做兼容测试，选描述符。
- **契约放 `/server` 门里** vs **单开 `/contract`**：`/server` 带用例与仓储依赖，客户端与别的 Worker 只需要形状；单开门让依赖面最小，也让兼容测试只需取出 `src/contract/` 一棵树。
- **RPC 严格校验 + 版本协商** vs **宽进**：协商要双方都先支持新版本，等价于宽进加更多代码；宽进 + 兼容测试是业界默认（tolerant reader）。
- **最低版本线存 KV / D1（运营台改）** vs **存仓库**：紧急强升走一次发布约 10 分钟（testnet）/ 40 分钟（mainnet），可接受；换来评审与留痕，选仓库。
- **mobile 线按 OTA update id** vs **按原生版本**：OTA 只能修 JS，原生不兼容只能商店升级；契约兼容测试已挡住 JS 层破坏，选原生版本。

## Consequences

- 两壳与 Worker 的全部端点调用、路由注册迁到 contract-kit；`apps/server/src/app.ts` 的路由挂载、bot / strategy 的路由全部换 `/v1` 前缀，CORS / CSP / 自动化脚本里的路径随之改。
- 每个描述符要维护 `examples`；兼容测试需要 CI 取历史 sha（`fetch-depth` 加深或按 sha 单独 fetch）。
- 老 web 标签页在发布后第二次发布时会被强制刷新，正在填的表单丢失。
- `ship:build` 必须为每次商店发布升原生版本号（`releases.json` 版本不许重复，CI 闸）。
