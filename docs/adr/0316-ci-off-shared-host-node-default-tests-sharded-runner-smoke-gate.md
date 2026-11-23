---
status: accepted
date: 2026-11-17
supersedes: []
amends:
  - 0051-test-layering-unit-integration-e2e-and-shared-test-kit
  - 0308-ci-owns-quality-gates-local-keeps-irreversible-checks
superseded_by: []
amended_by:
  - 0334-ci-stays-on-shared-host-bundle-self-hosted-upload-hosted
  - 0339-ci-drops-per-push-tests-nightly-only
  - 0340-testnet-release-not-gated-by-nightly
codified_in: []
---

# 0316. CI 迁离共享机：测试默认 node 环境、独立多 runner 按包分片、冒烟 e2e 与 nightly 进部署门

Date: 2026-11-17

## Status

Accepted（SIG-44，大佬授权代拍板：「不背历史包袱、不怕改动大，按最佳实践定」）。

**修订** [ADR-0051](./0051-test-layering-unit-integration-e2e-and-shared-test-kit.md)「不拆执行、不拆 env」与 Considered Options C：共享 vitest 预设改为 vitest `projects` 按扩展名分环境（§1）。

**修订** [ADR-0308](./0308-ci-owns-quality-gates-local-keeps-irreversible-checks.md)：

- §3：turbo 远程缓存服务从共享服务器上的 `ducktors/turborepo-remote-cache` 容器改为 Cloudflare Worker + R2（§4）。
- §4：`test` 由 `--filter=...[base]` 改为全量 + 远程缓存，与 typecheck / lint 同口径（§2）；`e2e-smoke` 接回 `ci-ok`（撤销 2026-11-16 Status 修订的「暂不进」，§5）。
- §7：「共享服务器起步 1 个 runner」改为独立专用主机上的多个 ephemeral runner，`test` 按包分片并行（§3）。
- §8：nightly 扩为「无缓存全量测试 + 全量确定性 e2e」，且 **nightly 红挡下一次部署**（撤销「不挡部署」，§6）。

ADR-0308 其余各节（无硬合入门、`deploy/*` 分支、托管 runner 跑部署与 macOS、不付费升级 GitHub、不自动开票）不变。

## Context

2026-11-17 的事实（SIG-44 实测 / 读码）：

- 全部 CI job 跑在腾讯云东京一台 4 核 / 14G 共享服务器上的**单个** runner（3 核 / 5G，`docs/agents/ci-runner.md`），宿主还跑着别的生产服务；turbo 远程缓存服务与 runner 同机。`test` 约 42 分钟、内存峰值 4.4–4.9G，`--concurrency=1`，无并发余量；一个 develop push 的 9 个 job 串行排队。单点：这台机器挂了 CI 与缓存一起没了。
- 共享预设 `tooling/vitest-config/index.mjs` 默认 `environment: "jsdom"`，并对每个模块跑 React Compiler + lingui macro 的 babel pass。约 1900 个 `.test.ts`（不含 integration）里大部分是纯逻辑，却在 jsdom 里跑。
- 实测 `contexts/perps` 的 167 个 `.test.ts`（M 系列本机，`vitest run --exclude '**/*.test.tsx'`）：

  | 配置 | 墙钟 | user CPU | environment 段 | transform 段 |
  |---|---|---|---|---|
  | 现状（jsdom + 全量 babel） | 43.1s | 133s | 157.9s | 48.9s |
  | node 环境 | 33.1s | 88s | 2.4s | 53.1s |
  | node + babel 按内容过滤 | 26.6s | 93s | 3.3s | 26.9s |

  node 下唯一失败是一条 `renderHook` 测试，报 `ReferenceError: document is not defined`——缺 DOM 是响亮失败，不会静默变绿。
- `test` 用 affected filter，只改包外根文件（`pnpm-workspace.yaml` catalog、`patches/`、根 `tsconfig.json` 等）时选出 0 个测试；只有 nightly 兜底，而 nightly 不进 `ci-ok`、不挡部署。
- e2e（`apps/web/e2e` Playwright 166 条确定性 spec、`apps/mobile/.maestro`）不在任何 CI 里。确定性层全网 mock、身份走 `DEV_AUTO_AUTH`，不需要任何 secret。
- 推送量：develop 近 7 天 459 个提交，大部分来自 agent 流水线。

## Decision

### 1. vitest 预设：默认 node，`.tsx` 进 jsdom，babel 只跑需要的文件

- `createVitestConfig()` 返回两个 inline project（都 `extends: true`，消费包的 overrides 对两者生效）：
  - `unit`：`environment: "node"`，`include: ["**/*.test.ts"]`（排除 `*.integration.test.ts`，Worker 壳自有 project）；
  - `dom`：`environment: "jsdom"`，`include: ["**/*.test.tsx"]`。`setup.ts` 仍挂在根、两个 project 继承：其 stub 都有 `typeof window` 守卫，node 下是 no-op，而带 docblock 的 `.test.ts` 需要它们。
