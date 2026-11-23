---
status: accepted
date: 2026-11-16
supersedes: []
amends:
  - 0020-react-doctor-as-agent-guardrail
  - 0064-web-deploy-cloudflare-mainnet-production-develop-testnet-staging
superseded_by: []
amended_by:
  - 0316-ci-off-shared-host-node-default-tests-sharded-runner-smoke-gate
  - 0318-ordered-release-pipeline-gradual-mainnet-and-auto-rollback
codified_in: []
---

# 0308. 质量门由 CI 承担，本地只留不可逆检查；只部署验证过的提交

Date: 2026-11-16

## Status

Accepted（grill-with-docs 一个会话拍完 Q1–Q22，全部按推荐采纳；大佬原则：「不考虑任何历史负担，尽可能缩短本地各种验证时间，能放 CI 的都放 CI，按业界最佳实践」）。同日大佬追加约束「不付费升级 GitHub」，Q1 / Q11 / Q12 改为免费档方案（Q1' / Q11' / Q12'），本文已按此定稿。

**取代** [ADR-0064](./0064-web-deploy-cloudflare-mainnet-production-develop-testnet-staging.md) §4 的前提：「本仓质检已在 pre-commit/pre-push 上游拦」不再成立，质检移到 GitHub Actions。§4 的另一半结论（构建与部署留在 Workers Builds，不用 Actions 跑 `wrangler deploy`）保留，只是 Builds 改为监听 `deploy/*` 分支（§6）。同时**修订** ADR-0064 §3「`main` 开分支保护是安全前提」：GitHub Free 私有库做不到，改为「推 `main` 不触发任何部署，`deploy/mainnet` 只能人工触发推进」（§6）。

**修订** [ADR-0020](./0020-react-doctor-as-agent-guardrail.md)：收尾前在本地跑 `pnpm react-doctor --scope changed` 不再强制，改为 CI job（§4）。

**修订** `AGENTS.md`（`CLAUDE.md`）两处表述：「`pnpm check:prepush` 与 pre-push 同一份闸清单」改为「pre-push 只做不可逆检查，完整清单在 CI，本地自查用 `pnpm check`」；「CI 空集探针兜底」从名存实亡变为真实存在（§5）。

2026-11-16 修订：`e2e-smoke` 暂不进 `ci-ok`（大佬决定，CI 机器 4 核共享、e2e 单 job 约 10 分钟；后期再接回）。§4 表格与 §8 的 e2e 分层待接回时恢复。

2026-11-16 修订（与 [ADR-0309](./0309-issue-tracker-multica-status-driven-agent-workflow.md) 对齐，大佬授权代拍）：§9「红灯自动建 tracker 票」作废，改为不自动开票——ADR-0309 保留了 ADR-0100 §8「CI 不开票」，自动开票会把 CI 噪音堆进 backlog、且要给 CI 发 tracker 写权限。替代：develop / nightly / 迁移红走 GitHub Actions 失败通知 + job summary；agent 流水线开工前查 develop 最新 `ci-ok`（§10）兜底；真问题由看到的人或 agent 按 `issue-tracker.md` 手动开票。§1 / §9 / Consequences 已按此改写。

2026-11-16 修订（SIGLA-2505 漏报修复）：`typecheck` / `lint` 由 `--filter=...[base]` 改为**全量 + 远程缓存**。两者的输入含包外根文件（`eslint.config.mjs` / 根 `tsconfig.json` / `scripts/workspace-*.mjs`），affected filter 按包归属判改动，只改这些根文件时选出 0 个 task = 漏报；缓存键含这些文件，全量只重跑键变了的包。§4 表格已同步。

