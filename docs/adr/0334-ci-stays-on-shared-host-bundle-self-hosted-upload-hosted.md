---
status: accepted
date: 2026-11-18
supersedes: []
amends:
  - 0316-ci-off-shared-host-node-default-tests-sharded-runner-smoke-gate
  - 0318-ordered-release-pipeline-gradual-mainnet-and-auto-rollback
superseded_by: []
amended_by: []
codified_in:
  - docs/agents/ci-runner.md
---

# 0334. CI runner 留在现有共享机；发布产物在自建 runner 打包，托管 runner 只上传、确认、回退

Date: 2026-11-18

## Status

Accepted（2026-11-18，大佬拍板「runner 不准备专用机器，用当前 runner 机器就行」，其余按最佳实践代拍板）。

- **修订** [ADR-0316](./0316-ci-off-shared-host-node-default-tests-sharded-runner-smoke-gate.md) §3：不迁专用 Hetzner 主机，runner 留在腾讯云东京现有共享机（§1）。0316 的 §1 / §2 / §4–§7 不变。
- **修订** [ADR-0318](./0318-ordered-release-pipeline-gradual-mainnet-and-auto-rollback.md) §1：`release.yml` 不再整条跑在 GitHub 托管 runner 上，拆成「自建 runner 打包 → artifact → 托管 runner 上传 / 确认 / 回退」（§2）。0318 其余各节（自动发现、逆拓扑顺序、每步确认、mainnet 渐进与自动回退、漂移对账搬进 Actions、凭据只进托管 job）不变。
- **澄清** ADR-0318 / SIG-46 的子票依赖：SIG-74（testnet 有序管线）不等 SIG-72（D1 压基线 + 清库），两者各自推进（§3）。

## Context

2026-11-18 的事实：

- ADR-0316 §3 要求买一台专用裸金属主机跑 CI；大佬决定不准备专用机器。现有 runner 跑在一台 4 核 / 14G 的共享服务器上，宿主同时跑着别的项目的生产服务（含生产库），runner 容器 3 核 / 5G、并发 1（`docs/agents/ci-runner.md`）。
- ADR-0318 §1 把整条发布管线放在 GitHub 托管 runner 上。仓库是 GitHub Free 私有库：托管 runner 每月 2000 分钟；每次发布在托管 runner 上 `pnpm install` 全仓 + 构建 web + 打包四个 Worker，估算每次 5–8 分钟，testnet 每天十几次部署会顶到或超过额度（ADR-0316 Considered Options 已否「全托管」）。
- 同日 testnet 因仓库迁到 `siglahq/sigla` 后 Workers Builds 与仓库断链，三个 testnet Worker 两天没有部署，没有任何告警（Builds 的失败不进 GitHub）。这是 ADR-0318 要消除的那类故障，越早落地越好。
- 本地实测（wrangler 4.148.0）：
  - `wrangler deploy --dry-run --outdir <dir> --containers-rollout=none` 把 server / strategy / bot / web 的 Worker 各打成单个 `.js`，打包期不需要 docker（bot 的容器镜像由真正部署时的 `wrangler deploy` 构建推送）。
  - 在只含产物 + `wrangler.jsonc`（bot 另带 `computer/`、web 另带 `dist/client`）的目录里 `npx wrangler@4.148.0 deploy <entry> --no-bundle --config wrangler.jsonc --env ""` 四个 Worker dry-run 全过，不需要仓库依赖。
  - 产物约 95 MB，去掉未上传的 `.map` 后更小。
- 平台限制（官方文档）：有待应用的 Durable Object migration 时 `wrangler versions upload` 拒绝，须 `wrangler deploy`（<https://developers.cloudflare.com/workers/configuration/versions-and-deployments/gradual-deployments/>）；容器镜像只由 `wrangler deploy` 构建推送，`--containers-rollout` 不作用于 `versions upload`（<https://developers.cloudflare.com/containers/platform-details/rollouts/>）。ADR-0318 §4.3 已按 DO 生命周期分流，本 ADR 不改。
- GitHub Free 私有库实测：environment 能建（无保护规则）；加 required reviewers 回 422「billing plan」。mainnet 审批继续是「main 上手动 `workflow_dispatch`」，与 ADR-0318 §1 一致。

## Decision

### 1. runner 留在现有共享机

