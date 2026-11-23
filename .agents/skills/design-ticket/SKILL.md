---
name: design-ticket
description: 把一张「设计稿：…」Multica 票从开工做到 Done——分批落稿、逐批验收、拉镜像、给照稿还原票钉稿。大佬丢来设计稿票、问「这张设计稿要开始做吗」、或说「做 SIG-<n> 的设计稿」时用。只改一屏走 design-edit；照稿写代码走还原票（/implement）。
---

# design-ticket

设计稿票（标题「设计稿：…」，label `ready-for-human`）的产物不是代码，是 canvas 上的 artboard + 还原票上钉住的四元组。本 skill 管票的全生命周期；改稿本身走 [`design-edit`](../design-edit/SKILL.md)，拉镜像走 [`design-pull`](../design-pull/SKILL.md)，canvas 机制的坑见 [`canvas-mechanics.md`](../design-edit/references/canvas-mechanics.md)。

你是**编排者**：落稿可以交给批 pane，**验收**永远自己做。稿没写死的口径按最佳实践代大佬拍板，写进票 comment；只有不可逆的事停下问。

## 1. 开工

1. 读票及全部 comment、父票、票里列的规格章节与 ADR、相关 `CONTEXT.md` 术语；同父票下已 Done 的设计票 comment 里有已拍板口径，一并读。
2. 查被本票挡住的还原票（`multica issue children <父票> --output json` 看兄弟票），记下 web / mobile / 桌面各归哪张。
3. 认领：`multica issue status SIG-<n> in_progress --no-start`（负责人不是自己时先 `multica issue assign SIG-<n> --to-id <自己的 user id> --no-start`，见 [`issue-tracker.md`](../../../docs/agents/issue-tracker.md)「实现票的收尾」）。

**完成判据**：「要画的稿」每一项都落到了 canvas 的页（`design/project/canvas.json` 的 `pages`）和该页最下一行之下的起始 y（`pnpm design:rows <page> [活稿 canvas.json]` 直接打印）；每项对应的现行实现文件已找到（功能先于稿上线是常态，稿要从现行实现出发）：兄弟实现票 comment 里点名的 commit 逐个 `git branch -r --contains <sha>`，不在 origin 上就当场报大佬，并在计划 comment 里写明以票 comment 为现行实现（SIGLA-2317 曾在别人机器的未推送分支上找了十几轮）；brief 里要点名的每块现有板，已读过它在 `canvas.json` 里的 `title`，确认就是该屏（SIGLA-2316 曾把 Browse 列表当交易面、最小窗口当 compact）。

## 2. 分批

按功能聚类，一批 3–4 项、能在一个上下文里画完。只有一批就在本会话里直接 `/design-edit` 做，跳到第 3 步验收。

多批：**串行**，一批一个 herdr pane（批之间共享 `canvas.json`，并发发布会互相覆盖或被拒）。派发、brief 模板、等待方式见 [`references/batch-brief.md`](references/batch-brief.md)。不在 herdr 里（`HERDR_ENV` 不为 1）就在本会话逐批做，批间 `/compact`。

**完成判据**：批清单与每批的落点（页、y）已定；第一批已开工（pane 状态 working，或本会话已进 design-edit）。

## 3. 验收（每批，编排者亲自做）

批停下后，按下列逐项过，**全过**才进下一批：

