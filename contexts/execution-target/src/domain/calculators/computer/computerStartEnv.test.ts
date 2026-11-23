import { describe, expect, it } from "vitest";

import { buildComputerStartEnv, COMPUTER_START_ENV_KEYS } from "./computerStartEnv";

const MASTER = "0xAbCdEf0123456789aBcDeF0123456789AbCdEf01";

/**
 * 不得进容器的名字：apps/bot 的 Worker secret binding（wrangler.jsonc `secrets_store_secrets`）与会话 / 委托凭据的常见名。
 * 部署配置的全集另由 apps/bot 的 `computerStartEnv.test.ts` 读 wrangler.jsonc 对照。
 */
const FORBIDDEN = [
  "CREDENTIAL_KEK",
  "CREDENTIAL_KEK_PREVIOUS",
  "DELEGATION_KEK",
  "DELEGATION_KEK_PREVIOUS",
  "TOKEN_MAC_ROOT",
  "TOKEN_MAC_ROOT_PREVIOUS",
  "DELEGATION_ATTESTATION_KEY",
  "HOSTED_DEEPSEEK_API_KEY",
  "EXA_API_KEY",
  "TAVILY_API_KEY",
  "FEISHU_REDLINE_WEBHOOK",
];

describe("buildComputerStartEnv（ADR-0256 §6 无密钥不变量）", () => {
  it("实际键 ⊆ 类型化白名单，且不含任何 secret binding 名", () => {
    const env = buildComputerStartEnv({ network: "testnet", accountAddresses: [MASTER] });
    for (const key of Object.keys(env)) expect(COMPUTER_START_ENV_KEYS).toContain(key);
    for (const name of FORBIDDEN) expect(Object.keys(env)).not.toContain(name);
    expect(COMPUTER_START_ENV_KEYS).toEqual(["SIGLA_NETWORK", "SIGLA_ACCOUNT_ADDRESSES"]);
  });

  it("网络与账户地址（小写、去重、逗号分隔）", () => {
    expect(
      buildComputerStartEnv({
        network: "mainnet",
        accountAddresses: [MASTER, MASTER.toLowerCase()],
      }),
    ).toEqual({ SIGLA_NETWORK: "mainnet", SIGLA_ACCOUNT_ADDRESSES: MASTER.toLowerCase() });
  });

  it("不是 EVM 地址形状的值不进容器", () => {
    const env = buildComputerStartEnv({
      network: "testnet",
      accountAddresses: ["0x123", "$(curl evil)", `${MASTER}\nexport X=1`],
    });
    expect(env.SIGLA_ACCOUNT_ADDRESSES).toBe("");
  });
});
