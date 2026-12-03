import { BACKGROUND_SCROLLBACK_LINES, RECENT_SCROLLBACK_LINES } from "@sigo/terminal-vt/vt";
import { TERMINAL_HISTORY_LINES } from "@sigo/terminals/contract";
import { expect, test } from "vitest";

import { HistoryTiers, RECENT_VISITS } from "./history-tiers.ts";

// 本地历史档位（ADR-0028）：可见与最近访问的终端留 10000 行（recent），其余后台终端 2000 行（background）。

test("挂上时：可见的是 recent，后台挂着、从没看过的是 background", () => {
  const tiers = new HistoryTiers();
  expect(tiers.mount(1, true)).toBe("recent");
  expect(tiers.mount(2, false)).toBe("background");
});

test("看过的终端转到后台仍是 recent，直到挤出最近访问的名额才降为 background", () => {
  const tiers = new HistoryTiers();
  tiers.mount(1, true);
  expect([...tiers.visibility(1, false)]).toEqual([]);
  // 再看 RECENT_VISITS - 1 个终端：1 仍在名额里。
  for (let id = 2; id <= RECENT_VISITS; id++) {
    tiers.mount(id, false);
    expect([...tiers.visibility(id, true)]).toEqual([[id, "recent"]]);
    tiers.visibility(id, false);
  }
  expect(tiers.tier(1)).toBe("recent");
  // 第 RECENT_VISITS + 1 个看过的终端把最久没看的 1 挤出去。
  const last = RECENT_VISITS + 1;
  tiers.mount(last, false);
  expect([...tiers.visibility(last, true)]).toEqual([
    [1, "background"],
    [last, "recent"],
  ]);
});

test("可见的终端不受名额限制；卸下后不再计入", () => {
  const tiers = new HistoryTiers();
  for (let id = 1; id <= RECENT_VISITS + 2; id++) tiers.mount(id, true);
  expect(tiers.tier(1)).toBe("recent");
  tiers.unmount(1);
  expect(tiers.tier(1)).toBeUndefined();
  // 最近看的那个转到后台仍在名额里；排在名额之外的转到后台就降档。
  expect([...tiers.visibility(RECENT_VISITS + 2, false)]).toEqual([]);
  expect([...tiers.visibility(2, false)]).toEqual([[2, "background"]]);
});

test("引擎的回滚上限与 Companion 重放的档位行数一致", () => {
  expect({ recent: RECENT_SCROLLBACK_LINES, background: BACKGROUND_SCROLLBACK_LINES }).toEqual(
    TERMINAL_HISTORY_LINES,
  );
  expect(TERMINAL_HISTORY_LINES).toEqual({ recent: 10_000, background: 2000 });
});
