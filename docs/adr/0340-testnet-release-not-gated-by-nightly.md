---
status: accepted
date: 2026-11-19
supersedes: []
amends:
  - 0316-ci-off-shared-host-node-default-tests-sharded-runner-smoke-gate
superseded_by: []
amended_by: []
codified_in:
  - .github/workflows/release.yml
  - docs/agents/ci-runner.md
---

# 0340. testnet 发布不再被 nightly 判决挡住

## Status

Accepted（2026-11-19，大佬拍板「testnet 的部署不依赖 nightly e2e」，选项里选了「testnet 完全去掉 nightly 门」）。合入后正文冻结，只有上面的 frontmatter 可改（规则见 [`README.md`](./README.md)）。

- **修订** [ADR-0316](./0316-ci-off-shared-host-node-default-tests-sharded-runner-smoke-gate.md) §6 的「部署门」一条：`release.yml` 的 testnet `deploy` job 不再跑 `scripts/nightly-gate.mjs`。nightly 照旧每晚跑、照旧上传判决 artifact `nightly-verdict`，红了只发 Actions 失败通知。
- mainnet 不在本决定范围内：`deploy-mainnet.yml` 本来就没接这道门；mainnet 迁进 `release.yml`（SIG-85）时要不要接，到时另定。`nightly-gate.mjs` 与它的红绿环保留，供那时取用。

## 背景

- [ADR-0339](./0339-ci-drops-per-push-tests-nightly-only.md) 之后，test 与确定性 e2e 只在 nightly 跑，nightly 红经 nightly-gate 挡 testnet 发布。
- 2026-11-19 nightly @ `c296bdacd2`（run 44429905195）判红：全量确定性 e2e 首跑约 50 条 spec 三重试全红，加上重试撞了 90 分钟超时被取消；test 片 1 另有一条 `archiveAlarm` 时间炸弹（已在之后的提交修好）。此后 develop 上所有 `ci-ok` 绿的提交都被挡在 testnet 之外（run 44475522310 的 deploy job），testnet 停在 `f65a8f21f1`。
- 解除这道门的唯一路径是修好全部 e2e 再手动 dispatch nightly 跑绿（单 runner 上 test + e2e 要 2–3 小时）。testnet 是联调和人工验收的环境，被一批存量 e2e 红整天挡住，代价比放行更高。

## 决定

1. 删掉 `release.yml` `deploy` job 里的「nightly 门」一步，连带去掉只为它服务的 `actions: read` 权限、`fetch-depth: 0` 全历史检出和 sparse-checkout 里的 `scripts/nightly-gate.mjs`。
2. `nightly.yml` 不动：仍然每晚跑全量 test + e2e，仍然上传判决。红了按 ADR-0308 修订由专职 agent 接手修。
3. `scripts/nightly-gate.mjs` 与 `scripts/nightly-gate-fixtures.mjs` 保留，fixtures job 继续跑红绿环。

## 考虑过的选项

- **只忽略 e2e，test 红仍挡**：给 nightly-gate 加 `--ignore-jobs e2e`。保留了单测这一层拦截，但当前挡发布的判决里 test 也红，仍要先 dispatch 一次 nightly 跑绿才能放行。大佬选了完全去掉。
- **修好 e2e 后 dispatch nightly 解除**：不改规则，但要先修约 50 条 e2e，期间 testnet 一直停着。

## 后果

- `ci-ok` 绿即发 testnet。test 和 e2e 的回归不再阻止上线，最晚在当晚 nightly 的失败通知里看到，靠人或专职 agent 跟进。
- testnet 上线后仍没有浏览器层的自动检查（`e2e:deployed-smoke` 还没接进发布 runner，同 ADR-0339）。
- nightly 判决目前没有任何消费者；mainnet 接入时再决定是否挂门。
