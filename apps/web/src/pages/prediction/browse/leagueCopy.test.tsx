// @vitest-environment jsdom
/**
 * 联赛 / 项目名册 × 展示文案的 **parity 闸**（PRD D13，票 06）。
 *
 * 🔴 **这条闸只能长在壳里**：名册（`GAME_LEAGUE_SLUGS`）是 registry 的域层事实、跑在服务端投影里
 * （React-free、零 Lingui），文案字典吃 Lingui、只存在于壳 ⇒ 域层物理上读不到「这个 slug 有没有文案」。
 * 在域层抄一份 slug 名册就是又一处会漂且没红灯的人工白名单（同 `hotTopicCopy.test.tsx`）。
 *
 * 它盯的是**将来**：往 `PREDICTION_SURFACE_REGISTRY` 的 sports/esports 加一个档 = 同时改了这一格的候选集，
 * 忘了配文案就会让那一整批赛事卡的 footer 少一格（而不是报错）。今天全部在册档都有文案 ⇒ 代价为零。
 */
import type { ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { renderHook } from "@testing-library/react";
import { beforeAll, describe, expect, it } from "vitest";

import { GAME_LEAGUE_SLUGS } from "@sigla/prediction/shell";

import { useLeagueLabel } from "./leagueCopy";

beforeAll(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});

const wrapper = ({ children }: { children: ReactNode }) => (
  <I18nProvider i18n={i18n}>{children}</I18nProvider>
);

describe("useLeagueLabel", () => {
  it("🔴 名册里每个联赛 / 项目都查得到显示名（缺一条 = 那批卡的 footer 少一格）", () => {
    const { result } = renderHook(() => useLeagueLabel(), { wrapper });

    expect(GAME_LEAGUE_SLUGS.filter((slug) => result.current(slug) === undefined)).toEqual([]);
  });

  it("不在册 / 无归属 → undefined（卡上不印，不回落成读不懂的裸 slug）", () => {
    const { result } = renderHook(() => useLeagueLabel(), { wrapper });

    expect(result.current("wta-tour")).toBeUndefined();
    expect(result.current(null)).toBeUndefined();
    // 对照：真有文案的档拿到的是 label 而非 slug（否则上一条断言恒成立 = 同义反复）
    expect(result.current("league-of-legends")).toBe("LoL");
  });
});
