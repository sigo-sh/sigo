/**
 * usePositionTpslDraft —— 持仓 TP/SL 弹窗共用的草稿 hook（跨壳 headless，ADR-0049）。
 *
 * 拥有 `PositionTpslDraft` 状态 + 双腿 amount 单位（%/$）+ 触发价⇄ROE⇄$ 双向绑定，把 legView /
 * assessment / appliedSize 派生委托既有内核纯函数（buildPositionTpslLegView / assessPositionTpslDraft）。
 * 与平仓票 `usePositionCloseAction` 的草稿部分同构：own 状态+绑定+派生，输入件（NumberField / RN TextInput）与聚焦
 * 缓冲留各壳。web `PositionTpslDialog` 与 mobile `PositionTpslSheet` 共同消费。
 *
 * 提交契约只认 `leg.triggerPrice`；amount（%/$）纯输入助手。草稿按 position 懒初始化，切 coin 由
 * 消费方 remount（`key={coin}`）重置，对齐 `usePositionCloseAction`。
 */
import { useState } from "react";
import BigNumber from "bignumber.js";

import {
  assessPositionTpslDraft,
  positionTpslDefaultFixedSize,
  type PositionTpslAssessment,
  type PositionTpslDraft,
  type PositionTpslLegDraft,
  type PositionTpslMode,
  type PositionTpslOrderType,
} from "../../../application/position/PositionTpsl";
import {
  buildPositionTpslLegView,
  positionTpslTriggerPriceFromAmount,
  positionTpslTriggerPriceFromRoe,
  type PositionTpslLegView,
} from "../../../application/position/positionTpslLegView";
import { wholePositionTpslDraftFromOrders } from "../../../application/position/positionTpslSelectors";
import type { Order } from "../../../domain/entities/Order";
import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import type { Position } from "../../../domain/entities/Position";
import type { TpslAmountUnit } from "../../../domain/value-objects/orderDraftTypes";

type PositionTpslKind = "tp" | "sl";

/** 一条腿的视图 + 绑定动作——壳只渲染输入件、连回这些 setter。 */
export interface PositionTpslLegBinding {
  readonly leg: PositionTpslLegDraft;
  /** amount 框单位（% ROE / $ PnL）——纯输入助手，提交契约仍只认 triggerPrice。 */
  readonly unit: TpslAmountUnit;
  /** slider 值/上限、amount 显示、估算文案、触发价合法性（全由 headless 换算）。 */
  readonly view: PositionTpslLegView;
  readonly setUnit: (unit: TpslAmountUnit) => void;
  readonly setTriggerPrice: (raw: string) => void;
  /** amount（按 unit 解释）→ 回填触发价。 */
  readonly setAmount: (raw: string) => void;
  /** ROE% slider → 回填触发价。 */
  readonly setRoe: (roe: number | string) => void;
  readonly setOrderType: (orderType: PositionTpslOrderType) => void;
  readonly setLimitPrice: (raw: string) => void;
}

export interface PositionTpslDraftController {
  readonly draft: PositionTpslDraft;
  readonly assessment: PositionTpslAssessment;
  readonly ready: boolean;
  /** 本腿平仓数量（整仓=absSize；Fixed 有效时=fixedSize）——«$» PnL 与预期金额用。 */
  readonly appliedSize: BigNumber;
  readonly setMode: (mode: PositionTpslMode) => void;
  readonly setFixedSize: (raw: string) => void;
  readonly tp: PositionTpslLegBinding;
  readonly sl: PositionTpslLegBinding;
}

function emptyLeg(): PositionTpslLegDraft {
  return { enabled: false, orderType: "market", triggerPrice: "", limitPrice: "" };
}

function emptyDraft(mode: PositionTpslMode): PositionTpslDraft {
  return { mode, fixedSize: "", tp: emptyLeg(), sl: emptyLeg() };
}