2026-11-17 修订（大佬拍板）：§10「不在红基线上开工」改为**开工不挡、合入前硬卡**。原口径下 develop 一红、或 `ci-ok` 还在跑 / 缺失，串行流水线就整条停住等，CI 单轮数十分钟，红灯常来自别的会话，停流水线换不来任何安全性——红灯真正要拦的是「把新改动叠进红 develop、让红灯归因变糊」，这只发生在合入那一刻。改为：开工时 `ci-ok` 进行中 / 缺失直接开工；红则另开独立修复会话异步修（修复提交挂引入红灯的原票号），失败的 job / 测试名作为「已知基线红灯」写进后续子会话 prompt（别修、偏差里注明）；例外是红灯落在本流水线要改的包里，先修再开工，避免与修复会话改同一处。唯一硬卡点挪到合 develop / push 前：develop 须已绿，或证明红灯与本分支改动无关。`scripts/ci-baseline.mjs` 退出码语义不变。§9 / §10 已按此改写；操作细则在 `ticket-pipeline` skill 步骤 3.0 与第 5 步。

2026-11-18 修订（大佬拍板）：agent 流水线**不再依赖 CI**。2026-11-17 修订留下的「合入前硬卡 develop 绿」仍让流水线收尾挂在数十分钟的 CI 上，且 CI 结论回写票、worktree 等 CI 绿才删都只是副本与等待。改为：开工不查基线；合 develop 前由编排者跑本地 `pnpm check`（与 CI 同一清单）兜住本分支，推完即收尾、删 worktree；develop 上 CI 红由专职 agent 自动接手修（修复提交挂引入红灯的原票号），流水线与票都不追 CI 结论。SIG-20 实测：合入后 CI 红的两处（`.po` 合并漂移、目录形态闸）本地 `pnpm check --only gates,fixtures` 均能抓到。§9 / §10 已按此改写；`scripts/ci-baseline.mjs` 退出码不变，降为排查工具。

2026-11-16 修订（Free 档托管分钟预算，SIGLA-2499）：

- `cargo deny advisories` 只在每周定时 / 手动跑，不进 `ci-ok`：安全公告库随上游每天变，与本次改动无关，进 `ci-ok` 会让无关提交随机变红、挡住部署；`fmt` / `clippy` / `test` / `deny bans sources` 仍按路径触发（§5，SIGLA-2504）。
- `i18n:target-quality` 暂缓接回 CI：工作流删除后欠账累积（11-16 实测 9 万余项），接回即让 `ci-ok` 恒红、阻断一切部署；补译清欠账后再接回（§5，`scripts/ci-fixtures.mjs` 的 `PENDING`）。
- macOS Desktop smoke 由「每晚」改为**每周一次**：macOS 托管分钟按 10 倍计费，每晚跑约占 Free 档每月 2000 分钟的一半；改动 `apps/desktop` 的 PR 仍按路径当场触发（§7）。

2026-11-17 修订：§3（缓存服务宿主）、§4（`test` 全量 + 缓存、`e2e-smoke` 接回 `ci-ok`）、§7（runner）、§8（nightly 内容与挡部署）**部分被 [ADR-0316](./0316-ci-off-shared-host-node-default-tests-sharded-runner-smoke-gate.md) 取代**（SIG-44），以 ADR-0316 为准。

## Context

2026-11-16 时的事实：

- `scripts/prepush-checks.sh` 是**唯一**的质量门：Node 版本 → 秒级闸（i18n 四件、架构审计、env 白名单、token 产物、金额舍位 baseline）→ 全仓 typecheck（85 项目，`tsc -p` 逐个跑，绕过 turbo）→ 全仓 ESLint → affected 测试。11-14 实测一次推送 10m16s，同日最坏一轮 22 分钟。
- 2026-10-29 `f2bf05459` 删掉了全部 9 个 workflow（test / typecheck / eslint / i18n / e2e / bot / key-vault-rust / polymarket-drift / doc-gardening）。此后十几处注释仍写着「fixture / self-test 红绿环进 CI」「CI：doMigrations.snapshot」「CI 空集探针兜底」，但没有 workflow 在跑——这些检查事实上已无人执行。
- develop 近 7 天 459 个提交，大部分来自 agent 流水线；每个提交都在本地跑完整闸，再由 Workers Builds 无条件部署 testnet（watch `*`，另有每 5 分钟的漂移看门狗把 web / api / bot 拉到 develop HEAD）。
- 组织是 GitHub Free，且**不升级**。私有仓库在 Free 上没有：分支保护 / rulesets / 必过检查（Team 起，API 实测 403），auto-merge（依赖前者），environment 与 environment secret（Pro / Team 起），environment 审批人（私有库要 Enterprise）。Actions 每月 2000 分钟，macOS 按 10 倍计费。文档里「`main` 有分支保护」实际未生效。
- 有一台 Ubuntu 22.04 服务器（4 核 / 14G，空闲约 6G，磁盘余 38G）可作自建 runner。

