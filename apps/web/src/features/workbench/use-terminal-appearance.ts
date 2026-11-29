// 终端观察窗格的外观副作用：字体与字号就地改渲染器、焦点换卡片表面、配色变化时重连。三个来源各一个 effect。
import type { RefObject } from "react";
import { useEffect, useEffectEvent } from "react";

import type { TerminalLook } from "../settings/terminal-appearance.ts";
import { cardSurface, type ViewerConnection } from "./terminal-session-types.ts";
import type { TerminalSession } from "./terminal-session.ts";

export interface TerminalAppearanceOptions {
  session: RefObject<TerminalSession | null>;
  connection: RefObject<ViewerConnection | null>;
  viewport: RefObject<HTMLDivElement | null>;
  visible: boolean;
  fontSize: number;
  fontFamily: string;
  cardFocused: boolean | undefined;
  look: TerminalLook;
  retry: () => void;
}

export function useTerminalAppearance(options: TerminalAppearanceOptions): void {
  const { session, connection, viewport, visible, fontSize, fontFamily, cardFocused, look, retry } =
    options;

  // 字体和字号就地改渲染器。未持有输入权时只缩放本地画面，不发尺寸，电脑上的 PTY 不变。
  const applyFont = useEffectEvent(() => session.current?.applyFont());
  useEffect(() => {
    applyFont();
  }, [fontSize, fontFamily, visible]);

  // 焦点换窗格时只换终端默认底色（renderer），不重建终端、不清屏。
  const applyCardSurface = useEffectEvent(() => {
    const container = viewport.current;
    const terminal = connection.current?.terminal;
    const surface = cardSurface(container);
    if (!visible || !container || !terminal || !surface) return;
    terminal.setSurface(surface);
    container.style.setProperty("--surface-terminal", surface);
  });
  useEffect(() => {
    applyCardSurface();
  }, [cardFocused, visible]);

  // 终端配色随外观偏好和主题：重连拿新快照，按新配色重画（就地换色要重建终端状态，画面会清空）。
  // 持有输入权时也重连：重连后窗格挂上即获得注意，按本端尺寸重新接管（ADR-0016）。
  // 正在接管、有排队输入时不重连，免得丢掉这次输入；下次换色或打开时再换。
  const repaintForLook = useEffectEvent(() => {
    const viewer = connection.current;
    if (visible && viewer?.terminal && viewer.look !== look && !viewer.taking) retry();
  });
  useEffect(() => {
    repaintForLook();
  }, [look, visible]);
}
