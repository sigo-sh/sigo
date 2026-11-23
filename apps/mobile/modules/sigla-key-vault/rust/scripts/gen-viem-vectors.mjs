#!/usr/bin/env node
// 由 viem 生成 Rust 核心的测试向量，一次生成、结果入库（fixtures/viem-vectors.json）。
// Rust 侧 tests/viem_vectors.rs 逐字节对拍：BIP-39/32 派生、EIP-712 哈希与签名、EIP-1559 编码与签名。
// `hl-sdk-*` 由 @nktkas/hyperliquid 的 ExchangeClient 按 contexts 各 executor 的实际调用形态现场签出（捕获钱包收到的
// typed data），是「Sigla 合法调用形态仍放行」的判据（tests/policy_matrix.rs）。
// 用法：node apps/mobile/modules/sigla-key-vault/rust/scripts/gen-viem-vectors.mjs
// viem 版本跟 apps/mobile 的依赖走；升级 viem 后重跑，diff 应为空（只有 generatedBy 变）。
// 私钥全部是公开测试私钥（anvil / BIP-39 测试助记词），不得换成任何真实 key。
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const requireFromMobile = createRequire(join(here, "../../../../package.json"));
const viem = requireFromMobile("viem");
const accounts = requireFromMobile("viem/accounts");
const requireFromViem = createRequire(requireFromMobile.resolve("viem"));
const bip39 = requireFromViem("@scure/bip39");
const { wordlist } = requireFromViem("@scure/bip39/wordlists/english");
const viemVersion = requireFromMobile("viem/package.json").version;
// SDK 是 ESM-only；版本跟 packages/shared-kernel 的依赖走（hoisted）
const hlEntry = requireFromMobile.resolve("@nktkas/hyperliquid");
const hl = await import(pathToFileURL(hlEntry).href);
// package.json 不在 exports 里：从入口（esm/mod.js）回到包根读
const hlVersion = JSON.parse(
  readFileSync(join(dirname(hlEntry), "../package.json"), "utf8"),
).version;

const {
  concatHex,
  encodeFunctionData,
  erc20Abi,
  hashTypedData,
  keccak256,
  numberToHex,
  pad,
  parseAbi,
  serializeTransaction,
  stringToHex,
  toHex,
} = viem;
const { mnemonicToAccount, privateKeyToAccount } = accounts;

// anvil 默认账户 #0 / #1 / #2（公开测试私钥）
const ANVIL = [
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
];

// ───────────── BIP-39 / BIP-32 ─────────────
const MNEMONICS = [
  "test test test test test test test test test test test junk",
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about",
  "legal winner thank year wave sausage worth useful legal winner thank year wave sausage worth useful legal winner thank year wave sausage worth title",
];
const mnemonics = MNEMONICS.map((phrase) => ({
  phrase,
  entropy: toHex(bip39.mnemonicToEntropy(phrase, wordlist)),
  seed: toHex(bip39.mnemonicToSeedSync(phrase)),
  accounts: [0, 1, 2, 7].map((addressIndex) => {
    const account = mnemonicToAccount(phrase, { addressIndex });
    return {
      index: addressIndex,
      privateKey: toHex(account.getHdKey().privateKey),
      address: account.address,
    };
  }),
}));

// ───────────── EIP-712 ─────────────
// 向量时钟：策略对 `ApproveAgent.agentName` 的到期窗口按「当前时钟 + 180 天 ± 10 min」判，固定向量用这个时钟评估。
const CLOCK_MS = 1_760_000_000_000;
const AGENT_VALIDITY_MS = 180 * 24 * 60 * 60 * 1000;
const agentName = `sigla-mobile valid_until ${CLOCK_MS + AGENT_VALIDITY_MS}`;
// 与 packages/shared-kernel NetworkConfig.ts `BUILDER_CONFIG` 同值（Rust 侧另读该源文件对拍）
const BUILDER = { address: "0x1924b8561eef20e70ede628a296175d358be80e5", maxFeeRate: "0.05%" };
const ZERO = "0x0000000000000000000000000000000000000000";
const EIP712_DOMAIN = [
  { name: "name", type: "string" },
  { name: "version", type: "string" },
  { name: "chainId", type: "uint256" },
  { name: "verifyingContract", type: "address" },
];
const hlDomain = (chainId) => ({
  name: "HyperliquidSignTransaction",
  version: "1",
  chainId,
  verifyingContract: ZERO,
});
const agentDomain = { name: "Exchange", version: "1", chainId: 1337, verifyingContract: ZERO };