## Decision

### 1. 合入门：不设硬门，靠「只部署验证过的提交」兜底（Q1'）

Free 档私有库没有必过检查，红的提交**能**进 develop / main。不在合入处拦，改为：

- 部署只追 CI 绿的提交（§6）：红提交进了 develop 也上不了 testnet，进了 main 也上不了 mainnet。
- develop 红走 GitHub Actions 失败通知与 job summary，不自动开票（§9，经 Status 修订）。
- agent 流水线不依赖 CI：合 develop 前跑本地 `pnpm check`，CI 红由专职 agent 接手（§10）。

agent 流水线照旧直接推 develop（集成分支 ff 合入后推送），不走 PR。人类协作可开 PR，CI 在 PR 上同样会跑，作为参考信号。

### 2. 本地只留不可逆检查（Q2）

| 钩子 | 内容 | 预算 |
|---|---|---|
| pre-commit | 防泄密（`tracked-secrets-guard`）、`git add -N` 残留检查、lint-staged（只对暂存文件 prettier + `eslint --fix`）；commit-msg 的 commitlint 照旧 | < 5s |
| pre-push | 防泄密（`*.har`）、Node 版本 | < 10s |

其余全部移到 CI。本地自查跑 `pnpm check`：与 CI 同一份清单，走远程缓存（§3），命中时秒级。不强制。

### 3. turbo 远程缓存自建，按包缓存 typecheck 与 lint（Q4、Q16）

- 在 Ubuntu 服务器上跑 `ducktors/turborepo-remote-cache`，数据存 R2。本地、CI、各 worktree 共用。
- 每个包定义 `check-types` 与 `lint` task，由 turbo 调度、按包命中缓存；根 `pnpm typecheck` 不再绕过 turbo。「每个 `.ts` 都被某个 tsconfig 覆盖」的覆盖审计与 typed routes 生成抽成独立秒级脚本，放进 `gates` job。
- `test`、`build` 同样走远程缓存，`inputs` 配准。

### 4. CI 结构：一个 `ci.yml`，并行 job + 汇总（Q13、Q19、Q20）

| job | 内容 |
|---|---|
| `gates` | 原秒级闸全部，加 tsconfig 覆盖审计，加 §5 接回的 fixtures / self-test |
| `typecheck` | `turbo run check-types`（全量 + 缓存；affected filter 看不见包外根配置改动，SIGLA-2505，见 Status 修订） |
| `lint` | `turbo run lint`（全量 + 缓存，同上） |
| `test` | `turbo run test --filter=...[base]` |
| `build` | `build:web` + `build:prod-dev-strings`；涉及 mobile 时加 `expo export --platform ios` |
| `react-doctor` | `--scope changed`，分数下降或 error 即红 |
| `e2e-smoke` | web Playwright `public-users`——**暂缓**（见 Status 2026-11-16 修订），当前不在 `ci.yml` / `ci-ok` 里 |
| `ci-ok` | 汇总上面全部；§6 的部署推进只认它 |

PR 与 develop / main 的 push 都触发；`concurrency` 按分支 `cancel-in-progress`，连推只验最新提交。

### 5. 接回名存实亡的 CI 检查（Q14）

