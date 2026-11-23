import { describe, expect, it } from "vitest";

import { projectOutcomeSettlementDetails } from "./outcomeSettlementDetails";

const yesNoSides = [
  { binarySide: 0 as const, side: "yes" as const, token: 10, label: "Yes" },
  { binarySide: 1 as const, side: "no" as const, token: 11, label: "No" },
];

describe("projectOutcomeSettlementDetails", () => {
  it("priceBucket 按 recurring index 输出完整且边界精确的三档规则", () => {
    const details = projectOutcomeSettlementDetails({
      title: "BTC price range on Aug 26 at 2:00 PM?",
      description:
        "class:priceBucket|underlying:BTC|expiry:20260826-0600|priceThresholds:79828,83087|period:1d",
      slots: [
        { name: "Above 83087", quoteToken: "USDC", sides: yesNoSides, recurringIndex: 2 },
        { name: "Below 79828", quoteToken: "USDC", sides: yesNoSides, recurringIndex: 0 },
        { name: "79828 to 83087", quoteToken: "USDC", sides: yesNoSides, recurringIndex: 1 },
      ],
    });

    expect(details).toEqual({
      kind: "available",
      title: "BTC price range on Aug 26 at 2:00 PM?",
      summary:
        "The BTC-USDC mark price at Aug 26, 2026 06:00 UTC will be used to determine which outcome settles to $1. At settlement:",
      rules: [
        {
          label: "Below 79828-Yes",
          description:
            "Below 79828-Yes settles to $1 if the mark price is below 79828, and otherwise settles to $0.",
        },
        {
          label: "79828 to 83087-Yes",
          description:
            "79828 to 83087-Yes settles to $1 if the mark price is at least 79828 and less than 83087, and otherwise settles to $0.",
        },
        {
          label: "Above 83087-Yes",
          description:
            "Above 83087-Yes settles to $1 if the mark price is at least 83087, and otherwise settles to $0.",
        },
      ],
      sideLabels: ["Yes", "No"],
      conclusion: "Exactly one outcome will settle to $1. All other outcomes settle to $0.",
    });
  });

  it("priceBinary 使用 binarySide identity 保留非 Yes/No label", () => {
    const details = projectOutcomeSettlementDetails({
      title: "HYPE above 30 on Aug 26 at 11:00 AM?",
      description:
        "class:priceBinary|underlying:HYPE|expiry:20260826-0300|targetPrice:30|period:1d",
      slots: [
        {
          name: "HYPE above 30",
          quoteToken: "USDC",
          recurringIndex: undefined,
          sides: [
            { binarySide: 1, side: "no", token: 11, label: "Below" },
            { binarySide: 0, side: "yes", token: 10, label: "At or above" },
          ],
        },
      ],
    });

    expect(details).toMatchObject({
      kind: "available",
      sideLabels: ["At or above", "Below"],
      rules: [
        {
          label: "At or above",
          description:
            "At or above settles to $1 if the HYPE-USDC mark price is at least 30, and otherwise settles to $0.",
        },
        {
          label: "Below",
          description:
            "Below settles to $1 if the HYPE-USDC mark price is below 30, and otherwise settles to $0.",
        },
      ],
    });
  });

  it("standalone 人类规则原样发布，并保留协议 side label", () => {
    expect(
      projectOutcomeSettlementDetails({
        title: "June Fed rate change",
        description: "The market resolves to Change when the target range changes.",
        slots: [
          {
            name: "June Fed rate change",
            quoteToken: "USDH",
            recurringIndex: undefined,
            sides: [
              { binarySide: 0, side: "yes", token: 40, label: "Change" },
              { binarySide: 1, side: "no", token: 41, label: "No Change" },
            ],
          },
        ],
      }),
    ).toEqual({
      kind: "available",
      title: "June Fed rate change",
      summary: "The market resolves to Change when the target range changes.",
      rules: [],
      sideLabels: ["Change", "No Change"],
      conclusion: undefined,
    });
  });

  it.each([
    "",
    "class:futurePrice|underlying:BTC|threshold:1",
    "template:futureRule",
    "class:priceBucket|underlying:BTC|expiry:bad|priceThresholds:1,2",
    "class:priceBinary|underlying:BTC|expiry:20260826-0600|targetPrice:",
  ])("未知或事实不足的 description 不猜测且不泄漏内部模板：%s", (description) => {
    const details = projectOutcomeSettlementDetails({
      title: "Unknown market",
      description,
      slots: [
        {
          name: "Unknown",
          quoteToken: "USDC",
          sides: yesNoSides,
          recurringIndex: undefined,
        },
      ],
    });

    expect(details).toEqual({ kind: "unavailable", title: "Unknown market" });
    expect(JSON.stringify(details)).not.toContain("template:");
  });
});
