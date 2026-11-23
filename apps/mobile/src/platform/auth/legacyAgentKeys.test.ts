import * as SecureStore from "expo-secure-store";
import { expect, it, vi } from "vitest";

import { purgeLegacyAgentKeys } from "./legacyAgentKeys";

// expo-secure-store 是原生模块（含 RN/Flow 源），vitest 解析不了 → mock 其模块面。
vi.mock("expo-secure-store", () => ({ deleteItemAsync: vi.fn(() => Promise.resolve()) }));

it("删每个 master 在两个网络下的旧键与更早的无网络键（地址小写归一）", async () => {
  await purgeLegacyAgentKeys([
    "0xAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
  ]);

  expect(vi.mocked(SecureStore.deleteItemAsync).mock.calls.map(([key]) => key)).toEqual([
    "sigla.agentKey.mainnet.0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "sigla.agentKey.testnet.0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "sigla.agentKey.0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "sigla.agentKey.mainnet.0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    "sigla.agentKey.testnet.0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    "sigla.agentKey.0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
  ]);
});