全部 fixtures / self-test 红绿环（`arch:*-fixtures`、`quote-gate:*`、`build-env:allowlist:fixtures`、`i18n:*:fixtures`、`tracker:guard:fixtures`、`brand:guard:fixtures`、`typecheck:self-test` 等）进 `gates`；bot `ci:types-drift` / `ci:bundle` / `ci:agents-pin`、strategy `ci:types-drift` 进 `test`（按路径）；mobile key-vault Rust（fmt / clippy / test / deny）按路径单独 job；`polymarket-drift` 每日定时。删除 `doc-gardening` 与遗留的 `ci.Dockerfile`。

### 6. 只部署验证过的提交：`deploy/*` 分支（Q6、Q11'、Q12'）

- **testnet**：develop 上 `ci-ok` 绿 → `migrate-testnet` job 跑 `wrangler d1 migrations apply`（全部 `d1_databases`）→ 把 `deploy/testnet` 快进到该提交（只许快进）。全自动。
- **mainnet**：一个只能 `workflow_dispatch` 的 workflow，由大佬在 Actions 页面手动触发：校验 main HEAD 的 `ci-ok` 为绿 → `wrangler d1 migrations apply`（mainnet）→ 快进 `deploy/mainnet`。人工点 Run 就是审批；推 `main` 本身不触发任何部署。
- Workers Builds 的触发器（web / api / bot）改为监听 `deploy/testnet` / `deploy/mainnet`；漂移看门狗改追 `deploy/*` 的 HEAD。构建与运行时 secret 仍只在 Cloudflare。
- 迁移与分支推进 job 跑在 GitHub 托管 runner。Cloudflare token 与推进分支用的 token 存**仓库 secret**（Free 无 environment secret），只有这两个 workflow 的托管 runner job 引用，自建 runner 上的 job 不引用。仓库只有两个可信协作者，风险接受。
- 推送前手动 `d1-pending --apply` 的步骤取消。

### 7. runner：自建 Linux 跑检查，托管跑部署与 macOS（Q3、Q5、Q17）

- Ubuntu 服务器上用 Docker 跑 ephemeral runner（每个 job 一个干净容器），起步 **1 个**、限 3 核 / 5G，标签 `self-hosted, linux, sigla`。不接触任何发版或部署 secret。
- 队列常超 10 分钟或 OOM 时，再加机器或换第三方 runner（Blacksmith / Namespace / Depot），不在本 ADR 内预设。
- macOS 专属检查（Desktop smoke、darwin 沙箱测试）不进 `ci-ok`：每晚一次（经 Status 修订改为每周一次）+ 改动涉及 `apps/desktop` 时按路径触发，跑托管 macOS runner。mobile 原生构建仍走本地 skill。

### 8. nightly 与 e2e 分层（Q9、Q10）

- PR 与 develop：affected 测试。每晚：全量测试（不按 affected），用来抓依赖图漏掉的部分。
- e2e：`public-users` 冒烟进 `ci-ok`；`differential` 与各 parity 套件每晚跑、不进 `ci-ok`；`testnet-write` 保持手动。

### 9. 红灯通知（Q18，经 Status 2026-11-16 修订）

原决定：develop CI、nightly、迁移 job 红 → 自动在 Linear 建 `needs-triage` 票（同一 workflow 有未关闭票时追加评论去重），附 run 链接。**已修订为不自动开票**（理由见 Status：ADR-0309 保留「CI 不开票」，自动开票会把 CI 噪音堆进 backlog、且要给 CI 发 tracker 写权限）。

现行口径：

- develop CI、nightly、迁移 job 红 → GitHub Actions 失败通知 + 各 job 的 summary（nightly 的 `nightly-ok` 汇总表）。
- develop CI 红由专职 agent 自动接手修（2026-11-18 修订）——这是红灯不被忽略的兜底；agent 流水线不查也不等 CI（§10）。
- 真问题由看到的人或 agent 按 `docs/agents/issue-tracker.md` 手动开票。PR 上的红只用 GitHub 通知。

### 10. agent 流水线节奏（Q7'、Q15，经 Status 2026-11-17 / 2026-11-18 修订）

