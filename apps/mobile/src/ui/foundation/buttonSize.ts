// 按钮三档高（px）= iOS `controlSize` small / regular / large 实测值（ADR-0203 决策 5，源 design-tokens
// 的 CONTROL_HEIGHTS.mobile）——`Button` / `HoldButton` / `CardButton` 共用同一份。形状一律胶囊（`capsule`）。
import type { ButtonSize } from "@herdbeat/design-tokens";

import { controlHeights } from "../../platform/theme/shape.generated.ts";

// `satisfies`：生成物少一档即 tsc 红（词表 = design-tokens 的 ButtonSize，ADR-0331 §5）。
export const BUTTON_SIZE_HEIGHT = controlHeights satisfies Record<ButtonSize, number>;
export type { ButtonSize };
