/**
 * tpslBinding —— 下单区 TP/SL「触发价 ⇄ gain/loss」双向绑定的纯决策核。
 *
 * 收编原 TpslSection 三个 handler（onPrice/onAmount/onUnit）各自重建 `ctx` + 重复 patch
 * 三元式的编排：吃「哪个字段被编辑 + 新值 + 当前草稿 + 绑定输入」，吐该回填进 OrderDraft.tpsl
 * 的 patch。换算公式仍走 `TpslCalculator`；本模块只管「编辑一端 → 派生并回填另一端」的接线，
 * 故可不渲染组件直接测「改触发价→收益重算」「切单位→金额重算」「空串→清空对端」等绑定不变量。
 *
 * 下单票 reducer 经 `editTpslLeg` / `changeTpslUnit` 调用（SIGLA-968）：入场参考价与 base 数量由
 * ticket 从草稿 + 行情上下文取，壳只发 intent。
 *
 * ⚠️ 仅服务下单区附带 TP/SL（双单位 %/$、trigger 与 amount 双存）。持仓区
 * PositionTpslLegEditor 是另一套绑定（单存 triggerPrice、ROE 派生只读、仅 %），刻意不合并。
 */
import BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel";

import {
  amountToTriggerPrice,
  triggerPriceToAmount,
  type TpslConvContext,
  type TpslKind,
} from "../../../domain/calculators";
import { needsLimitPrice } from "../../../domain/calculators/orderDraftSelectors";
import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import type {
  OrderDraft,
  OrderSide,
  TpslAmountUnit,
  TpslDraft,
  TpslInputSource,
} from "../../../domain/value-objects/orderDraftTypes";
import { resolveOrderSize, type OrderSizeContext } from "../submit/OrderSubmission";

/** 绑定换算的非草稿输入（入场价 / 杠杆 / 方向 / 数量）。 */
export interface TpslBindingInputs {
  readonly side: OrderSide;
  /** 入场参考价（限价类=限价、市价类=盘口 mid）；空串=未就绪。 */
  readonly entry: string;
  readonly leverage: number;
  /** base coin 数量；仅 «$» 单位换算需要。 */
  readonly sizeAsset: string;
}

/** OrderDraft.tpsl 中本绑定读写的字段子集。 */
export interface TpslDraftBinding {
  readonly tpTriggerPrice: string;
  readonly tpGain: string;
  readonly amountUnit: TpslAmountUnit;
  readonly slTriggerPrice: string;
  readonly slLoss: string;
  readonly tpInputSource?: TpslInputSource;
  readonly slInputSource?: TpslInputSource;
}

type TpslPatch = Partial<TpslDraftBinding>;

/**
 * 派生触发价的**协议量化**门（ADR-0134 决策 1）——不是展示 formatter。
 *
 * gain/loss 回填出来的触发价会原样进 OrderDraft、再原样挂上链，故回填与提交必须同门同方向，
 * 否则「框里显示的触发价 ≠ 签掉的触发价」。收窄成结构类型，测试可直接喂替身。
 */
type TriggerPriceQuantizer = Pick<PerpMarket, "roundToValidTick">;

/** 依附 TP/SL 子单是**退出方向**的 reduce-only 单——与父单相反。 */
function exitSideOf(parentSide: OrderSide): "buy" | "sell" {
  return parentSide === "buy" ? "sell" : "buy";
}

function ctxOf(kind: TpslKind, unit: TpslAmountUnit, inputs: TpslBindingInputs): TpslConvContext {
  return {
    kind,
    side: inputs.side,
    entry: inputs.entry,
    leverage: inputs.leverage,
    sizeAsset: inputs.sizeAsset,
    unit,
  };
}

/** gain/loss 金额格式化：百分比保留既有口径，USD 四舍五入到整数；非有限值留空。 */
function fmtAmount(n: BigNumber, unit: TpslAmountUnit): string {
  if (!n.isFinite()) return "";
  return unit === "%" ? n.toFixed(2, BigNumber.ROUND_FLOOR) : n.toFixed(0, BigNumber.ROUND_HALF_UP);
}

