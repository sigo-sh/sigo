# 单票分诊规程（子会话读）

你只分诊一张票 `<ID>`：给出判定，并把票面补到能直接开工。**不写代码、不 commit。**

`S=$(git rev-parse --show-toplevel)/.agents/skills/triage-batch/scripts`；`<RUN>` 是编排者给的状态目录。

## 1. 读票

Linear：`linear issue view <ID> --json --show-resolved-threads`；Multica：`multica issue get <ID> --output json` + `multica issue comment list <ID> --output json`。父票、关联票、依赖票的状态一并读。

**完成**：说得出这张票要什么，以及它依赖哪些票、各自什么状态。

## 2. 对照 develop 核实

逐条核实票面前提在现行代码上是否成立：问题还在不在、是否已被某个提交修掉、前提是否已被 ADR 改写、依赖是否已解。每条结论都落到 `file:line`、commit 或 ADR 节号上。

- 能低成本复现的 Bug 就复现取证（web 走 `/verify`，mobile 走 `/verify-mobile`）。用模拟器、dev server、Playwright 之前先拿设备锁，用完立即释放（见 [`docs/agents/parallel-sessions.md`](../../../../docs/agents/parallel-sessions.md)「批量派活」）。能靠代码路径确定的，不复现。
- 要 testnet 资金：自己跑 `pnpm -C apps/web testnet:fund <一次性地址> [金额]`，不读任何私钥，见 `docs/agents/test-resources.md`。
- 要 BYOK key：按变量名从 `.env.local` 读出后直接 `xcrun simctl pbcopy booted`，不打印、不截含 key 的画面。

**完成**：票面每条前提都有「成立 / 不成立 / 已实现」和证据指针。

## 3. 判定（三选一）

- **ready-for-agent**：AFK agent 能独立实现并自证（web / 模拟器 / testnet 实测都算）。票面有缺口就按最佳实践和产品定位（ADR-0232）代拍板补齐，这正是 `needs-info` 的解法。依赖未完成不算缺口，在 description 写「依赖 <票号>」。
- **ready-for-human**：必须人做：改 Sigla Design canvas（canvas 归大佬）、真机或硬件、外部账号 / 付费 / 法务、mainnet 不可逆操作、需要真实用户数据才能拍的产品决定。能拆就拆：agent 能先做的部分写进 description 的「agent 部分」。
- **cancel**：已实现（给 commit / 代码指针）、前提被 ADR 否决或已过时、与另一张重复（写「重复于 <票号>」）。被否掉的增强按 [`triage-labels.md`](../../../../docs/agents/triage-labels.md)「`wontfix` 有第二份产物」处理。

## 4. 落地

按顺序：

1. 需要时改写 description（写在 scratchpad，保留原 AC 要点）：Linear `linear issue update <ID> --description-file <path>`；Multica `multica issue update <ID> --description-file <path>`。
2. 评论，正文以 `## Triage` 开头：判定、依据（指针）、对 description 的改动摘要、人工卡点（ready-for-human 时）。
3. `$S/set.sh <ID> <ready-for-agent|ready-for-human|cancel>`。负责人不动；ready-* 判定由脚本推到 todo（ADR-0315），cancel 推到 cancelled。

**完成**：`$S/check.sh <ID>` 显示新标签或 Canceled，最新评论以 `## Triage` 开头。

## 5. 回报

SendMessage 编排者，一行：

```
TRIAGE <ID> => <verdict> | <一句理由> | 旁注: <分诊中顺带发现、不属于本票的问题；没有写「无」>
```

旁注只报不处理，由编排者汇总。
