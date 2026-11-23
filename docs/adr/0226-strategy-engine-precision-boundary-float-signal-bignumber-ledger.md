---
status: accepted
date: 2026-10-31
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 0226. 金融算术铁律在策略引擎的划界：信号层浮点，账本层 BigNumber

Date: 2026-10-31

## Status

Accepted（2026-10-31，`/grill-with-docs` 会话 Q20，大佬确认）。本 ADR 给根 `CLAUDE.md` 的铁律 3 划出一个边界；`contexts/strategy` 之外，铁律 3 一律照旧。spec 见 [`docs/strategy/spec.md`](../strategy/spec.md) §3。

## Context

- 铁律 3 要求金额、价格、数量、保证金、PnL、手续费的四则运算，从输入到输出都用 BigNumber。lint 会拦截这些写法：先 `Number()` 中转、`.toNumber()` 之后再算、用 `Math.round` 一类函数处理精度、函数签名收 `number` 类型的金融值（[financial-arithmetic.md](../../.claude/skills/coding-standards/references/financial-arithmetic.md)）。
- 策略脚本里到处都是对价格的运算：均线、RSI、`close * 0.97` 这种止损价。如果全程 BigNumber：
  - DSL 只能写成 `close.times(0.97)`，AI 容易写错，用户也看不懂；
  - 指标计算在每根 K 线上反复执行，回测会慢几十倍。
- 账务部分（成交、费用、资金费、盈亏、强平）是用户看到的「钱」，必须精确，而且要和 HL 的取整规则一致。

## Decision

1. **信号层用 JS number**：脚本、`ta.*` 指标、条件判断。这一层的产出是一个决定：要不要交易、目标价位或比例是多少。它本身不成为账务金额。
2. **账本层全程 BigNumber**：仓位换算、按 HL 规则取整（价格的有效数字和小数位、数量的 `szDecimals`）、成交价和滑点、手续费、builder fee、资金费、盈亏、权益、保证金和强平判断。
3. **两层之间只有一个换算口**：脚本产出的数值（价格、数量、百分比）进入账本时，经过同一个函数转成 BigNumber，并按 HL 规则取整。这个函数单独测试；账本层的函数不接受 `number` 入参。
4. **lint 例外只开在 `contexts/strategy` 的信号层**（DSL 运行时和指标库所在目录），账本层照常受铁律 3 约束。例外的范围由实现票写进 `financial-arithmetic.md` 的白名单。

## Considered Options

- **全程 BigNumber，指标也用 BigNumber 算**：否。DSL 写起来别扭，AI 容易出错，回测慢一个数量级，而信号精度并不需要到这个程度。
- **全程浮点**：否。账本会累积误差，和 HL 结算对不上，违背铁律 3 的初衷。

## Consequences

- **指标值在浮点精度边缘可能和 TradingView 有极小差异**。TradingView 本身也用 float64，这个差异可以接受。决定性不受影响：同样的输入，结果仍然逐字节相同（spec §10）。
- **换算口是唯一的审计点**。只要账务出错，先查这里。
- **reviewer 看到 `contexts/strategy` 信号层里的浮点运算**，应以本 ADR 为依据，不按铁律 3 报违规；同样的写法出现在账本层，照样是违规。
