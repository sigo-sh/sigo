// 密钥金库自检（dev-only，SIGLA-1479 AC1）：原生签名 == viem 签名 / 验签。
// 向量取 Rust 核心同一份 `viem-vectors.json`（viem 一次生成入库，私钥全部是公开测试私钥 anvil / BIP-39 测试助记词），
// 原生侧经 Debug 包独有的 `debugStageSecretInput` 注入——Release 包没有这个入口，自检直接报不可用。
import {
  getAddress,
  keccak256,
  recoverTransactionAddress,
  verifyTypedData,
  type Hex,
  type TypedDataDefinition,
} from "viem";

import vectors from "../../../modules/sigla-key-vault/rust/fixtures/viem-vectors.json";
import {
  SiglaKeyVault,
  toKeyVaultError,
  type VaultBatchStep,
  type VaultEvmTransaction,
  type VaultStepSignature,
} from "../../../modules/sigla-key-vault/src";

export interface SelfTestCheck {
  id: string;
  pass: boolean;
  detail: string;
}

const REASON = "Sigla key vault self-test";

type TypedDataVector = (typeof vectors.typedData)[number];

function vector<T extends { name: string }>(list: readonly T[], name: string): T {
  const found = list.find((item) => item.name === name);
  if (!found) throw new Error(`missing vector ${name}`);
  return found;
}

