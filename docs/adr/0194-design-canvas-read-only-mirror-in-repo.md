---
status: accepted
date: 2026-10-25
supersedes: []
amends:
  - 0190-design-arbiter-is-ticket-pinned-design-canvas-legacy-mockups-archived
superseded_by: []
amended_by:
  - 0359-design-canvas-retired-design-gates-leave-ci
codified_in: []
---

# 0194. 设计稿在仓库保留只读镜像 `design/`：canvas 单向拉取、lock 记 sha256、闸防手改

Date: 2026-10-25

## Status

Accepted（2026-10-25，大佬拍板）。

Supersede（部分）：

- [ADR-0190](0190-design-arbiter-is-ticket-pinned-design-canvas-legacy-mockups-archived.md) 决策 3「仓库不存 `.dc.html`；交接时冻结导出附在票上」→ 决策 1 / 4：仓库存 canvas `project/` 的只读镜像；`.dc.html` 不再挂 Linear 附件（截图照挂）。0190 后果中「判官的读取依赖 agent 能访问 claude.ai」随之失效。
- 0190「未决」（历史版本能否按 version id 读回）不再阻塞：冻结版本由 git 历史承载。

延续：canvas 是唯一可编辑的活稿（0190 决策 1）· 判官四元组与 sha256 漂移判据（[ADR-0191](0191-single-design-canvas-by-feature-area-and-artboard-sha-pinning.md) 决策 2）· mobile 一屏一文件、Mobile kit 同名（[ADR-0193](0193-mobile-design-full-migration-editable-artboards-per-screen.md)）· mockup 还原契约（ADR-0061）。

## 背景

0190 决策 3 不在仓库存稿，理由是「agent 能直接读 canvas，仓库这一跳没有消费者」。这个前提只对 Claude 成立：读 canvas 靠 Claude 的 Artifact 工具，团队里用 Codex / Cursor 的成员读不到 claude.ai 的 artifact，拿不到 artboard，也算不了 sha256。Linear 附件补不上：`linear` CLI 只能上传不能下载，屏用 `<dc-import>` 引的 kit 文件也不在附件里。

0190 否决「同步进仓库」的理由是两份真相、手工同步必漂移。那次否决针对的是**可编辑的手工快照**；本 ADR 的镜像是**只读的生成物**，用 lock 与闸把它和 canvas 绑死，漂移可被机器发现。

实测（2026-10-25）：Artifact `read` 报告的 sha256 与本地 `shasum -a 256` 对同一文件逐字相同，所以 lock 可以从磁盘重算，票面 sha256、lock、镜像文件三者可互相校验。

## 决策

### 1. 镜像位置：仓库根 `design/`，与 canvas 路径一一对应

```
design/
  canvas.lock.json   # canvas url、version、每个文件的 sha256
  project/           # = canvas 的 project/，逐路径镜像
    canvas.json
    web-*.dc.html · mobile-*.dc.html · Mobile<Name>.dc.html
    ds/berth/…       # 设计系统 token / bundle / 字体（渲染依赖）
```

- 放根目录而不是 `docs/`：它是实现的规格源、不是说明文档；也不属于 `apps/contexts/packages/tooling` 任何一个运行时桶。独立目录便于整体排除出 lint / format / 构建，便于按目录归属。
- 票面 `artboard：project/<name>.dc.html` 直接对应 `design/project/<name>.dc.html`，不做映射。
- 只镜像 canvas 的 `project/`。`artifact-type/`、`index.html`、`SKILL.md` 是 Design 类型自带的运行时与说明，不是我们的稿，不进仓库。

### 2. 单向拉取，canvas → 仓库；本地永不手改

- 改稿只在 canvas 里改。镜像只由 `design-pull` skill 更新（Claude 会话里 Artifact `list` + `read`，见 `.claude/skills/design-pull/`），**整体替换**：canvas 已删的文件本地同步删。
- 拉完跑 `pnpm design:lock` 从磁盘重算 lock，并与 Artifact 报告的 sha256 交叉核对。

