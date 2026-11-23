import { describe, expect, it } from "vitest";

import { decodePhoneSignPayload } from "./phoneSignPayload";

const DOMAIN = {
  name: "HyperliquidSignTransaction",
  version: "1",
  chainId: 421614,
  verifyingContract: "0x0000000000000000000000000000000000000000",
};

function action(primary: string, message: Record<string, unknown>) {
  return {
    domain: DOMAIN,
    types: {
      [`HyperliquidTransaction:${primary}`]: [{ name: "hyperliquidChain", type: "string" }],
    },
    primaryType: `HyperliquidTransaction:${primary}`,
    message: { hyperliquidChain: "Testnet", ...message },
  };
}

const AGENT = action("ApproveAgent", {
  agentAddress: "0x3c9100000000000000000000000000000000b07e",
  agentName: "sigla-k7q2mx valid_until 1795000000000",
  nonce: 1,
});
const FEE = action("ApproveBuilderFee", {
  maxFeeRate: "0.05%",
  builder: "0x1111111111111111111111111111111111111111",
  nonce: 2,
});
const WITHDRAW = action("Withdraw", {
  destination: "0x7a3f1d8e4b2c90a5f6e1d3c7b8a9042e5f19c2e0",
  amount: "500",
  time: 3,
});

describe("decodePhoneSignPayload", () => {
  it("开启交易 = 设备 agent 授权 + builder fee，逐项交给确认面", () => {
    const decoded = decodePhoneSignPayload("enableTrading", { actions: [AGENT, FEE] });
    expect(decoded).toEqual({
      ok: true,
      actions: [AGENT, FEE],
      summary: [
        {
          type: "approveAgent",
          agentAddress: "0x3c9100000000000000000000000000000000b07e",
          agentName: "sigla-k7q2mx",
          validUntil: 1795000000000,
        },
        {
          type: "approveBuilderFee",
          maxFeeRate: "0.05%",
          builder: "0x1111111111111111111111111111111111111111",
        },
      ],
    });
  });

  it("提现：一条 Withdraw", () => {
    const decoded = decodePhoneSignPayload("withdraw", { actions: [WITHDRAW] });
    expect(decoded.ok && decoded.summary).toEqual([
      {
        type: "withdraw",
        destination: "0x7a3f1d8e4b2c90a5f6e1d3c7b8a9042e5f19c2e0",
        amount: "500",
      },
    ]);
  });

  it("CCTP 提现（sendToEvmWithData）同属提现，收款地址取 destinationRecipient", () => {
    const cctp = action("SendToEvmWithData", {
      token: "USDC",
      amount: "2",
      sourceDex: "spot",
      destinationRecipient: "0x7a3f1d8e4b2c90a5f6e1d3c7b8a9042e5f19c2e0",
      addressEncoding: "hex",
      destinationChainId: 3,
      gasLimit: 200000,
      data: "0x",
      nonce: 4,
    });
    const decoded = decodePhoneSignPayload("withdraw", { actions: [cctp] });
    expect(decoded.ok && decoded.summary).toEqual([
      { type: "withdraw", destination: "0x7a3f1d8e4b2c90a5f6e1d3c7b8a9042e5f19c2e0", amount: "2" },
    ]);
  });

  it("种类和内容对不上（推送写提现、payload 却是授权 agent）整单拒，不让标题骗人", () => {
    expect(decodePhoneSignPayload("withdraw", { actions: [AGENT] })).toEqual({
      ok: false,
      reason: "kind-mismatch",
    });
    expect(decodePhoneSignPayload("enableTrading", { actions: [FEE, AGENT] })).toEqual({
      ok: false,
      reason: "kind-mismatch",
    });
  });

  it("形状不对 / 非 HL user-signed 域 / 混网络 = malformed", () => {
    for (const payload of [
      null,
      { actions: [] },
      { actions: [AGENT, FEE, FEE, FEE] },
      { actions: [{ ...WITHDRAW, domain: { ...DOMAIN, name: "Exchange" } }] },
      { actions: [AGENT, { ...FEE, domain: { ...DOMAIN, chainId: 42161 } }] },
      { actions: [{ ...WITHDRAW, message: "x" }] },
    ])
      expect(decodePhoneSignPayload("withdraw", payload)).toEqual({
        ok: false,
        reason: "malformed",
      });
  });

  it("撤销设备：1–3 条同名短效 approveAgent 一批签（Web「登出其他电脑」），名字必须互异", () => {
    const revoke = (name: string, nonce: number) =>
      action("ApproveAgent", {
        agentAddress: "0x5555555555555555555555555555555555555555",
        agentName: `${name} valid_until 1795000000000`,
        nonce,
      });
    const two = decodePhoneSignPayload("revokeDevice", {
      actions: [revoke("sigla-aaaaaa", 1), revoke("sigla-bbbbbb", 2)],
    });
    expect(
      two.ok && two.summary.map((item) => item.type === "approveAgent" && item.agentName),
    ).toEqual(["sigla-aaaaaa", "sigla-bbbbbb"]);
    expect(
      decodePhoneSignPayload("revokeDevice", {
        actions: [revoke("sigla-aaaaaa", 1), revoke("sigla-aaaaaa", 2)],
      }),
    ).toEqual({ ok: false, reason: "kind-mismatch" });
    expect(
      decodePhoneSignPayload("revokeDevice", { actions: [revoke("sigla-aaaaaa", 1), FEE] }),
    ).toEqual({
      ok: false,
      reason: "kind-mismatch",
    });
  });
});

