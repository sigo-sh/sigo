import { describe, expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import { CoreTokenSendHistory, type CoreTokenSendLedgerUpdate } from "./CoreTokenSendHistory";

const SENDER = "0x1111111111111111111111111111111111111111" as Address;
const OTHER = "0x2222111111111111111111111111111111111111" as Address;
const THIRD = "0x3333111111111111111111111111111111111111" as Address;
const FOURTH = "0x4444111111111111111111111111111111111111" as Address;
const FIFTH = "0x5555111111111111111111111111111111111111" as Address;
const SIXTH = "0x6666111111111111111111111111111111111111" as Address;
const PROTOCOL = "0x7777111111111111111111111111111111111111" as Address;
const HYPE_SYSTEM = "0x2222222222222222222222222222222222222222" as Address;
const TOKEN_SYSTEM = "0x20000000000000000000000000000000000000c8" as Address;

function uppercaseHex(address: Address): Address {
  return `0x${address.slice(2).toUpperCase()}` as Address;
}

function send(
  time: number,
  destination: Address,
  overrides: Partial<Extract<CoreTokenSendLedgerUpdate["delta"], { type: "send" }>> = {},
): CoreTokenSendLedgerUpdate {
  return {
    time,
    hash: `0x${String(time)}`,
    delta: {
      type: "send",
      user: SENDER,
      destination,
      token: "PURR:0xtoken",
      amount: "1.25",
      nonce: time,
      ...overrides,
    },
  };
}

describe("CoreTokenSendHistory", () => {
  it("按时间倒序、地址大小写去重并只保留最近 5 个出站用户目的地", () => {
    const history = new CoreTokenSendHistory([
      send(100, SIXTH),
      send(600, OTHER),
      send(500, THIRD),
      send(400, FOURTH),
      send(300, FIFTH),
      send(200, SIXTH),
      send(700, uppercaseHex(OTHER)),
      send(800, SENDER, { user: OTHER }),
      { time: 900, hash: "0xspot", delta: { type: "spotTransfer" } },
    ]);

    expect(history.recentDestinations({ sender: SENDER })).toEqual([
      { address: uppercaseHex(OTHER), amount: "1.25", token: "PURR:0xtoken", time: 700 },
      { address: THIRD, amount: "1.25", token: "PURR:0xtoken", time: 500 },
      { address: FOURTH, amount: "1.25", token: "PURR:0xtoken", time: 400 },
      { address: FIFTH, amount: "1.25", token: "PURR:0xtoken", time: 300 },
      { address: SIXTH, amount: "1.25", token: "PURR:0xtoken", time: 200 },
    ]);
  });

  it("剔除 self、HyperEVM system address 与跨链 protocol 地址/nonce", () => {
    const history = new CoreTokenSendHistory([
      send(700, SENDER),
      send(600, HYPE_SYSTEM),
      send(500, TOKEN_SYSTEM),
      send(400, PROTOCOL),
      send(300, THIRD, { nonce: 987 }),
      send(200, OTHER),
    ]);

    expect(
      history.recentDestinations({
        sender: SENDER,
        excludedAddresses: [PROTOCOL],
        excludedNonces: ["987"],
      }),
    ).toEqual([{ address: OTHER, amount: "1.25", token: "PURR:0xtoken", time: 200 }]);
  });
});
