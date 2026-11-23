# 子会话：把一张架构优化票打磨到可开工

你负责**恰好一张** Multica 票（票号见启动消息）。终点：AFK agent 拿到票就能开工，不用再问人。

## 授权

大佬授权：不背历史包袱、不怕改动大，设计分歧由你按最佳实践**代拍板**——列选项、选一个、把理由写进票。根 `CLAUDE.md` 的铁律、金融算术、HL 文档判官照旧；推翻既有 ADR 就写新 ADR。

## 步骤

1. **读票**：`multica issue get SIG-<n> --output json`、`multica issue comment list SIG-<n> --output json --compact`。读 [`docs/agents/issue-tracker.md`](../../../../docs/agents/issue-tracker.md)「建票契约」「改正文」「拆票」，以及票里提到的 ADR 与代码。票面事实以代码为准，错的改正。
   **完成**：票面每条事实都对过代码。

2. **拍板**：用 Skill 工具调 `mattpocock-skills:grilling`，你既提问也作答，走完决策树；接口形状有分歧调 `mattpocock-skills:codebase-design`，按其 design-it-twice 比两版再定。术语新增或收紧按 `mattpocock-skills:domain-modeling` 更新 `contexts/<ctx>/CONTEXT.md`。
   **完成**：票里「开工前要定的问题」每条都有决定。

3. **写票**：取最新正文改写，保留「背景」，补齐四段：
   - **决定**：每条「选项 → 选择 → 理由」
   - **接口与落点**：文件、导出、seam、adapter
   - **验收**：可机械核对的 checkbox，写明测试层级与 `pnpm check`；签名活路径写 testnet 两壳验
   - **不做**：范围外但相关的发现，一条一句

   一张票做不完 → 本票作父票，拆垂直切片子票：`--parent SIG-<n> --stage <k>`，状态、负责人、项目同本票，标签 = 性质恰好一个 + `ready-for-human`。
   **完成**：四段齐全；子票（如有）都有 stage 与两组标签。

4. **提交仓库改动**（只在有 ADR / CONTEXT.md 改动时）：写 ADR 前 `ls docs/adr | tail -3` 取下一个空号；`git add` 只加你写的文件，在当前分支 commit，标题带 `(SIG-<n>)`。推送与标签翻转归编排者。
   **完成**：`git status --short` 里没有你留下的文件。

5. **回报**：`hc send <编排者> "SIG-<n>: <一句结论>；子票 <号列表>；提交 <sha>；代拍板 <要点>；风险 <要点>"`，然后停下等待。编排者发回补充要求时，补完再回报一次。

你的范围是这一张票（及你拆出的子票）的票面，加上 ADR / CONTEXT.md。实现代码、其它票、推送、子 agent 都留给别人。
