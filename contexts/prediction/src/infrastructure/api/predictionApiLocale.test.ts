import { afterEach, describe, expect, it } from "vitest";

import { predictionApiLocale } from "./predictionApiLocale";
import { localeInput } from "./predictionContractClient";

afterEach(() => predictionApiLocale.set(undefined));

describe("predictionApiLocale", () => {
  it("supported locale 进会随语言变的端点的入参", () => {
    predictionApiLocale.set("ja-JP");
    expect(localeInput()).toEqual({ locale: "ja-JP" });
  });

  it("不支持的 locale 不进入参（回落默认语言）", () => {
    predictionApiLocale.set("unknown");
    expect(localeInput()).toEqual({});
  });
});
