/**
 * mode = platform × scheme（ADR-0184 决策 1）。四档并排，同名 token 在不同 mode 取不同值——
 * ADR-0118 的「mobile 亮一档」「light 档镜像」就是写成这里的数据，而不是注释。
 */
export const MODES = ["web-dark", "web-light", "mobile-dark", "mobile-light"] as const;
export type Mode = (typeof MODES)[number];

export type Platform = "web" | "mobile";
export type Scheme = "dark" | "light";

export function modeOf(platform: Platform, scheme: Scheme): Mode {
  return `${platform}-${scheme}`;
}

/**
 * 该 mode 下这个壳**现在没有**这个槽——显式声明、必须写理由，不能靠漏写 key 表达。
 * 迁移第 1 步（SIGLA-1575）按现文件逐字搬值，不替另一壳发明色值；第 3 步改名对齐时再补。
 */
export interface Absent {
  readonly absent: string;
}

export function absent(reason: string): Absent {
  return { absent: reason };
}

/**
 * 涨跌类取值源：hex 归 `@sigla/trade-settings`（ADR-0139 决策 6），本包不写。
 * 生成器取默认档（classic + cool）按 scheme 解析出首屏兜底值。
 *   - `long` / `short`：文字口径（两档原值；ADR-0366 取消 light 压暗）
 *   - `long-fill` / `short-fill`：填充口径（两档同值）
 *   - `long-wash` / `short-wash`：填充口径加透明度的淡填充（渐变起始色 / 淡底）
 */
export type TradeSource =
  "long" | "short" | "long-fill" | "short-fill" | "long-wash" | "short-wash";

export interface FromTradeSettings {
  readonly trade: TradeSource;
}

export function fromTradeSettings(source: TradeSource): FromTradeSettings {
  return { trade: source };
}

export type TokenValue = string | Absent | FromTradeSettings;

/** 四档必须齐全：少写任何一个 mode，tsc 报错（AC：类型强制）。 */
export type ModeValues = Readonly<Record<Mode, TokenValue>>;

export function isAbsent(value: TokenValue): value is Absent {
  return typeof value === "object" && "absent" in value;
}

export function isFromTradeSettings(value: TokenValue): value is FromTradeSettings {
  return typeof value === "object" && "trade" in value;
}

/** 涨跌类取值的注入点：本包不依赖 trade-settings，调用方（生成器 / 对比度闸）按配色档给出字面量。 */
export type TradeResolver = (source: TradeSource) => string;

/** 某档的字面量；absent 返回 undefined（该壳不产出这个槽）。 */
export function resolveTokenValue(value: TokenValue, trade: TradeResolver): string | undefined {
  if (isAbsent(value)) return undefined;
  if (isFromTradeSettings(value)) return trade(value.trade);
  return value;
}