### 3. 闸：镜像必须与 lock 逐字一致

`scripts/design-mirror.mjs`（`pnpm design:check`）并入 `arch:audit`（pre-push + CI）：`design/project/` 下每个文件的 sha256 与 lock 一致，不多不少。手改镜像、漏拉、拉一半都会红。lock 为空也红（空集探针）。

闸挡不住「手改后再跑 `design:lock`」——这条靠约定：`design:lock` 只在 `design-pull` 流程里跑，review 时 lock 的 `version` 必须变。

### 4. 交接与实现

- **交接**：先跑 `design-pull` 拉到最新、单独 commit（`chore(design): pull canvas <version>`），再按 0191 在票面写四元组。四元组的 sha256 必须等于 lock 里该文件的值。票上只挂渲染截图，不再挂 `.dc.html`（git 历史已冻结那一版）。
- **实现**（任何 agent）：读 `design/project/<artboard>`，比对本地 lock 与票面 sha256。
  - 相同 → 照稿实现。
  - 本地比票旧（lock 里的值不等于票面、`git log design/` 里能找到票面那版之后的拉取）→ `git pull` 后再比。
  - 仍不同或文件不存在 → 停下来问交接人，不自行择一（0191 不变）。
- 用 Claude 的实现者仍可直接读活稿判断交接后是否又改过；其他 agent 以镜像为准，活稿上的后续改动由交接人负责重新拉取、更新票面。

## 被否的替代

**维持 0190：仓库不存，只挂 Linear 附件。** 非 Claude agent 读不到 canvas，附件要自己调 Linear API 下载，且缺屏引用的 kit 文件。

**镜像 `.gitignore`、只存在本地。** 每个人各拉各的，版本不一致；非 Claude 用户根本拉不了。

**放 `docs/design-system/`。** 0190 删掉的正是那里的手工快照，同名目录会让人误以为可以手改；且 `docs/` 是说明文档，混入规格源。

**镜像连同 `artifact-type/` 运行时一起拉，支持本地离线渲染。** 多 ~5 MB 第三方运行时，随 Design 类型升级频繁变动，产生与我们无关的 diff。看渲染效果继续用 canvas Play 视图与票上截图。

**双向同步（本地改稿推回 canvas）。** 冲突无人裁决，0190 否决的理由仍成立。

## 后果

- 设计稿对所有 agent 可读：Codex / Cursor / Claude 都从 `design/` 读，sha256 用 `shasum -a 256` 即可自验。
- 冻结版本进 git 历史：任何一张票当时照的稿可用 `git log design/project/<artboard>` 找回。
- 交接多一步「拉取 + commit」；拉取只能在 Claude 会话里做（Artifact 工具无 CLI）。
- 仓库增 ~1.6 MB（其中 `web-trade.dc.html` 586 KB）；每次拉取的 diff 只含 canvas 上真实变动的文件。
- 镜像落后于活稿是可能的常态，以 lock 的 `version` 为准判断新旧；交接人负责在交接前拉。

## 迁移

1. 写本 ADR；0190 文件头标部分 superseded。
2. 首次拉取：`design/project/` + `design/canvas.lock.json`。
3. 闸：`scripts/design-mirror.mjs`（含 `--self-test`）并入 `arch:audit`；`package.json` 加 `design:lock` / `design:check`。
4. 排除：`.prettierignore`、`eslint.config.mjs` ignores、`.gitattributes` 标 `linguist-generated`。
5. skill：`.claude/skills/design-pull/`（`.agents/skills/` 硬链接同步）。
6. 文档：`docs/agents/issue-tracker.md`「设计稿交接与读取」、`AGENTS.md` 落点表。

## 相关

- ADR-0061、ADR-0184、ADR-0190、ADR-0191、ADR-0193
- Sigla Design canvas：https://claude.ai/artifact/JiFvo67iRhEWjLa6GUh17X
