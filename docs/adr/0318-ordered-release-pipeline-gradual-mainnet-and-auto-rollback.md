---
status: accepted
date: 2026-11-17
supersedes: []
amends:
  - 0308-ci-owns-quality-gates-local-keeps-irreversible-checks
  - 0310-bot-session-revocation-pushed-from-server
superseded_by: []
amended_by:
  - 0334-ci-stays-on-shared-host-bundle-self-hosted-upload-hosted
  - 0364-release-pipeline-edge-gates-stale-release-insufficient-hold-contract-rollback
codified_in: []
---

# 0318. 发布 = 一条 GitHub Actions 管线：自动发现全部 Worker、按调用依赖逐个上线并确认，mainnet 渐进部署按 SIG-45 指标自动回退

Date: 2026-11-17

## Status

Accepted（2026-11-17，SIG-46 子会话按大佬授权代拍板）。**修订**：

- [ADR-0308](./0308-ci-owns-quality-gates-local-keeps-irreversible-checks.md) §6：「`deploy/*` 分支前进 = 部署，Workers Builds 监听」整体作废；「只部署 `ci-ok` 绿且在受信分支历史上的提交」「闸脚本从受信分支跑、目标 sha 只作数据」「Cloudflare token 只进 GitHub 托管 runner」三条保留。
- [ADR-0310](./0310-bot-session-revocation-pushed-from-server.md)「发布顺序」一条：手排顺序由本管线的依赖排序取代；删表类迁移的「先发代码再 apply」由本 ADR §4 的 contract 阶段机械化。
- SIGLA-1845 staging 漂移看门狗（`apps/server/src/ops/deployDrift.ts`）：由本 ADR §6 取代并删除。

## Context

2026-11-17 全仓架构评审（SIG-46）实测：

- web / api / bot 的 Workers Builds 同时监听同一 `deploy/*` 分支并发构建，无顺序保证；bot 遇到 server 没有的 RPC 方法回 1013 断连（`apps/bot/src/owner/sessionConnections.ts` 的 `verify`）。ADR-0310 记录 testnet 按 server → bot 发版出过抖动。
- strategy 手动 `pnpm -F strategy cf:deploy`，不在漂移对账 `TARGETS` 里；ops Worker 未建；SIG-47 将新增 `apps/execution`。
- `scripts/deploy-advance.mjs` 只许快进，无回退动作；mainnet 无金丝雀。
- `/version` 在 production 只回 `{ ok: true }`，管线无从确认 mainnet 上线的是哪一版。
- 无任何存量用户，D1 与 DO 可清库重建（评审总原则）。

Cloudflare 平台事实（官方文档，2026-11-17 读）：

- 一次部署最多同时服务**两个**版本；只能用最近 100 个上传版本做渐进部署 / 回滚（<https://developers.cloudflare.com/workers/versions-and-deployments/gradual-deployments/>、<https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/>）。
- Durable Object 在渐进部署中按百分比**整实例**钉到某个版本，直到下一次部署才可能换；改变 DO 类生命周期（新增 / 改名 / 删除类）的版本**不能** `wrangler versions upload`，只能 `wrangler deploy` 原子上线（<https://developers.cloudflare.com/workers/versions-and-deployments/gradual-deployments/with-durable-objects/>）。
- 回滚 = 新建一次指定版本 100% 的部署，不回滚绑定的资源；跨 DO 生命周期变更的回滚被拒（rollbacks 页）。
- `version_metadata` 绑定暴露 `id` / `tag` / `timestamp`，可用于判断哪一版接了请求（<https://developers.cloudflare.com/workers/runtime-apis/bindings/version-metadata/>）。
- 版本 override 头只作用于 `fetch()` 式 service binding，RPC 带不过去（<https://developers.cloudflare.com/workers/versions-and-deployments/version-overrides/>）。

## Decision

1. **单一管线 `.github/workflows/release.yml`**，GitHub 托管 runner，输入 `network: testnet | mainnet`。testnet 由 `ci.yml` 在 develop 的 `ci-ok` 绿后调用；mainnet 只能在 main 上 `workflow_dispatch`（点 Run = 审批）。删除 Workers Builds 全部触发器、`deploy/*` 分支、`deploy-testnet.yml` / `deploy-mainnet.yml`、`deploy-advance.mjs` 的 `plan` / `apply`。上线记录 = GitHub Deployments（environment = `testnet` / `mainnet`，payload 记每个 Worker 的 CF version id）；「当前线上版本」一律读最近一条 `success` 的 Deployment。发布序号 `release` = 该 workflow 的 `run_number`（单调，两网共用）。
2. **目标自动发现**：`scripts/release/targets.mjs` 扫 `apps/*/wrangler.jsonc`（忽略 `wrangler.local.jsonc`），每个文件即一个目标，新增 `apps/execution` 不改管线即纳入。目标在某网不上线须在 `release.targets.json` 显式写 `{ app, network, skip: "<理由>" }`（如 ops 未接 Access，ADR-0283）。单测断言：发现集 = 实际 wrangler 文件集，`skip` 必带理由。
3. **顺序 = 调用依赖逆拓扑**：从各 `wrangler.jsonc` 的 `services` 建图，被调方先发，web（纯静态）最后。图中有环即红；SIG-48 消环之前，现存环边写进 `release.targets.json` 的 `cycleAllowlist`（只许减不许增，单测守），环内按 allowlist 给的方向断开。顺序只是第二道保险：第一道是 ADR-0319 的宽进 RPC 与契约兼容测试。
4. **每步一个门**：
   1. D1 **expand** 迁移（全部库）；
   2. 逐个 Worker：`wrangler versions upload` → `wrangler versions deploy`，然后轮询该 Worker 的 `/version` 直到回出刚上传的 version id（所有 Worker 加 `version_metadata` 绑定，`/version` 在全部环境回 `{ ok, versionId, release }`，不回 git sha），并用 CF API 核对 active deployment；超时 5 分钟 = 失败、整次回退；
   3. 改了 DO 类生命周期的 Worker 改走 `wrangler deploy`（不可渐进、不可跨此点回滚），mainnet 须 dispatch 输入 `allow_do_lifecycle=true` 才放行，summary 显式标出；
   4. web 上线（`version.json` 同样回 `release`）；
   5. D1 **contract** 迁移（删表 / 删列 / 改名），在全部 Worker 与 web 稳定后才 apply。迁移文件首行 `-- phase: expand` 或 `-- phase: contract`，CI 闸：含 `DROP` / `RENAME` 的文件必须是 contract；
   6. testnet 跑 SIG-44 的冒烟 e2e，红 = 自动回退。
