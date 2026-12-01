import { z } from "zod";

import {
  MAX_TERMINAL_SEARCH_MATCHES,
  terminalHostSelectionSchema,
  terminalSearchMatchSchema,
  type TerminalHostSelection,
} from "./contract.ts";

// 原生选区手势与搜索（SIGO-192）的返回值：napi 对象当外部输入读，没有的字段 napi 给 null。形状不对时
// 当作「没有选区 / 没有匹配」。

export interface HostSelectResult {
  readonly selection: TerminalHostSelection | null;
  readonly clicks: number;
  readonly text?: string;
}

export interface HostSearchResult {
  readonly total: number;
  readonly matches: readonly TerminalHostSelection[];
  readonly status?: "error";
}

interface NativeSearchPage extends HostSearchResult {
  readonly revision: number;
}

const nativeSearchPage = z.object({
  total: z.int().nonnegative(),
  revision: z.int().min(0).max(0xffff_ffff),
  matches: z.array(terminalSearchMatchSchema).max(MAX_TERMINAL_SEARCH_MATCHES),
});

export function readSearchPage(raw: unknown): NativeSearchPage | "pending" | null {
  if (typeof raw === "object" && raw !== null && field(raw, "pending") === true) return "pending";
  const parsed = nativeSearchPage.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

const NO_SELECTION: HostSelectResult = { selection: null, clicks: 0 };

function field(value: object, key: string): unknown {
  return Reflect.get(value, key);
}

export function readSelectResult(raw: unknown): HostSelectResult {
  if (typeof raw !== "object" || raw === null) return NO_SELECTION;
  const selection = field(raw, "selection");
  const parsed = selection == null ? null : terminalHostSelectionSchema.safeParse(selection);
  const clicks = field(raw, "clicks");
  const text = field(raw, "text");
  return {
    selection: parsed?.success ? parsed.data : null,
    clicks: typeof clicks === "number" && Number.isInteger(clicks) && clicks >= 0 ? clicks : 0,
    ...(typeof text === "string" && { text }),
  };
}

export function readSearchResult(raw: unknown): HostSearchResult {
  const error: HostSearchResult = { total: 0, matches: [], status: "error" };
  if (typeof raw !== "object" || raw === null) return error;
  const total = field(raw, "total");
  const matches = field(raw, "matches");
  const list = Array.isArray(matches)
    ? matches.slice(0, MAX_TERMINAL_SEARCH_MATCHES).flatMap((match: unknown) => {
        const parsed = terminalSearchMatchSchema.safeParse(match);
        return parsed.success ? [parsed.data] : [];
      })
    : [];
  if (
    !Array.isArray(matches) ||
    list.length !== Math.min(matches.length, MAX_TERMINAL_SEARCH_MATCHES)
  )
    return error;
  return {
    total: typeof total === "number" && Number.isInteger(total) && total >= 0 ? total : list.length,
    matches: list,
  };
}
