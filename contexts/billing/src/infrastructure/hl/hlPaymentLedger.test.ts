import { describe, expect, it } from "vitest";

import { decodeIncomingUsdc } from "./hlPaymentLedger";

// 行形状取自 testnet 实测（docs/spikes/crypto-prepay-usdsend/raw/testnet-run.json）。
const PAY_TO = "0x1dc10864cb33b0b699a4a5be772bcd8ab235c81b";
const PAYER = "0x358499bd8904d16d5a8fad600302f54ef32fe831";
const HASH = "0x22ea856b4e013efb2464042e5023d6010a009d50e9045dcdc6b330be0d0518e5";
const TIME = 1794862272618;

function row(delta: Record<string, unknown>) {
  return { time: TIME, hash: HASH, delta };
}

describe("decodeIncomingUsdc：只认转进收款地址的 USDC，实收 = 金额 − 转账费", () => {
  it("usdSend（internalTransfer）：扣掉新地址首笔的 1 USDC 激活费", () => {
    expect(
      decodeIncomingUsdc(
        row({
          type: "internalTransfer",
          usdc: "30.000001",
          user: PAYER,
          destination: PAY_TO,
          fee: "1.0",
        }),
        PAY_TO,
      ),
    ).toEqual([
      { hash: HASH, paidAt: new Date(TIME).toISOString(), from: PAYER, amount: "29.000001" },
    ]);
  });

  it("sendAsset（send）：USDC 落到默认 perp 或 spot 都算", () => {
    for (const destinationDex of ["", "spot"]) {
      expect(
        decodeIncomingUsdc(
          row({
            type: "send",
            user: PAYER,
            destination: PAY_TO,
            sourceDex: destinationDex,
            destinationDex,
            token: "USDC",
            amount: "29",
            usdcValue: "29",
            fee: "0.0",
          }),
          PAY_TO,
        ),
      ).toMatchObject([{ amount: "29", from: PAYER }]);
    }
  });

  it("send 的费以 USDC 收才扣；以别的代币收不扣", () => {
    const send = (feeToken: string) =>
      row({
        type: "send",
        user: PAYER,
        destination: PAY_TO,
        destinationDex: "spot",
        token: "USDC",
        amount: "2.0",
        fee: "1.0",
        feeToken,
      });
    expect(decodeIncomingUsdc(send("USDC"), PAY_TO)).toMatchObject([{ amount: "1" }]);
    expect(decodeIncomingUsdc(send("HYPE"), PAY_TO)).toMatchObject([{ amount: "2" }]);
  });

  it("转出、自转、非 USDC、别的 perp dex、其他类型、怪行一律丢掉", () => {
    const rows = [
      row({ type: "internalTransfer", usdc: "5", user: PAY_TO, destination: PAYER, fee: "0" }),
      row({ type: "internalTransfer", usdc: "5", user: PAY_TO, destination: PAY_TO, fee: "0" }),
      row({
        type: "send",
        user: PAYER,
        destination: PAY_TO,
        destinationDex: "",
        token: "PURR",
        amount: "5",
        fee: "0",
      }),
      row({
        type: "send",
        user: PAYER,
        destination: PAY_TO,
        destinationDex: "xyz",
        token: "USDC",
        amount: "5",
        fee: "0",
      }),
      row({ type: "deposit", usdc: "5" }),
      row({ type: "internalTransfer", usdc: "1", user: PAYER, destination: PAY_TO, fee: "1.0" }),
      row({ type: "internalTransfer", usdc: "abc", user: PAYER, destination: PAY_TO, fee: "0" }),
      {
        time: TIME,
        hash: "0x00",
        delta: { type: "internalTransfer", usdc: "5", user: PAYER, destination: PAY_TO },
      },
      null,
    ];
    expect(rows.flatMap((item) => decodeIncomingUsdc(item, PAY_TO))).toEqual([]);
  });
});
