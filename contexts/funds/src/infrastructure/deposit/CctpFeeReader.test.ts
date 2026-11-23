import { describe, expect, it, vi } from "vitest";

import { readCctpDepositFee } from "./CctpFeeReader";

describe("readCctpDepositFee", () => {
  it("从 fast-transfer 档组合 protocol fee 与 HyperCore forward fee", async () => {
    const getText = vi.fn(async () =>
      JSON.stringify([
        {
          finalityThreshold: 1000,
          minimumFee: "1",
          forwardFee: { low: "200000", med: "200000", high: "200000" },
        },
      ]),
    );

    // minimumFee 是 bps：1 bps × 100 USDC = 0.01 USDC，加 forwarding 0.2。
    const fee = await readCctpDepositFee("https://fees.example", getText, "100");
    expect(fee.toFixed()).toBe("0.21");
  });

  it("minimumFee 是小数 bps（Circle 实测 1.4）：不再解析失败，按金额折算 protocol fee", async () => {
    const wire =
      '[{"finalityThreshold":1000,"minimumFee":1.4,"forwardFee":{"low":75270,"med":85877,"high":96483}}]';
    const withAmount = await readCctpDepositFee("https://fees.example", async () => wire, "1000");
    // 1.4 bps × 1000 = 0.14；forwarding 0.096483。
    expect(withAmount.toFixed()).toBe("0.236483");
    const forwardOnly = await readCctpDepositFee("https://fees.example", async () => wire);
    expect(forwardOnly.toFixed()).toBe("0.096483");
  });

  it("JSON number 超过安全整数时仍按原始十进制精确解析", async () => {
    const fee = await readCctpDepositFee(
      "https://fees.example",
      async () =>
        '[{"finalityThreshold":1000,"minimumFee":0,"forwardFee":{"high":9007199254740993}}]',
    );

    expect(fee.toFixed()).toBe("9007199254.740993");
  });

  it("缺 fast-transfer 档或字段非法时 fail closed", async () => {
    await expect(readCctpDepositFee("https://fees.example", async () => "[]")).rejects.toThrow(
      /fee response/,
    );
    await expect(
      readCctpDepositFee(
        "https://fees.example",
        async () => '[{"finalityThreshold":1000,"minimumFee":"oops","forwardFee":{"high":200000}}]',
      ),
    ).rejects.toThrow(/fee response/);
  });
});
