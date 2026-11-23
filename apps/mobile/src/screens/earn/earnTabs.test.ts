import { describe, expect, it } from "vitest";

import { EARN_SCREEN_TABS, earnHref, resolveEarnScreenTab } from "./earnTabs";

describe("resolveEarnScreenTab（SIGLA-1045）", () => {
  it.each(EARN_SCREEN_TABS)("合法参数 %s 原样返回", (tab) => {
    expect(resolveEarnScreenTab(tab)).toBe(tab);
  });

  it.each([
    ["缺省", undefined],
    ["空串", ""],
    ["未知值", "bots"],
    ["leaderboard 已是一级路由", "leaderboard"],
    ["大小写不符（旧 /earn?tab=Staking 形态）", "Staking"],
    ["重复参数", ["vaults", "staking"]],
  ])("%s 回落 earn", (_label, param) => {
    expect(resolveEarnScreenTab(param)).toBe("earn");
  });
});

describe("earnHref", () => {
  it("指向 Earn push 页并带子 tab 参数", () => {
    expect(earnHref("vaults")).toEqual({ pathname: "/earn", params: { tab: "vaults" } });
  });
});