describe("decodePhoneSignPayload · revokeAgent（SIGLA-1394）", () => {
  const ZERO = "0x0000000000000000000000000000000000000000";
  const revoke = (agentAddress: string, name = "my-script") =>
    action("ApproveAgent", {
      agentAddress,
      agentName: `${name} valid_until 1795000000000`,
      nonce: 1,
    });

  it("恰一条指向零地址的同名 approveAgent", () => {
    const decoded = decodePhoneSignPayload("revokeAgent", { actions: [revoke(ZERO)] });
    expect(decoded.ok && decoded.summary).toEqual([
      {
        type: "approveAgent",
        agentAddress: ZERO,
        agentName: "my-script",
        validUntil: 1795000000000,
      },
    ]);
  });

  it("指向非零地址 = 授权一把新 agent，不是撤销 ⇒ 拒", () => {
    expect(
      decodePhoneSignPayload("revokeAgent", {
        actions: [revoke("0x5555555555555555555555555555555555555555")],
      }),
    ).toEqual({ ok: false, reason: "kind-mismatch" });
  });

  it("一次只撤一把（HL 同账户一个 removal 在途）", () => {
    expect(
      decodePhoneSignPayload("revokeAgent", {
        actions: [
          revoke(ZERO, "a"),
          { ...revoke(ZERO, "b"), message: { ...revoke(ZERO, "b").message, nonce: 2 } },
        ],
      }),
    ).toEqual({ ok: false, reason: "kind-mismatch" });
    expect(decodePhoneSignPayload("revokeAgent", { actions: [FEE] })).toEqual({
      ok: false,
      reason: "kind-mismatch",
    });
  });
});

describe("decodePhoneSignPayload · botDelegation（SIGLA-1830）", () => {
  const authorization = {
    request: {
      venue: "hl",
      network: "testnet",
      master: "0x7a3f1d8e4b2c90a5f6e1d3c7b8a9042e5f19c2e0",
      agentAddress: "0x3c9100000000000000000000000000000000b07e",
      kind: "rotate",
      agentName: "sigla-bot valid_until 1795000000000",
      validUntil: 1795000000000,
      issuedAt: 1794990000000,
      expiresAt: 1794990600000,
      requestId: "req-1",
    },
    attestation: "0x" + "ab".repeat(65),
    attester: "0x1111111111111111111111111111111111111111",
  };

  it("attested 授权原文 ⇒ 一条预览行，actions 恒空（不经 signTypedData）", () => {
    expect(decodePhoneSignPayload("botDelegation", { authorization })).toEqual({
      ok: true,
      actions: [],
      summary: [
        {
          type: "botDelegation",
          grant: "rotate",
          master: authorization.request.master,
          agentAddress: authorization.request.agentAddress,
          agentName: "sigla-bot",
          validUntil: 1795000000000,
        },
      ],
    });
  });

  it("缺 attestation / 未知 grant / typed data 批冒充 ⇒ malformed", () => {
    const { attestation: _drop, ...bare } = authorization;
    expect(decodePhoneSignPayload("botDelegation", { authorization: bare }).ok).toBe(false);
    expect(
      decodePhoneSignPayload("botDelegation", {
        authorization: { ...authorization, request: { ...authorization.request, kind: "grant" } },
      }).ok,
    ).toBe(false);
    expect(decodePhoneSignPayload("botDelegation", { actions: [AGENT] })).toEqual({
      ok: false,
      reason: "malformed",
    });
  });
});