function sameAddress(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

async function verifyVector(
  address: string,
  item: TypedDataVector,
  signature: Hex,
): Promise<boolean> {
  return verifyTypedData({
    ...(item.typedData as unknown as TypedDataDefinition),
    address: address as Hex,
    signature,
  });
}

/**
 * 清掉测试条目（开头清上一轮残留，让自检可重复跑）。确认档条目删除要过 user presence，
 * 必须串行——并发会同时弹多个系统认证面互相打断。
 */
async function cleanup(addresses: readonly string[], vaultIds: readonly string[]): Promise<void> {
  for (const address of addresses) await SiglaKeyVault.deleteKey(address, REASON);
  for (const vaultId of vaultIds) await SiglaKeyVault.deleteSeed(vaultId, REASON);
}

async function check(id: string, run: () => Promise<string>): Promise<SelfTestCheck> {
  try {
    return { id, pass: true, detail: await run() };
  } catch (error) {
    const vaultError = toKeyVaultError(error);
    const detail =
      vaultError.code === "ERR_VAULT_UNKNOWN"
        ? vaultError.message
        : `${vaultError.code} ${vaultError.detail ?? ""}`;
    return { id, pass: false, detail };
  }
}

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function typedDataStep(typedData: unknown): VaultBatchStep {
  return { kind: "typedData", typedDataJson: JSON.stringify(typedData) };
}

function transactionStep(
  request: (typeof vectors.transactions)[number]["request"],
): VaultBatchStep {
  const transaction: VaultEvmTransaction = {
    chainId: String(request.chainId),
    nonce: String(request.nonce),
    gasLimit: request.gasLimit,
    maxFeePerGas: request.maxFeePerGas,
    maxPriorityFeePerGas: request.maxPriorityFeePerGas,
    to: request.to as Hex,
    value: request.value,
    data: request.data as Hex,
  };
  return { kind: "evmTransaction", transaction };
}

/** 期望原生拒签（不亮确认面）：拿到指定码 + detail 即 pass，并报耗时（无确认面 ⇒ 毫秒级返回）。 */
async function expectRejected(
  run: () => Promise<unknown>,
  code: string,
  detail: string,
): Promise<string> {
  const started = Date.now();
  try {
    await run();
  } catch (error) {
    const vaultError = toKeyVaultError(error);
    assert(vaultError.code === code, `${vaultError.code} ${vaultError.detail ?? ""}`);
    assert(vaultError.detail === detail, `detail ${vaultError.detail ?? "<none>"}`);
    return `${vaultError.code} ${detail} in ${Date.now() - started}ms`;
  }
  throw new Error("was signed");
}

export async function runKeyVaultSelfTest(): Promise<SelfTestCheck[]> {
  const stage = SiglaKeyVault.debugStageSecretInput;
  if (!stage)
    return [
      { id: "debug-entry", pass: false, detail: "debugStageSecretInput 不存在（非 Debug 包）" },
    ];

  // 确认档样本取 builder fee：值被策略钉死且与时间无关（ApproveAgent 的 agentName 按向量时钟取名，设备时钟下必拒）
  const masterTypedData = vector(vectors.typedData, "hl-approve-builder-fee-mainnet");
  const agent = vector(vectors.typedData, "agent-mainnet-a");
  const deposit = vector(vectors.transactions, "legacy-bridge-deposit-arbitrum-one");
  const mnemonic = vectors.mnemonics[0];
  const [account0, account1] = mnemonic.accounts;
  const fixedAddresses = [masterTypedData.address, account1.address];
  await cleanup(fixedAddresses, [account0.address]);

  const results: SelfTestCheck[] = [];
  const security = await SiglaKeyVault.getDeviceSecurity();
  results.push({
    id: "device-security",
    pass: true,
    detail: `passcodeSet=${security.passcodeSet} level=${security.securityLevel} biometry=${security.biometry}`,
  });

  results.push(
    await check("silent-sign-typed-data", async () => {
      const address = await SiglaKeyVault.createSilentKey();
      try {
        const signature = await SiglaKeyVault.signTypedData(
          address,
          JSON.stringify(agent.typedData),
        );
        assert(await verifyVector(address, agent, signature), "viem verifyTypedData = false");
        return `verified=true signer=${address}`;
      } finally {
        await SiglaKeyVault.deleteKey(address, REASON);
      }
    }),
  );

  results.push(
    await check("master-import-private-key", async () => {
      const handle = await stage("privateKey", masterTypedData.privateKey);
      const imported = await SiglaKeyVault.importPrivateKey(handle);
      assert(sameAddress(imported.address, masterTypedData.address), `address ${imported.address}`);
      return `address=${imported.address}`;
    }),
  );

  results.push(
    await check("master-confirm-and-sign", async () => {
      // 一次确认面签两步（typed data + EVM 交易），两份产物都与 viem 逐字节相等
      const signatures = await SiglaKeyVault.confirmAndSign(masterTypedData.address, [
        typedDataStep(masterTypedData.typedData),
        transactionStep(deposit.request),
      ]);
      const [typed, signed] = signatures;
      assert(signatures.length === 2, `steps ${signatures.length}`);
      assert(typed?.kind === "typedData", "step 0 kind");
      assert(signed?.kind === "evmTransaction", "step 1 kind");
      assert(typed.signature === masterTypedData.signature, "signature != viem signature");
      const recovered = await recoverTransactionAddress({
        serializedTransaction: signed.rawTransaction as `0x02${string}`,
      });
      assert(sameAddress(recovered, deposit.address), `recovered ${recovered}`);
      assert(signed.rawTransaction === deposit.signedSerialized, "raw tx != viem serialized");
      assert(keccak256(signed.rawTransaction) === signed.hash, "hash != keccak256(raw)");
      return "typedData sameAsViem=true tx sameAsViem=true";
    }),
  );

  results.push(
    await check("master-single-sign-rejected", async () =>
      expectRejected(
        () =>
          SiglaKeyVault.signTypedData(
            masterTypedData.address,
            JSON.stringify(masterTypedData.typedData),
          ),
        "ERR_VAULT_POLICY_REJECTED",
        "ConfirmationRequired",
      ),
    ),
  );

  results.push(
    await check("policy-rejects-unknown-domain", async () => {
      const foreign = {
        ...masterTypedData.typedData,
        domain: { ...masterTypedData.typedData.domain, name: "NotHyperliquid" },
      };
      return expectRejected(
        () => SiglaKeyVault.confirmAndSign(masterTypedData.address, [typedDataStep(foreign)]),
        "ERR_VAULT_POLICY_REJECTED",
        "UnknownDomain",
      );
    }),
  );

  results.push(
    await check("mnemonic-import-and-derive", async () => {
      const handle = await stage("mnemonic", mnemonic.phrase);
      const imported = await SiglaKeyVault.importMnemonic(handle);
      assert(sameAddress(imported.vaultId, account0.address), `vaultId ${imported.vaultId}`);
      const derived = await SiglaKeyVault.deriveAccount(imported.vaultId, 1, REASON);
      assert(sameAddress(derived, account1.address), `index 1 ${derived}`);
      return `vaultId=${imported.vaultId} index1=${derived}`;
    }),
  );

  results.push(
    await check("mnemonic-create", async () => {
      const created = await SiglaKeyVault.createMnemonicWallet(12);
      try {
        const entries = await SiglaKeyVault.listEntries();
        const id = created.vaultId.toLowerCase();
        assert(
          entries.some((entry) => entry.kind === "seed" && entry.id === id),
          "seed entry missing",
        );
        assert(
          entries.some((entry) => entry.kind === "master" && entry.id === id),
          "master entry missing",
        );
        return `vaultId=${created.vaultId}`;
      } finally {
        await cleanup([created.vaultId], [created.vaultId]);
      }
    }),
  );

  await cleanup(fixedAddresses, [account0.address]);
  return results;
}

/** 原生确认面的验证流程（iOS SIGLA-1502 / Android SIGLA-1503）：每个流程签一批，结果按 viem 验签 / 恢复；取消 / 认证失败时把错误码原样报出来。 */
export type ConfirmationFlow =
  | "enableTrading"
  | "cctpDeposit"
  | "withdraw"
  | "coreTransfer"
  | "externalAgent"
  | "computerWithdraw"
  | "signIn"
  | "policyReject";

/** 有效期 = 原生时钟 + 180 天（Rust 钉死 ±10 min，与 `contexts/account` 的 `MOBILE_AGENT_NAME` 同形）。 */
const AGENT_VALIDITY_MS = 180 * 24 * 60 * 60 * 1000;
const FOREIGN_BUILDER = "0x000000000000000000000000000000000000dEaD";

/** 另一台设备（电脑）的 agent：`sigla-<6 位 base32>`、有效期 30 天，Rust 判为 authorizeDeviceAgent（grantOrIrreversible）。 */
const DEVICE_AGENT_NAME = "sigla-ab2cde";
const DEVICE_AGENT_VALIDITY_MS = 30 * 24 * 60 * 60 * 1000;

function approveAgentTypedData(agentAddress: string, nonce: number, device = false) {
  const base = vector(vectors.typedData, "hl-sdk-approve-agent-testnet").typedData;
  const name = device ? DEVICE_AGENT_NAME : "sigla-mobile";
  const validity = device ? DEVICE_AGENT_VALIDITY_MS : AGENT_VALIDITY_MS;
  return {
    ...base,
    message: {
      ...base.message,
      agentAddress,
      agentName: `${name} valid_until ${nonce + validity}`,
      nonce,
    },
  };
}

function builderFeeTypedData(nonce: number, builder?: string) {
  const base = vector(vectors.typedData, "hl-sdk-approve-builder-fee-testnet").typedData;
  return { ...base, message: { ...base.message, nonce, ...(builder ? { builder } : {}) } };
}

async function verifySignatures(
  signer: string,
  steps: readonly VaultBatchStep[],
  signatures: readonly VaultStepSignature[],
): Promise<string> {
  assert(signatures.length === steps.length, `steps ${signatures.length}/${steps.length}`);
  const notes: string[] = [];
  for (const [index, step] of steps.entries()) {
    const signature = signatures[index];
    if (step.kind === "typedData") {
      assert(signature?.kind === "typedData", `step ${index} kind`);
      const verified = await verifyTypedData({
        ...(JSON.parse(step.typedDataJson) as TypedDataDefinition),
        address: signer as Hex,
        signature: signature.signature,
      });
      assert(verified, `step ${index} verifyTypedData = false`);
      notes.push(`#${index} typedData verified`);
    } else {
      assert(signature?.kind === "evmTransaction", `step ${index} kind`);
      const recovered = await recoverTransactionAddress({
        serializedTransaction: signature.rawTransaction as `0x02${string}`,
      });
      assert(sameAddress(recovered, signer), `step ${index} recovered ${recovered}`);
      assert(keccak256(signature.rawTransaction) === signature.hash, `step ${index} hash`);
      notes.push(`#${index} tx recovered=signer hash=${signature.hash.slice(0, 10)}`);
    }
  }
  return notes.join(" · ");
}

export async function runConfirmationFlow(flow: ConfirmationFlow): Promise<SelfTestCheck[]> {
  const stage = SiglaKeyVault.debugStageSecretInput;
  if (!stage)
    return [
      { id: "debug-entry", pass: false, detail: "debugStageSecretInput 不存在（非 Debug 包）" },
    ];
  // 四个流程共用一把公开测试 key（anvil #0）：typed data 不含签名者，CCTP 意图的收款方由原生取签名者
  const signer = vector(vectors.typedData, "hl-sdk-withdraw3-testnet");
  await SiglaKeyVault.importPrivateKey(await stage("privateKey", signer.privateKey));
  const now = Date.now();
  const silentAgents: string[] = [];
  try {
    let steps: VaultBatchStep[];
    switch (flow) {
      case "enableTrading": {
        const agent = await SiglaKeyVault.createSilentKey();
        silentAgents.push(agent);
        steps = [
          typedDataStep(approveAgentTypedData(agent, now)),
          typedDataStep(builderFeeTypedData(now + 1)),
        ];
        break;
      }
      case "cctpDeposit": {
        const intent = vectors.cctpDepositIntents[0].intent;
        steps = [
          {
            kind: "cctpDepositIntent",
            intent: {
              chainId: String(intent.chainId),
              amount: intent.amount,
              maxFee: intent.maxFee,
              nonce: String(intent.nonce),
              gasLimit: intent.gasLimit,
              maxFeePerGas: intent.maxFeePerGas,
              maxPriorityFeePerGas: intent.maxPriorityFeePerGas,
            },
          },
        ];
        break;
      }
      case "withdraw":
        steps = [typedDataStep(signer.typedData)];
        break;
      case "coreTransfer":
        steps = [
          typedDataStep(
            vector(vectors.typedData, "hl-sdk-send-asset-core-send-spot-testnet").typedData,
          ),
        ];
        break;
      case "externalAgent": {
        // 授权另一台设备的 agent（grantOrIrreversible 档，danger 版式）；agent 地址不在本机金库，故同时带外部设备警示
        steps = [typedDataStep(approveAgentTypedData(FOREIGN_BUILDER, now, true))];
        break;
      }
      case "computerWithdraw": {
        // 电脑发来的待签请求：非配对批带电脑上下文，只渲染成发起方卡（ADR-0250 §5）
        steps = [typedDataStep(signer.typedData)];
        return [
          await check(`confirm-${flow}`, async () =>
            verifySignatures(
              signer.address,
              steps,
              await SiglaKeyVault.confirmAndSign(signer.address, steps, {
                computer: "MacBook Pro",
                city: "Singapore",
                sameNetwork: false,
              }),
            ),
          ),
        ];
      }
      case "signIn": {
        // 登录确认窗（testnet 可信配置的规范 SIWE 原文；仅看确认面，不兑换会话）
        const issued = new Date(now);
        const message = [
          "api.testnet.sigla.pro wants you to sign in with your Ethereum account:",
          getAddress(signer.address),
          "",
          "Sign in to Sigla. No trading or fund access.",
          "",
          "URI: https://api.testnet.sigla.pro/api/user/v1/auth/session",
          "Version: 1",
          "Chain ID: 11155111",
          `Nonce: ${"ab12".repeat(8)}`,
          `Issued At: ${issued.toISOString()}`,
          `Expiration Time: ${new Date(now + 5 * 60 * 1000).toISOString()}`,
          "Request ID: 3b58a1d9-0000-4000-8000-000000000001",
        ].join("\n");
        steps = [{ kind: "siweLogin", message, requestId: "3b58a1d9-0000-4000-8000-000000000001" }];
        return [
          await check(`confirm-${flow}`, async () => {
            const sigs = await SiglaKeyVault.confirmAndSign(signer.address, steps);
            return `signed ${sigs.length} step`;
          }),
        ];
      }
      case "policyReject":
        return [
          await check("policy-reject-builder", () =>
            expectRejected(
              () =>
                SiglaKeyVault.confirmAndSign(signer.address, [
                  typedDataStep(builderFeeTypedData(now, FOREIGN_BUILDER)),
                ]),
              "ERR_VAULT_POLICY_REJECTED",
              "BuilderNotAllowed",
            ),
          ),
        ];
    }
    return [
      await check(`confirm-${flow}`, async () =>
        verifySignatures(
          signer.address,
          steps,
          await SiglaKeyVault.confirmAndSign(signer.address, steps),
        ),
      ),
    ];
  } finally {
    for (const agent of silentAgents) await SiglaKeyVault.deleteKey(agent, REASON);
  }
}

/**
 * 设备安全门探针（AC2）：设备关掉锁屏后跑，创建 / 两种导入都应被原生拒绝并给出可映射码。
 * pass = 拿到 `ERR_VAULT_DEVICE_NOT_SECURE`；意外创建成功会立刻清掉并判 fail。
 */
export async function runDeviceGateProbe(): Promise<SelfTestCheck[]> {
  const stage = SiglaKeyVault.debugStageSecretInput;
  if (!stage)
    return [
      { id: "debug-entry", pass: false, detail: "debugStageSecretInput 不存在（非 Debug 包）" },
    ];
  const mnemonic = vectors.mnemonics[0];
  const privateKey = vector(vectors.typedData, "hl-approve-agent-testnet").privateKey;

  const attempts: [string, () => Promise<{ vaultId: string }>][] = [
    ["gate-create-mnemonic", () => SiglaKeyVault.createMnemonicWallet(12)],
    [
      "gate-import-mnemonic",
      async () => SiglaKeyVault.importMnemonic(await stage("mnemonic", mnemonic.phrase)),
    ],
    [
      "gate-import-private-key",
      async () => SiglaKeyVault.importPrivateKey(await stage("privateKey", privateKey)),
    ],
    ["gate-create-silent-key", async () => ({ vaultId: await SiglaKeyVault.createSilentKey() })],
  ];
  const results: SelfTestCheck[] = [];
  for (const [id, attempt] of attempts) {
    try {
      const created = await attempt();
      await cleanup([created.vaultId], [created.vaultId]);
      results.push({ id, pass: false, detail: "created despite gate" });
    } catch (error) {
      const vaultError = toKeyVaultError(error);
      results.push({
        id,
        pass: vaultError.code === "ERR_VAULT_DEVICE_NOT_SECURE",
        detail: vaultError.code,
      });
    }
  }
  return results;
}

/**
 * 留存探针条目（AC3：关锁屏后条目消失）：建一把静默 key + 一粒助记词钱包，**不清理**，
 * 关掉设备密码后再用 `listVaultEntries` 看它们是否被系统删除。
 */
export async function createProbeEntries(): Promise<SelfTestCheck[]> {
  return [
    await check("probe-silent-key", async () => `address=${await SiglaKeyVault.createSilentKey()}`),
    await check(
      "probe-mnemonic-wallet",
      async () => `vaultId=${(await SiglaKeyVault.createMnemonicWallet(12)).vaultId}`,
    ),
  ];
}

export async function listVaultEntries(): Promise<SelfTestCheck[]> {
  const entries = await SiglaKeyVault.listEntries();
  return [
    { id: "entries-count", pass: true, detail: `count=${entries.length}` },
    ...entries.map((entry) => ({
      id: `entry-${entry.kind}-${entry.id.slice(0, 10)}`,
      pass: true,
      detail: entry.id,
    })),
  ];
}