const typedDataCases = [
  {
    name: "hl-approve-agent-testnet",
    tier: "confirmed",
    signer: ANVIL[0],
    typedData: {
      domain: hlDomain(421614),
      types: {
        EIP712Domain: EIP712_DOMAIN,
        "HyperliquidTransaction:ApproveAgent": [
          { name: "hyperliquidChain", type: "string" },
          { name: "agentAddress", type: "address" },
          { name: "agentName", type: "string" },
          { name: "nonce", type: "uint64" },
        ],
      },
      primaryType: "HyperliquidTransaction:ApproveAgent",
      message: {
        hyperliquidChain: "Testnet",
        agentAddress: "0x1111111111111111111111111111111111111111",
        agentName,
        nonce: 1760000000000,
      },
    },
  },
  {
    name: "hl-approve-builder-fee-mainnet",
    tier: "confirmed",
    signer: ANVIL[0],
    typedData: {
      domain: hlDomain(42161),
      types: {
        EIP712Domain: EIP712_DOMAIN,
        "HyperliquidTransaction:ApproveBuilderFee": [
          { name: "hyperliquidChain", type: "string" },
          { name: "maxFeeRate", type: "string" },
          { name: "builder", type: "address" },
          { name: "nonce", type: "uint64" },
        ],
      },
      primaryType: "HyperliquidTransaction:ApproveBuilderFee",
      message: {
        hyperliquidChain: "Mainnet",
        maxFeeRate: BUILDER.maxFeeRate,
        builder: BUILDER.address,
        nonce: "1760000000001",
      },
    },
  },
  {
    name: "hl-withdraw-testnet",
    tier: "confirmed",
    signer: ANVIL[2],
    typedData: {
      domain: hlDomain(421614),
      types: {
        EIP712Domain: EIP712_DOMAIN,
        "HyperliquidTransaction:Withdraw": [
          { name: "hyperliquidChain", type: "string" },
          { name: "destination", type: "string" },
          { name: "amount", type: "string" },
          { name: "time", type: "uint64" },
        ],
      },
      primaryType: "HyperliquidTransaction:Withdraw",
      message: {
        hyperliquidChain: "Testnet",
        // 收款方不能是签名者本人（ANVIL[2]）：目的地址硬拦截清单含签名者
        destination: "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
        amount: "12.5",
        time: "1760000000002",
      },
    },
  },
  ...[
    { name: "agent-mainnet-a", signer: ANVIL[0], source: "a", seed: "order:1" },
    { name: "agent-testnet-b", signer: ANVIL[1], source: "b", seed: "cancel:2" },
    { name: "agent-testnet-b-2", signer: ANVIL[2], source: "b", seed: "updateLeverage:3" },
  ].map(({ name, signer, source, seed }) => ({
    name,
    tier: "silent",
    signer,
    typedData: {
      domain: agentDomain,
      types: {
        EIP712Domain: EIP712_DOMAIN,
        Agent: [
          { name: "source", type: "string" },
          { name: "connectionId", type: "bytes32" },
        ],
      },
      primaryType: "Agent",
      message: { source, connectionId: keccak256(stringToHex(seed)) },
    },
  })),
];

