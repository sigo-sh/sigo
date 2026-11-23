---
status: accepted
date: 2026-10-06
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 弹窗宽度收敛为三档 size，调用点禁手写宽度

Status: accepted（2026-10-06）

## 背景

uikit `DialogContent` / `AlertDialogContent` 的桌面默认宽度是 `sm:max-w-90`（360px）。约 40 个 web 弹窗里，一半直接吃这个默认值，另一半在调用点手写 `max-w-*` 覆盖，散成 9 档：384 / 400 / 420 / 424 / 440 / 452 / 500 / 544 / 560 / 720px。

360px 太窄：Stake 弹窗的 `Validator Address` / `Available to Stake` 等 label 被挤成两行，42 位地址折行，和官方对比显得局促。各调用点手写宽度又让「同类弹窗不同宽」成为常态，没有一处说了算。

HL 官方（testnet bundle 实测，2026-10-06，Modal 组件 `sp(e)`：`width:s="520px"`）：48 个调用点里 41 个用默认 520px；显式覆盖只有 540px ×4（Deposit / Establish Connection / App Lock / Reset）、450 / 560 / 720px 各 1（720 = 订单类型帮助）。mobile / tablet 全屏。

## 决策

1. **`DialogContent` 新增 `size` 档位**（`packages/uikit/src/ui/dialog.tsx` 的 `DIALOG_SIZE_CLASS`），只作用于桌面（≥ sm），移动端底部 sheet 不变：
   - `default` = 480px（`sm:max-w-120`）：表单、确认、详情——绝大多数弹窗
   - `lg` = 560px（`sm:max-w-140`）：内容自带多列（固定 TP/SL 双栏、仓位分享卡、Fee 明细、Outcome 详情）
   - `xl` = 720px（`sm:max-w-180`）：宽表格（Volume）
2. **`AlertDialogContent` 的 `size="default"` 同步 360 → 480**；既有 `size="sm"`（`max-w-xs`）保留。
3. **默认值取 480，不取 HL 的 520**——大佬裁决：比官方略收，桌面主流宽度下与交易页其余面板的密度更协调。偏离 HL 是有意的，不按「parity 缺陷」报。
4. **既有手写宽度全部并入档位**：384~500 各档 → `default`；544 / 560 → `lg`；720 → `xl`。funding 充提（452）并入 `default`，不为 HL 的 540 单开一档。
5. **lint 闸**（`eslint.config.mjs` 的 `DIALOG_CONTENT_WIDTH_SELECTOR`，作用域 `apps/web` + `packages/widgets`）：禁止给 `*DialogContent` 的 `className` 传 `max-w-*` / `min-w-*` / `w-*`（含 `sm:` 等变体前缀）。与 ADR-0128 的浮层闸方向相反：浮层宽度跟随 trigger，是调用点关切；弹窗宽度是设计系统关切。

## 例外（eslint-disable + 理由）

- `apps/web/src/pages/prediction/**` 的 3 个弹窗（424 / 452px）：prediction 是非 HL context，宽度以 Polymarket 稿为准（ADR-0061 两轴分治），不进 HL 弹窗档位。
- `apps/web/src/platform/routing/DeeplinkDialog.tsx`：只在移动端浏览器出现的居中引导卡，不属桌面弹窗。

## 后果

- 新弹窗零配置即为 480px；要更宽只能选 `lg` / `xl`，新增档位须改本 ADR。
- 原来 360px 的弹窗（Stake、Earn 三弹窗、Borrow/Repay、Stablecoin Swap、Link Staking、Core Token Send、Quick Order 等）变宽，内容区多出 120px；原来 500–544px 的少数弹窗略收窄。
- 推翻条件：设计稿给出与本三档冲突的系统性宽度规范时，改本 ADR 的档位值，而不是回到调用点手写。