5. **mainnet 渐进部署**：全部可渐进的 Worker 按依赖序先上 10%，同时观察 15 分钟；再按序上 50%，观察 15 分钟；再按序 100%；web 最后直接 100%（静态资源版本偏斜由 ADR-0319 的最低版本闸处理）。观察窗内任一判据越线即**自动回退**：按依赖序的**反序**（调用方先回）把每个 Worker `rollback` 到上一条成功 Deployment 记录的 version id，D1 不回（expand 迁移向后兼容），Deployment 记 `failure` 并发飞书。另提供 `workflow_dispatch` 的 `rollback` 动作，回到任一历史成功 Deployment。
6. **回退判据 = SIG-45 / ADR-0317 的指标**，按 Sentry `release`（ADR-0317 §1：`<project>@<版本>+<sha>`）拆新旧版本对比，管线用只读 Sentry token 拉：
   - 交易关键路径 span（`trade.order.submit`、`trade.sign.builder`、`trade.sign.agent_approve`、`funding.deposit.submit`、`bot.approval.settle`，ADR-0317 §6，失败定义同样排除用户侧拒单）：新版失败率 > max(旧版 × 2, 旧版 + 1 个百分点)；
   - 各 Worker 未处理错误事件（ADR-0317 §5 的 `onError` / queue / scheduled 上报）：按流量份额折算后新版 > 旧版 × 3；
   - 该网已触发的 ADR-0317 mainnet SLO 告警。
   新版样本不足（关键路径 < 30 个 span、请求 < 200）时该判据不作数，观察窗照常走完，summary 记「样本不足放行」。阈值写在 `release.targets.json`，改阈值走 PR。
7. **漂移对账搬出运行时**：删 `apps/server/src/ops/deployDrift.ts`、它的 cron 分支与 `DEPLOY_HOOK_*` / `DEPLOY_WATCH_GITHUB_TOKEN` secret。新增 `release-drift.yml`（每 30 分钟，托管 runner）：CF API 读每个目标的 active version，与最近成功 Deployment 记录对比，不一致发飞书。覆盖面 = §2 的发现集。
8. **D1 一次性压成基线**：每个 D1 库的迁移压成一份 `0001_baseline.sql`（本地按序 apply 全部旧迁移后导出 schema，剔除 `d1_migrations` 与 `_cf_*` 内部表），两网清库后重建。之后只追加新迁移。
9. **凭据**：Cloudflare token 每网一枚，仓库 secret `CLOUDFLARE_API_TOKEN_TESTNET` / `_MAINNET`，只被 `release.yml` / `release-drift.yml` 的托管 job 引用（CI 闸扫 workflow 文件）；权限最小集与 Sentry 只读 token 见 SIG-46 动手清单。Worker 运行时 secret（Builder secret 等）仍由 `wrangler secret put` 预置，`versions upload` 不碰它们。

## Considered Options

- **保留 Workers Builds、只加顺序** vs **GitHub Actions 管线**：Builds 每个 Worker 一个独立触发器，无法表达「A 确认后再发 B」，也无法渐进与自动回退；选后者。
- **每个 Worker 逐个完整金丝雀（10→50→100 各自观察）** vs **全部 Worker 同步分档**：前者 5–6 个 Worker 串起来超过 1.5 小时；后者靠 ADR-0319 的双向兼容保证新旧混跑安全，30 分钟内走完，选后者。
- **`/version` 回 git sha** vs **回 CF version id + release**：ADR 早期决定 production 不泄露源码版本；version id 不透露源码状态又能精确确认上线，选后者。
- **最低版本线 / 回退阈值存 KV（运营台可改）** vs **存仓库**：仓库有 PR 评审与 git 留痕，改动频率低，选仓库。
- **D1 迁移留历史** vs **压基线**：无存量用户，历史迁移只增加清库重建与新环境的成本，压基线。

## Consequences

- 所有 Worker 加 `version_metadata` 绑定与统一 `/version`；web 构建期 env 从 Builds 面板搬进仓库（公开值，按网络一份文件，仍受 `build-env:allowlist` 双白名单闸）。
- mainnet 一次完整发布约 35–45 分钟；DO 生命周期变更的发布不可渐进，单独成一次发布。
- `deploy-cloudflare` / `deploy-cloudflare-server` skill、`docs/agents/ci-runner.md`「部署门上线开关」、`push` skill 的手动迁移步骤随管线落地改写。
- 新 Worker（`apps/execution`）上线前须满足：`version_metadata` 绑定、`/version`、Sentry 项目（ADR-0317 只列了 6 个项目，execution 需补）。