// 协议地址（与 src/policy/registry.rs 同值）
const TESTNET = {
  chainId: 421614,
  circleUsdc: "0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d",
  cctpExtension: "0x8E4e3d0E95C1bEC4F3eC7F69aa48473E0Ab6eB8D",
  cctpForwarder: "0x02e39ECb8368b41bF68FF99ff351aC9864e5E2a2",
  hyperevmUsdc: "0x2B3370eE501B4a559b57D449569354196457D8Ab",
  coreDepositWallet: "0x0B80659a4076E9E93C7DbE0f10675A16a3e5C206",
};
const MAINNET = {
  chainId: 42161,
  circleUsdc: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
  cctpExtension: "0xA95d9c1F655341597C94393fDdc30cf3c08E4fcE",
  cctpForwarder: "0xb21D281DEdb17AE5B501F6AA8256fe38C4e45757",
  legacyUsdc: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
  bridge2: "0x2df1c51e09aecf9cacb7bc98cb1742757f163df7",
  coreDepositWallet: "0x6B9E773128f453f5c2C60935Ee2DE2CBc5390A24",
};
// HL SDK 实际发出的 user-signed typed data：各 executor 的调用形态原样喂 ExchangeClient，捕获钱包收到的 typed data。
// 网络与 signatureChainId 按 shared-kernel createExchangeClient 的接法（Arbitrum chainId 的 hex）。
async function captureUserSigned(network, signer, call) {
  const account = privateKeyToAccount(signer);
  let captured = null;
  const wallet = {
    address: account.address,
    signTypedData: async (td) => {
      captured = td;
      return account.signTypedData(td);
    },
  };
  const exchange = new hl.ExchangeClient({
    transport: {
      isTestnet: network === "testnet",
      request: async () => ({ status: "ok", response: { type: "default" } }),
    },
    wallet,
    signatureChainId: () => (network === "testnet" ? "0x66eee" : "0xa4b1"),
    nonceManager: () => CLOCK_MS,
  });
  await call(exchange);
  if (captured === null) throw new Error("ExchangeClient did not request a typed-data signature");
  return captured;
}
const SDK_PEER = privateKeyToAccount(ANVIL[2]).address; // 外部收款方 / 对端
const UNIT_PROTOCOL_ADDRESS = "0x90f79bf6eb2c4f870365e785982e1f101e93b906"; // Unit 协议地址形态（anvil #3，公开测试地址）
const UBTC_SYSTEM_ADDRESS = "0x20000000000000000000000000000000000000c5"; // token index 197 的派生 system address
const sdkUserSignedCases = [
  // AuthSession.approveAgentOnChain / authorizeLinkedDevice
  [
    "hl-sdk-approve-agent-testnet",
    "testnet",
    ANVIL[0],
    (ex) => ex.approveAgent({ agentAddress: SDK_PEER, agentName }),
  ],
  // onboarding approveBuilderFee（两网）
  [
    "hl-sdk-approve-builder-fee-mainnet",
    "mainnet",
    ANVIL[0],
    (ex) => ex.approveBuilderFee({ builder: BUILDER.address, maxFeeRate: BUILDER.maxFeeRate }),
  ],
  [
    "hl-sdk-approve-builder-fee-testnet",
    "testnet",
    ANVIL[1],
    (ex) => ex.approveBuilderFee({ builder: BUILDER.address, maxFeeRate: BUILDER.maxFeeRate }),
  ],
  // WithdrawExecutor legacy 腿
  [
    "hl-sdk-withdraw3-testnet",
    "testnet",
    ANVIL[0],
    (ex) => ex.withdraw3({ destination: SDK_PEER, amount: "12.5" }),
  ],
  // WithdrawExecutor CCTP 腿：统一账户 sourceDex="spot"、分离账户 sourceDex=""
  ...["spot", ""].map((sourceDex) => [
    `hl-sdk-send-to-evm-with-data-${sourceDex || "perp"}-testnet`,
    "testnet",
    ANVIL[1],
    (ex) =>
      ex.sendToEvmWithData({
        token: "USDC",
        amount: "25",
        sourceDex,
        destinationRecipient: SDK_PEER,
        addressEncoding: "hex",
        destinationChainId: 3,
        gasLimit: 200000,
        data: "0x",
      }),
  ]),
  // WithdrawExecutor 分离账户的 spot→perp 划转
  [
    "hl-sdk-usd-class-transfer-mainnet",
    "mainnet",
    ANVIL[0],
    (ex) => ex.usdClassTransfer({ amount: "3.5", toPerp: true }),
  ],
  // UnitWithdrawExecutor
  [
    "hl-sdk-spot-send-unit-testnet",
    "testnet",
    ANVIL[2],
    (ex) =>
      ex.spotSend({
        destination: UNIT_PROTOCOL_ADDRESS,
        token: "UBTC:0x8f254b963e8468305d409b33aa137c67",
        amount: "0.001",
      }),
  ],
  // CoreEvmTransferExecutor（Core→EVM，到 system address）
  [
    "hl-sdk-send-asset-core-to-evm-mainnet",
    "mainnet",
    ANVIL[1],
    (ex) =>
      ex.sendAsset({
        destination: UBTC_SYSTEM_ADDRESS,
        sourceDex: "spot",
        destinationDex: "spot",
        token: "UBTC:0x8f254b963e8468305d409b33aa137c67",
        amount: "0.5",
        fromSubAccount: "",
      }),
  ],
  [
    "hl-sdk-send-asset-hype-to-evm-testnet",
    "testnet",
    ANVIL[1],
    (ex) =>
      ex.sendAsset({
        destination: "0x2222222222222222222222222222222222222222",
        sourceDex: "spot",
        destinationDex: "spot",
        token: "HYPE:0x7317beb7cceed72ef0b346074cc8e7ab",
        amount: "1.5",
        fromSubAccount: "",
      }),
  ],
  // CoreTokenSendExecutor（Core 内转：perp 腿 dex=""、spot 腿 dex="spot"）
  ...["", "spot"].map((dex) => [
    `hl-sdk-send-asset-core-send-${dex || "perp"}-testnet`,
    "testnet",
    ANVIL[0],
    (ex) =>
      ex.sendAsset({
        destination: SDK_PEER,
        sourceDex: dex,
        destinationDex: dex,
        token: dex === "" ? "USDC" : "USDC:0xeb62eee3685fc4c43992febcd9e75443",
        amount: "7",
        fromSubAccount: "",
      }),
  ]),
  // staking 三件 + linkStakingUser
  ["hl-sdk-c-deposit-mainnet", "mainnet", ANVIL[0], (ex) => ex.cDeposit({ wei: 100000000 })],
  ["hl-sdk-c-withdraw-mainnet", "mainnet", ANVIL[0], (ex) => ex.cWithdraw({ wei: 100000000 })],
  [
    "hl-sdk-token-delegate-testnet",
    "testnet",
    ANVIL[0],
    (ex) =>
      ex.tokenDelegate({ validator: UNIT_PROTOCOL_ADDRESS, wei: 100000000, isUndelegate: false }),
  ],
  [
    "hl-sdk-link-staking-user-testnet",
    "testnet",
    ANVIL[0],
    (ex) => ex.linkStakingUser({ user: SDK_PEER, isFinalize: false }),
  ],
  // AccountModeRepository（三档）
  ...["unifiedAccount", "portfolioMargin", "disabled"].map((abstraction) => [
    `hl-sdk-user-set-abstraction-${abstraction}-mainnet`,
    "mainnet",
    ANVIL[1],
    (ex) => ex.userSetAbstraction({ user: privateKeyToAccount(ANVIL[1]).address, abstraction }),
  ]),
];
for (const [name, network, signer, call] of sdkUserSignedCases) {
  typedDataCases.push({
    name,
    tier: "confirmed",
    signer,
    typedData: await captureUserSigned(network, signer, call),
  });
}