function fmtPx(n: BigNumber, market: TriggerPriceQuantizer, parentSide: OrderSide): string {
  if (!n.isFinite() || n.lte(0)) return "";
  try {
    return market.roundToValidTick(n.toFixed(), exitSideOf(parentSide));
  } catch {
    return "";
  }
}

/** 编辑触发价 → 回填 gain/loss（空串清空对端）。 */
export function resolveTpslPriceEdit(
  kind: TpslKind,
  value: string,
  draft: TpslDraftBinding,
  inputs: TpslBindingInputs,
): TpslPatch {
  const unit = draft.amountUnit;
  const amount =
    value === "" ? "" : fmtAmount(triggerPriceToAmount(value, ctxOf(kind, unit, inputs)), unit);
  return kind === "tp"
    ? { tpTriggerPrice: value, tpGain: amount, tpInputSource: "trigger" }
    : { slTriggerPrice: value, slLoss: amount, slInputSource: "trigger" };
}

/** 编辑 gain/loss → 回填触发价（空串清空对端）。 */
export function resolveTpslAmountEdit(
  kind: TpslKind,
  value: string,
  draft: TpslDraftBinding,
  inputs: TpslBindingInputs,
  market: TriggerPriceQuantizer,
): TpslPatch {
  const unit = draft.amountUnit;
  const price =
    value === ""
      ? ""
      : fmtPx(amountToTriggerPrice(value, ctxOf(kind, unit, inputs)), market, inputs.side);
  return kind === "tp"
    ? { tpGain: value, tpTriggerPrice: price, tpInputSource: "amount" }
    : { slLoss: value, slTriggerPrice: price, slInputSource: "amount" };
}

/** 切 %/$ 单位 → 按当前触发价重算 gain/loss。 */
export function resolveTpslUnitChange(
  unit: TpslAmountUnit,
  draft: TpslDraftBinding,
  inputs: TpslBindingInputs,
): TpslPatch {
  const tpGain =
    draft.tpTriggerPrice === ""
      ? ""
      : fmtAmount(triggerPriceToAmount(draft.tpTriggerPrice, ctxOf("tp", unit, inputs)), unit);
  const slLoss =
    draft.slTriggerPrice === ""
      ? ""
      : fmtAmount(triggerPriceToAmount(draft.slTriggerPrice, ctxOf("sl", unit, inputs)), unit);
  return { amountUnit: unit, tpGain, slLoss };
}

/**
 * 附带 TP/SL 的入场参考价单一出口（显示绑定 / assess / submit 共用）：限价类取已填限价，
 * 市价类取盘口 mid（官方客户端实测口径，SIGLA-1144）；缺失 = 空串（未就绪），不回退 mark。
 * 注意仅是 gain⇄price 换算的估算 entry；触发判定仍由 HL 按 mark 负责。
 */
export function attachedTpslEntryPrice(draft: OrderDraft, mid: string | undefined): string {
  return needsLimitPrice(draft.tab) ? draft.price : (mid ?? "");
}

function tpslBindingInputs(draft: OrderDraft, context: OrderSizeContext | null): TpslBindingInputs {
  return {
    side: draft.side,
    entry: attachedTpslEntryPrice(draft, context?.mid),
    leverage: context?.leverage ?? 0,
    sizeAsset: context === null ? "" : resolveOrderSize(draft, context),
  };
}

/** 编辑一腿的触发价或 gain/loss，对端按入场参考价换算回填。 */
export function editTpslLeg(
  draft: OrderDraft,
  edit: { readonly kind: TpslKind; readonly field: "price" | "amount"; readonly value: string },
  context: OrderSizeContext | null,
): TpslDraft {
  const inputs = tpslBindingInputs(draft, context);
  if (edit.field === "price")
    return { ...draft.tpsl, ...resolveTpslPriceEdit(edit.kind, edit.value, draft.tpsl, inputs) };
  // 无行情上下文换算不出触发价：只记金额，对端清空。
  if (context === null)
    return edit.kind === "tp"
      ? { ...draft.tpsl, tpGain: edit.value, tpTriggerPrice: "", tpInputSource: "amount" }
      : { ...draft.tpsl, slLoss: edit.value, slTriggerPrice: "", slInputSource: "amount" };
  return {
    ...draft.tpsl,
    ...resolveTpslAmountEdit(edit.kind, edit.value, draft.tpsl, inputs, context.market),
  };
}

