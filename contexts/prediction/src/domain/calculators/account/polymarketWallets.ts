/**
 * polymarketWallets — 一个 signer EOA → 它在 Polymarket 上的**全部 4 类确定性钱包地址**（纯推导）。
 *
 * 判官 = [trading/deposit-wallets](https://docs.polymarket.com/trading/deposit-wallets.md)（推导算法原文）
 * + `@polymarket/client@0.1.0-beta.16` 内部 `wallet.ts` 的实现（**两者一致**，见 findings §2.4）。
 *
 * 🔴 **为什么不引官方 SDK**：`@polymarket/client` 仍是 beta，且把 `deriveDepositWalletAddress` 等
 * **全部标 `@internal`**（无 API 稳定性承诺）；其公开路径 `createSecureClient` 会**强制签名 + 自动部署
 * 钱包**，与本期「连上钱包即看到账户、零签名」的目标正面冲突。充值全部所需 = 纯推导 + 链上只读，
 * 没有一样需要 SDK。见 ADR-0066 决策 2。
 *
 * ⚠️ **代价**：下面这组常量是从 SDK 的 **sourcemap** 里挖出来的，官方改动不会通知我们，而失败模式是
 * **我们算出错误地址 → 用户把钱打过去 → 静默丢钱**。故 `scripts/polymarket-constant-drift.mjs` 探针
 * 盯它们的漂移（决策 2 的配套缓解，别删）。
 *
 * ⚠️ **一个 EOA 有 4 个钱包，不是 1 个**——"your Polymarket wallet address" 有四个候选答案，且实测
 * 可以**多个同时已激活且各自有钱**（findings §3.2）。故本模块产出**集合**，「哪个是活跃账户」由
 * `domain/calculators/predictionAccounts.ts` 按官方规则裁决，不在此处。
 *
 * React-free（domain 层铁律）。viem 在此**只当纯密码学/编码原语用**（keccak256 / abi encode / CREATE2
 * 地址算法），不碰任何 I/O——链上读在 `infrastructure/chain/`。
 */
import {
  concatHex,
  encodeAbiParameters,
  encodePacked,
  getCreate2Address,
  keccak256,
  numberToHex,
  pad,
  type Hex,
} from "viem";

import type { Address } from "@sigla/shared-kernel";

/**
 * Polymarket production（Polygon 137）部署常量。
 *
 * 来源 = `@polymarket/client@0.1.0-beta.16` 的 `environments.ts`（production 档），经 sourcemap 提取
 * 并**逐个链上实测校验**（findings §2.4 / §3.1）。⚠️ 改动这里 = 改动「用户的钱去哪」，须同步探针。
 */
export const POLYMARKET_WALLET_CONFIG = {
  depositWalletFactory: "0x00000000000Fb5C9ADea0298D729A0CB3823Cc07",
  depositWalletBeacon: "0x7A18EDfe055488A3128f01F563e5B479D92ffc3a",
  depositWalletImplementation: "0x58CA52ebe0DadfdF531Cde7062e76746de4Db1eB",
  proxyFactory: "0xaB45c5A4B0c941a2F231C04C3f49182e1A254052",
  proxyImplementation: "0x44e999d5c2F66Ef0861317f9A4805AC2e90aEB4f",
  safeFactory: "0xaacFeEa03eb1561C4e67d661e40682Bd20E3541b",
  safeInitCodeHash: "0x2bce2127ff07fb632d16c8347c4ebf501f4841168bed00d9e6ef715ddb6fcecf",
} as const satisfies Record<string, Address>;

/**
 * ERC-1967 proxy initCode 的字节常量（UUPS 档）。
 *
 * 这些魔数是 Solady `LibClone` 系列 initCode 模板的切片，**原样照搬 SDK**——不试图「理解后重写」：
 * 它们的唯一正确性判据是「算出的地址与链上实际部署一致」，而那由黄金向量单测钉死（`.test.ts`）。
 */
const ERC1967_CONST1 = "0xcc3735a920a3ca505d382bbc545af43d6000803e6038573d6000fd5b3d6000f3";
const ERC1967_CONST2 = "0x5155f3363d3d373d3d363d7f360894a13ba1a3210667c828492db98dca3e2076";
const ERC1967_PREFIX = 0x61003d3d8160233d3973n;

/** 同上，BEACON proxy 档（现行 factory 只造这一种，见 `deriveBeaconDepositWallet`）。 */
const ERC1967_BEACON_CONST1 = "0xb3582b35133d50545afa5036515af43d6000803e604d573d6000fd5b3d6000f3";
const ERC1967_BEACON_CONST2 = "0x1b60e01b36527fa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6c";
const ERC1967_BEACON_CONST3 = "0x60195155f3363d3d373d3d363d602036600436635c60da";
const ERC1967_BEACON_PREFIX = 0x6100523d8160233d3973n;

/** `factory.BEACON()` 的 selector——探针据此判定现行 factory 走 BEACON 还是 UUPS 分支（见 08 票）。 */
export const DEPOSIT_WALLET_FACTORY_BEACON_SELECTOR = "0x49493a4d";

const byteLength = (hex: Hex): number => (hex.length - 2) / 2;

