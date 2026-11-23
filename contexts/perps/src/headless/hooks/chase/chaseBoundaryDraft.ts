// Chase「最大追价距离」草稿的类型与纯绑定（React-free，经 `/shell` 门给壳的渲染期调用）。
// 状态承载（hook）在 `useChaseBoundaryDraft.ts`，平台差异经 `ChaseBoundaryPlatform` 注入。
import type BigNumber from "bignumber.js";

import {
  convertChaseDistance,
  type ChaseDistanceUnit,
  type ChaseMarket,
  type ChaseSide,
} from "@sigla/trading-kernel";

export type ChaseBoundarySurface = "perps-order" | "spot-order" | "perps-close";

export interface StoredChaseBoundaryPreference {
  readonly enabled: boolean;
  readonly unit: ChaseDistanceUnit;
}

/** 偏好的承载 hook：形如 `useState`，`update` 收函数式更新；web 与 mobile 各给一份。 */
export type UseChaseBoundaryPreferenceState = (
  surface: ChaseBoundarySurface,
  defaultValue: StoredChaseBoundaryPreference,
) => readonly [
  StoredChaseBoundaryPreference,
  (update: (current: StoredChaseBoundaryPreference) => StoredChaseBoundaryPreference) => void,
];

export interface ChaseBoundaryPlatform {
  readonly usePreferenceState: UseChaseBoundaryPreferenceState;
  /** 某面与共用默认不同的首次挂载单位。 */
  readonly defaultUnits?: Partial<Record<ChaseBoundarySurface, ChaseDistanceUnit>>;
  /** 输入串的键入接纳谓词（缺省全收，由输入组件自己把关）。 */
  readonly acceptsInput?: (next: string) => boolean;
}

export interface ChaseBoundaryDraft extends StoredChaseBoundaryPreference {
  readonly value: string;
  /** 当前 BBO 推不出参照价时换算不可用——单位切换须置灰，避免静默丢值。 */
  readonly canChangeUnit: boolean;
  readonly setValue: (value: string) => void;
  readonly setEnabled: (enabled: boolean) => void;
  readonly setUnit: (unit: ChaseDistanceUnit) => void;
}

export interface ChaseBoundaryDraftContext {
  readonly surface: ChaseBoundarySurface;
  readonly market: ChaseMarket | undefined;
  readonly side: ChaseSide;
  readonly bbo:
    { readonly bid: BigNumber | undefined; readonly ask: BigNumber | undefined } | undefined;
}

export interface ChaseBoundaryPreference extends StoredChaseBoundaryPreference {
  readonly surface: ChaseBoundarySurface;
  readonly value: string;
  readonly setValue: (value: string) => void;
  readonly setEnabled: (enabled: boolean) => void;
  readonly setPreferenceUnit: (unit: ChaseDistanceUnit) => void;
}

/** 把距离状态与当前 market / side / BBO 绑成可切单位的草稿（纯函数，无 hook）。 */
export function bindChaseBoundaryDraft(
  preference: ChaseBoundaryPreference,
  context: Omit<ChaseBoundaryDraftContext, "surface">,
): ChaseBoundaryDraft {
  const conversionFor = (unit: ChaseDistanceUnit) =>
    convertChaseDistance({
      ...context,
      from: preference.unit,
      to: unit,
      value: preference.value,
    });
  const otherUnit = preference.unit === "percent" ? "absolute" : "percent";
  return {
    enabled: preference.enabled,
    unit: preference.unit,
    value: preference.value,
    setEnabled: preference.setEnabled,
    setValue: preference.setValue,
    canChangeUnit: conversionFor(otherUnit).kind !== "unavailable",
    setUnit: (unit: ChaseDistanceUnit) => {
      const conversion = conversionFor(unit);
      if (conversion.kind === "unavailable") return;
      if (conversion.kind === "converted") preference.setValue(conversion.value);
      preference.setPreferenceUnit(unit);
    },
  };
}
