// Chase「最大追价距离」输入草稿（SIGLA-494，ADR-0331 §1 由两壳镜像合一）——只持有开关 / 单位 / 输入串三样
// 纯 UI 状态；单位换算与边界价折算全部落共享内核（`convertChaseDistance` / `resolveChaseBoundary`），本模块
// 不做任何金融算术。
//
// 拆成 preference（纯状态）+ bind（纯函数）两段，是为了解开下单面的先后依赖：order ticket 的
// chase 守卫要读距离草稿，而距离草稿的单位换算又要读 ticket 的 side / bbo。preference 先建、
// 喂进 controller，再用 controller 发布的 side / bbo 绑成完整草稿。
//
// 平台差异走 `ChaseBoundaryPlatform`：偏好存哪（web 落 localStorage 跨刷新保留；mobile 只活在会话内——
// Chase 会话本身不跨进程存活，0103-chase-order-client-resident-trading-process）、哪些面的默认单位不同、输入串的键入过滤各壳自己的规则。
import { useState } from "react";

import type { ChaseDistanceUnit } from "@sigla/trading-kernel";

import {
  bindChaseBoundaryDraft,
  type ChaseBoundaryDraft,
  type ChaseBoundaryDraftContext,
  type ChaseBoundaryPlatform,
  type ChaseBoundaryPreference,
  type ChaseBoundarySurface,
  type StoredChaseBoundaryPreference,
} from "./chaseBoundaryDraft";

const SURFACE_DEFAULT_UNIT: Record<ChaseBoundarySurface, ChaseDistanceUnit> = {
  "perps-order": "absolute",
  "spot-order": "percent",
  "perps-close": "percent",
};

/** 距离输入的壳内状态：开关 / 单位走平台承载，输入串是会话内 UI 状态。 */
export function useChaseBoundaryPreference(
  surface: ChaseBoundarySurface,
  platform: ChaseBoundaryPlatform,
): ChaseBoundaryPreference {
  const defaultValue: StoredChaseBoundaryPreference = {
    enabled: false,
    unit: platform.defaultUnits?.[surface] ?? SURFACE_DEFAULT_UNIT[surface],
  };
  const [preference, setPreference] = platform.usePreferenceState(surface, defaultValue);
  const [value, setValue] = useState("");
  const { acceptsInput } = platform;
  return {
    ...preference,
    surface,
    value,
    setValue: (next) => {
      if (acceptsInput === undefined || acceptsInput(next)) setValue(next);
    },
    setEnabled: (enabled: boolean) => setPreference((current) => ({ ...current, enabled })),
    setPreferenceUnit: (unit) => setPreference((current) => ({ ...current, unit })),
  };
}

/** side / bbo 在挂载点即已知时（平仓面）的一步到位组合。 */
export function useChaseBoundaryDraft(
  context: ChaseBoundaryDraftContext,
  platform: ChaseBoundaryPlatform,
): ChaseBoundaryDraft {
  return bindChaseBoundaryDraft(useChaseBoundaryPreference(context.surface, platform), context);
}
