import { describe, expect, it } from "vitest";

import { FAKE_PROVIDER_SENT_DATE_STAMP_PATTERN } from "@sigla/model-access/testing";

import { SENT_DATE_STAMP_PATTERN } from "../calculators/recall/sentDates";

// model-access 的 provider 替身自持一份「发送日期戳」形状（ADR-0327 规则一：能力不依赖核心）；与核心真实戳逐字相同，漂移即红。
describe("model-access 替身的发送日期戳与核心对拍", () => {
  it("两份正则源码一致", () => {
    expect(FAKE_PROVIDER_SENT_DATE_STAMP_PATTERN.source).toBe(SENT_DATE_STAMP_PATTERN.source);
    expect(FAKE_PROVIDER_SENT_DATE_STAMP_PATTERN.flags).toBe(SENT_DATE_STAMP_PATTERN.flags);
  });
});
