// 回测页运行配置表单的纯函数（SIGLA-1881，同 mobile `RunBacktestSheet`）：参数初值、区间档位、币的排序、输入校验。
import type { ParamDeclaration, RunConfig } from "@sigla/strategy";

export const RANGES = ["1M", "3M", "6M", "1Y", "All", "Custom"] as const;
export type RangeChoice = (typeof RANGES)[number];

/** 「最近 N」档位：服务端按 UTC 日历换算成具体时刻。 */
export const LOOKBACK: Readonly<
  Record<"1M" | "3M" | "6M" | "1Y", { amount: number; unit: "months" | "years" }>
> = {
  "1M": { amount: 1, unit: "months" },
  "3M": { amount: 3, unit: "months" },
  "6M": { amount: 6, unit: "months" },
  "1Y": { amount: 1, unit: "years" },
};

/** 档位的粗略起点（只用于显示 From / To；真正的区间服务端换算）。 */
export const LOOKBACK_MS: Readonly<Record<"1M" | "3M" | "6M" | "1Y", number>> = {
  "1M": 30 * 86_400_000,
  "3M": 91 * 86_400_000,
  "6M": 182 * 86_400_000,
  "1Y": 365 * 86_400_000,
};

/** 常用币放前面，其余按字母序（主 DEX perp）。 */
const PREFERRED_COINS = ["BTC", "ETH", "SOL", "HYPE"];

export function orderedCoins(coins: readonly string[]): string[] {
  return [...coins].sort((a, b) => {
    const pa = PREFERRED_COINS.indexOf(a);
    const pb = PREFERRED_COINS.indexOf(b);
    if (pa !== -1 || pb !== -1) return (pa === -1 ? 99 : pa) - (pb === -1 ? 99 : pb);
    return a.localeCompare(b);
  });
}

export const DECIMAL = /^(?:0|[1-9]\d*)(?:\.\d+)?$/;
export const INTEGER = /^[1-9]\d*$/;
export const SIGNED_NUMBER = /^-?\d+(?:\.\d+)?$/;

export type ParamDraft = Readonly<Record<string, string | boolean>>;

/** 参数初值：沿用上次的运行配置（同名参数），没有就取脚本声明的默认值。 */
export function paramDefaults(
  params: readonly ParamDeclaration[],
  last: RunConfig | null,
): ParamDraft {
  return Object.fromEntries(
    params.map((param): [string, string | boolean] => {
      const lastValue = last?.params[param.title];
      if (param.kind === "bool") {
        return [param.title, typeof lastValue === "boolean" ? lastValue : param.defval];
      }
      return [param.title, String(typeof lastValue === "number" ? lastValue : param.defval)];
    }),
  );
}

/** 只回脚本声明的默认值（「Reset to defaults」）。 */
export function declaredDefaults(params: readonly ParamDeclaration[]): ParamDraft {
  return paramDefaults(params, null);
}

/** 草稿 → 运行配置里的参数值：脚本参数是普通数值（周期长度、阈值），不是金额。 */
export function paramValues(
  params: readonly ParamDeclaration[],
  draft: ParamDraft,
): Record<string, number | boolean> {
  return Object.fromEntries(
    params.map((param): [string, number | boolean] => {
      const value = draft[param.title];
      return [param.title, typeof value === "boolean" ? value : Number.parseFloat(value ?? "0")];
    }),
  );
}
