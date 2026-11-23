---
status: accepted
date: 2026-11-20
supersedes: []
amends:
  - 0107-order-ticket-controller-as-trading-context-order-interface
superseded_by: []
amended_by: []
codified_in:
  - scripts/arch-order-ticket.mjs
---

# 0361. 两壳收敛下沉的 chase 距离边界 hook 豁免出 order-ticket 棘轮

## Status

Accepted（2026-11-20，SIG-53 流水线编排会话代拍板，落地票 SIG-156）。修订 [`0107-order-ticket-controller-as-trading-context-order-interface`](./0107-order-ticket-controller-as-trading-context-order-interface.md) Addendum A1 的计数口径：在白名单口径之外，再按 [`0115-trading-runtime-independent-of-display-scheduling`](./0115-trading-runtime-independent-of-display-scheduling.md) 成品读接口的同款规则豁免一组名字。

## 背景

`0107` Addendum A1 让 `arch:order-ticket` 只统计从 ticket / draft / assessment 源模块 re-export 出 `.` 门的名字，且只准减。`--update` 在名单增长时同样退出非零，所以名单只能靠 ADR 放行。此前唯一的放行是 `0115` 的成品读接口（`useOrderTicketSelection` 一族），按原名、导出名、来源三者同时精确匹配。

SIG-156 按 [`0331-two-shell-convergence-mirror-logic-in-context-headless-and-symmetric-feature-tree`](./0331-two-shell-convergence-mirror-logic-in-context-headless-and-symmetric-feature-tree.md) §1 把 chase「最大追价距离」的输入状态从 web 与 mobile 两壳下沉到 perps：

- `headless/hooks/chase/useChaseBoundaryDraft` 发布 `useChaseBoundaryDraft`、`useChaseBoundaryPreference`；
- `headless/hooks/chase/chaseBoundaryDraft` 发布 7 个类型：`ChaseBoundaryDraft`、`ChaseBoundaryDraftContext`、`ChaseBoundaryPlatform`、`ChaseBoundaryPreference`、`ChaseBoundarySurface`、`StoredChaseBoundaryPreference`、`UseChaseBoundaryPreferenceState`。

源模块路径含 `draft`，9 个名字全部计入棘轮，闸判红。

这组名字不是 `0107` 决策 1 要收敛的下单零件。它们只管一个输入框的字符串、单位与开关偏好，不碰 ticket 的字段、裁决和提交；状态原先在两壳各有一份，下沉后系统里的 draft 面总量没有增加，是从两份变成一份。

hook 必须从 `.` 门出：[`0341-root-gate-landing-shell-gate-mock-plugin-and-signer-agent-address`](./0341-root-gate-landing-shell-gate-mock-plugin-and-signer-agent-address.md) 要求 `/shell` 门 React-free，hook 不能放进去。

## 决定

1. `scripts/arch-order-ticket.mjs` 新增一份精确豁免名单，口径与 `0115` 成品读接口相同：原名、导出名、来源三者同时匹配才不计入棘轮。名单按来源分组：
   - `./headless/hooks/chase/useChaseBoundaryDraft`：`useChaseBoundaryDraft`、`useChaseBoundaryPreference`；
   - `./headless/hooks/chase/chaseBoundaryDraft`：上面 7 个类型。
2. 同一来源的其它名字（如纯绑定 `bindChaseBoundaryDraft`）、任何别名、任何换来源的同名导出，仍计入棘轮。
3. `--self-test` 为这组豁免各补一条阳性（精确匹配放行）和阴性（改名、换来源、附带同来源零件判红）对照。
4. 以后再有两壳收敛下沉的成品 hook 撞上本棘轮，照本文另写 ADR 逐名放行，不按目录或路径前缀开口。

## 考虑过的选项

- **把源模块改名，避开 `draft` 字样**：名字照样出门，只是闸看不见，和 `0107` A1 担心的「改名让一批名字掉出口径」是同一种逃逸，否决。
- **hook 放进 `/shell` 门**：违反 `0341` 的 `/shell` React-free 约束，否决。
- **按 `headless/hooks/chase/` 整个目录豁免**：以后同目录长出的 reducer、金融零件也会跟着漏出棘轮，否决；`0115` 成品读接口的豁免同样不按目录开。
- **`--update` 放宽 baseline**：闸设计上拒绝增长，开这个口会让棘轮对所有增长失效，否决。

## 后果

- perps `.` 门的 ticket / draft 面名单不变（24 个），9 个 chase 边界名字在名单外，由豁免表逐名列出。
- 豁免表成了第二处要随 chase 模块改名同步的地方：模块改名或拆分时，豁免失配，9 个名字回到计数里，闸转红，提示同步本表。
