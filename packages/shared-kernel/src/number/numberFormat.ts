/**
 * 数字展示分隔符的**单一门面**（SIGLA-1038，ADR-0168；同构 SIGLA-656 datetime 门面）。
 *
 * 千分位与小数点是**用户偏好**，不跟语言走（对齐官方 HL：Number Formatting 与 Language
 * 是两个独立设置）。偏好由壳从 `@sigla/trade-settings` 注入 {@link numberFormatConfig}，
 * 全仓展示数字一律经 {@link withThousands} 出口——**callsite 不传分隔符**（ADR-0132「零可选参数」
 * 同理：「用哪种分隔符」若降级成每处自己传，就会重演「同一 App、不同页、不同千分位」）。
 *
 * 门面只管**展示**。入参恒是 canonical 串（`.` 小数点、无分组，即 BigNumber `toFixed` 产物）；
 * 输出是给人看的终态，**不得再被 parse 回数值**——输入框的编辑态 / 回填值仍是 canonical 裸串
 * （`formatInputQuote` 不变量），只有非聚焦的 `display` 侧经本门面装饰。
 */
import { localeSeparators } from "./localeSeparators";

/** 官方 4 档；取值即示例串本身，自解释且可直接当选项文案（数字样例无需翻译）。 */
export type NumberFormat = "1,234.56" | "1.234,56" | "1234,56" | "1 234,56";

export const NUMBER_FORMATS: readonly NumberFormat[] = [
  "1,234.56",
  "1.234,56",
  "1234,56",
  "1 234,56",
];

export const DEFAULT_NUMBER_FORMAT: NumberFormat = "1,234.56";

export interface NumberSeparators {
  /** 千分位分组符；`""` 表示不分组。 */
  readonly group: string;
  readonly decimal: string;
}

/**
 * 空格档用 U+00A0（不换行空格）而非普通空格：表格窄列里普通空格会让 `1 234,56` 折成两行，
 * 一个数字被拆开读就是错读。
 */
const SEPARATORS: Readonly<Record<NumberFormat, NumberSeparators>> = {
  "1,234.56": { group: ",", decimal: "." },
  "1.234,56": { group: ".", decimal: "," },
  "1234,56": { group: "", decimal: "," },
  "1 234,56": { group: "\u00a0", decimal: "," },
};

export function isNumberFormat(value: unknown): value is NumberFormat {
  return typeof value === "string" && (NUMBER_FORMATS as readonly string[]).includes(value);
}

type NumberFormatListener = (format: NumberFormat) => void;

let current: NumberFormat = DEFAULT_NUMBER_FORMAT;
const listeners = new Set<NumberFormatListener>();

/**
 * 当前档位的持有者。壳在首渲前 `set` 一次并订阅偏好变化；kernel 自身只读。
 * `subscribe` 给活在 React 树外的消费方（TradingView 价格轴）用。
 */
export const numberFormatConfig = {
  get(): NumberFormat {
    return current;
  },
  set(format: NumberFormat): void {
    if (format === current) return;
    current = format;
    for (const listener of listeners) listener(format);
  },
  subscribe(listener: NumberFormatListener): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

/** 当前档位的分隔符（给只吃分隔符的第三方 API，如 TradingView `numeric_formatting`）。 */
export function numberSeparators(): NumberSeparators {
  return SEPARATORS[current];
}

/**
 * 把 `Intl.NumberFormat(locale)` 的产物（紧凑量 `1,2 Mio.` 这类带语言后缀的串）换成偏好分隔符。
 *
 * 只换**夹在两个数字之间**的分组符 / 小数点——语言后缀里的点（`Tsd.`）不是数字的一部分。
 * Intl 只为保住按语言走的后缀而用；能拿到 canonical 串的地方一律直接走 {@link withThousands}。
 */
export function relocalizeIntlNumber(formatted: string, locale: string): string {
  const source = localeSeparators(locale);
  const target = SEPARATORS[current];
  return formatted.replace(/(?<=\d)[^\d](?=\d)/g, (separator) => {
    if (separator === source.decimal) return target.decimal;
    if (separator === source.group) return target.group;
    return separator;
  });
}

/**
 * 展示出口：canonical 数字串 → 当前档位的终态串（分组 + 小数点替换；保留符号 / 小数位 / 尾零）。
 *
 * 名字沿用历史上的「补千分位」装饰（ADR-0132 决策 4），语义扩为「按偏好本地化」：
 * `1234,56` 档下没有千分位，但出口仍是这一个。非数字串（`--`）原样透传。
 */
export function withThousands(formatted: string): string {
  const { group, decimal } = SEPARATORS[current];
  const sign = formatted.startsWith("-") ? "-" : formatted.startsWith("+") ? "+" : "";
  const abs = sign ? formatted.slice(1) : formatted;
  const dotIdx = abs.indexOf(".");
  const intPart = dotIdx >= 0 ? abs.slice(0, dotIdx) : abs;
  const fracPart = dotIdx >= 0 ? decimal + abs.slice(dotIdx + 1) : "";
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, group);
  return sign + grouped + fracPart;
}