/**
 * 切 gain/loss 单位并按当前触发价重算两腿金额。无行情上下文换算不了已填的腿时原样返回
 * （恢复被拒不覆盖草稿，偏好也不回写）。
 */
export function changeTpslUnit(
  draft: OrderDraft,
  unit: TpslAmountUnit,
  context: OrderSizeContext | null,
): TpslDraft {
  const { tpsl } = draft;
  if (tpsl.amountUnit === unit) return tpsl;
  if (context === null && (tpsl.tpTriggerPrice !== "" || tpsl.slTriggerPrice !== "")) return tpsl;
  return { ...tpsl, ...resolveTpslUnitChange(unit, tpsl, tpslBindingInputs(draft, context)) };
}

/** 清空两腿四框并复位 inputSource；`enabled` / `amountUnit` 是偏好，保留。 */
export function clearTpslLegs(tpsl: TpslDraft): TpslDraft {
  return {
    ...tpsl,
    tpTriggerPrice: "",
    slTriggerPrice: "",
    tpGain: "",
    slLoss: "",
    tpInputSource: "trigger",
    slInputSource: "trigger",
  };
}

/** 父单有无正数量；行情未就绪时退回看当前 basis 的输入串。 */
function hasPositiveSize(draft: OrderDraft, context: OrderSizeContext | null): boolean {
  if (context !== null) return resolveOrderSize(draft, context) !== "0";
  const input =
    draft.orderBasis === "size"
      ? draft.sizeInput
      : draft.orderBasis === "value"
        ? draft.valueInput
        : draft.marginInput;
  return safeBN(input).gt(0);
}

/**
 * 草稿随父单联动（对齐 HL 官方实测，SIGLA-1145）：
 * - 换方向：不分单位清空四框（腿的方向已错），切回不恢复；
 * - `$` 单位下 size 变空 / 非正：清空四框；
 * - `$` 单位下 size 变成另一个正值：每条非空腿按自己的 inputSource 重派生对端
 *   （trigger 源重算 gain/loss，amount 源重算触发价）；
 * - `%` 单位 ROE 与 size 无关，不动。限价 / 杠杆变化不触发（调用方负责不对 enterPrice 调用）。
 * 行情未就绪时跳过重派生，清腿两条照常执行。
 */
export function followParentOrder(
  prev: OrderDraft,
  next: OrderDraft,
  context: OrderSizeContext | null,
): TpslDraft {
  const { tpsl } = next;
  if (prev.side !== next.side) return clearTpslLegs(tpsl);
  if (tpsl.amountUnit !== "$") return tpsl;
  const hadSize = hasPositiveSize(prev, context);
  if (!hasPositiveSize(next, context)) return hadSize ? clearTpslLegs(tpsl) : tpsl;
  if (context === null || !hadSize) return tpsl;
  const inputs = tpslBindingInputs(next, context);
  if (inputs.sizeAsset === tpslBindingInputs(prev, context).sizeAsset) return tpsl;
  const rebind = (kind: TpslKind): TpslPatch => {
    const isTp = kind === "tp";
    const trigger = isTp ? tpsl.tpTriggerPrice : tpsl.slTriggerPrice;
    const amount = isTp ? tpsl.tpGain : tpsl.slLoss;
    const source = (isTp ? tpsl.tpInputSource : tpsl.slInputSource) ?? "trigger";
    if (source === "amount")
      return amount === "" ? {} : resolveTpslAmountEdit(kind, amount, tpsl, inputs, context.market);
    return trigger === "" ? {} : resolveTpslPriceEdit(kind, trigger, tpsl, inputs);
  };
  return { ...tpsl, ...rebind("tp"), ...rebind("sl") };
}
