---
name: architecture-to-tickets
description: 接住 /improve-codebase-architecture 的候选报告，核实、由大佬选定后开票，每票一个 hc pane 并行打磨，推 develop 后统一翻成 ready-for-agent，交出开工分组表。参数可给报告 HTML 路径。
disable-model-invocation: true
---

你是**编排者**：核实候选、开票、派活、核对、落地。票的打磨由每票一个**子会话**完成，你不替它写票面。

**输入**是一份架构**候选**清单：当前对话里 `/improve-codebase-architecture` 的报告，或参数给的 HTML 路径。两者都没有 → 请大佬先跑 `/improve-codebase-architecture`，本轮停下。

tracker 操作全按 [`docs/agents/issue-tracker.md`](../../../docs/agents/issue-tracker.md)（建票契约、改正文、子票 stage）与 [`docs/agents/triage-labels.md`](../../../docs/agents/triage-labels.md)（标签 UUID）。

## 步骤

1. **核实**：逐个候选抽查票面要用的事实（文件、行号、计数），自己核或派 Explore。凡称 bug 的，找到**可达**路径：谁写入 / 谁触发，用户能走到。
   **完成**：每条 bug 说法要么附可达证据，要么降级为「潜在」；错的计数已改正。

2. **分档**：把候选分成「先修 / 值得投入 / 暂不做」，每项一句理由，给大佬拍板。
   **完成**：拿到大佬确认的清单。这是全流程唯一的人工门，之后按最佳实践代大佬拍板。

3. **开票**：每项一张父票，按建票契约：`--status todo`（就绪即可开工，ADR-0315）、负责人 = `multica user profile get` 的 id、项目 Sigla。标签：性质恰好一个（有可达证据的才打 `bug`，其余 `feat`）+ `ready-for-human`。正文自包含（不链临时报告）：背景（问题 + 证据 + 涉及文件）、方向、开工前要定的问题。
   **完成**：每项有票号与两组标签。

4. **派活**：先确认本检出装过依赖（`node_modules` 在，否则 `pnpm install`，子会话的 pre-commit 要用）。每票一个 pane，一次最多 6 个，多的分批：
   `bash .agents/skills/architecture-to-tickets/scripts/spawn.sh SIG-<n> <right|down> "<这票的重点，一行>"`
   第一个 `right`，其余 `down`。派完结束本轮；子会话的回报以 `<hc from=…>` 消息到达。
   **完成**：每个 pane 都回报了（或报卡住，读屏 `hc read <t> --lines 80` 后补发指令）。

5. **核对**，每张父票及其子票逐项过：
   - 正文有「决定 / 接口与落点 / 验收 / 不做」四段，决定写了选项与理由
   - 子票有 `parent` 与 `stage`，性质标签恰好一个 + `ready-for-human`
   - 票面引用的仓库文件已提交在本分支：`git status --short` 无残留、`git ls-files <path>` 能查到
   - `node scripts/adr-number-collision.mjs` 通过

   不合格 → `hc send <t> "<缺什么>"` 发回，等它再回报。
   **完成**：全部打勾。

6. **落地**：走 `/push` 把本分支推上 develop。推上去之后，把每张父票与子票的 `ready-for-human` 换成 `ready-for-agent`。
   **完成**：引用文件在 `origin/develop`；`ready-for-human` 在这批票上已清零。

7. **汇报**并关 pane（`hc kill <t>`）：
   - 开工分组表：按 stage 与改动文件是否重叠分成并行线，每条线标入口（父票走 `/ticket-pipeline <父票>`，单票一个会话串行做）
   - 代拍板清单：子会话替大佬定的决定，标出推翻了既有约定或写了新 ADR 的
   - 「不做」里值得另开票的项，问大佬要不要开
