import { z } from "zod";

// 外观是外部输入（偏好存储、设计 token），进视图前显式校验；类型一律由 schema 推导。
// 颜色只收 #rgb / #rrggbb：Ghostty wasm 只认这两种（外加 rgb()，我们不开放），其他写法会被静默当成「默认色」。

/** 16 色 ANSI 槽位，按 SGR 30–37、90–97 的顺序；schema、wasm 调色板和调用方的主题都按它排。 */
export const ANSI_SLOTS = [
  "black",
  "red",
  "green",
  "yellow",
  "blue",
  "magenta",
  "cyan",
  "white",
  "brightBlack",
  "brightRed",
  "brightGreen",
  "brightYellow",
  "brightBlue",
  "brightMagenta",
  "brightCyan",
  "brightWhite",
] as const;

export type AnsiSlot = (typeof ANSI_SLOTS)[number];

const BASE_SLOTS = [
  "foreground",
  "background",
  "cursor",
  "cursorAccent",
  "selectionBackground",
  "selectionForeground",
] as const;
type ThemeSlot = (typeof BASE_SLOTS)[number] | AnsiSlot;

// 包开了 isolatedDeclarations：导出类型引用的 schema 要写明 zod 类型（同 contexts/*/contract.ts 的做法）。
const color: z.ZodString = z
  .string()
  .regex(/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i, "Color must be #rgb or #rrggbb");

// 键只收已知槽位（未知键报错），每个槽位都可省略；未给的槽位取 ghostty-web 默认值。
const themeSchema: z.ZodRecord<z.ZodEnum<{ [K in ThemeSlot]: K }> & z.core.$partial, z.ZodString> =
  z.partialRecord(z.enum([...BASE_SLOTS, ...ANSI_SLOTS]), color);

const appearanceSchema: z.ZodObject<
  {
    fontFamily: z.ZodString;
    fontSize: z.ZodNumber;
    cursorStyle: z.ZodEnum<{ block: "block"; bar: "bar"; underline: "underline" }>;
    cursorBlink: z.ZodBoolean;
    theme: typeof themeSchema;
  },
  z.core.$strict
> = z.strictObject({
  fontFamily: z.string().trim().min(1),
  // CSS 像素。
  fontSize: z.number().finite().min(4).max(128),
  cursorStyle: z.enum(["block", "bar", "underline"]),
  cursorBlink: z.boolean(),
  theme: themeSchema,
});

type AppearanceShape = typeof appearanceSchema.shape;
const updateSchema: z.ZodObject<
  { [K in keyof AppearanceShape]: z.ZodOptional<AppearanceShape[K]> },
  z.core.$strict
> = appearanceSchema.partial();

/** 终端配色。 */
export type TerminalTheme = Readonly<z.infer<typeof themeSchema>>;
export type CursorStyle = TerminalAppearance["cursorStyle"];
export type TerminalAppearance = Readonly<z.infer<typeof appearanceSchema>>;
/** 部分更新：只改给出的字段（值为 undefined 也算没给）；`theme` 整体替换。 */
export type TerminalAppearanceUpdate = Readonly<z.infer<typeof updateSchema>>;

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
    super(`Invalid terminal appearance: ${issues.join("; ")}`);
    this.name = "InvalidTerminalAppearance";
    this.issues = issues;
  }
}

/** 校验一次部分更新并合并到当前外观上；没给的字段沿用 `base`。 */
export function applyAppearanceUpdate(
  base: TerminalAppearance,
  input: unknown,
): TerminalAppearance {
  const result = updateSchema.safeParse(input);
  if (!result.success) {
    throw new InvalidTerminalAppearance(
      result.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`),
    );
  }
  const update = result.data;
  return {
    fontFamily: update.fontFamily ?? base.fontFamily,
    fontSize: update.fontSize ?? base.fontSize,
    cursorStyle: update.cursorStyle ?? base.cursorStyle,
    cursorBlink: update.cursorBlink ?? base.cursorBlink,
    theme: update.theme ?? base.theme,
  };
}

/** 校验单个终端颜色；窗格换默认底色时用，规则与主题里的颜色一致。 */
export function parseThemeColor(value: unknown): string {
  const result = color.safeParse(value);
  if (!result.success) {
    throw new InvalidTerminalAppearance(
      result.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`),
    );
  }
  return result.data;
}

/** 颜色转成 Ghostty wasm 的建终端配置（0xRRGGBB，0 表示默认）。 */
export function wasmColor(value: string | undefined): number {
  if (!value) return 0;
  let hex = value.slice(1);
  if (hex.length === 3) hex = hex.replaceAll(/./g, (digit) => digit + digit);
  return Number.parseInt(hex, 16);
}