- CI 全部检查 job 与发布打包 job 继续跑在现有自建 runner（`scripts/ci-runner/` 的 ephemeral Docker 形态，不挂 docker.sock、PAT 不进容器）。
- 不在同机加 runner 实例，直到测过余量：在 runner 跑满 `test` 时采宿主机 CPU、内存、IO 压力（`mem-peak.sh` + 宿主 `vmstat` / PSI），且为每个 runner 容器加 cgroup 硬上限（`--cpus` / `--memory` / `--memory-swap` 相等、`--pids-limit`），并给生产服务留出不少于 1 核 / 4G 的余量，才把并发从 1 提到 2。提并发是一次运维变更，记在 `docs/agents/ci-runner.md`，不需要新 ADR。
- 速度靠减少要跑的东西：0316 §2 的 turbo 远程缓存、按包分片（同机串行执行，分片只为缓存粒度）、`turbo --affected` 类的按改动收窄。

### 2. 发布管线拆成两段

- **bundle job（自建 runner，无任何部署 secret）**：checkout 被发布的提交、`pnpm install`、按网络构建 web（vite + `cf:postbuild`，构建期变量写在仓库里而不是 Cloudflare dashboard），对 ADR-0318 §2 发现集里的每个 Worker 跑 `wrangler deploy --dry-run --outdir --containers-rollout=none`，把 bundle、`wrangler.jsonc` 与配置引用的相对路径（容器 Dockerfile 目录、静态资源目录）连同 `manifest.json`（网络、sha、各 Worker 的 wrangler 版本与入口文件）上传为 artifact，保留 2 天。bundle 执行的是被发布提交的代码，与 CI 检查同一提交是同一信任级别，所以它必须跑在不持部署 secret 的 runner 上。
- **release job（GitHub 托管 runner）**：checkout 受信分支（闸脚本从这里跑，被发布的 sha 只作数据）、下载 artifact，按 ADR-0318 §3–§5 的顺序与门执行：D1 expand → 逐个 Worker `npx wrangler@<manifest 版本> versions upload|deploy <entry> --no-bundle` → 确认 → web → D1 contract → 冒烟。托管 job 不装仓库依赖，只拉 wrangler；bot 的容器镜像在这里构建推送（托管 ubuntu runner 自带 docker）。目标每次 ≤ 3 分钟托管分钟（不含 mainnet 观察窗的等待）。
- Cloudflare token 只被 release job 引用（ADR-0318 §9 不变）；bundle job 只引用 turbo 缓存凭据 `TURBO_TOKEN`。
- mainnet 的 bundle 在同一提交上另打一份（web 的网络是构建期写死的，两网产物不能共用）。

### 3. SIG-74 不等 SIG-72

ADR-0318 §8 的 D1 压基线与管线没有技术依赖：管线只调用 `wrangler d1 migrations apply`，迁移文件是一份还是多份不影响它。SIG-74 先上线 testnet 管线，SIG-72 按自己的节奏做，`-- phase:` 闸在 SIG-72 落地后接进管线。

## Considered Options

- **专用主机（ADR-0316 原方案）**：并发与隔离最好，但大佬不准备额外机器。否决。
- **整条管线跑在托管 runner（ADR-0318 原方案）**：部署 token 与构建在同一干净环境里，最简单；托管分钟按 testnet 部署频率会超出 Free 额度，且每次装全仓依赖慢。否决。
- **整条管线跑在自建 runner**：零托管分钟；但部署 token 要落到与他项目生产库同机的 runner 上，ADR-0308 §6 / §7 已否。否决。
- **只修 Workers Builds 的仓库连接、继续用 Builds**：今天已修好，但 Builds 的失败不进 GitHub、没有顺序与回退，ADR-0318 已否。仅作 SIG-74 上线前的过渡。

## Consequences

- 不新增机器与订阅费；托管分钟每次发布约 2–3 分钟，Free 额度内。
- CI 并发维持 1，排队仍是 develop 推送高峰的主要等待；提并发要先测余量（§1）。ADR-0316 §7 的目标耗时（排队 p90 ≤ 2 分钟）在并发 1 下达不到，以实测为准修目标。
- 发布多了一次 artifact 往返（东京自建 runner 上传约 100 MB）；artifact 失效（> 2 天）后重新发布须重跑 bundle。
- 构建期变量（web 的 `SIGLA_PUBLIC_API_BASE_URL` 等）从 Cloudflare dashboard 搬进仓库，可审查；`cf:postbuild` 缺 `SIGLA_PUBLIC_API_BASE_URL` 时现在只打警告（2026-11-18 testnet 手动部署出过 CSP 缺 api origin），bundle job 要把这一条当失败处理（SIG-74 落实）。
- 自建 runner 宕机时发布一并停摆（检查也停，等于没有可发布的绿提交），可接受；应急仍可按 `deploy-cloudflare*` skill 手动部署。