/**
 * `walletId = bytes32(owner)`；`args = abi.encode(factory, walletId)`——两种 deposit wallet 共用。
 * salt = `keccak256(args)`（**不是** keccak256(owner)——那是 proxy/safe 的算法，别混）。
 */
function depositWalletArgs(signer: Address): Hex {
  return encodeAbiParameters(
    [{ type: "address" }, { type: "bytes32" }],
    [POLYMARKET_WALLET_CONFIG.depositWalletFactory, pad(signer, { size: 32 })],
  );
}

function uupsInitCodeHash(args: Hex): Hex {
  const prefix = ERC1967_PREFIX + (BigInt(byteLength(args)) << 56n);
  return keccak256(
    concatHex([
      numberToHex(prefix, { size: 10 }),
      POLYMARKET_WALLET_CONFIG.depositWalletImplementation,
      "0x6009",
      ERC1967_CONST2,
      ERC1967_CONST1,
      args,
    ]),
  );
}

function beaconInitCodeHash(args: Hex): Hex {
  const prefix = ERC1967_BEACON_PREFIX + (BigInt(byteLength(args)) << 56n);
  return keccak256(
    concatHex([
      numberToHex(prefix, { size: 10 }),
      POLYMARKET_WALLET_CONFIG.depositWalletBeacon,
      ERC1967_BEACON_CONST3,
      ERC1967_BEACON_CONST2,
      ERC1967_BEACON_CONST1,
      args,
    ]),
  );
}

/**
 * **legacy UUPS** deposit wallet（type 3 / POLY_1271）。
 *
 * ⚠️ 现行 factory **造不出新的 UUPS 钱包**（SDK 原话：「The current factory only deploys beacon
 * wallets, so legacy UUPS wallets must already be deployed and cannot be created through this path.」）
 * ⇒ 它只对**老用户**存在。但官方解析顺序把**已部署的 UUPS 排在 BEACON 之前** ⇒ 对老用户而言
 * 这才是活跃账户。见 `selectActiveAccount`。
 */
export function deriveUupsDepositWallet(signer: Address): Address {
  const args = depositWalletArgs(signer);
  return getCreate2Address({
    from: POLYMARKET_WALLET_CONFIG.depositWalletFactory,
    salt: keccak256(args),
    bytecodeHash: uupsInitCodeHash(args),
  });
}

/** **BEACON** deposit wallet（type 3 / POLY_1271）——**新用户的官方默认账户**。 */
export function deriveBeaconDepositWallet(signer: Address): Address {
  const args = depositWalletArgs(signer);
  return getCreate2Address({
    from: POLYMARKET_WALLET_CONFIG.depositWalletFactory,
    salt: keccak256(args),
    bytecodeHash: beaconInitCodeHash(args),
  });
}

/**
 * EIP-1167 minimal proxy 的完整 initCode 模板（45 字节 runtime + 构造器），两个 `%s` 依次填
 * factory / implementation。与 UUPS/BEACON 不同，proxy 的 initCode **不含 owner**——owner 只进 salt。
 */
const PROXY_BYTECODE_TEMPLATE =
  "3d3d606380380380913d393d73%s5af4602a57600080fd5b602d8060366000396000f3363d3d373d3d3d363d73%s5af43d82803e903d91602b57fd5bf352e831dd00000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000000000000";

/**
 * **POLY_PROXY**（type 1）——旧 Magic Link 邮箱/Google 用户的钱包，EIP-1167 minimal proxy（45 字节）。
 *
 * ⚠️ **它不是「不存在的历史概念」**：仓库 `.env.example` 里那个 whale `0x204f72f3…` **本身就是**一个
 * type-1 proxy（implementation 与 `proxyImplementation` 逐字节一致，持有全网 2.19% pUSD）。
 * 见 CONTEXT.md §`proxyWallet` 的订正条目。
 */
export function deriveProxyWallet(signer: Address): Address {
  const bytecode = `0x${PROXY_BYTECODE_TEMPLATE.replace(
    "%s",
    POLYMARKET_WALLET_CONFIG.proxyFactory.slice(2).toLowerCase(),
  ).replace("%s", POLYMARKET_WALLET_CONFIG.proxyImplementation.slice(2).toLowerCase())}` as const;
  return getCreate2Address({
    from: POLYMARKET_WALLET_CONFIG.proxyFactory,
    salt: keccak256(encodePacked(["address"], [signer])),
    bytecodeHash: keccak256(bytecode),
  });
}

/**
 * **GNOSIS_SAFE**（type 2）——旧 browser wallet 用户的钱包。
 * initCodeHash 是常量（Safe proxy 的 initCode 不含 owner，owner 只进 salt）。
 */
export function deriveSafeWallet(signer: Address): Address {
  return getCreate2Address({
    from: POLYMARKET_WALLET_CONFIG.safeFactory,
    salt: keccak256(encodeAbiParameters([{ type: "address" }], [signer])),
    bytecodeHash: POLYMARKET_WALLET_CONFIG.safeInitCodeHash,
  });
}

/** 地址等价判定（EVM 地址大小写不敏感——EIP-55 校验和只是显示层的事）。 */
export function isSameAddress(a: Address, b: Address): boolean {
  return a.toLowerCase() === b.toLowerCase();
}
