// @vitest-environment jsdom
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { i18n } from "@lingui/core";
import { generateMessageId } from "@lingui/message-utils/generateMessageId";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { formatOrderFeedback } from "@sigla/perps/shell";

// vitest 以包根（apps/web）为 cwd 运行。
const CATALOG_DIR = path.resolve(process.cwd(), "src/locales/lingui");
const BUY_MSGID = "{size} {coin} bought at average price ${avgPx}";
const SELL_MSGID = "{size} {coin} sold at average price ${avgPx}";
const SPOT_BUY_MSGID = "{size} {coin} bought at average price {avgPx}";
const SPOT_SELL_MSGID = "{size} {coin} sold at average price {avgPx}";
/** SIGLA-1070 新增 msgid：每个 locale 都要有译文（SIGLA-533 教训）。 */
const SIGLA_1070_MSGIDS = [
  SPOT_BUY_MSGID,
  SPOT_SELL_MSGID,
  "TWAP order submitted",
  "TWAP order sent",
] as const;
/** SIGLA-1265 新增 msgid：Trailing 平仓两段式 toast 逐字对齐官方。 */
const SIGLA_1265_MSGIDS = ["Trailing stop order submitted", "Trailing stop order sent"] as const;

/** catalog 目录下除 en-US（源语言）外的全部 locale。 */
function localesWithCatalog() {
  return readdirSync(CATALOG_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== "en-US")
    .map((entry) => entry.name);
}

/** PO 字面量转义还原（当前 catalog 只可能出现 \" 与 \\）。 */
function unescapePo(literal: string) {
  return literal.replace(/\\(["\\])/g, "$1");
}

/** 极简 PO 读取：msgid/msgstr 均为单行（lingui 输出即此形状），忽略 obsolete 段。 */
function readCatalog(locale: string) {
  const lines = readFileSync(path.join(CATALOG_DIR, locale, "messages.po"), "utf8").split("\n");
  const entries = new Map<string, string>();
  for (const [index, line] of lines.entries()) {
    const id = /^msgid "(.*)"$/.exec(line)?.[1];
    const str = /^msgstr "(.*)"$/.exec(lines[index + 1] ?? "")?.[1];
    if (id !== undefined && str !== undefined) entries.set(unescapePo(id), unescapePo(str));
  }
  return entries;
}

/** 按测试夹具的取值把三个具名占位符填掉。 */
function interpolate(message: string) {
  return message
    .replaceAll("{size}", "0.01")
    .replaceAll("{coin}", "ETH")
    .replaceAll("{avgPx}", "1933.8");
}

beforeEach(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});

afterEach(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});

/** 文案的 msgid ↔ catalog 对应关系（译文被运行时命中，SIGLA-533 / SIGLA-1070 / SIGLA-1265）。 */
describe("订单回执文案的 catalog 命中", () => {
  it("catalog 目录下的 locale 被真的枚举到（否则 it.each 会静默零用例）", () => {
    expect(localesWithCatalog().length).toBeGreaterThan(0);
  });

  it.each(localesWithCatalog())("%s 成交主文案的 msgid 在 catalog 里有译文可命中", (locale) => {
    const catalog = readCatalog(locale);
    const buy = catalog.get(BUY_MSGID);
    const sell = catalog.get(SELL_MSGID);

    // msgid 改名（成员表达式 → 解构标识符）会让运行时查不到译文而静默回落英文，
    // 这条断言把 msgid ↔ catalog 的对应关系钉住（SIGLA-533）。
    expect(buy).toBeTruthy();
    expect(sell).toBeTruthy();

    // 运行时 catalog 按 msgid 的哈希建键，msgid 一改哈希就变（SIGLA-533 的回归即此）。
    i18n.load(locale, {
      [generateMessageId(BUY_MSGID)]: buy!,
      [generateMessageId(SELL_MSGID)]: sell!,
    });
    i18n.activate(locale);

    expect(
      formatOrderFeedback(
        {
          status: "accepted",
          finality: "filled",
          tone: "success",
          code: "open.filled",
          params: { coin: "ETH", side: "buy", size: "0.01", reqSize: "0.01", avgPx: "1933.8" },
        },
        i18n,
      ),
    ).toBe(interpolate(buy!));
    expect(
      formatOrderFeedback(
        {
          status: "accepted",
          finality: "filled",
          tone: "success",
          code: "open.filled",
          params: { coin: "ETH", side: "sell", size: "0.01", reqSize: "0.01", avgPx: "1933.8" },
        },
        i18n,
      ),
    ).toBe(interpolate(sell!));
  });

  it.each(localesWithCatalog())("%s catalog 覆盖 SIGLA-1070 新增 msgid", (locale) => {
    const catalog = readCatalog(locale);
    for (const id of SIGLA_1070_MSGIDS) expect(catalog.get(id), `${locale}: ${id}`).toBeTruthy();
  });

  it.each(localesWithCatalog())("%s catalog 覆盖 SIGLA-1265 新增 msgid", (locale) => {
    const catalog = readCatalog(locale);
    for (const id of SIGLA_1265_MSGIDS) expect(catalog.get(id), `${locale}: ${id}`).toBeTruthy();
  });
});
