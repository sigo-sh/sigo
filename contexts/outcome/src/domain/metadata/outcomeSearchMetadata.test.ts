import { describe, expect, it } from "vitest";

import { outcomeSearchMetadataValues } from "./outcomeSearchMetadata";
import type { OutcomeTemplate } from "./outcomeTemplate";

// SIGLA-1356：浏览搜索 metadata 分量只认官方 `m(spec)` 口径（渲染后 description 里 `metadata=`
// 段的严格 pipe 解析），不是 wire keyword pipe 的全部取值——那是 `parseOutcomePipeMetadata` 的面。

function templatesOf(...templates: ReadonlyArray<OutcomeTemplate>) {
  return new Map(templates.map((template) => [template.id, template]));
}

// mainnet `outcomeTemplates` 实录（`.scratch/outcomes-hl-parity/outcomeTemplates.json`），
// description 原文含 `metadata=` 段，metadata 取值不带 `{keyword}` 占位。
const binaryPrice: OutcomeTemplate = {
  id: "binaryPrice",
  name: "{perp} above {threshold} at {time}?",
  keywords: [
    { name: "perp", hint: "hlPerp" },
    { name: "priceDescription", hint: "string" },
    { name: "seconds", hint: "uInt" },
    { name: "threshold", hint: "uDecimal" },
    { name: "time", hint: "dateTime" },
  ],
  role: { kind: "standaloneOutcome", sideNames: ["Yes", "No"] },
  category: "price",
  description:
    "The market resolves to Yes if the {perp} price is above {threshold} at {time}, and otherwise resolves to No. Settlement is according to the {seconds}-second TWAP of {priceDescription} price ending at {time}. If {perp} is delisted before this market settles, settlement is instead according to the {perp} settlement price at delisting. metadata=category:price|subCategory:N/A|semanticRestriction:This market must refer to the price of a Hyperliquid perp.",
};

// metadata 段里 `subCategory:{field}` 带占位——渲染时要代入市场自身的 `field` 取值。
const awardEntryWins: OutcomeTemplate = {
  id: "awardEntryWins",
  name: "{displayName} wins {period} {award}?",
  keywords: [
    { name: "award", hint: "string" },
    { name: "awardingBody", hint: "string" },
    { name: "displayName", hint: "string" },
    { name: "entry", hint: "string" },
    { name: "field", hint: "string" },
    { name: "period", hint: "string" },
    { name: "resolutionDeadline", hint: "dateTime" },
  ],
  role: { kind: "standaloneOutcome", sideNames: ["Yes", "No"] },
  category: "culture",
  description:
    "This {field} market covers whether {entry} wins the {period} {award}. metadata=category:culture|subCategory:{field}|semanticRestriction:This market must refer to whether an entry is among the winners of an award or honor, not a selection for office or candidacy.",
};

describe("outcomeSearchMetadataValues", () => {
  it("模板市场：取模板 description 渲染后 metadata= 段的非空取值，wire keyword（perp/time/threshold）不参与", () => {
    const values = outcomeSearchMetadataValues(
      "template:binaryPrice",
      "perp:BTC|priceDescription:the Pyth BTC/USD price|seconds:90|threshold:83365|time:20261005-0800",
      templatesOf(binaryPrice),
    );

    expect(values).toEqual([
      "price",
      "N/A",
      "This market must refer to the price of a Hyperliquid perp.",
    ]);
  });

  it("模板 metadata 段带 {keyword} 占位：按市场自身取值代入后再解析（awardEntryWins 的 subCategory:{field}）", () => {
    const values = outcomeSearchMetadataValues(
      "template:awardEntryWins",
      "award:Best Picture|awardingBody:AMPAS|displayName:Oppenheimer|entry:Oppenheimer|field:film|period:2026|resolutionDeadline:20270315-0400",
      templatesOf(awardEntryWins),
    );

    expect(values).toEqual([
      "culture",
      "film",
      "This market must refer to whether an entry is among the winners of an award or honor, not a selection for office or candidacy.",
    ]);
  });

  it("非模板市场：取自身 description 的 metadata= 段，同样严格解析", () => {
    const values = outcomeSearchMetadataValues(
      "Recurring",
      "class:priceBinary|underlying:BTC|metadata=category:price|subCategory:N/A",
      templatesOf(),
    );

    expect(values).toEqual(["price", "N/A"]);
  });

  it("非模板市场缺 metadata= 段：视为空，不把 wire keyword 的值（年份、`-` 等）当搜索词", () => {
    const values = outcomeSearchMetadataValues(
      "Recurring",
      "class:priceBucket|underlying:BTC|expiry:20261004-0600|priceThresholds:82909,86293|period:1d",
      templatesOf(),
    );

    expect(values).toEqual([]);
  });

  it("模板缺值（keyword 没取到值）：渲染失败，metadata 取值降级为空", () => {
    const values = outcomeSearchMetadataValues(
      "template:binaryPrice",
      "perp:BTC|priceDescription:the Pyth BTC/USD price",
      templatesOf(binaryPrice),
    );

    expect(values).toEqual([]);
  });

  it("wire name 引用的模板不在 templates 表里：metadata 取值降级为空，不抛错", () => {
    const values = outcomeSearchMetadataValues("template:missing", "perp:BTC", templatesOf());

    expect(values).toEqual([]);
  });

  it("严格解析边界：任一段缺 `:` 整体判空，不是跳过那一段", () => {
    const values = outcomeSearchMetadataValues(
      "Recurring",
      "metadata=category:price|broken|subCategory:N/A",
      templatesOf(),
    );

    expect(values).toEqual([]);
  });

  it("严格解析边界：metadata= 之后为空白串时判空", () => {
    const values = outcomeSearchMetadataValues("Recurring", "metadata=   ", templatesOf());

    expect(values).toEqual([]);
  });

  it("严格解析边界：空白值被过滤", () => {
    const values = outcomeSearchMetadataValues(
      "Recurring",
      "metadata=category:price|subCategory:   ",
      templatesOf(),
    );

    expect(values).toEqual(["price"]);
  });
});
