# TDD Fixtures — HL Calculators 黄金真相

> **目的**：Phase 2 实现 `packages/trade-core/src/domain/calculators/` 时，单元测试**直接 import 本目录 JSON**作为断言用例。
> **来源**：HL 官方文档公式 + 自构 numeric examples（边界覆盖：long/short × cross/isolated × 不同杠杆 × 不同 maint-margin tier）。
> **状态**：骨架已就绪；Phase 2 实施时如发现额外边界 case，直接补丁本目录 + 提 PR。

## 公式速查（HL doc source）

| Calculator | 公式 | 文档源 |
|---|---|---|
| **Initial Margin** | `IM = position_size * mark_price / leverage` | [Margining](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/margining#initial-margin-and-leverage) |
| **Maintenance Margin Rate** | `MMR = 0.5 / max_leverage_at_tier`（即「max leverage 下 initial margin rate 的一半」） | [Margining](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/margining) + [Margin Tiers](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/margin-tiers) |
| **Maintenance Margin** | `MM = MMR * notional_position_value` | 同上 |
| **Liquidation Price** | `liq_price = price - side * margin_available / position_size / (1 - l * side)` 其中 `l = 1 / MAINTENANCE_LEVERAGE`、`side = 1`(long) / `-1`(short) | [Liquidations](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/liquidations#computing-liquidation-price) |
| **margin_available (cross)** | `account_value - maintenance_margin_required` | 同上 |
| **margin_available (isolated)** | `isolated_margin - maintenance_margin_required` | 同上 |
| **Unrealized PnL** | `(mark_price - entry_price) * side * size` | 标准永续 |
| **Realized PnL** | `(exit_price - entry_price) * side * size_closed` | 标准永续 |
| **Transfer Margin Required** | `max(IM_required, 0.1 * total_position_value)` | [Margining](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/margining#unrealized-pnl-and-transfer-margin-requirements) |

## Fixture 文件

| 文件 | 测试目标 | 用例数 |
|---|---|---|
| `initial-margin.json` | IM 计算（cross / isolated × 不同杠杆） | 5 |
| `maintenance-margin.json` | MMR + MM 计算（不同 max leverage 资产） | 5 |
| `liquidation-price.json` | 清算价（long / short × cross / isolated × 不同杠杆） | 8 |
| `pnl.json` | unrealized + realized PnL（long / short × profit / loss） | 6 |
| `funding.json` | funding payment（long pays / short pays × 不同费率） | 4 |

## 单元测试消费方式（Phase 2 D3）

```ts
// packages/trade-core/src/domain/calculators/liquidationCalculator.test.ts
import fixtures from "../../../../docs/spikes/hyperliquid-builder/tdd-fixtures/liquidation-price.json";
import { computeLiquidationPrice } from "./liquidationCalculator";
import BigNumber from "bignumber.js";

describe("LiquidationCalculator", () => {
  fixtures.cases.forEach(({ label, inputs, expected }) => {
    test(label, () => {
      const actual = computeLiquidationPrice({
        ...inputs,
        entryPrice: new BigNumber(inputs.entryPrice),
        positionSize: new BigNumber(inputs.positionSize),
        isolatedMargin: inputs.isolatedMargin ? new BigNumber(inputs.isolatedMargin) : undefined,
        accountValue: inputs.accountValue ? new BigNumber(inputs.accountValue) : undefined,
      });
      // 容许极小数值误差（BigNumber 精度内）
      expect(actual.toFixed(4)).toBe(new BigNumber(expected.liqPrice).toFixed(4));
    });
  });
});
```

**重要**：fixture 与 calculator 实现是「双向监督」关系——calculator 公式改动**必须**更新 fixture，反之亦然。CI 应跑 fixture-driven 测试，发现 drift 直接 fail。

## 限制 + 后续补全

- ⚠️ HL 官方 docs 当前不提供 numeric examples（只有公式），本 fixture 内 `expected` 数字是**用手工计算 + HL 公式生成**——Phase 2 实施时必须用 HL 测试网真实数据**复验**至少 2 个用例
- ⚠️ Margin tier 阶梯表本 fixture 不覆盖（HL 文档仅给 generic 公式，具体 tier 价值在 `/info meta` per-asset 字段里）—— Phase 2 D3 需从 InfoRepository 拉取
- ⚠️ Funding 公式 HL 的精确实现细节（premium index cap、interest 部分）docs 不全；fixture 用「简化 funding rate * notional」近似，Phase 2 用 HL `/info fundingHistory` 真实数据校准
