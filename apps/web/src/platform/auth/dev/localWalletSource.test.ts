/**
 * DEV agent 私钥派生测试。createLocalWalletSource（私钥→SessionWallet）已提升到 @sigla/account，
 * 其测试随之在 contexts/account/src/infrastructure/localWalletSource.test.ts；此处只留 DEV 专属派生。
 */
import { describe, expect, it } from "vitest";

import {
  createDevAgentSource,
  createLocalWalletSource,
  deriveDevAgentPrivateKey,
} from "./localWalletSource";

// Anvil account #0（公开测试私钥，无资产）。
const PK = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" as const;

describe("deriveDevAgentPrivateKey", () => {
  it("确定性派生：同 master 恒同 agent、与 master 不同", () => {
    const a = deriveDevAgentPrivateKey(PK);
    const b = deriveDevAgentPrivateKey(PK);
    expect(a).toBe(b);
    expect(a).not.toBe(PK);
    expect(a).toMatch(/^0x[0-9a-f]{64}$/);
  });
});

describe("createDevAgentSource", () => {
  it("总是选中声明的确定性 agent，供给结果也是同一地址", async () => {
    const agent = createLocalWalletSource(deriveDevAgentPrivateKey(PK));
    const source = createDevAgentSource(agent);

    expect(
      source.selectAgent({
        masterAddress: createLocalWalletSource(PK).address,
        extraAgents: [],
        now: 0,
      }),
    ).toBe(agent);
    await expect(source.provisionAgent()).resolves.toEqual({ address: agent.address });
  });

  it("失效后先摘除；DEV 再授权时恢复同一确定性身份", async () => {
    const master = createLocalWalletSource(PK);
    const agent = createLocalWalletSource(deriveDevAgentPrivateKey(PK));
    const source = createDevAgentSource(agent);
    const context = { masterAddress: master.address, wallets: [], extraAgents: [], now: 0 };

    await source.invalidateAgent?.({ masterAddress: master.address, agentAddress: agent.address });
    expect(source.selectAgent(context)).toBeNull();

    await source.provisionAgent();
    expect(source.selectAgent(context)).toBe(agent);
  });
});
