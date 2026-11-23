---
status: accepted
date: 2026-11-20
supersedes: []
amends:
  - 0194-design-canvas-read-only-mirror-in-repo
superseded_by: []
amended_by: []
codified_in:
  - scripts/arch-audit.mjs
---

# 0359. 设计稿弃用：设计稿镜像闸与设计稿结构闸移出 CI

## Status

Accepted（大佬 2026-11-20 拍板「我们现在已经不用设计稿了」；SIG-46 编排会话落地，票 SIG-225）。合入后正文冻结，只有上面的 frontmatter 可改（规则见 [`README.md`](./README.md)）。

## 背景

[0194-design-canvas-read-only-mirror-in-repo](./0194-design-canvas-read-only-mirror-in-repo.md) 让仓库保留 canvas 的只读镜像 `design/`，并在 `arch:audit` 里用 `scripts/design-mirror.mjs` 断言镜像、lock、DS bundle 与代码同版本；`scripts/design-lint.mjs` 校验设计稿结构。SIG-152 改了 uikit Button 后 DS bundle 与 canvas 不一致，`design-mirror` 红，develop 的 `ci-ok` 随之红，发布管线（ADR-0318）不发 testnet，SIG-46 / SIG-51 / SIG-53 三条线的 testnet 验收全被挡住。大佬确认设计稿已不再使用，修红的唯一办法（发布 DS 到 canvas 再拉镜像）是在维护一份没人用的产物。

## 决定

1. `arch:audit` 删除「设计稿镜像与 lock 一致」（`design-mirror.mjs`）与「设计稿结构」（`design-lint.mjs`）两项；设计稿不再是任何闸或判官。
2. 本 ADR 修订 0194 的闸防一节：`design/` 镜像暂留只读，但仓库不再承诺它与 canvas、与代码同步；整份退役随清理票另写 ADR。
3. `design/` 目录、`design-*` skill、`design:*` 脚本、`CLAUDE.md` / `AGENTS.md` 的设计稿路由与其余以设计稿为判官的 ADR 的清理另开票做，本 ADR 只先解除对 CI 的阻塞。

## 考虑过的选项

- **把 DS bundle 发布到 canvas 再 `design-pull`**：修的是一份已弃用的产物，下次 uikit 改动还会红。
- **只把设计稿闸移出发布门禁、保留在 `ci-ok`**：develop 照样红，治标不治本。
- **手动 wrangler 部署 testnet 绕过管线**：Deployments 记录与漂移对账失真。

## 后果

- develop 不再因设计稿漂移变红；改 uikit / `*.card.tsx` 无需同步 canvas。
- `design/` 镜像从此可能与代码不一致，直到清理票删掉它；期间不得把它当判官引用。
