import { describe, expect, it } from "vitest";

import { NetworkConfig, type StorageLike } from "./NetworkConfig";

/** 内存版 StorageLike（结构兼容 window.localStorage 的最小子集）。 */
function makeStorage(initial?: Record<string, string>): StorageLike {
  const map = new Map(Object.entries(initial ?? {}));
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
  };
}

const STORAGE_KEY = "sigla.network";

describe("NetworkConfig.seedDefaultNetwork", () => {
  it("空 storage（新 origin）→ 用构建期默认网络播种（回归：此前 env 未接线，硬回退 mainnet）", () => {
    const storage = makeStorage();
    const cfg = new NetworkConfig(storage);
    // 未播种时回退硬编码默认 mainnet —— 正是换端口后 /info 打到 mainnet 的根因。
    expect(cfg.getCurrentNetwork()).toBe("mainnet");
    cfg.seedDefaultNetwork("testnet");
    expect(cfg.getCurrentNetwork()).toBe("testnet");
  });

  it("播种不写持久化（保留「默认值」语义，仍可被后续 env 改变）", () => {
    const storage = makeStorage();
    const cfg = new NetworkConfig(storage);
    cfg.seedDefaultNetwork("testnet");
    expect(storage.getItem(STORAGE_KEY)).toBeNull();
  });

  it("用户已显式选择（localStorage 有值）→ 播种是 no-op，不覆盖用户选择", () => {
    const storage = makeStorage({ [STORAGE_KEY]: "mainnet" });
    const cfg = new NetworkConfig(storage);
    cfg.seedDefaultNetwork("testnet");
    expect(cfg.getCurrentNetwork()).toBe("mainnet");
  });

  it("switchNetwork 写持久化后，再播种被忽略", () => {
    const storage = makeStorage();
    const cfg = new NetworkConfig(storage);
    cfg.switchNetwork("testnet");
    expect(storage.getItem(STORAGE_KEY)).toBe("testnet");
    cfg.seedDefaultNetwork("mainnet");
    expect(cfg.getCurrentNetwork()).toBe("testnet");
  });
});

describe("NetworkConfig.lockNetwork（SIGLA-1398 包 E：部署产物锁构建期网络）", () => {
  it("🔴 storage 残留 sigla.network=mainnet，testnet 构建锁定后仍是 testnet，且残留值被清掉", () => {
    const map = new Map([[STORAGE_KEY, "mainnet"]]);
    const storage: StorageLike = {
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => void map.set(k, v),
      removeItem: (k) => void map.delete(k),
    };
    const cfg = new NetworkConfig(storage);
    expect(cfg.getCurrentNetwork()).toBe("mainnet");
    cfg.lockNetwork("testnet");
    expect(cfg.getCurrentNetwork()).toBe("testnet");
    expect(map.has(STORAGE_KEY)).toBe(false);
  });

  it("锁定后 switchNetwork / seedDefaultNetwork 都不改网络、不写持久化", () => {
    const storage = makeStorage();
    const cfg = new NetworkConfig(storage);
    cfg.lockNetwork("testnet");
    cfg.switchNetwork("mainnet");
    cfg.seedDefaultNetwork("mainnet");
    expect(cfg.getCurrentNetwork()).toBe("testnet");
    expect(storage.getItem(STORAGE_KEY)).toBeNull();
  });

  it("未锁定（DEV）行为不变：switchNetwork 仍可切并持久化", () => {
    const storage = makeStorage();
    const cfg = new NetworkConfig(storage);
    cfg.switchNetwork("testnet");
    expect(cfg.getCurrentNetwork()).toBe("testnet");
    expect(storage.getItem(STORAGE_KEY)).toBe("testnet");
  });
});

describe("NetworkConfig.getExplorerTxUrl", () => {
  it("按当前网络拼 HL explorer tx 页 URL", () => {
    const cfg = new NetworkConfig(makeStorage());
    const hash = "0xabc";
    expect(cfg.getExplorerTxUrl(hash)).toBe("https://app.hyperliquid.xyz/explorer/tx/0xabc");
    cfg.switchNetwork("testnet");
    expect(cfg.getExplorerTxUrl(hash)).toBe(
      "https://app.hyperliquid-testnet.xyz/explorer/tx/0xabc",
    );
  });
});

describe("NetworkConfig.getExplorerAddressUrl", () => {
  it("按当前网络拼 HL explorer address 页完整 URL", () => {
    const cfg = new NetworkConfig(makeStorage());
    const address = "0x18480bc9d5a09ce58c651d7a71be177abf8f5a8d";
    expect(cfg.getExplorerAddressUrl(address)).toBe(
      "https://app.hyperliquid.xyz/explorer/address/0x18480bc9d5a09ce58c651d7a71be177abf8f5a8d",
    );
    cfg.switchNetwork("testnet");
    expect(cfg.getExplorerAddressUrl(address)).toBe(
      "https://app.hyperliquid-testnet.xyz/explorer/address/0x18480bc9d5a09ce58c651d7a71be177abf8f5a8d",
    );
  });
});

describe("NetworkConfig.getExplorerTokenUrl", () => {
  it("按当前网络拼 HL explorer token 页 URL", () => {
    const cfg = new NetworkConfig(makeStorage());
    const tokenId = "0xc4bf3f870c0e9465323c0b6ed28096c2";
    expect(cfg.getExplorerTokenUrl(tokenId)).toBe(
      "https://app.hyperliquid.xyz/explorer/token/0xc4bf3f870c0e9465323c0b6ed28096c2",
    );
    cfg.switchNetwork("testnet");
    expect(cfg.getExplorerTokenUrl(tokenId)).toBe(
      "https://app.hyperliquid-testnet.xyz/explorer/token/0xc4bf3f870c0e9465323c0b6ed28096c2",
    );
  });
});