- `.test.ts` 里需要 DOM 的（`renderHook`、`window`、`localStorage` 等）在文件头写 `// @vitest-environment jsdom`——vitest 原生 docblock，按文件覆盖 project 环境，一眼可见。不改文件名、不建 glob 白名单。
- babel pass 用 `@rolldown/plugin-babel` 的 preset 级 `rolldown.filter.code`：lingui macro 插件只对源码含 `@lingui/…macro` 的模块跑；`reactCompilerPreset` 保留它自带的组件 / hook 代码过滤。两者都不命中的模块不过 babel。
- 包内 `environment: "node"` 覆盖随迁移删除（成为默认）；`apps/web` 自有 config 同口径改造。

### 2. `test` 全量 + 远程缓存，根文件进缓存键

- `ci.yml` 的 `test` 去掉 `--filter=...[base]`，与 typecheck / lint 一样全量跑、靠 turbo 远程缓存只重跑键变了的包。
- `turbo.json` 的 `test.inputs` 加 `$TURBO_ROOT$/` 下会改变测试结果的根文件：`pnpm-workspace.yaml`、`.npmrc`、`patches/**`、`tsconfig.json`、`tooling/typescript-config/*.json`。改它们 = 全部 test 键失效 = 全量真跑，这正是「根文件改动触发全量」。
- `scripts/turbo-cache-audit.mjs` 增加对这份根文件清单的审计（根文件新增时提醒归类）。

### 3. runner：独立专用主机，多个 ephemeral runner，`test` 按包分片

- 一台**专用**裸金属主机（Hetzner AX 系列，16 线程 / 64G / NVMe，欧洲机房），只跑 CI，不与任何其他服务同机。沿用 `scripts/ci-runner/` 的 ephemeral Docker 形态（每 job 一个新容器、PAT 不进容器、不挂 docker.sock），并发 **4 个 runner**，每个 4 核 / 14G。
- 宿主卷保留 `pnpm-store` / `ms-playwright` / `toolcache`；git 镜像不再部署（东京时代为慢网络而设，欧洲到 GitHub 无此问题，退回直接 checkout）。
- `test` 改为 matrix 分片：`scripts/ci-test-shards.mjs` 按包权重（取最近 turbo run summary 的耗时，没有就按测试文件数）把全部 test task 装箱成 N 片，每片 `turbo run test --filter=<该片的包>`。**按包分片，不用 vitest `--shard`**：同一 task 拆进多个 job 会让 turbo 的包级缓存失效。N 初始 3，`apps/web` / `apps/mobile` 各自独占一片的上限由装箱自然决定。
- 每片内 `--concurrency` 由实测内存峰值定（14G 下预期 2）。
- 托管 runner 的分工不变：部署 / 迁移 / 分支推进、macOS、key-vault Rust。

### 4. turbo 远程缓存改 Cloudflare Worker + R2

- 新 Worker `apps/turbo-cache/`（四桶判据：可独立部署）实现 turbo 远程缓存 HTTP API（`/v8/artifacts/status`、`HEAD/GET/PUT /v8/artifacts/:hash`、`POST /v8/artifacts/events` 空实现），数据写现有 R2 bucket `sigla-turbo-cache`，鉴权沿用 static token（CI 一枚、本地一枚）。
- 服务地址仍是 `turbo-cache.sigla.pro`（路由从 Tunnel 改到 Worker），`turbo.json` 的 `remoteCache` 不变，客户端零改动。
- 东京服务器上的 `ducktors` 容器、Tunnel、runner、git mirror timer 在切换后全部下线。

### 5. 冒烟 e2e 进 `ci-ok`

- web 确定性 Playwright 里挑 15 条打 `@smoke` 标签，新增 `pnpm e2e:smoke`（`playwright test --grep @smoke` + public-users config），新 job `e2e-smoke` 跑在自建 runner、进 `ci-ok.needs`。部署门只认 `ci-ok`，所以冒烟红 = 不部署。
- 清单（覆盖下单、签名、入金三条主线）：`order-flow`、`limit-order-flow`、`order-reject-flow`、`cancel-order-flow`、`close-position-flow`、`trigger-order-flow`、`spot-trade`、`prediction-order-flow`、`portfolio-perps-spot-transfer`、`core-evm-transfer-flow`、`vault-transfer`、`funding-capability-surface`、`public-users`、`boot-fallback`，加一条新写的 `deposit-flow`（Arbitrum USDC 入金，走现成 `arbitrumRpcMock` / `acrossBridgeMock`；确定性层目前没有入金流程 spec）。
- 网络与账户：确定性层，HL `/info` / `/exchange` / WS 与链 RPC 全部 mock（testnet 形状的录制夹具），身份 = `DEV_AUTO_AUTH` 的 Hardhat #1 公开 key。不连真网、不需要任何 secret，满足「自建 runner 不碰 secret」。
- 真 testnet 写（`e2e:testnet-write`）仍是手动受控门：真签名 / nonce / builder 契约要专用钱包与真网，副作用和抖动都不适合挡每次部署；签名活路径上线前两壳 testnet QA 的规则不变。
- mobile Maestro 不进：要 macOS 模拟器，托管 macOS 分钟 10 倍计费。
- **部署后冒烟**（供 [ADR-0318](./0318-ordered-release-pipeline-gradual-mainnet-and-auto-rollback.md) §4.6「testnet 跑 SIG-44 的冒烟 e2e，红 = 自动回退」调用）：上面的确定性冒烟依赖 vite dev 与 `DEV_AUTO_AUTH`，跑不了已部署的构建，所以另设一层 `pnpm e2e:deployed-smoke`（新 config `playwright.deployed-smoke.config.ts`，目标 URL 由 `SIGLA_STAGING_URL` 给）：匿名、只读、不 mock——首页与交易页启动无错误边界、行情（BTC 永续 mark / 盘口 / 最近成交）在限时内出数、`api` / `bot` 的 `/version` 回出本次 `release`、全程零 `/exchange` 请求（复用 live-parity 的 `READ_ONLY_VIOLATION` 判据）。不登录、不签名、不需要钱包 secret；release.yml 的托管 runner 直接跑。

