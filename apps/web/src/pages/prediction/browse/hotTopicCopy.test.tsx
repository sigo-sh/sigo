// @vitest-environment jsdom
/**
 * Hot topics 候选目录 × 展示文案的 **parity 闸**（ADR-0086 D2「缺展示 label 的候选不参赛」）。
 *
 * 🔴 **这条闸只能长在壳里**：候选目录与 top-6 截断跑在服务端 domain（React-free、零 Lingui），而
 * label 字典吃 Lingui、只存在于壳 ⇒ 服务端物理上读不到「这个 slug 有没有文案」，运行时过滤无从谈起
 * （在 domain 抄一份 slug 名册就是 ADR D2 明禁的人工白名单，且那份名册漂了没有红灯）。
 *
 * 它盯的是**将来**：往 `PREDICTION_SURFACE_REGISTRY` 加一个档 = 同时改了本榜的候选集，忘了配文案就会
 * 在榜上露出 `israel-x-iran` 这种裸串。今天全部候选都有文案 ⇒ 这条闸的代价为零。
 */
import type { ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { renderHook } from "@testing-library/react";
import { beforeAll, describe, expect, it } from "vitest";

import { hotTopicKey, PREDICTION_HOT_TOPIC_CANDIDATES } from "@sigla/prediction/shell";

import { useHotTopicLabels } from "./hotTopicCopy";

beforeAll(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});

const wrapper = ({ children }: { children: ReactNode }) => (
  <I18nProvider i18n={i18n}>{children}</I18nProvider>
);

describe("useHotTopicLabels", () => {
  it("🔴 每个候选都查得到显示名（缺一条 = 榜上会露出裸 slug）", () => {
    const { result } = renderHook(() => useHotTopicLabels(), { wrapper });

    const unlabeled = PREDICTION_HOT_TOPIC_CANDIDATES.filter(
      (candidate) => result.current(candidate.destination) === undefined,
    ).map((candidate) => hotTopicKey(candidate.destination));

    expect(unlabeled).toEqual([]);
  });

  it("查不到文案的落点返 undefined（壳据此把那行剔出榜，不回落 slug）", () => {
    const { result } = renderHook(() => useHotTopicLabels(), { wrapper });

    expect(
      result.current({ kind: "facet", surface: "tech", facet: "no-such-facet" }),
    ).toBeUndefined();
    // 对照：真有文案的档拿到的是 label 而非 slug（否则上一条断言恒成立 = 同义反复）。
    expect(result.current({ kind: "facet", surface: "esports", facet: "league-of-legends" })).toBe(
      "LoL",
    );
  });
});
