import type { ViewProps } from "react-native";
import { requireNativeView } from "expo";

// 手抄备份的两个原生 view（SIGLA-1483）：凭备份会话 id 在原生侧取词、自己渲染；截屏 / 录屏只得空白（iOS 安全画布 /
// Android FLAG_SECURE），无复制入口、不弹键盘。JS 只传会话 id、位置、本地化提示与主题色，只收事件。
// 原生不量自身内容高度：调用方用 `mnemonicDisplayHeight` / `mnemonicVerifyHeight` 给 view 定高（常量与两端原生逐一对应）。

const ROW_HEIGHT = 44;
const ROW_SPACING = 8;
const PROMPT_HEIGHT = 20;
const PROMPT_SPACING = 8;
const CHIP_HEIGHT = 44;
const SECTION_SPACING = 20;
const PRIVATE_KEY_LINES = 2;
const PRIVATE_KEY_LINE_HEIGHT = 22;

export interface MnemonicViewColors {
  textColor: string;
  mutedColor: string;
  surfaceColor: string;
}

export interface MnemonicSessionErrorEvent {
  nativeEvent: { code: string };
}

export interface MnemonicDisplayViewProps extends ViewProps, MnemonicViewColors {
  sessionId: string;
  /** 会话失效（过期 / 已结束）：调用方退回、重开会话。 */
  onSessionError?: (event: MnemonicSessionErrorEvent) => void;
}

export interface MnemonicVerifyViewProps extends ViewProps, MnemonicViewColors {
  sessionId: string;
  /** 抽查的位置（0 起，非秘密）。 */
  positions: number[];
  /** 与 `positions` 一一对应的本地化提示句（如「第 3 个词」）。 */
  prompts: string[];
  accentColor: string;
  accentTextColor: string;
  /** 全部位置选完即发一次，之后 view 锁定（重来要换 key 重挂）。 */
  onResult: (event: { nativeEvent: { passed: boolean } }) => void;
  onSessionError?: (event: MnemonicSessionErrorEvent) => void;
}

export const MnemonicDisplayView = requireNativeView<MnemonicDisplayViewProps>(
  "SiglaKeyVault",
  "MnemonicDisplayView",
);

export interface PrivateKeyDisplayViewProps extends ViewProps {
  sessionId: string;
  textColor: string;
  onSessionError?: (event: MnemonicSessionErrorEvent) => void;
}

/** 导出私钥的单块展示（ADR-0213）：原生取 `0x…` 对半折两行、截屏防护、不可选中；复制走 `SiglaKeyVault.copyKeyExportSession`。 */
export const PrivateKeyDisplayView = requireNativeView<PrivateKeyDisplayViewProps>(
  "SiglaKeyVault",
  "PrivateKeyDisplayView",
);

/** 私钥展示 view 的高度：两行、行高定死（与两端原生 `PrivateKeyLayout` 对应）。 */
export const PRIVATE_KEY_DISPLAY_HEIGHT = PRIVATE_KEY_LINES * PRIVATE_KEY_LINE_HEIGHT;

export const MnemonicVerifyView = requireNativeView<MnemonicVerifyViewProps>(
  "SiglaKeyVault",
  "MnemonicVerifyView",
);

/** 展示 view 的高度：两列、行高与行距定死。 */
export function mnemonicDisplayHeight(wordCount: number): number {
  const rows = Math.ceil(wordCount / 2);
  return rows * ROW_HEIGHT + Math.max(0, rows - 1) * ROW_SPACING;
}

/** 校验 view 的高度：每个位置一行提示 + 一行候选。 */
export function mnemonicVerifyHeight(positionCount: number): number {
  const section = PROMPT_HEIGHT + PROMPT_SPACING + CHIP_HEIGHT;
  return positionCount * section + Math.max(0, positionCount - 1) * SECTION_SPACING;
}
