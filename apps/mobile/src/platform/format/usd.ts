// mobile 壳的 USDC 展示层 —— 舍位方向一律由 kernel 四门给（ADR-0132），本文件只加**壳口径**：
// `$` 前缀、缺失 / 非有限值印 `--`、盈亏带号。零手搓舍位。
//
// 🔒 带 `$` 的 USD 展示只此一处（`apps/mobile/AGENTS.md`「金额格式化统一 platform/format/」）。
// `screens/portfolio/format.ts` 曾并行实现过同一套 `formatUsd` / `formatSignedUsd`，
// 那正是 ADR-0132 举证「格式化碎片化」的直接证据之一（SIGLA-739 已收敛到本文件）。
//
// ⚠️ 不带 `$` 的裸金额串（出入金那两格的 `MAX: 1,234.56`、持仓卡 margin 列）**直接调 kernel 门**，
// 不经本文件——本文件加的是 `$` 与缺失占位，那些面两样都不要，套进来只会多一层 middle man。
//
// 门名即意图，选错读代码就看得出来：
//
// | 用在哪 | 门 | 方向 |
// | -- | -- | -- |
// | 持仓卡 / 组合净值 / 成交历史 / 行情列表等**只读对账**金额，及下单预览的订单价值（px×sz 派生预估） | `formatOfficialUsd` | HALF_UP |
// | 下单面可用额度 / 可提额度 / 钱包余额等**容量上限** | `formatCapacityUsd` | FLOOR |
// | 下单确认 sheet 的**预估手续费**等真进 wire / 会被提交的数（订单价值是 px×sz 派生预估，走镜像门） | `formatWireUsd` | FLOOR |
//
// 符号排在 `$` 外（`-$1,234.57` 而非 `$-1,234.57`）是本壳的排版口径。
// 🔑 **进门的是带符号的真值，不是 `abs()`**：FLOOR 对 `-8.057` 给 `-8.06`，对 `8.057` 给 `8.05`，
// 两边都不夸大；先取绝对值再 FLOOR 会把负值舍成 `-8.05`，显示的余额**多于**真实值，
// 正是 `quoteDisplay` 那条「凡会被用户提交回去的展示值方向都不能向上」要防的。
// 故符号由门给出、本层只把它从 `$` 前面挪到后面。
import type BigNumber from "bignumber.js";

import {
  formatCapacityQuote,
  formatOfficialQuote,
  formatWireQuote,
  withThousands,
} from "@sigla/shared-kernel";

import type { SignedTone } from "../../ui";
import { signTone } from "./signedTone";

/** 缺失值的占位：不臆造成 `$0.00`——「没读到」与「真的是零」是两件事。 */
const MISSING = "--";

/** 门 → 壳口径装饰：缺失印 `--`，带符号真值进门，出门后把负号从 `$` 前挪到后。 */
function usdThrough(gate: (value: BigNumber) => string) {
  return (value: BigNumber | undefined): string => {
    if (value === undefined || !value.isFinite()) return MISSING;
    const formatted = gate(value);
    return formatted.startsWith("-") ? `-$${formatted.slice(1)}` : `$${formatted}`;
  };
}

/** 镜像权威值：只读对账列与官方前端逐位一致。 */
export const formatOfficialUsd = usdThrough(formatOfficialQuote);

/** 容量上限：永不夸大可用量（显示多于实际可用，用户照着提交就吃 reject）。 */
export const formatCapacityUsd = usdThrough(formatCapacityQuote);

/** 协议量化：真进 wire 或会被回填提交的数（px×sz 派生的订单价值不在此列，走镜像门）。 */
export const formatWireUsd = usdThrough(formatWireQuote);

/** 带号盈亏（镜像门 + 符号装饰）：零印 `$0.00` 不带号。 */
export function formatSignedUsd(value: BigNumber | undefined): string {
  if (value === undefined || !value.isFinite()) return MISSING;
  if (value.isZero()) return "$0.00";
  return `${value.isPositive() ? "+" : "-"}$${formatOfficialQuote(value.abs())}`;
}

/** 估算花费里「不足一分」的界：低于它不印舍位后的 `$0.00`，印 `< $0.01`。 */
const SUB_CENT = "0.01";

/**
 * 约花费（服务端给的估值，如 Bot 运行详情的 `costEstimateUsd`）：带「≈」，舍位走镜像门（HALF_UP，ADR-0132）。
 * 单轮常见 $0.000x——两位小数会舍成 `$0.00`（读作「免费」），故不足一分印 `< $0.01`，
 * **不**在调用点另起有效数字舍位（那是第二套方向）。缺失 / 非有限 / 负值印 `--`。
 */
export function formatEstimatedUsd(value: BigNumber | undefined): string {
  if (value === undefined || !value.isFinite() || value.isNegative()) return MISSING;
  if (value.isGreaterThan(0) && value.isLessThan(SUB_CENT)) return "< $0.01";
  return `≈ ${formatOfficialUsd(value)}`;
}

/**
 * 舍入到两位后落在 `$0.00` 区间的阈值（同 `formatSignedUsd`/`screens/portfolio/format.ts`
 * 的 `formatPnlUsd` 共用同一展示口径）——不足半分显示成 `$0.00` 却染红/绿，等于用颜色说了一个
 * 数字没说的方向。导出供 `formatPnlUsd` 复用，避免同一个 "0.005" 字面量存两份。
 */
export const ZERO_DISPLAY_THRESHOLD = "0.005";

/**
 * 盈亏值 → tone（`toneClass` / `SignedText` / `Row` / `Stat` 的 tone 轴，ADR-0185）：正 `long` / 负 `short`，
 * 零、缺省或不足显示阈值为 `neutral`。全仓唯一的 USD 盈亏着色判据（SIGLA-801 前 `screens/portfolio/format.ts`
 * 曾并行一份，那份的 exact-zero 判断对 `-0.001` 这类值会误染成 `-$0.00`）；色由 `ui` 的 `toneClass` 单门给（SIGLA-1605）。
 */
export function pnlTone(value: BigNumber | undefined): SignedTone {
  return signTone(value, ZERO_DISPLAY_THRESHOLD);
}

/**
 * margin-tier 名义额展示（镜像 web LeverageDialog 的 `withThousands(toFixed(0))`）：整数 + 偏好分隔符。
 * 刻意不带 `$` 前缀——该符号是文案句子的一部分（与 web 同一条 msgid），由 `<Trans>` 给出。
 */
export function formatWholeUsdAmount(value: BigNumber): string {
  // eslint-disable-next-line quote-format-gate/no-manual-quote-rounding -- margin-tier 名义额是整数档位口径（0 位小数 + 无 `$`），不是四门的定长 2dp
  return withThousands(value.toFixed(0));
}