const typedData = await Promise.all(
  typedDataCases.map(async ({ name, tier, signer, typedData: td }) => {
    const account = privateKeyToAccount(signer);
    const signature = await account.signTypedData(td);
    return {
      name,
      tier,
      privateKey: signer,
      address: account.address,
      typedData: td,
      hash: hashTypedData(td),
      signature,
    };
  }),
);

// ───────────── EIP-1559 ─────────────
const CCTP_EXTENSION_ABI = parseAbi([
  "struct ReceiveWithAuthorizationData { uint256 amount; uint256 authValidAfter; uint256 authValidBefore; bytes32 authNonce; uint8 v; bytes32 r; bytes32 s; }",
  "struct DepositForBurnData { uint256 amount; uint32 destinationDomain; bytes32 mintRecipient; bytes32 destinationCaller; uint256 maxFee; uint32 minFinalityThreshold; bytes hookData; }",
  "function batchDepositForBurnWithAuth(ReceiveWithAuthorizationData _receiveWithAuthorizationData, DepositForBurnData _depositForBurnData)",
]);
const coreDepositWalletAbi = parseAbi(["function deposit(uint256 amount, uint32 destinationDex)"]);
const forwardHook = (recipient, dex) =>
  concatHex([
    stringToHex("cctp-forward", { size: 24 }),
    numberToHex(0, { size: 4 }),
    numberToHex(24, { size: 4 }),
    recipient,
    numberToHex(dex, { size: 4 }),
  ]);

