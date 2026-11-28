import { z } from "zod";

// 外观是外部输入（偏好存储、设计 token），进视图前显式校验。
// 颜色只收 #rgb / #rrggbb：Ghostty wasm 只认这两种（外加 rgb()，我们不开放），其他写法会被静默当成「默认色」。

export type CursorStyle = "block" | "bar" | "underline";

/** 终端配色。未给的槽位取 ghostty-web 默认值。 */
export interface TerminalTheme {
  readonly foreground?: string;
  readonly background?: string;
  readonly cursor?: string;
  readonly cursorAccent?: string;
  readonly selectionBackground?: string;
  readonly selectionForeground?: string;
  readonly black?: string;
  readonly red?: string;
  readonly green?: string;
  readonly yellow?: string;
  readonly blue?: string;
  readonly magenta?: string;
  readonly cyan?: string;
  readonly white?: string;
  readonly brightBlack?: string;
  readonly brightRed?: string;
  readonly brightGreen?: string;
  readonly brightYellow?: string;
  readonly brightBlue?: string;
  readonly brightMagenta?: string;
  readonly brightCyan?: string;
  readonly brightWhite?: string;
}

export interface TerminalAppearance {
  readonly fontFamily: string;
  /** CSS 像素。 */
  readonly fontSize: number;
  readonly cursorStyle: CursorStyle;
  readonly cursorBlink: boolean;
  readonly theme: TerminalTheme;
}

/** 部分更新：只改给出的字段；`theme` 整体替换。 */
export type TerminalAppearanceUpdate = Partial<TerminalAppearance>;

const color = z.string().regex(/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i, "颜色须为 #rgb 或 #rrggbb");

const themeSchema = z.strictObject({
  foreground: color.optional(),
  background: color.optional(),
  cursor: color.optional(),
  cursorAccent: color.optional(),
  selectionBackground: color.optional(),
  selectionForeground: color.optional(),
  black: color.optional(),
  red: color.optional(),
  green: color.optional(),
  yellow: color.optional(),
  blue: color.optional(),
  magenta: color.optional(),
  cyan: color.optional(),
  white: color.optional(),
  brightBlack: color.optional(),
  brightRed: color.optional(),
  brightGreen: color.optional(),
  brightYellow: color.optional(),
  brightBlue: color.optional(),
  brightMagenta: color.optional(),
  brightCyan: color.optional(),
  brightWhite: color.optional(),
});

const updateSchema = z.strictObject({
  fontFamily: z.string().trim().min(1).optional(),
  fontSize: z.number().finite().min(4).max(128).optional(),
  cursorStyle: z.enum(["block", "bar", "underline"]).optional(),
  cursorBlink: z.boolean().optional(),
  theme: themeSchema.optional(),
});

export const DEFAULT_APPEARANCE: TerminalAppearance = {
  fontFamily: "monospace",
  fontSize: 15,
  cursorStyle: "block",
  cursorBlink: false,
  theme: {},
};

/** 外观输入不合法时抛出；`issues` 是 zod 给的字段路径与原因，便于调用方定位偏好里的坏值。 */
export class InvalidTerminalAppearance extends Error {
  readonly issues: readonly string[];

  constructor(issues: readonly string[]) {
    super(`终端外观不合法：${issues.join("；")}`);
    this.name = "InvalidTerminalAppearance";
    this.issues = issues;
  }
}

/** 校验一次部分更新，返回只含给出字段的结果。 */
export function parseAppearanceUpdate(input: unknown): TerminalAppearanceUpdate {
  const result = updateSchema.safeParse(input);
  if (!result.success) {
    throw new InvalidTerminalAppearance(
      result.error.issues.map((issue) => `${issue.path.join(".") || "(根)"}: ${issue.message}`),
    );
  }
  const update: { -readonly [K in keyof TerminalAppearance]?: TerminalAppearance[K] } = {};
  const { fontFamily, fontSize, cursorStyle, cursorBlink, theme } = result.data;
  if (fontFamily !== undefined) update.fontFamily = fontFamily;
  if (fontSize !== undefined) update.fontSize = fontSize;
  if (cursorStyle !== undefined) update.cursorStyle = cursorStyle;
  if (cursorBlink !== undefined) update.cursorBlink = cursorBlink;
  // 去掉未给的槽位：渲染器按 {...默认, ...主题} 合并，显式的 undefined 会盖掉默认色。
  if (theme !== undefined) {
    update.theme = Object.fromEntries(
      Object.entries(theme).filter((entry) => entry[1] !== undefined),
    ) as TerminalTheme;
  }
  return update;
}

/** 主题转成 Ghostty wasm 的建终端配置（0xRRGGBB，0 表示默认）。 */
export function wasmColor(value: string | undefined): number {
  if (!value) return 0;
  let hex = value.slice(1);
  if (hex.length === 3) hex = hex.replaceAll(/./g, (digit) => digit + digit);
  return Number.parseInt(hex, 16);
}
