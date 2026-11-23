---
status: accepted
date: 2026-11-20
supersedes: []
amends:
  - 0331-two-shell-convergence-mirror-logic-in-context-headless-and-symmetric-feature-tree
superseded_by: []
amended_by: []
codified_in:
  - tooling/eslint-rules/shell-convergence.mjs
  - packages/trading-kernel/CONTEXT.md
---

# 0343. 交易集共享内核设 `headless/`：perps / spot / outcome 的公共文案放 trading-kernel

## Status

Accepted（2026-11-20，SIG-53 流水线编排会话代拍板，落地票 SIG-156）。修订 `0331` §2「lingui 只准进 `contexts/*/src/headless/**`」的适用范围。

## 背景

`0331` §1 要求两壳镜像的文案表下沉进所属 context 的 `headless/`。交易域的订单回执 / 拒单文案（`orderFeedbackText` 一族）被 perps、spot、outcome 共用，三者逐字相同的公共句有：HL 拒单原文 → 文案、「未发出 / 离线 / 授权失效」、成交句式、写路径异常 → toast。

这些公共句找不到合规落点：

- perps 与 spot 在 CONTEXT-MAP 里并列、互无依赖边，谁都不能 import 对方；
- `arch:kernel-admission`（`0323` §2）禁止交易集以外的包（如 `account`）依赖 `trading-kernel`，所以放 `account` 不行；
- `0331` §2 只许 `contexts/*/src/headless/**` 用 lingui，而 `packages/trading-kernel` 没有 `headless/`。

## 决定

1. `packages/trading-kernel` 可设 `src/headless/`，**只放 lingui 纯函数**（无 React、无订阅），经子路径 `@sigla/trading-kernel/headless` 发布。它不是 `.` 门，也不进 `/server` 门。
2. 各 context 的回执文案表（perps 的下单 / 一键平仓 / 保证金 / 杠杆模式，spot 的现货下单）仍留自己的 `headless/`，经该 context 的 `/shell` 门给壳；公共句从 `@sigla/trading-kernel/headless` 取。
3. HL 拒单分类（`classifyReject` / `normalizeRejectMessage` / `RejectReason`，纯函数无 lingui）从 perps 迁入 trading-kernel 的 `.` 与 `/server` 门；perps `/server` 对 bot 的再导出保持。
4. 签名统一为纯函数 `(receipt, i18n)`，不做 `use*` hook：调用点多是非 hook 的 helper（回调、presenter、文案 helper），做成 hook 要把 `i18n` 的获取方式改一遍而换不来约束力。
5. 闸：`shell-convergence/no-lingui-outside-headless` 的范围扩到 `packages/trading-kernel/src/{index,server}.ts` 与非 `headless/` 子目录，即 trading-kernel 里同样只有 `headless/` 可碰 `@lingui/*`。

## 考虑过的选项

- **公共句下放 perps `headless/`，spot 新增 spot → perps 依赖边**：要改 CONTEXT-MAP 的并列关系，为一组文案改 context 拓扑，否决。
- **放 `account` `headless/`**：`account` 不能依赖 trading-kernel（准入闸），而分类函数在 trading-kernel 一侧，反向要把分类搬进 account，account 不拥有交易所拒单语义，否决。
- **每个 context 各抄一份公共句**：三份逐字相同的文案又变成三处同步，回到 `0331` 要消灭的状态，否决。

## 后果

- agent 失效的判据（`agent` 且 `invalid`）在 trading-kernel 的 `formatReject` 里有一份，与 `account` 的 `classifyWalletError` 同一条规则；trading-kernel 不依赖 account，所以这一行判据重复一处。
- mobile 订单回执的 toast 措辞与 web 合一（按官方前端句式），与此前 mobile 自有句式不同，见 SIG-156 证据 comment「偏差」。
- 未来 outcome 的公共句同样走 `@sigla/trading-kernel/headless`。