const fees = { maxFeePerGas: 200_000_000n, maxPriorityFeePerGas: 1_000_000n };
const txCases = [
  {
    name: "legacy-bridge-deposit-arbitrum-one",
    signer: ANVIL[0],
    tx: {
      chainId: 42161,
      nonce: 7,
      gas: 90_000n,
      ...fees,
      to: MAINNET.legacyUsdc,
      value: 0n,
      data: encodeFunctionData({
        abi: erc20Abi,
        functionName: "transfer",
        args: [MAINNET.bridge2, 10_000_000n],
      }),
    },
  },
  {
    name: "hyperevm-usdc-approve-core-deposit-testnet",
    signer: ANVIL[2],
    tx: {
      chainId: 998,
      nonce: 3,
      gas: 60_000n,
      ...fees,
      to: TESTNET.hyperevmUsdc,
      value: 0n,
      data: encodeFunctionData({
        abi: erc20Abi,
        functionName: "approve",
        args: [TESTNET.coreDepositWallet, 5_000_000n],
      }),
    },
  },
  {
    name: "hyperevm-core-deposit-mainnet",
    signer: ANVIL[2],
    tx: {
      chainId: 999,
      nonce: 4,
      gas: 120_000n,
      ...fees,
      to: MAINNET.coreDepositWallet,
      value: 0n,
      data: encodeFunctionData({
        abi: coreDepositWalletAbi,
        functionName: "deposit",
        args: [5_000_000n, 4_294_967_295],
      }),
    },
  },
  {
    name: "hyperevm-native-hype-to-core-testnet",
    signer: ANVIL[1],
    tx: {
      chainId: 998,
      nonce: 1,
      gas: 21_000n,
      ...fees,
      to: "0x2222222222222222222222222222222222222222",
      value: 1_500_000_000_000_000_000n,
      data: "0x",
    },
  },
];

const transactions = await Promise.all(
  txCases.map(async ({ name, signer, tx }) => {
    const account = privateKeyToAccount(signer);
    const full = { type: "eip1559", ...tx };
    const unsigned = serializeTransaction(full);
    const signed = await account.signTransaction(full);
    return {
      name,
      privateKey: signer,
      address: account.address,
      request: {
        chainId: tx.chainId,
        nonce: tx.nonce,
        gasLimit: tx.gas.toString(),
        maxFeePerGas: tx.maxFeePerGas.toString(),
        maxPriorityFeePerGas: tx.maxPriorityFeePerGas.toString(),
        to: tx.to,
        value: tx.value.toString(),
        data: tx.data,
      },
      unsignedSerialized: unsigned,
      signingHash: keccak256(unsigned),
      signedSerialized: signed,
      hash: keccak256(signed),
    };
  }),
);

