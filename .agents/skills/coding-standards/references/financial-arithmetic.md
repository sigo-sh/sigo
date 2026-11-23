# 金融数值算术规范

## 核心规则

对**金额 / 价格 / 数量 / 保证金 / PnL / 手续费 / 杠杆派生**做任何算术运算（`+ - * /` 或聚合），**必须**全程 BigNumber，不允许中途落回 Number。

## 为什么

JavaScript 的 IEEE 754 浮点数对十进制小数有精度损失：

```ts
0.1 + 0.2          // 0.30000000000000004
0.1 * 3            // 0.30000000000000004
0.1 * 2311         // 231.10000000000002
```

当这些"看起来对但实际有 ULP 漂移"的值再走 `Math.ceil` / `Math.round` / `formatSize(_, "ceil")` 时，漂移会被**放大成 1 个精度单位**：

```ts
Math.ceil(231.10000000000002 * 100) / 100  // 231.11 ❌（应为 231.10）
```

实际表现为 UI 上「订单数量需大于 0.31 ETH」（实际 0.3）、「最小下单价值 231.11」（实际 231.10）等显示偏大错误。

## 黑名单（禁止模式）

| 反模式 | 问题 |
|---|---|
| `Number(price) * Number(size)` | 浮点漂移 |
| `Math.ceil(value * 100) / 100` | 同型陷阱 |
| `Math.pow(10, precision)` 配合 `Math.floor/ceil/round` 做精度 | 同型陷阱 |
| `BigNumber(a).multipliedBy(b).toNumber()` 后继续算 | 打断 BN 链路 |
| `symbol.formatPrice(bn.toNumber(), ...)` | 不必要的精度损失（formatXxx 原生支持 BigNumber） |
| 函数签名 `(value: number) => ...` 处理金融值 | 调用方被迫 `.toNumber()`，链路断 |
| `BigNumber(input \|\| 0)` 当 input 是非数字字符串 | `BigNumber("abc")` 是 NaN，不是 0 |

## 白名单（必须模式）

```ts
import BigNumber from "bignumber.js";

// 1. 全程 BigNumber，最后一步出字符串——quote 金额出字符串走 kernel 按意图具名的门，
//    不在 callsite 手搓方向（ADR-0132 决策 1 / 5；`quote-format-gate` 是 error 级闸）
const value = BigNumber(price).multipliedBy(size);
const display = formatOfficialQuote(value); // 镜像权威值；容量上限 formatCapacityQuote、
// 进 wire 的数 formatWireQuote、输入回填 formatInputQuote，全部零可选参数
const ratePct = formatPercent(rate.times(100), 4); // 无量纲值（百分比 / 杠杆 / 权重）走这个出口

// 2. 直接传 BigNumber 给 SymbolEntity 格式化方法（不要先 toNumber）
return symbol.formatPrice(bn, "ceil");
return symbol.formatSize(bn, "ceil");

// 3. NaN 守卫（用户输入 / 上游不可信值）
const safeBN = (v: string | number) => {
  const bn = BigNumber(v || 0);
  return bn.isNaN() ? BigNumber(0) : bn;
};

// 4. 函数签名用 BigNumber 或 string，避免 number 中转
function calcValue(price: BigNumber | string, size: BigNumber | string): BigNumber {
  return BigNumber(price).multipliedBy(size);
}
```

## 例外（Number 算术允许）

判断标准：**结果会作为金额/价格/数量/PnL 展示给用户、入参给下游金融计算、写入持久化？**任一为 → BigNumber；都不是 → Number 可。

| 场景 | 示例 | 允许？ |
|---|---|---|
| 纯整数计数 | `orderCount * (orderCount + 1) / 2` | ✓ |
| 循环 / 数组索引 | `for (let i = 0; i < arr.length; i++)` | ✓ |
| 离散精度元数据 | `pricePrecision`, `sizePrecision` | ✓ |
| 已离散化的 0-100 整数百分比（仅展示用） | UI 进度条 `Math.round(progress * 100)` | ✓ |
| 时间戳 / 毫秒 | `Date.now()`, `timeoutMs * 2` | ✓ |
| 仅排序比较的指标（不展示、不进下游计算、不持久化） | 选择器排序键 `toSelectorMetrics({ volume24h: ticker.dayNtlVlm })`（ADR-0151） | ✓ |
| 策略引擎**信号层**：`contexts/strategy/src/domain/signal/**`（DSL 运行时、`ta.*` 指标、条件判断） | `ta.rsi(close, 14)`、`close.at(0) * (1 - stopPct / 100)` | ✓（ADR-0226：产出是交易决定、不是账务金额；进账本**只经** `ledger/bridge.ts` 的 `toLedger` 一个换算口，按 HL 规则取整。lint 由 eslint block 11a 放行，目录外——含同包账本层——照常 ✗） |
| 价格 × 数量 | `price * size` | ✗ 必须 BigNumber |
| 保证金累加 | `total + margin` | ✗ 必须 BigNumber |
| 手续费百分比 | `value * feeRate` | ✗ 必须 BigNumber |
| 小数比率本身（参与计算或展示） | `feeRate` / `marginRate` / `fundingRate`（0-1 之间） | ✗ 必须 BigNumber |

## 自查 grep 模式

修改业务代码后跑这条 grep，命中即需要自检：

```bash
grep -nE "Number\([^)]+\)\s*[*/+\-]|Math\.(ceil|round|floor)\([^)]*\*|\.toNumber\(\)\s*[*/+\-]" \
  <改动文件>
```

如果命中的运算涉及金额/价格/数量，必须改 BigNumber。

## 反面案例（已修复）

| Commit | 现象 | 根因 |
|---|---|---|
| `45e5f2d0b` | UI "订单数量需大于 0.31 ETH"（实际 0.3） | `Number(0.1) * 3 = 0.30000000000000004` → `formatSize(_, "ceil")` 放大 |
| `5f72251f2` | UI "最小下单价值 231.11"（实际 231.10） | `Number(0.1) * 2311 = 231.10000000000002` → `Math.ceil` 放大 |

## 与 SymbolEntity 格式化规则的关系

本规则是 [SymbolEntity 格式化规则](../../../../packages/trade-core/CLAUDE.md#格式化硬性规则) 的**前置条件**：

- 即使你正确走了 `symbol.formatSize(...)`，上游传入的值如果是 `Number * Number` 的产物，漂移仍会被 `formatSize(_, "ceil")` 放大。
- 两条规则缺一不可：**算术全 BigNumber + 格式化全走 SymbolEntity**。

## 测试要求

修复或新增金融算术相关代码时，必须加**浮点漂移回归测试**，断言"修复前会错的具体输入产生正确输出"：

```ts
test("浮点漂移回归 - ETHUSDC 0.1 × 2311 应得 231.10", () => {
  const result = calcMinOrderValue({ minOrderSize: "0.1", price: "2311" });
  expect(result).toBe("231.10");
  expect(result).not.toBe("231.11"); // 防回归断言
});
```
