# 逐仓 Isolated Margin Signer 自动添加

## 背景

逐仓（Isolated Margin）功能需要一个**平台预生成的全局共享 Signer**（由旧钱包服务管理私钥），用于自动签名 `AddIsolatedMargin` / `RemoveIsolatedMargin` 等保证金划转操作。用户使用逐仓下单前，必须将该 Signer 授权绑定到自己的账户上。

**新老用户都需要添加此 Signer。**

### 相关文档

- [逐仓核心流程设计](https://bjmzass10a1.sg.larksuite.com/wiki/YLTiwapUoidJ98kgWwIlogJzgmb)
- [v2 逐仓改造接口设计](https://bjmzass10a1.sg.larksuite.com/wiki/DeUqw2PNPilQnIkhVxbl3joVgMg)

---

## 设计

### 1. 类型补全

#### `GlobalConfigV2`（`packages/types/src/metadataV2.type.ts`）

新增 2 个字段，对应后端 `getMetaData` 接口已返回的数据：

```typescript
isolatedMarginSigner: string;        // 平台逐仓 signer 地址，如 "0x2c51991aa917e13ac3a18a9935432db035941660"
isolatedMarginSignPermission: string; // 权限掩码，如 "0x10"
```

#### `AccountInfo`（`packages/types/src/entities.ts`）

新增 2 个字段，对应后端 `getAccountPage` 接口已返回的数据：

```typescript
signers: string[];                         // 当前账户已绑定的 signer 地址列表
signerPermissions: Record<string, string>; // signer 地址 → 权限掩码映射
```

### 2. 核心 Hook — `useEnsureIsolatedMarginSigner`

**文件**：`apps/web/src/hooks/useEnsureIsolatedMarginSigner.ts`

**职责**：监听 store 变化，当 `currentActiveAccount` 更新时，自动检查并添加逐仓 signer。

#### 数据来源

| 数据 | 来源 |
|------|------|
| `isolatedMarginSigner` | `useMetadataV2()` → `metadata.global.isolatedMarginSigner` |
| `isolatedMarginSignPermission` | `useMetadataV2()` → `metadata.global.isolatedMarginSignPermission` |
| 当前账户 signers 列表 | `useCurrentActiveAccount()` → `currentActiveAccount.signers` |
| accountId | `useCurrentActiveAccount()` → `currentActiveAccount.accountId` |
| EIP-712 domain: chainId | `useMetadataV2()` → `metadata.global.nativeChainId` |
| EIP-712 domain: verifyingContract | `useMetadataV2()` → `metadata.global.contractAddress` |
| embedded wallet 地址 | `useEmbeddedWallet()` → `embeddedWalletAddress` |

#### 核心逻辑

```typescript
export function useEnsureIsolatedMarginSigner() {
  const metadata = useMetadataV2();
  const currentActiveAccount = useCurrentActiveAccount();
  const { signTypedData } = useSignTypedData();
  const { embeddedWalletAddress } = useEmbeddedWallet(); // 复用已有 hook
  const setUserV2 = useUserSetUser();
  const isProcessingRef = useRef(false);
  const attemptedAccountsRef = useRef<Set<string>>(new Set()); // 防无限重试

  const isolatedMarginSigner = metadata?.global?.isolatedMarginSigner;
  const isolatedMarginSignPermission = metadata?.global?.isolatedMarginSignPermission;
  const nativeChainId = metadata?.global?.nativeChainId;
  const contractAddress = metadata?.global?.contractAddress;
  const accountId = currentActiveAccount?.accountId;
  const signers = currentActiveAccount?.signers;

  useEffect(() => {
    if (!accountId || !isolatedMarginSigner || !isolatedMarginSignPermission) return;
    if (!embeddedWalletAddress) return; // 等待 Privy 初始化完成
    if (isProcessingRef.current) return;
    if (attemptedAccountsRef.current.has(accountId)) return; // 同一账户只尝试一次

    const hasIt = signers?.some(
      s => s.toLowerCase() === isolatedMarginSigner.toLowerCase()
    );
    if (hasIt) return;

    const addSigner = async () => {
      isProcessingRef.current = true;
      attemptedAccountsRef.current.add(accountId);
      try {
        const nonce = clientIdToNonce(generateRandomClientId());
        const typedData = {
          types: {
            EIP712Domain: [
              { name: "name", type: "string" },
              { name: "version", type: "string" },
              { name: "chainId", type: "uint256" },
              { name: "verifyingContract", type: "address" },
            ],
            SetSignerPermissionsTxParams: [
              { name: "accountId", type: "uint64" },
              { name: "signer", type: "address" },
              { name: "mask", type: "uint256" },
              { name: "nonce", type: "uint256" },
            ],
          },
          primaryType: "SetSignerPermissionsTxParams" as const,
          domain: {
            name: "Sigla",
            version: "1",
            chainId: Number(nativeChainId || 0),
            verifyingContract: contractAddress as `0x${string}`,
          },
          message: {
            accountId: String(accountId),
            signer: isolatedMarginSigner as `0x${string}`,
            mask: String(isolatedMarginSignPermission),
            nonce: String(nonce),
          },
        };

        const { signature } = await signTypedData(typedData, {
          uiOptions: { showWalletUIs: false },
          address: embeddedWalletAddress,
        });

        const result = await updateAccountSignersApi({
          accountId,
          setSignerPermissions: {
            signer: isolatedMarginSigner,
            mask: isolatedMarginSignPermission,
            nonce,
            ethSignature: signature,
          },
        });

        // 更新 store 中的 signers
        if (result?.account) {
          setUserV2((state) => {
            if (state.currentActiveAccount) {
              state.currentActiveAccount.signers = result.account.signers;
              state.currentActiveAccount.signerPermissions = result.account.signerPermissions;
            }
          });
        }
      } catch (e) {
        captureException(e);
        console.error("[useEnsureIsolatedMarginSigner] failed:", e);
      } finally {
        isProcessingRef.current = false;
      }
    };

    addSigner();
  }, [accountId, signers, isolatedMarginSigner, isolatedMarginSignPermission, embeddedWalletAddress]);

  // accountId 变化时重置尝试记录，允许新账户重新检查
  useEffect(() => {
    if (accountId) {
      // 保留当前 accountId，清除其他过期记录（可选优化）
    }
  }, [accountId]);
}
```

#### 关键设计决策

- **使用 `useEmbeddedWallet`**：复用项目中已有的 hook，与 `useV2Onboarding` 保持一致，不重复手动查找 embedded wallet
- **`useRef` 防重复**：`isProcessingRef` 确保并发场景下只执行一次
- **`attemptedAccountsRef` 防无限重试**：同一 accountId 只尝试一次添加，避免 store 更新失败时的重试循环。accountId 变化时自动允许新账户检查
- **静默失败**：失败只 `captureException` + `console.error`，不弹 Toast，不阻塞用户
- **更新 store**：成功后将后端返回的最新 signers 写回 store，避免重复触发
- **完整依赖数组**：`[accountId, signers, isolatedMarginSigner, isolatedMarginSignPermission, embeddedWalletAddress]`，确保 Privy 初始化完成后和 metadata 加载后都能正确触发
- **EIP-712 schema**：完整写出 `EIP712Domain` 4 个字段，与 `UpdateSigners.tsx` 中的模式一致

### 3. 挂载位置

**文件**：`apps/web/src/modules/layout/components/UserUpdater.jsx`

在组件中添加一行 hook 调用：

```javascript
useEnsureIsolatedMarginSigner();
```

**零侵入** — 不修改任何现有逻辑，hook 自身通过 store 变化驱动。

### 4. 数据流

```
登录 / 刷新页面 / 切换账户
  → getUserInfoV2() 从 getAccountPage 拉取 account 数据（含 signers）
    → 写入 perpetuals-user store
      → useEffect 检测到 accountId + signers 变化
        → 判断缺失 isolatedMarginSigner
          → embedded wallet 静默 EIP-712 签名（SetSignerPermissionsTxParams）
            → 调用 updateAccountSignersApi
              → 成功：更新 store 中的 signers
              → 失败：captureException，静默处理
```

### 5. 覆盖场景

| 场景 | 触发路径 | 是否覆盖 |
|------|---------|---------|
| 首次登录（新用户） | account-onboard → getUserInfoV2() → store 更新 → useEffect | 是 |
| 刷新页面（记住我） | WS 连接 → getUserInfoV2() → store 更新 → useEffect | 是 |
| 子账户切换 | subaccount-switch-v2 → getUserInfoV2() → store 更新 → useEffect | 是 |
| 已有逐仓 signer | useEffect 检测到已存在 → 跳过 | 是（不重复添加） |

---

## 变更文件清单

| 文件 | 变更类型 | 说明 |
|------|---------|------|
| `packages/types/src/metadataV2.type.ts` | 修改 | `GlobalConfigV2` 新增 2 个字段 |
| `packages/types/src/entities.ts` | 修改 | `AccountInfo` 新增 2 个字段 |
| `apps/web/src/hooks/useEnsureIsolatedMarginSigner.ts` | 新增 | 核心 hook |
| `apps/web/src/modules/layout/components/UserUpdater.jsx` | 修改 | 添加 1 行 hook 调用 |
