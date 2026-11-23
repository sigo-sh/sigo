---
status: accepted
date: 2026-10-31
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0337-strategy-observations-and-rules-compiled-to-script
codified_in: []
---

# 0225. 策略脚本：自研 TypeScript 版 Pine 风格 DSL

Date: 2026-10-31

## Status

Accepted（2026-10-31，`/grill-with-docs` 会话 Q10 / Q13，大佬确认）。spec 见 [`docs/strategy/spec.md`](../strategy/spec.md) §2。

## Context

- 首批用户是不写代码的普通交易者。脚本由 AI 通过 Bot 编写，用户能查看和修改（ADR-0224）。
- 参照的 Minara 用的是「Pine Runtime, Minara's TypeScript DSL」（[Strategy Studio](https://github.com/Minara-AI/Documentation/blob/main/trade/strategy-studio/README.md)）。API 照搬 Pine：`ta.*`、`strategy.entry` / `strategy.exit`，外加一个 `state` 对象。这个运行时没有公开，npm 上也查不到 `pine-runtime` 这个包。
- 可选的开源实现：
  - [PineTS](https://github.com/LuxAlgo/PineTS)：AGPL-3.0 / 商业双许可。作为网络服务对外提供时，要么开源整个服务端，要么买商业授权。它对 Pine v6 的原生支持还标着 experimental。
  - [PyneCore](https://github.com/PyneSys/pynecore)：Python 实现，Apache-2.0。
- LLM 和 TradingView 用户都很熟 Pine 的写法。全仓是 TypeScript，HL 的精度、取整、下单相关代码都是 TS。

## Decision

1. **脚本用 TypeScript 写，API 照 Pine v6 的一个子集**：`input.*`、序列（`close.at(n)` 对应 `close[n]`）、`ta.*`、`strategy.entry` / `strategy.exit` / `strategy.close`、持仓读取、`state`，下单时可以附 `reason`。第一批只覆盖时序策略需要的部分。
2. **运行时、指标库、模拟撮合都自研**，放在 `contexts/strategy`。PineTS 只作行为参考，不引入它的代码。
3. **标的、周期、杠杆、初始资金由平台注入**，脚本里不写，也改不了。
4. **保存时先静态校验，再转译成 JS**：禁止 `import`、网络、`eval`、时间、随机数等。版本里同时存源码和转译产物。运行时放在断网的 isolate 里（ADR-0227）。
5. **用户贴来的 Pine 脚本由 AI 转写成 DSL**，不做 Pine 解析器。
6. **横截面策略（M3）沿用同一种 DSL**，不引入 Python。

## Considered Options

- **直接用 PineTS**：否。AGPL 会强制开源服务端，否则就得买商业授权；对 v6 的支持还是 experimental。
- **原生支持 Pine Script v6**（用户可以直接贴 TradingView 脚本运行）：否。要自己做 Pine 的解析和转译，现成的转译器同样是 AGPL，而且 v6 支持不成熟。「贴 Pine」这个需求用 AI 转写就能满足。
- **用 Python（例如 PyneCore）**：否。
  - 必须用容器做沙箱，用不上轻量的 V8 isolate。
  - 和 TS 内核变成两套运行时，HL 精度、取整的代码没法共用。

## Consequences

- **指标库的正确性要自己负责**。`ta.*` 每个指标都要有参考值测试，还有黄金回测（spec §10）。
- **需要一份给 LLM 用的 DSL 参考**（`get_strategy_guide`，延迟加载）。AI 写脚本的质量取决于这份参考，以及所有者选的模型（spike：DeepSeek）。
- **DSL 的版本要跟着策略版本一起记**。以后 API 演进时，旧版本仍要能运行或能回测。
