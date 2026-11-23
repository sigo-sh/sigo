---
status: accepted
date: 2026-11-19
supersedes: []
amends:
  - 0316-ci-off-shared-host-node-default-tests-sharded-runner-smoke-gate
superseded_by: []
amended_by: []
codified_in:
  - docs/agents/ci-runner.md
  - .github/workflows/ci.yml
---

# 0339. 每次 push 的 CI 不再跑 test 与冒烟 e2e，两者只在 nightly 跑

## Status

Accepted（2026-11-19，大佬拍板「把 test 先去掉，变成定时执行」「e2e-smoke 也放在半夜跑」）。合入后正文冻结，只有上面的 frontmatter 可改（规则见 [`README.md`](./README.md)）。

- **修订** [ADR-0316](./0316-ci-off-shared-host-node-default-tests-sharded-runner-smoke-gate.md) §2 / §3：`ci.yml` 不再有 `test` 与按包分片的 `test-plan`，`ci-ok` 不等 test。分片计划（`scripts/ci-test-shards.mjs`）只剩 nightly 在用。
- **修订** ADR-0316 §5：`e2e-smoke` 移出 `ci.yml` 与 `ci-ok`。部署后冒烟 `e2e:deployed-smoke` 是另一层，与本决定无关（截至本文它还没接进发布 runner，见 `scripts/release/deploy.mjs`）。
- 0316 其余各节（vitest 默认 node、test 缓存键含根文件、远程缓存、nightly 红挡部署）不变。

## 背景

2026-11-19 统计 develop 上最近 12 条完成的 `ci.yml` run：

- 不分片时 `test` 单 job 平均 39 分钟、最长 54 分钟；分两片后每片 15–26 分钟。其余 job：lint 平均 8.6 分钟、typecheck 6.7 分钟、build 5.1 分钟、e2e-smoke 8.4 分钟，其余都在 3 分钟以内。
- `e2e-smoke` 里 `e2e:smoke` 一步就要约 10.7 分钟：Playwright `workers: 1` 串行跑 vite dev。lint / typecheck / build 单包内存峰值 3.2–3.7G，5G 容器里提不了 `--concurrency`。
- 慢的主要是 `apps/bot`（790s）、`apps/web`（619s）、`apps/server`（503s）、`apps/mobile`（396s）。这几个包的时间大多耗在 import 和 transform 上。turbo 远程缓存在这批 run 里 44/44 MISS。
- runner 仍是一台共享机、并发 1（[ADR-0334](./0334-ci-stays-on-shared-host-bundle-self-hosted-upload-hosted.md)），job 平均排队 15–80 分钟，一条 run 从触发到结束要 82–253 分钟。develop 推得密，最近十几条 run 都在中途被下一次 push 取消，`ci-ok` 很少有结论。
- `nightly.yml` 已经每晚（北京 02:23）对 develop HEAD 跑 `turbo run test --force` 全量，以及全量确定性 e2e（`playwright test`，覆盖全部 `@smoke` spec）+ public-users，红了由 `scripts/nightly-gate.mjs` 挡下一次部署。

## 决定

1. 从 `ci.yml` 删掉 `test-plan`、`test`、`e2e-smoke` 三个 job，`ci-ok.needs` 同步去掉。gates / typecheck / lint / build / react-doctor / fixtures / workers / key-vault-rust 不变。
2. 全量 test 与确定性 e2e 只在 `nightly.yml` 跑，现有的定时、分片、`--force` 和 nightly-gate 挡部署都沿用，不新增 workflow。nightly 的 e2e 是 `@smoke` 的超集，不用另加冒烟步。
3. 本地 `pnpm check` 照旧保留 `test` job，推前自查用 `pnpm check --only test`；冒烟 e2e 自查用 `pnpm -F web e2e:smoke`。
4. 分片红绿环 `ci-test-shards-fixtures.mjs` 继续在 fixtures job 里跑，因为 nightly 的分片计划还靠它保证不漏包。

## 考虑过的选项

- **保留 test，先修缓存全 MISS 和 import 开销**：能缩短 test，但缓存 MISS 的原因还没查清，而排队是单 runner 的结构问题，短期内解不了。大佬决定先拿掉，提速另做。
- **只在 PR 跑 test、develop push 不跑**：develop 的提交大多由 agent 流水线直接推，不走 PR，这样等于没跑。否决。
- **按 affected 只跑改动的包**：ADR-0316 §2 已经否决过，只改根文件时会选出 0 个包，造成漏检。
- **e2e-smoke 留在 CI，Playwright 改 2 个 worker**：估计能省 4–5 分钟，但要实测 vite dev 并发首编译的抖动和内存；大佬选择直接移到 nightly。

## 后果

- 每次 push 的 CI 大约少 50–60 分钟的 runner 占用，`ci-ok` 和 testnet 发布都能更快出结果。
- 风险：白天合入的提交只要 `ci-ok` 绿，就会不经过 test 和浏览器旅程验证直接发到 testnet，测试红最晚要等当晚 nightly 才发现。部署后冒烟（`e2e:deployed-smoke`）还没接进发布 runner，所以这段时间 testnet 上线后没有任何浏览器层的自动检查。nightly-gate 只挡「红判决之后」的部署，当天还没被 nightly 验过的提交不在它的拦截范围内。
- nightly 红之后，部署会停在上一个通过的版本，直到修好并手动 dispatch nightly 跑绿。按 ADR-0308 的修订，develop 红由专职 agent 接手修复，这一条对 nightly 红同样适用。
- 等 runner 有了并发余量、或 test / e2e 提速以后，可以再写一份 ADR 把它们接回每次 push 的 CI。