/** 按模式构造草稿：entire 从现有整仓单预填、fixed 带默认 size。 */
function draftForMode(
  mode: PositionTpslMode,
  existingOrders: ReadonlyArray<Order>,
  position: Position,
  market: PerpMarket,
): PositionTpslDraft {
  if (mode === "fixed") {
    return {
      ...emptyDraft("fixed"),
      fixedSize: positionTpslDefaultFixedSize({ position, market }),
    };
  }
  return wholePositionTpslDraftFromOrders(existingOrders, position.coin);
}

function computeAppliedSize(draft: PositionTpslDraft, position: Position): BigNumber {
  const fixedSizeBn = new BigNumber(draft.fixedSize);
  return draft.mode === "fixed" && fixedSizeBn.isFinite() && fixedSizeBn.gt(0)
    ? fixedSizeBn
    : position.absSize;
}

export function usePositionTpslDraft({
  position,
  market,
  markPrice,
  existingOrders,
  defaultMode,
}: {
  readonly position: Position;
  readonly market: PerpMarket;
  readonly markPrice: string | undefined;
  readonly existingOrders: ReadonlyArray<Order>;
  readonly defaultMode?: PositionTpslMode | undefined;
}): PositionTpslDraftController {
  const [draft, setDraft] = useState<PositionTpslDraft>(() =>
    draftForMode(defaultMode ?? "entire", existingOrders, position, market),
  );
  const [tpUnit, setTpUnit] = useState<TpslAmountUnit>("%");
  const [slUnit, setSlUnit] = useState<TpslAmountUnit>("%");

  const assessment = assessPositionTpslDraft(draft, {
    position,
    market,
    ...(markPrice !== undefined ? { markPrice } : {}),
  });
  const appliedSize = computeAppliedSize(draft, position);

  const patchLeg = (kind: PositionTpslKind, patch: Partial<PositionTpslLegDraft>): void => {
    setDraft((prev) => ({ ...prev, [kind]: { ...prev[kind], ...patch } }));
  };

  const legBinding = (kind: PositionTpslKind): PositionTpslLegBinding => {
    const leg = draft[kind];
    const unit = kind === "tp" ? tpUnit : slUnit;
    const setUnit = kind === "tp" ? setTpUnit : setSlUnit;
    const view = buildPositionTpslLegView({
      kind,
      triggerPrice: leg.triggerPrice,
      position,
      appliedSize,
      amountUnit: unit,
      ...(markPrice !== undefined ? { markPrice } : {}),
    });
    return {
      leg,
      unit,
      view,
      setUnit,
      setTriggerPrice: (raw) => {
        if (!market.acceptsPriceInput(raw)) return;
        patchLeg(kind, { enabled: raw !== "", triggerPrice: raw });
      },
      setAmount: (raw) => {
        const triggerPrice =
          raw === ""
            ? ""
            : unit === "%"
              ? positionTpslTriggerPriceFromRoe(raw, kind, position, market)
              : positionTpslTriggerPriceFromAmount(raw, kind, position, appliedSize, market);
        patchLeg(kind, { enabled: triggerPrice !== "", triggerPrice });
      },
      setRoe: (roe) => {
        patchLeg(kind, {
          enabled: true,
          triggerPrice: positionTpslTriggerPriceFromRoe(roe, kind, position, market),
        });
      },
      setOrderType: (orderType) => {
        patchLeg(kind, { enabled: leg.triggerPrice !== "", orderType });
      },
      setLimitPrice: (raw) => {
        if (!market.acceptsPriceInput(raw)) return;
        patchLeg(kind, { limitPrice: raw });
      },
    };
  };

  return {
    draft,
    assessment,
    ready: assessment.canSubmit,
    appliedSize,
    setMode: (mode) => {
      setDraft((prev) =>
        mode === prev.mode ? prev : draftForMode(mode, existingOrders, position, market),
      );
    },
    setFixedSize: (raw) => {
      setDraft((prev) => ({ ...prev, fixedSize: raw }));
    },
    tp: legBinding("tp"),
    sl: legBinding("sl"),
  };
}
