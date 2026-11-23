import { describe, expect, it } from "vitest";

import { asAddress } from "@sigla/shared-kernel";

import {
  classifyAuthorizationReject,
  notSentTradingWriteReceipt,
  rejectedTradingWriteReceipt,
  writeReceiptDisposition,
} from "./tradingWriteReceipt";

const signedBy = asAddress("0x2222222222222222222222222222222222222222");
const other = "0x3333333333333333333333333333333333333333";

describe("classifyAuthorizationReject（授权类拒单识别，ADR-0187 决策 4）", () => {
  it.each([
    // builder fee 被页外撤销（SIGLA-1395 testnet 实证原文）——与是否知道签名 agent 无关。
    ["Builder fee has not been approved.", signedBy, { kind: "refreshAuthorization" }],
    ["Builder fee has not been approved.", null, { kind: "refreshAuthorization" }],
    // SDK bulk 前缀 / HL asset 尾巴不影响识别。
    ["order 0: Builder fee has not been approved. asset=4", null, { kind: "refreshAuthorization" }],
    // 缺失钱包与本次签名 agent 同址 ⇒ 本 agent 失效。
    [
      `User or API Wallet ${signedBy} does not exist.`,
      signedBy,
      { kind: "invalidateAgent", agentAddress: signedBy },
    ],
    // 大小写不同的同一地址也算同址。
    [
      `User or API Wallet ${signedBy.toUpperCase().replace("0X", "0x")} does not exist.`,
      signedBy,
      { kind: "invalidateAgent", agentAddress: signedBy },
    ],
    // HL 明确说 agent invalid ⇒ 本次签名 agent 失效。
    ["Agent is invalid or expired", signedBy, { kind: "invalidateAgent", agentAddress: signedBy }],
  ] as const)("%s（signedBy=%s）→ %o", (raw, agent, expected) => {
    expect(classifyAuthorizationReject(raw, agent)).toEqual(expected);
  });

  it.each([
    // 缺失钱包是别的地址（如主账户未激活）⇒ 不是本 agent 的事。
    [`User or API Wallet ${other} does not exist.`, signedBy],
    // 不知道是谁签的 ⇒ 不产出 agent 失效判定（宁可不自愈，也不误删别人的 key）。
    [`User or API Wallet ${signedBy} does not exist.`, null],
    ["Agent is invalid or expired", null],
    // 普通拒单。
    ["Order must have minimum value of $10.", signedBy],
    ["Insufficient margin to place order.", signedBy],
    ["", signedBy],
  ] as const)("%s（signedBy=%s）→ 无 effect", (raw, agent) => {
    expect(classifyAuthorizationReject(raw, agent)).toBeUndefined();
  });
});

describe("writeReceiptDisposition（写回执处置，ADR-0204 决策 1）", () => {
  it.each([
    ["accepted", "close"],
    ["notSent", "retry"],
    ["rejected", "retry"],
    ["unknown", "verify"],
  ] as const)("%s → %s", (status, expected) => {
    expect(writeReceiptDisposition(status)).toBe(expected);
  });
});

describe("rejectedTradingWriteReceipt / notSentTradingWriteReceipt", () => {
  const signer = asAddress("0x2222222222222222222222222222222222222222");
  const codes = {
    rejected: "x.rejected",
    builderUnapproved: "x.builderUnapproved",
    agentInvalid: "x.agentInvalid",
  } as const;

  it("普通拒单 ⇒ codes.rejected，原文进 params.error，无 effect", () => {
    expect(
      rejectedTradingWriteReceipt("Insufficient margin", signer, { coin: "BTC" }, codes),
    ).toEqual({
      status: "rejected",
      finality: "failed",
      tone: "error",
      code: "x.rejected",
      params: { coin: "BTC", error: "Insufficient margin" },
    });
  });

  it("builder fee 未授权 ⇒ codes.builderUnapproved + refreshAuthorization", () => {
    expect(
      rejectedTradingWriteReceipt("Builder fee has not been approved.", signer, {}, codes),
    ).toMatchObject({ code: "x.builderUnapproved", effect: { kind: "refreshAuthorization" } });
  });

  it("本次签名者不存在 ⇒ codes.agentInvalid + invalidateAgent", () => {
    expect(
      rejectedTradingWriteReceipt(
        `User or API Wallet ${signer} does not exist.`,
        signer,
        {},
        codes,
      ),
    ).toMatchObject({
      code: "x.agentInvalid",
      effect: { kind: "invalidateAgent", agentAddress: signer },
    });
  });

  it("notSent：failed / error，code 与 params 原样", () => {
    expect(notSentTradingWriteReceipt("x.offline", { a: "1" })).toEqual({
      status: "notSent",
      finality: "failed",
      tone: "error",
      code: "x.offline",
      params: { a: "1" },
    });
  });
});