- 集成分支照旧，编排会话 ff 合入 develop 后推送；每张票做完即开下一张，不等 CI。
- 流水线不依赖 CI（2026-11-18 修订）：开工不查 develop 基线；合 develop 前编排者在集成分支合入 origin/develop 后跑本地 `pnpm check`，绿了再 ff 推送；推完即收尾、删 worktree。
- 本地 `pnpm check` 与 CI 同一清单，但 typecheck / lint / test 默认只跑相对 origin/develop 分叉点的 affected 包（`--full` 恢复全量）；CI 仍全量 + 远程缓存（SIG-35 复盘）。理由：CI 全量靠远程缓存回放未改动的包，本地回放不了的恰是最重的那批（web / mobile / server / bot 的 test 键含本机才有的 `.env.local` / `.dev.vars`，develop 尖端 CI 未跑完时 typecheck / lint 也 miss），高负载下一张票本地全套 ~70–90 分钟。affected 之外的红只可能来自 develop 本身，归上一条的专职 agent。turbo.json 用 `$TURBO_ROOT$/` 声明的包外输入由 `scripts/check.mjs` 的 `narrowTurboTask` 补判（命中根层输入退回全量），红绿环在 `check.mjs --self-test`。
- develop 上 CI 红由专职 agent 自动接手修，修复提交挂引入红灯的原票号，票保持 Done；流水线与票都不追 CI 结论。
- 票收尾仍当场推 `Done`（frontier 依赖它）；AC 证据只跑本票相关测试。

### 11. 切换顺序（Q21）

1. **影子期**：上远程缓存、runner、`ci.yml`，pre-push 保持原样，并行约 3 天，对照漏报、耗时、内存。
2. **切换**：瘦身 pre-commit / pre-push；改 `push`、`ticket-pipeline`、`commit`、`verify-mobile`、`verify-android` 等 skill 与 `AGENTS.md`、`apps/mobile/AGENTS.md`。
3. **部署门**：`deploy/*` 分支、Builds 改监听、看门狗改造、迁移 job、mainnet 手动推进、nightly。

## Considered Options

- **升级 GitHub Team，PR + 必过检查（原 Q1 推荐）**：业界标准，develop 永远绿。大佬不接受付费，否决；若以后升级，§1 可直接改回「rulesets + 必过 `ci-ok`」，其余各节不变。
- **environment 审批人管 mainnet**：私有库要 Enterprise，Team 也没有。否决，改为 `workflow_dispatch` 手动推进。
- **Actions 里跑 `wrangler deploy`**：每次合入都在 Actions 构建 web，耗分钟数；部署 token 要放进 GitHub 或共享服务器。Builds 已能做，否决。
- **保持 Builds 监听 develop / main**：红提交会直接上线；漂移看门狗还会把它拉回来。否决。
- **一张票一个 PR / 叠层 PR**：串行流水线每张票都多等一次 CI，或叠层管理成本高。否决。
- **全部用 GitHub 托管 runner**：按推送量几天烧完额度。否决；第三方托管 runner 留作扩容选项。
- **Vercel Remote Cache**：缓存产物出自有基础设施，多一个第三方。否决。

## Consequences

- 推送从 2–10 分钟降到 10 秒以内；CI 命中缓存 3–8 分钟，冷启动 15–25 分钟（4 核单 runner）。
- 零新增订阅费；R2 缓存存储可忽略。Actions 托管分钟只剩迁移 / 推进 job、macOS 每周 smoke（经 Status 修订）与路径触发。
- 没有硬合入门：develop / main 可能出现红提交，但不会被部署；发现靠 §9 的 Actions 失败通知 / job summary 与专职 agent 自动接手（不自动开票，见 Status 修订）。红灯成本从「推不上去」变为「专职 agent 异步修复」，agent 流水线不停。
- mainnet 上线从「推 main 即部署」变为「大佬手动触发」，这比原来更严：main 没有分支保护也不再构成真钱风险。
- 共享服务器多了一项职责（runner + 缓存服务），容量是已知瓶颈（§7）。
- 部署用 token 存仓库 secret，任何能改 workflow 的协作者都能读到；协作者范围扩大时需重新评估（升级或换 OIDC 方案）。