// ───────────── CCTP 入金意图（SIGLA-1500）─────────────
// Rust 在原生侧组装：EIP-3009 授权（validAfter = now − 600 s、validBefore = now + 1800 s，见 src/policy/cctp.rs）→
// 签名 v/r/s 嵌进 batchDepositForBurnWithAuth → 签 EIP-1559。funds DepositExecutor 同形：domain 19、
// mintRecipient = destinationCaller = forwarder、minFinalityThreshold 1000、hookData 收款方 = 签名者、dex 0。
// 授权 nonce 在生产里是 OS CSPRNG；向量固定它，经 sigla_key_vault::testing::prepare_batch_at 注入。
const CCTP_AUTH_CLOCK_SKEW_SECS = 600n;
const CCTP_AUTH_LIFETIME_SECS = 1800n;
const cctpIntentCases = [
  {
    name: "cctp-deposit-intent-arbitrum-sepolia",
    network: TESTNET,
    signer: ANVIL[1],
    nowMs: CLOCK_MS,
    authorizationNonce: keccak256(stringToHex("cctp-auth-nonce")),
    intent: { amount: 25_000_000n, maxFee: 10_000n, nonce: 0, gas: 250_000n, ...fees },
  },
  {
    name: "cctp-deposit-intent-arbitrum-one",
    network: MAINNET,
    signer: ANVIL[0],
    nowMs: CLOCK_MS + 123_456,
    authorizationNonce: keccak256(stringToHex("cctp-auth-nonce-mainnet")),
    intent: { amount: 1_000_000_000n, maxFee: 0n, nonce: 42, gas: 300_000n, ...fees },
  },
];
const cctpDepositIntents = await Promise.all(
  cctpIntentCases.map(async ({ name, network, signer, nowMs, authorizationNonce, intent }) => {
    const account = privateKeyToAccount(signer);
    const nowSecs = BigInt(nowMs) / 1000n;
    const validAfter = nowSecs - CCTP_AUTH_CLOCK_SKEW_SECS;
    const validBefore = nowSecs + CCTP_AUTH_LIFETIME_SECS;
    const authorization = {
      domain: {
        name: "USD Coin",
        version: "2",
        chainId: network.chainId,
        verifyingContract: network.circleUsdc,
      },
      types: {
        EIP712Domain: EIP712_DOMAIN,
        ReceiveWithAuthorization: [
          { name: "from", type: "address" },
          { name: "to", type: "address" },
          { name: "value", type: "uint256" },
          { name: "validAfter", type: "uint256" },
          { name: "validBefore", type: "uint256" },
          { name: "nonce", type: "bytes32" },
        ],
      },
      primaryType: "ReceiveWithAuthorization",
      message: {
        from: account.address,
        to: network.cctpExtension,
        value: intent.amount.toString(),
        validAfter: validAfter.toString(),
        validBefore: validBefore.toString(),
        nonce: authorizationNonce,
      },
    };
    const authSignature = await account.signTypedData(authorization);
    const forwarderWord = pad(network.cctpForwarder, { size: 32 });
    const tx = {
      type: "eip1559",
      chainId: network.chainId,
      nonce: intent.nonce,
      gas: intent.gas,
      maxFeePerGas: intent.maxFeePerGas,
      maxPriorityFeePerGas: intent.maxPriorityFeePerGas,
      to: network.cctpExtension,
      value: 0n,
      data: encodeFunctionData({
        abi: CCTP_EXTENSION_ABI,
        functionName: "batchDepositForBurnWithAuth",
        args: [
          {
            amount: intent.amount,
            authValidAfter: validAfter,
            authValidBefore: validBefore,
            authNonce: authorizationNonce,
            v: Number.parseInt(authSignature.slice(130, 132), 16),
            r: authSignature.slice(0, 66),
            s: `0x${authSignature.slice(66, 130)}`,
          },
          {
            amount: intent.amount,
            destinationDomain: 19,
            mintRecipient: forwarderWord,
            destinationCaller: forwarderWord,
            maxFee: intent.maxFee,
            minFinalityThreshold: 1000,
            hookData: forwardHook(account.address, 0),
          },
        ],
      }),
    };
    const unsigned = serializeTransaction(tx);
    const signed = await account.signTransaction(tx);
    return {
      name,
      privateKey: signer,
      address: account.address,
      nowMs,
      authorizationNonce,
      intent: {
        chainId: network.chainId,
        amount: intent.amount.toString(),
        maxFee: intent.maxFee.toString(),
        nonce: intent.nonce,
        gasLimit: intent.gas.toString(),
        maxFeePerGas: intent.maxFeePerGas.toString(),
        maxPriorityFeePerGas: intent.maxPriorityFeePerGas.toString(),
      },
      authorization: {
        typedData: authorization,
        hash: hashTypedData(authorization),
        signature: authSignature,
      },
      transactionRequest: {
        chainId: tx.chainId,
        nonce: tx.nonce,
        gasLimit: tx.gas.toString(),
        maxFeePerGas: tx.maxFeePerGas.toString(),
        maxPriorityFeePerGas: tx.maxPriorityFeePerGas.toString(),
        to: tx.to,
        value: "0",
        data: tx.data,
      },
      unsignedSerialized: unsigned,
      signedSerialized: signed,
      hash: keccak256(signed),
    };
  }),
);

const out = {
  generatedBy: `viem ${viemVersion} · @nktkas/hyperliquid ${hlVersion}`,
  clockMs: CLOCK_MS,
  mnemonics,
  typedData,
  transactions,
  cctpDepositIntents,
};
const target = join(here, "../fixtures/viem-vectors.json");
// bigint 只出现在已 toString 的字段里；typed data 的 uint 字段刻意混用 number 与十进制字符串，两种形态都要覆盖
writeFileSync(target, `${JSON.stringify(out, null, 2)}\n`);
process.stdout.write(`wrote ${target}\n`);