describe("NetworkConfig funding route contracts", () => {
  it("testnet 区分 Circle 原生 USDC/CCTP 与 legacy USDC2/bridge", () => {
    const cfg = new NetworkConfig(makeStorage());
    cfg.switchNetwork("testnet");

    expect(cfg.getCircleUsdcAddress()).toBe("0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d");
    expect(cfg.getCctpExtensionAddress()).toBe("0x8E4e3d0E95C1bEC4F3eC7F69aa48473E0Ab6eB8D");
    expect(cfg.getCctpForwarderAddress()).toBe("0x02e39ECb8368b41bF68FF99ff351aC9864e5E2a2");
    expect(cfg.getCctpMessageTransmitterAddress()).toBe(
      "0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275",
    );
    expect(cfg.getCoreDepositWalletAddress()).toBe("0x0B80659a4076E9E93C7DbE0f10675A16a3e5C206");
    expect(cfg.getHyperEvmRpcUrl()).toBe("https://rpc.hyperliquid-testnet.xyz/evm");
    expect(cfg.getLegacyUsdcAddress()).toBe("0x1baAbB04529D43a73232B713C0FE471f7c7334d5");
    expect(cfg.getLegacyBridgeAddress()).toBe("0x08cfc1B6b2dCF36A1480b99353A354AA8AC56f89");
  });

  it("CCTP 活路径两网均开启（四路 testnet QA 已验收）", () => {
    const cfg = new NetworkConfig(makeStorage());
    expect(cfg.isCctpFundingEnabled()).toBe(true);
    cfg.switchNetwork("testnet");
    expect(cfg.isCctpFundingEnabled()).toBe(true);
  });

  it("第三方资金 vendor 授权：Unit 与 USDT swap 均由 owner 打开（ADR-0145）", () => {
    const cfg = new NetworkConfig(makeStorage());
    expect(cfg.getFundingVendorAuthorization()).toEqual({ unit: true, usdtSwap: true });
    cfg.switchNetwork("testnet");
    expect(cfg.getFundingVendorAuthorization()).toEqual({ unit: true, usdtSwap: true });
  });

  it("USDT 兑换充值只在 mainnet 存在，放量前白名单为空即对任何人不发布（SIGLA-879）", () => {
    const cfg = new NetworkConfig(makeStorage());
    expect(cfg.isUsdtSwapEnabled()).toBe(true);
    expect(cfg.getUsdtSwapAllowlist()).toEqual([]);
    cfg.switchNetwork("testnet");
    expect(cfg.isUsdtSwapEnabled()).toBe(false);
  });

  it("Unit 提现签名活路径在留证完成前于 mainnet fail closed（SIGLA-876 AC5）", () => {
    const cfg = new NetworkConfig(makeStorage());
    expect(cfg.isUnitWithdrawEnabled()).toBe(false);
    cfg.switchNetwork("testnet");
    expect(cfg.isUnitWithdrawEnabled()).toBe(true);
  });

  it("手动借款闸：mainnet 关、testnet 开（ADR-0165 §5，SIGLA-1000）", () => {
    const cfg = new NetworkConfig(makeStorage());
    expect(cfg.isManualBorrowEnabled()).toBe(false);
    cfg.switchNetwork("testnet");
    expect(cfg.isManualBorrowEnabled()).toBe(true);
  });

  it("首发资产范围：mainnet 只放 USDT（仍受白名单）+ ETH，testnet 全开（SIGLA-961）", () => {
    const cfg = new NetworkConfig(makeStorage());
    expect(cfg.getFundingLaunchAssets()).toEqual(["USDT", "ETH"]);
    cfg.switchNetwork("testnet");
    expect(cfg.getFundingLaunchAssets()).toBeNull();
  });
});

describe("NetworkConfig HyperEVM", () => {
  it("将 HyperEVM chain 与 EIP-712 signature chain 分轴发布", () => {
    const cfg = new NetworkConfig(makeStorage());
    expect(cfg.getChainId()).toBe(42_161);
    expect(cfg.getHyperEvmChainId()).toBe(999);
    expect(cfg.getHyperEvmRpcUrl()).toBe("https://rpc.hyperliquid.xyz/evm");
    expect(cfg.getHyperEvmUsdcAddress()).toBe("0xb88339CB7199b77E23DB6E890353E22632Ba630f");

    cfg.switchNetwork("testnet");
    expect(cfg.getChainId()).toBe(421_614);
    expect(cfg.getHyperEvmChainId()).toBe(998);
    expect(cfg.getHyperEvmRpcUrl()).toBe("https://rpc.hyperliquid-testnet.xyz/evm");
    expect(cfg.getHyperEvmUsdcAddress()).toBe("0x2B3370eE501B4a559b57D449569354196457D8Ab");
  });

  it("Core ↔ HyperEVM 双向桥两网均开启（testnet QA 已验收）", () => {
    const cfg = new NetworkConfig(makeStorage());
    expect(cfg.isCoreEvmTransferEnabled()).toBe(true);
    cfg.switchNetwork("testnet");
    expect(cfg.isCoreEvmTransferEnabled()).toBe(true);
  });

  it("Stablecoin Swap 候选白名单按网络切换（SIGLA-1010 D1：官方写死的 token index）", () => {
    const cfg = new NetworkConfig(makeStorage());
    expect(cfg.getStablecoinSwapTokenIndices()).toEqual([0, 268, 360]);
    cfg.switchNetwork("testnet");
    expect(cfg.getStablecoinSwapTokenIndices()).toEqual([0, 1204, 1328]);
  });
});
