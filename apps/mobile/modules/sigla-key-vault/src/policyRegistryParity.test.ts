// 对拍（SIGLA-1496）：原生策略表的合约地址 / chainId（`rust/src/policy/registry.rs`，原生放行的真源）
// = `NetworkConfig`（JS 发交易的真源）。两边漂移 ⇒ 白名单拒签合法入金（失败关闭）。
// 放 vitest 而不是 cargo test：`key-vault-rust.yml` 只盯 `rust/**`，改 `NetworkConfig.ts` 触发不了它；
// `ci.yml` 的 `test` job（affected：mobile 依赖 shared-kernel，两边改动都波及 mobile）跑这里。解析失败关闭：字段抽不到 / 改名 / 多出来都红，不静默跳过。
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { NetworkConfig, type Network } from "@sigla/shared-kernel";

const REGISTRY = readFileSync(
  resolve(import.meta.dirname, "../rust/src/policy/registry.rs"),
  "utf8",
);

/** `Contracts` 字段 → 同一地址在 `NetworkConfig` 上的 getter。 */
const GETTERS = {
  legacy_usdc: (config) => config.getLegacyUsdcAddress(),
  bridge2: (config) => config.getLegacyBridgeAddress(),
  circle_usdc: (config) => config.getCircleUsdcAddress(),
  cctp_extension: (config) => config.getCctpExtensionAddress(),
  cctp_forwarder: (config) => config.getCctpForwarderAddress(),
  hyperevm_usdc: (config) => config.getHyperEvmUsdcAddress(),
  core_deposit_wallet: (config) => config.getCoreDepositWalletAddress(),
  cctp_message_transmitter: (config) => config.getCctpMessageTransmitterAddress(),
} satisfies Record<string, (config: NetworkConfig) => string>;

const RUST_NETWORK: Record<Network, string> = { mainnet: "Mainnet", testnet: "Testnet" };
const RUST_CONST: Record<Network, string> = { mainnet: "MAINNET", testnet: "TESTNET" };

/** `const MAINNET: Contracts = Contracts { … };` 的字段表。块里每一行都必须是 `field: address!("0x…"),`。 */
function contractsOf(constName: string): Record<string, string> {
  const block = new RegExp(
    `^const ${constName}: Contracts = Contracts \\{\\n([\\s\\S]*?)^\\};`,
    "m",
  ).exec(REGISTRY);
  if (!block?.[1]) throw new Error(`registry.rs: const ${constName}: Contracts 块未找到`);
  const fields: Record<string, string> = {};
  for (const line of block[1].split("\n").filter((l) => l.trim() !== "")) {
    const field = /^\s+(\w+): address!\("(0x[0-9a-fA-F]{40})"\),$/.exec(line);
    if (!field?.[1] || !field[2])
      throw new Error(`registry.rs ${constName}: 认不出的行 ${JSON.stringify(line)}`);
    fields[field[1]] = field[2];
  }
  return fields;
}

/** `pub fn network_of_<name>(chain_id: u64)` 的 match 臂：网络 → chainId。每一臂必须是 `<数字> => Some(Network::X),`，网络不得重复。 */
function chainIdsOf(fnName: string): Record<string, number> {
  const body = new RegExp(
    `pub fn ${fnName}\\(chain_id: u64\\) -> Option<Network> \\{\\n    match chain_id \\{\\n([\\s\\S]*?)^    \\}\\n\\}`,
    "m",
  ).exec(REGISTRY);
  if (!body?.[1]) throw new Error(`registry.rs: fn ${fnName} 未找到`);
  const ids: Record<string, number> = {};
  for (const line of body[1].split("\n").filter((l) => l.trim() !== "")) {
    if (line.trim() === "_ => None,") continue;
    const arm = /^\s+(\d+) => Some\(Network::(\w+)\),$/.exec(line);
    if (!arm?.[1] || !arm[2])
      throw new Error(`registry.rs ${fnName}: 认不出的臂 ${JSON.stringify(line)}`);
    if (arm[2] in ids) throw new Error(`registry.rs ${fnName}: Network::${arm[2]} 出现多次`);
    ids[arm[2]] = Number(arm[1]);
  }
  return ids;
}

function configFor(network: Network): NetworkConfig {
  const config = new NetworkConfig(null);
  config.lockNetwork(network);
  return config;
}

describe.each(["mainnet", "testnet"] as const)("registry.rs ↔ NetworkConfig（%s）", (network) => {
  const config = configFor(network);

  it("Contracts 字段集恰好是被对拍的那几个（新增 / 改名字段要先在这里登记 getter）", () => {
    expect(Object.keys(contractsOf(RUST_CONST[network])).sort()).toEqual(
      Object.keys(GETTERS).sort(),
    );
  });

  it.each(Object.entries(GETTERS))("%s", (field, getter) => {
    const rust = contractsOf(RUST_CONST[network])[field];
    expect(rust, `registry.rs ${RUST_CONST[network]}.${field}`).toBeDefined();
    expect(getter(config).toLowerCase()).toBe(rust?.toLowerCase());
  });

  it("Arbitrum chainId（signatureChainId / EVM 交易档）", () => {
    expect(chainIdsOf("network_of_arbitrum")[RUST_NETWORK[network]]).toBe(config.getChainId());
  });

  it("HyperEVM chainId", () => {
    expect(chainIdsOf("network_of_hyperevm")[RUST_NETWORK[network]]).toBe(
      config.getHyperEvmChainId(),
    );
  });
});

it("chainId match 臂两网各一条，无多余", () => {
  for (const fnName of ["network_of_arbitrum", "network_of_hyperevm"]) {
    expect(Object.keys(chainIdsOf(fnName)).sort(), fnName).toEqual(["Mainnet", "Testnet"]);
  }
});
