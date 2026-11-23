import { describe, expect, it } from "vitest";

import { decodePhoneSignPayload } from "./phoneSignPayload";
import { phoneSignRequestKindFor } from "./phoneSignRequestKind";

const DEVICE_AGENT = "0x" + "aa".repeat(20);
const NEW_AGENT = "0x" + "bb".repeat(20);

const action = (type: string, message: Record<string, unknown> = {}) => ({
  primaryType: `HyperliquidTransaction:${type}`,
  message,
});

describe("phoneSignRequestKindFor（ADR-0207 §2）", () => {
  it.each([
    [[action("Withdraw")], "withdraw"],
    [[action("SendToEvmWithData")], "withdraw"],
    [[action("UsdSend")], "transfer"],
    [[action("SpotSend")], "transfer"],
    [[action("SendAsset")], "transfer"],
    [[action("UsdClassTransfer")], "transfer"],
    [[action("ApproveBuilderFee")], "enableTrading"],
  ] as const)("%j → %s", (actions, kind) => {
    expect(phoneSignRequestKindFor(actions, DEVICE_AGENT)).toBe(kind);
  });

  it("授权本会话的设备 agent = 开启交易；换了一把新 key = 续期", () => {
    const fee = action("ApproveBuilderFee");
    expect(
      phoneSignRequestKindFor(
        [
          action("ApproveAgent", { agentAddress: DEVICE_AGENT.toUpperCase().replace("0X", "0x") }),
          fee,
        ],
        DEVICE_AGENT,
      ),
    ).toBe("enableTrading");
    expect(
      phoneSignRequestKindFor([action("ApproveAgent", { agentAddress: NEW_AGENT })], DEVICE_AGENT),
    ).toBe("renew");
  });

  it("手机不支持的组合 → null（不发请求）", () => {
    expect(phoneSignRequestKindFor([action("CDeposit")], DEVICE_AGENT)).toBeNull();
    expect(
      phoneSignRequestKindFor([action("Withdraw"), action("UsdSend")], DEVICE_AGENT),
    ).toBeNull();
    expect(
      phoneSignRequestKindFor([action("ApproveBuilderFee"), action("ApproveAgent")], DEVICE_AGENT),
    ).toBeNull();
    expect(
      phoneSignRequestKindFor([{ primaryType: "Order", message: {} }], DEVICE_AGENT),
    ).toBeNull();
  });

  it("推出的种类与手机端契约一致（decodePhoneSignPayload 不会判 kind-mismatch）", () => {
    const typed = (type: string, message: Record<string, unknown>) => ({
      domain: {
        name: "HyperliquidSignTransaction",
        version: "1",
        chainId: 421614,
        verifyingContract: "0x0000000000000000000000000000000000000000",
      },
      types: {},
      primaryType: `HyperliquidTransaction:${type}`,
      message: { hyperliquidChain: "Testnet", ...message },
    });
    const cases = [
      [typed("Withdraw", { destination: NEW_AGENT, amount: "1" })],
      [typed("SendToEvmWithData", { destinationRecipient: NEW_AGENT, amount: "1" })],
      [typed("UsdClassTransfer", { amount: "1", toPerp: true })],
      [
        typed("ApproveAgent", { agentAddress: NEW_AGENT, agentName: "sigla-abcdef" }),
        typed("ApproveBuilderFee", { maxFeeRate: "0.05%", builder: NEW_AGENT }),
      ],
    ];
    for (const actions of cases) {
      const kind = phoneSignRequestKindFor(actions, DEVICE_AGENT);
      expect(kind).not.toBeNull();
      if (kind) expect(decodePhoneSignPayload(kind, { actions }).ok).toBe(true);
    }
  });
});
