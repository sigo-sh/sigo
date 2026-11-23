import { describe, expect, it } from "vitest";

import { OutcomeToken } from "../entities/OutcomeToken";
import { PredictionEvent } from "../entities/PredictionEvent";
import { PredictionMarket } from "../entities/PredictionMarket";
import { commentStreamOf, isCommentStreamKind } from "./commentStream";

const upDownMarket = () =>
  new PredictionMarket({
    id: "m",
    conditionId: "0xm",
    groupItemTitle: null,
    isResolved: false,
    tokens: [
      new OutcomeToken({ clobTokenId: "m-up", label: "Up", price: "0.51" }),
      new OutcomeToken({ clobTokenId: "m-down", label: "Down", price: "0.49" }),
    ],
  });

const eventWith = (fields: Partial<ConstructorParameters<typeof PredictionEvent>[0]>) =>
  new PredictionEvent({
    id: "790212",
    slug: "btc-updown-5m-1785843000",
    title: "Bitcoin Up or Down",
    imageUrl: null,
    endDateIso: "2026-08-04T00:05:00Z",
    volume: 0,
    volume24hr: 0,
    liquidity: 0,
    negRisk: false,
    markets: [upDownMarket()],
    ...fields,
  });

describe("commentStreamOf", () => {
  /**
   * 🔴 本票的**唯一红灯**：挂错成 event 级时 updown 评论区永远空、且长得像正常空态（实测
   * `Event&parent_entity_id=790212` → `[]`）。把 `commentStreamOf` 的 series 分支删掉，本条必红。
   */
  it("有 series ⇒ 挂 series 级，计数取整条系列的数（updown 切窗列表不变的根因）", () => {
    const stream = commentStreamOf(
      eventWith({ seriesId: "10684", seriesCommentCount: 95_699, commentCount: 0 }),
    );

    expect(stream.ref).toEqual({ kind: "series", id: "10684" });
    // 窗级 commentCount 恒 0，徽章要印的是系列级那个数。
    expect(stream.count).toBe(95_699);
  });

  it("无 series ⇒ 挂 event 级，计数取该 event 自己的数", () => {
    const stream = commentStreamOf(
      eventWith({ id: "447964", seriesId: null, commentCount: 104, seriesCommentCount: null }),
    );

    expect(stream.ref).toEqual({ kind: "event", id: "447964" });
    expect(stream.count).toBe(104);
  });

  it("判据是「有没有 series」不是「哪层评论多」：event 层更多也照挂 series", () => {
    // netanyahu：event 29 条 vs series 2,227 条；fed-rate-hike 的 series 只 95 条也照走 Series。
    const stream = commentStreamOf(
      eventWith({ id: "34051", seriesId: "10158", commentCount: 29, seriesCommentCount: 2 }),
    );

    expect(stream.ref.kind).toBe("series");
    expect(stream.count).toBe(2);
  });

  it("有 series 但系列计数缺失 ⇒ 归属不变，计数回落 0（壳据此不渲徽章）", () => {
    const stream = commentStreamOf(
      eventWith({ seriesId: "10684", seriesCommentCount: null, commentCount: 7 }),
    );

    expect(stream.ref).toEqual({ kind: "series", id: "10684" });
    // 🔴 不回落到窗级的 7——那是**另一条流**的数，印出来就是张冠李戴。
    expect(stream.count).toBe(0);
  });
});

describe("isCommentStreamKind（BFF 入口白名单）", () => {
  it("两档放行；上游那两个拼法与空串一律不放行", () => {
    expect(isCommentStreamKind("event")).toBe(true);
    expect(isCommentStreamKind("series")).toBe(true);
    // 🔴 端点只认我们这两个小写枚举——上游的 `Event`/`Series`（大小写敏感）是 infrastructure
    // 那一侧的映射结果，让它们也进得来等于开两套写法、拆两份缓存键。
    expect(isCommentStreamKind("Event")).toBe(false);
    expect(isCommentStreamKind("PerpsAsset")).toBe(false);
    expect(isCommentStreamKind("")).toBe(false);
  });
});
