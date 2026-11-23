---
status: accepted
date: 2026-11-21
supersedes: []
amends:
  - 0318-ordered-release-pipeline-gradual-mainnet-and-auto-rollback
  - 0357-min-client-version-gate-transport-injection-per-network-policy
superseded_by: []
amended_by: []
codified_in:
  - scripts/release/deploy.mjs
  - scripts/release/canary.mjs
  - scripts/release/migrate.mjs
  - scripts/release/rollback.mjs
  - packages/client-version/src/hono.ts
---

# 0364. 发布管线边界闸：旧 release 后到拒发、样本不足停档、SLO 只认新告警、迁移历史闸、回退不越过 contract

## Status

Accepted（SIG-46 统一 review 的结论，编排会话按大佬授权代拍板；落地提交见 SIG-46）。合入后正文冻结，只有上面的 frontmatter 可改（规则见 [`README.md`](./README.md)）。

## 背景

SIG-46 的九张子票落完 `0318-ordered-release-pipeline-gradual-mainnet-and-auto-rollback` 的发布管线与 `0357-min-client-version-gate-transport-injection-per-network-policy` 的最低版本闸后，统一 review 找出几处边界条件，原决定的写法会出事：

1. **旧 release 后到。** deploy job 按 bundle 完成的先后排队，跟 release 序号（GitHub run id）大小无关。手动 dispatch 的补推（序号更大）可能先于正在跑的 CI 发布上线；后者再上线时，代码回退到更旧的提交，`SIGLA_PREV_RELEASE` 又比本次大，web 线高过刚上线的 web，全部 web 用户 426。
2. **web 线兜底。** 0357 §3 写「首发没有上一版时线 = 本版」。发布顺序是 Worker 先、web 最后，Worker 上线到 web 上线之间，仍在线的上一版 web 被全部锁住（渐进档期间可达 20–60 分钟）。
3. **样本不足放行。** 0318 §6 写新版样本不足时「该判据不作数，观察窗照常走完，记样本不足放行」。mainnet 事务采样 10%，请求数阈值实际对应约十倍真实流量；新版即使每个请求都抛错，只要采样计数不够也会推进到 100%。
4. **SLO 存量告警。** 0318 §6 的 SLO 判据看「该网已触发的告警」。发布前就在报的告警会让第一个观察窗直接越线，修它的 hotfix 也发不出去，只能绕开管线手动部署。
5. **D1 基线重压的前置条件无闸。** 0318 §8 要求两网清库后重建，但 mainnet 的 `d1_migrations` 仍记着旧文件名，`0001_baseline` 会被当成未应用的迁移在已有表上执行；没有任何检查拦在 apply 之前。
6. **手动回退越过 contract。** release N 的 contract 相执行 DROP / RENAME 后，手动回到 N-2，D1 不回，Worker 运行时撞已删的 schema。

## 决定

1. **发布前置闸拒绝旧 release。** 该网最近一条成功 Deployment 的 release 大于本次（按位数再按字典序比，不经 Number）即拒发；同号（同一 run 重跑）放行。`SIGLA_PREV_RELEASE` 只在 prev < release 时注入，Worker 侧闸在 prev ≥ release 时同样不设 web 线，作兜底。
2. **没有上一版序号时 web 不设线**（修订 0357 §3）：不拿本次序号兜底，summary 标出本次 web 线。
3. **样本不足 ≠ 放行**（修订 0318 §6）。走满 `observeMinutes` 仍不足就延长，每 `pollSeconds` 再判，直到够样本或到 `maxObserveMinutes`（`release.targets.json`，现为 60）。到上限仍不足判「数据不足」：发布停在当前档，不回退（判据没越线，回退同样没有依据），Deployment 记 `error`，发飞书。之后由人处置：`action=rollback` 回到上一条成功，或同一 sha 重发并勾 `accept_insufficient`（到上限仍不足时人工放行，summary 记操作人）。重发时 active 是停档留下的拆分，旧版本取上一条成功 Deployment 记录的版本，它不在拆分里就拒绝再拆。
4. **SLO 判据只认发布开始后新触发的告警**（修订 0318 §6）。发布开始时取一次未解决 `[slo]` 告警作基线（按 issue id），取不到即拒发；发布前已在报的记入 summary，不挡发布。
5. **D1 迁移历史闸**（补 0318 §8 的前置条件）。apply 前逐库读远端 migrations 表：有本地清单里没有的已执行迁移（旧历史）即拒，提示先跑 `scripts/release/d1-rebuild.mjs <network> --confirm-wipe`。同一批待应用里 contract 编号小于 expand 编号也拒（expand 在全部 Worker 之前、contract 在之后执行，执行顺序会与编号相反），拆成两次发布。
6. **手动回退不越过 contract 迁移**（修订 0318 §5 的 rollback 动作）。Deployment payload 记每库迁移级别 `d1 = { "<app>/<binding>": { code, contracts } }`：`code` 是代码随附的最大迁移编号，`contracts` 是已执行的 contract 迁移编号。目标的 `code` 小于当前任一已执行 contract 编号即拒；当前有 contract 而目标没有记录也拒（判不了）。回退记录的 `contracts` 取当前与目标的并集（D1 不回）。不提供越过开关，这种情况走前滚修复。
7. **托管部署比对受信文件。** 产物里的 `wrangler.jsonc` 与该网段声明的 D1 迁移文件，须与托管 runner 自己从 GitHub checkout 的被发布提交逐字节一致，不一致即拒发。这两类文件决定部署目标并拿 CF token 执行，不能只当自建 runner 交来的数据。

## 考虑过的选项

- **样本不足改用 Sentry 外推计数**：spans dataset 的 `count()` 是否已按采样率外推需要实测确认，且外推后低流量时段依然可能不足；停档对任何计数口径都成立。
- **样本不足加绝对兜底（新版错误数达到阈值即越线）**：只覆盖错误一项，span 失败率同样会漏；停档让「没有数据」不再等于「没有问题」。
- **SLO 加 `ack_slo` 开关**：每次存量告警都要人填理由，hotfix 时多一步；基线法自动区分新旧。
- **回退提供 `allow_past_contract` 开关**：回到会撞已删 schema 的代码没有安全用法，开关只会被误用。

## 后果

- mainnet 低流量时发布可能停档，需要人看一眼再决定放行或回退；workflow 超时放宽到 180 分钟。
- 停档期间 active 是拆分版本，漂移对账会报警，这是预期的（需要人处理）。
- testnet / mainnet 只要还没按 0318 §8 清库重建，下一次发布会在 D1 expand 处被历史闸拦下并给出清库命令。mainnet 清库由大佬执行。
- 本 ADR 之前的 Deployment 没有 `d1` 记录：当前记录没有 `d1` 时回退闸放行（判不了），新记录起生效。
