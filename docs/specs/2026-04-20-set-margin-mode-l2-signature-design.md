# setMarginMode L2 签名生成

## 背景

`useMarginMode` 中调用 `setMarginMode` 时，`l2Signature` 当前传的是空对象 `{ r: "", s: "", v: "" }`。后端 API 要求 `l2Signature` 为 hex string。需要前端生成真实的 EIP-712 签名。

## 设计

### EIP-712 Typed Data

```typescript
// Domain（与项目中其他 EIP-712 签名一致，使用 nativeChainId）
domain: {
  name: "Sigla",
  version: "1",
  chainId: Number(metadata.global.nativeChainId),
  verifyingContract: metadata.global.contractAddress,
}

// Types
SetMarginPreferenceParams: [
  { name: "accountId", type: "uint64" },
  { name: "assetId",   type: "uint64" },
  { name: "marginMode", type: "uint8" },
  { name: "nonce",     type: "uint256" },
  { name: "signer",    type: "address" },
]

// Message
{
  accountId: currentActiveAccount.accountId,
  assetId:   contractId,           // symbolInfo.contractId
  marginMode: newMode === "ISOLATED" ? 1 : 0,
  nonce:     clientIdToNonce(...),  // 已有逻辑
  signer:    isolatedMarginSigner, // metadata.global.isolatedMarginSigner
}
```

**signer 字段说明**：EIP-712 message 中的 `signer` 是被授权操作逐仓保证金的平台共享 signer 地址（来自 metadata），不是执行签名的钱包地址。这与 `useEnsureIsolatedMarginSigner` 中 `SetSignerPermissionsTxParams.signer` 的语义一致——signer 字段表示"被授权的目标地址"，而实际签名由 owner（embedded wallet）完成。

### 签名方式

使用 **embedded wallet**（Privy `useSignTypedData`），与绑定 signer / 划转 / 提现一致。`setMarginMode` 是账户级别的设置变更，属于 owner 操作。

使用已有的 `useEmbeddedWallet` hook 获取 embedded wallet 地址（与 `useEnsureIsolatedMarginSigner` 保持一致）。

```typescript
import { useSignTypedData } from "@privy-io/react-auth";
import { useEmbeddedWallet } from "@/hooks/useEmbeddedWallet";

const { signTypedData } = useSignTypedData();
const { embeddedWalletAddress } = useEmbeddedWallet();

// embedded wallet 必须存在
if (!embeddedWalletAddress) {
  throw new Error("No embedded wallet found");
}

const { signature } = await signTypedData(typedData, {
  uiOptions: { showWalletUIs: false },
  address: embeddedWalletAddress,
});
```

### API 请求参数

```typescript
repo.setMarginMode({
  accountId,
  contractId,
  marginMode: newMode,
  signer: isolatedMarginSigner,  // 来自 metadata.global.isolatedMarginSigner
  l2Nonce: String(nonce),
  l2ExpireTime: String(expireTimeMs),
  l2Signature: signature,         // hex string，替代原来的 { r: "", s: "", v: "" }
});
```

### 数据流

```
用户点击切换保证金模式
  → useMarginMode.updateMarginMode(newMode)
    → 校验（持仓/挂单检查）
    → 检查 embeddedWalletAddress 存在
    → 构建 EIP-712 typed data (SetMarginPreferenceParams)
    → Privy signTypedData 签名（embedded wallet）
    → repo.setMarginMode({ ..., l2Signature: hexString })
    → POST /v2/private/account/setMarginMode
```

## 变更文件

| 文件 | 变更类型 | 说明 |
|------|---------|------|
| `apps/web/src/modules/perpetuals/hooks/useMarginMode.ts` | 修改 | 新增 EIP-712 签名逻辑，引入 `useSignTypedData`、`useEmbeddedWallet` |
| `packages/trade-core/src/application/dtos/account.dto.ts` | 修改 | `L2SignatureFields.l2Signature` 类型从 `{ r, s, v }` 改为 `string` |
| `apps/web/src/modules/perpetuals/hooks/useAdjustMargin.ts` | 修改 | `l2Signature` 从 `{ r: "", s: "", v: "" }` 改为 `""`（对齐类型变更） |

### DTO 类型变更策略

`L2SignatureFields.l2Signature` 从 `{ r: string; s: string; v: string }` 改为 `string`。这会影响 `AdjustIsolatedMarginInput`（也扩展了 `L2SignatureFields`），需同步将 `useAdjustMargin.ts` 中的 `l2Signature: { r: "", s: "", v: "" }` 改为 `l2Signature: ""`。这是一个最小化的兼容性修改，不涉及 adjustIsolatedMargin 的实际签名逻辑。

### 关键决策

- **签名 key**：embedded wallet（owner），不是 tradingKey（下单用）
- **signer 字段**：EIP-712 message 中为 `isolatedMarginSigner`（被授权的平台共享地址），签名由 embedded wallet 完成
- **l2Signature 类型**：hex string（对齐 API 文档），不是 `{ r, s, v }` 对象
- **chainId**：使用 `metadata.global.nativeChainId`，与 `useEnsureIsolatedMarginSigner` 一致
- **scope**：仅 `setMarginMode` 的签名生成，`adjustIsolatedMargin` 只做类型兼容性修改（传空字符串）
