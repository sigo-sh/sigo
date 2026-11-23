// 产物清单：路径 → 渲染函数。CLI 写盘与「产物与源一致」测试共用同一份，经 prettier 格式化后入库。
import path from "node:path";
import { fileURLToPath } from "node:url";

import { format, resolveConfig } from "prettier";

import {
  renderKitMetrics,
  renderMobileBorderRadius,
  renderMobileFontSize,
  renderMobilePalette,
  renderMobileShape,
  renderMobileTypeRamp,
} from "./mobile";
import { renderMobileMotion, renderUikitMotionTokens } from "./motion";
import { renderWebTheme } from "./web";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

export const OUTPUTS = {
  "packages/uikit/src/styles/theme.css": renderWebTheme,
  "packages/uikit/src/motion/tokens.generated.ts": renderUikitMotionTokens,
  "apps/mobile/src/platform/theme/palette.generated.ts": renderMobilePalette,
  "apps/mobile/src/platform/theme/fontSize.generated.js": renderMobileFontSize,
  "apps/mobile/src/platform/theme/typeRamp.generated.ts": renderMobileTypeRamp,
  "apps/mobile/src/platform/theme/borderRadius.generated.js": renderMobileBorderRadius,
  "apps/mobile/src/platform/theme/shape.generated.ts": renderMobileShape,
  "apps/mobile/src/platform/theme/motion.generated.ts": renderMobileMotion,
  "tooling/design-canvas/src/kit-metrics.generated.json": renderKitMetrics,
} as const;

export function outputPath(relative: string): string {
  return path.join(REPO_ROOT, relative);
}

export async function renderOutput(relative: keyof typeof OUTPUTS): Promise<string> {
  const filepath = outputPath(relative);
  const config = await resolveConfig(filepath);
  return format(OUTPUTS[relative](), { ...config, filepath });
}