### 6. nightly：无缓存全量 + 全量 e2e，红挡下一次部署

- `nightly.yml` 跑：`turbo run test --force`（绕过缓存，抓缓存键漏输入的假绿）按 §3 分片；全量确定性 e2e（`pnpm e2e`）与 `e2e:differential`。
- 部署门：部署入口（ADR-0318 落地后是 `release.yml` 的两网入口；落地前是 `deploy-testnet.yml` / `deploy-mainnet.yml`）第一步跑 `scripts/nightly-gate.mjs`：取 develop 上最近一条**已完成**的 nightly run，结论非 success 且待部署提交不早于它 → 拒绝推进并在 summary 写明 run 链接。解除方式只有一个：修好后手动 dispatch nightly（可指定 SHA）跑绿。不设绕过开关。
- 由于 develop 一天只有一轮 nightly，挡住的窗口最长约一天；这是「全量没验过就不上线」的代价，接受。

### 7. 目标耗时

以 develop push 为口径，切换完成后连续 20 条 run 统计：

- `test` 最慢一片 ≤ 8 分钟；
- push → `ci-ok` 完成：p50 ≤ 12 分钟，p90 ≤ 20 分钟；
- 排队（job 创建到被 runner 接起）p90 ≤ 2 分钟。

stage 1 的 vitest 改造会先在现有 runner 上实测新基线；新基线若让这组数显然过松或过紧，在 SIG-44 下带数据评论修订，不改本 ADR 的结构性决定。

## Considered Options

- **GitHub 托管 runner**：私有库 Free 档每月 2000 分钟、标准 Linux 2 核；按现推送量几天烧完，加分片更快。否决（ADR-0308 已否）。
- **第三方按分钟计费 runner（Blacksmith / Namespace / Depot / Ubicloud）**：零运维、天然弹性。估算：一次 develop push 分片后约 300 vCPU·分钟，日均几十次 push，按约 $0.002 / vCPU·分钟是每月数百到上千美元；专用裸金属同等算力每月约 €60–110。否决作为主力，留作队列长期超标时的溢出选项。
- **继续用东京共享机，只调参**：宿主 4 核还跑着别的生产服务，扩不了；单点不变。否决。
- **云主机（按小时计费 VM）而非裸金属**：同价位算力约为裸金属的一半，且 CI 是 7×24 常驻负载。否决。
- **缓存服务放到新 runner 主机上**：仍是 runner 与缓存同机的单点；Workers + R2 无主机可挂、已有账户与 bucket。否决。
- **vitest `--shard` 分片**：同一 turbo task 拆到多 job，包级缓存全部失效。否决，改按包分片。
- **`.ts` 需要 DOM 的测试改名 `*.dom.test.ts` / glob 白名单**：要么大量改名，要么维护一份会漂的名单；docblock 是 vitest 原生机制、就写在文件头。否决。
- **保持 jsdom 默认、个别包切 node（现状）**：默认值错了，新包照抄就继续慢。否决。
- **testnet 真写冒烟进部署门**：要专用钱包 secret 进 CI、真网抖动会随机挡部署、每次都产生链上副作用。否决，仍手动。
- **nightly 红只通知不挡部署（ADR-0308 原状）**：全量才验得到的问题照样上线。否决。

## Consequences

- 本地单包测试同样受益（node 环境 + babel 过滤），`pnpm check` 变快。
- 每月新增一台专用主机费用（约 €60–110）；Cloudflare 侧沿用现有 Workers 计划与 R2。账户与付费由大佬操作（SIG-44 子票）。
- CI 不再依赖东京共享服务器；东京机上的 CI 相关服务全部下线。`docs/agents/ci-runner.md` 重写。
- 冒烟 e2e 在每个 develop push 上多一个约 5 分钟的并行 job；nightly 红会让 testnet / mainnet 部署停在上一个通过的版本，直到修好并重跑。
- `.test.ts` 新写的 DOM 测试必须带 docblock，否则在 node 下响亮失败；含 `typeof window` 分支的被测代码在 node 下走非浏览器分支——迁移时逐个核对现有 DOM 线索文件。