- **对票**：批 comment 列的 artboard 覆盖本批每一项；web / mobile 该有的端都有。
- **对规矩**：最后一批跳过本项，改在第 4 步拉完镜像后对 `design/project` 跑 lint（省一次全量读取）。其余批派 general-purpose 子 agent 做（`Artifact read` 会把小文件全文回显，每批上万 token，别进编排者上下文）：它把本批新增和改过的文件 + `canvas.json` 读进干净目录（`design/project` 整份镜像打底），跑 `pnpm design:lint <目录>`，只回报末行、本批文件的告警、version（read 结果首行的 version id，`canvas.json` 里没有顶层 version）与存下来的 `canvas.json` 的 sha256。全绿，且本批文件零告警；同页无重叠、单板不超 8000 由 lint 兜底。
- **对实现**：从批报的偏差里抽 2–3 条，grep 现行代码核实属实。批把稿上看得见的布局问题（挤压、截断、遮挡）写成偏差交还原的，打回让它在稿上画出解法。
- **看渲染**：批 comment 报的截图版本等于「对规矩」读到的 version（最后一批：等于批发布的 version）时，直接抽看批 pane 的截图；修订后改动的板、或版本对不上时，派 `ego-browser-runner` 在 Play 里截，亮暗各一套（路径与禁区抄 `canvas-mechanics.md`「看渲染」）。自己看图，找白屏、`{{ }}` 外露、截断、遮挡、亮色对比度、图标缺失，另加两类 runner 常漏的：列表 / 分组里被压成细线或只露半行的行；受限态（封禁、非成员、访客、只读）露出了不该看的内容（置顶正文、频道、成员）。runner 报全过也要自己抽看亮暗各两三张。
- **画布未被误改**：派过 runner 的，runner 回来后 `Artifact read` 一次 `canvas.json`，read 结果首行的 version id 与存下来文件的 sha256 都与批发布的一致。

有问题或批列了待确认项：口径按最佳实践拍板，问题与裁决合成**一条单行指令**发回批 pane，改完重走本步。

**完成判据**：上面五项全过；裁决已写进本票 comment（批 pane 写或你补）；批 pane 已关。

## 4. 拉镜像

全部批验收完，跑 `design-pull`，再跑 `pnpm design:lint design/project`（补最后一批的「对规矩」）：红了发回批 pane 修，修完重拉；绿了再提交。提交分开：`design/` 一个 commit（`chore(design): pull canvas <version>`）；批改过 kit 生成器（`tooling/design-canvas/`、`scripts/design-kit-contract.baseline.json`）的另一个 commit，先审 diff 再提。

**完成判据**：`pnpm design:check` 全绿；`git status` 无本票遗留。

## 5. 交接

先重查兄弟票状态：会话期间可能有实现票已 Done、分支已合进 develop，实现项 comment 发给还没做的票，已做的让还原票按真实代码核。对每张还原票：

1. `pnpm design:handoff SIG-<还原票> '<artboard 模式>'…` 先不带 `--write` 跑，核对列出的张数与本票产出相同（`mobile-portfolio*` 这类通配会顺带匹配到 `-sheet-*` 等无关板），再加 `--write` 钉四元组（按端分：`web-*` / `mobile-*` / 桌面独有）。
2. 发交接 comment「编排者交接（来自 SIG-<n>）」，**按还原票分组**写：已拍板的口径、稿与现行实现的偏差里要实现的、需要动 main / DO / server 的实现项、待真机实测的项。

本票之前钉过的还原票：version 变了而 sha256 没变不算漂移，不用重钉。

**完成判据**：每张还原票的「设计稿」段 artboard 数与本票产出一致，且与 `design/canvas.lock.json` 相符；每张都有交接 comment。

## 6. 关票

1. 勾 AC（`multica issue update SIG-<n> --description-file <path>` 整篇回写，`- [ ]` → `- [x]`）。
2. 收尾 comment：canvas version、commit SHA 与分支、闸结果、每批验收与修订摘要、artboard 与 sha256 清单（`pnpm design:handoff SIG-<n> '<模式>'` 不带 `--write` 直接打印）。
3. 超出本票范围的发现（存量稿与现行能力冲突、设计系统层问题）先 `multica issue search "<关键词>" --project <id> --include-closed` 查重，再按 `issue-tracker.md`「建票契约」开跟进票。
4. `multica issue status SIG-<n> done`；推分支走 `push` skill。

**完成判据**：票 Done、AC 全勾；被本票挡住的还原票在 frontier 里可开工；分支已推。
