import { describe, expect, it } from "vitest";

import { EVENT_CATEGORY_WIRE_KEYS, predictionCommentsEndpoint } from "./contract";
import { EVENT_CATEGORY_KEYS } from "./domain/calculators/browse/eventCategory";
import { COMMENT_AUDIENCES, COMMENT_SORTS } from "./domain/value-objects/commentQuery";
import { COMMENT_STREAM_KINDS } from "./domain/value-objects/commentStream";

// 契约不能 import domain（ESLint `contract-boundary`），所以契约里的封闭枚举与 domain 的同名常量各存一份；
// 这条测试守两边同值——加一档（分类 / 评论排序 / 受众 / 流）只改一边会红。
describe("contract ↔ domain 封闭枚举同值", () => {
  it("事件分类面", () => {
    expect([...EVENT_CATEGORY_WIRE_KEYS].sort()).toEqual([...EVENT_CATEGORY_KEYS].sort());
  });

  it("评论流 / 排序 / 受众", () => {
    const shape = predictionCommentsEndpoint.request.shape;
    expect([...shape.stream.options]).toEqual([...COMMENT_STREAM_KINDS]);
    expect([...shape.sort.options]).toEqual([...COMMENT_SORTS]);
    expect([...shape.audience.options]).toEqual([...COMMENT_AUDIENCES]);
  });
});
