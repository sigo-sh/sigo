/**
 * trailingStop —— Trailing Stop 回撤的解析与 wire 成型（纯函数，写路径与表单共用）。
 *
 * 契约判官 `.scratch/hl-trailing-stop/FINDINGS.md`（SIGLA-540 testnet 实测，2026-09-05）——
 * HL 官方文档至今未发布 `trailingStop` action，本文件的两条常量与 `%` 后缀格式全部取自
 * 该实测原文，禁止凭 CEX 经验或旧 edgeX/StarkEx 实现改写。
 *
 * 金融算术全程 BigNumber：解析只判合法性、不改写用户串；`"20.0000%"` 只在
 * `trailingRetracementWire` 这一个 wire 边界成型，不经 number 中转。
 */
import BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel/server";

import type { TrailingRetracement, TrailingRetracementUnit } from "../value-objects/trailingStop";

/** 官方表单 `%` 档右侧的快捷按钮值（切到 `USDC` 档时消失）。 */
export const TRAILING_RETRACEMENT_PERCENT_PRESETS: ReadonlyArray<string> = ["5", "10"];

/** wire 的 `retracement.pct` 恒为 4 位小数（实测 `"20.0000%"`）。 */
export const TRAILING_RETRACEMENT_PERCENT_MAX_DECIMALS = 4;

export interface TrailingRetracementInputRules {
  /** «%» 回撤快捷档（官方同序）。 */
  readonly percentPresets: ReadonlyArray<string>;
  /** «%» 回撤最多小数位（键入期闸）。 */
  readonly percentMaxDecimals: number;
}

/** Trailing Stop 回撤输入的快捷档与小数位（两壳输入框共用）。 */
export const TRAILING_RETRACEMENT_INPUT_RULES: TrailingRetracementInputRules = {
  percentPresets: TRAILING_RETRACEMENT_PERCENT_PRESETS,
  percentMaxDecimals: TRAILING_RETRACEMENT_PERCENT_MAX_DECIMALS,
};

export interface TrailingRetracementInput {
  /** 用户手填的回撤数值（串型，NaN-prone）。 */
  readonly value: string;
  readonly unit: TrailingRetracementUnit;
}

/**
 * 回撤输入 → 判别联合；非法（空 / NaN / 非正）回 null。
 *
 * `%` 档另拦「超过 wire 可表达的 4 位小数」——多出来的位在 wire 上只能被静默四舍五入，
 * 那会让用户看到的回撤与实际下出去的不是同一个数（官方客户端对越界输入是整框清空，
 * 我方按仓库口径改成明确阻断 + 给出原因，不照抄清空）。
 * `USDC` 档不受此约束：它是**价差**不是百分比，且价差步长可以小于 tick，
 * 不能拿 `formatPrice` 那套价格精度去规整（SIGLA-495 同型陷阱）。
 */
export function resolveTrailingRetracement(
  input: TrailingRetracementInput,
): TrailingRetracement | null {
  if (input.value === "") return null;
  const value = safeBN(input.value);
  if (!value.isFinite() || value.lte(0)) return null;
  if (input.unit === "absolute") return { kind: "absolute", priceDelta: input.value };
  if (
    value.decimalPlaces() !== null &&
    (value.decimalPlaces() ?? 0) > TRAILING_RETRACEMENT_PERCENT_MAX_DECIMALS
  ) {
    return null;
  }
  return { kind: "percent", percent: input.value };
}

/**
 * 判别联合 → HL `trailingStop` action 的 `retracement` 字段（唯一成型点）。
 *
 * 🔴 `pct` 是**带百分号的字符串**：`"20.0000%"`，不是 `0.2`，也不是 `"20"`。
 * `px` 是裸串（实测官方发的是 `"300"`，不补零、不带单位）。
 */
export function trailingRetracementWire(
  retracement: TrailingRetracement,
): { readonly pct: string } | { readonly px: string } {
  if (retracement.kind === "percent") {
    return {
      // eslint-disable-next-line quote-format-gate/no-bare-tofixed-display -- 进 wire 的协议字段，不是展示文本
      pct: `${new BigNumber(retracement.percent).toFixed(TRAILING_RETRACEMENT_PERCENT_MAX_DECIMALS)}%`,
    };
  }
  return { px: new BigNumber(retracement.priceDelta).toFixed() };
}

/**
 * 挂单读回的 trailing stop 触发条件（HL `frontendOpenOrders.triggerCondition`，逐字实测两态）：
 * - 未激活：`"Activation above 2800, retracement 10%, best waiting"`
 * - 已激活（含下单即满足激活条件的 immediate）：`"Activation immediate, retracement 10%, best 2453.7"`
 *
 * HL 官方不发布这个串的 schema，只有这段裸英文文本——已激活态额外取末尾 best 追踪价：
 * 官方主展示位用的是 `triggerPx`（当前实时触发价，= best × (1 ± 回撤%)），不是 best 本身
 * （testnet 实测 best=2453.7 时 triggerPx=2699.07=2453.7×1.1，两者不同口径），但 best 仍以
 * hover tooltip「最佳记录价格：$2453.7」形式展示（testnet 实测逐字核对，含全角冒号）——
 * 本解析器把它一起取出，调用方拼 tooltip 用。未激活态没有 best（HL 回 `"best waiting"`
 * 占位，追踪还没开始），故 pending 分支不含这个字段。解析不上（HL 改了文案格式）回 null，
 * 调用方兜底原串直出。
 */
export type TrailingStopTriggerCondition =
  | {
      readonly state: "pending";
      readonly activationPrice: BigNumber;
      readonly retracementPercent: BigNumber;
    }
  | {
      readonly state: "active";
      readonly retracementPercent: BigNumber;
      readonly bestPrice: BigNumber;
    };

const PENDING_TRIGGER_CONDITION = /^Activation (?:above|below) ([\d.]+), retracement ([\d.]+)%,/;
const ACTIVE_TRIGGER_CONDITION = /^Activation immediate, retracement ([\d.]+)%, best ([\d.]+)/;

export function parseTrailingStopTriggerCondition(
  raw: string,
): TrailingStopTriggerCondition | null {
  const pending = PENDING_TRIGGER_CONDITION.exec(raw);
  if (pending) {
    return {
      state: "pending",
      activationPrice: safeBN(pending[1]),
      retracementPercent: safeBN(pending[2]),
    };
  }
  const active = ACTIVE_TRIGGER_CONDITION.exec(raw);
  if (active) {
    return {
      state: "active",
      retracementPercent: safeBN(active[1]),
      bestPrice: safeBN(active[2]),
    };
  }
  return null;
}
