# Spike：mobile 多 Privy 账户并存 + 免认证切换（B 档可行性）

- 日期：2026-10-14
- 分支：`spike/mobile-multi-user`（一次性 spike 屏 `app/spike-multi-user.tsx`，不合入）
- 设备：iPhone 17 simulator，`@privy-io/expo@0.73.1`
- Privy app `embedded_wallet_config.mode = user-controlled-server-wallets-only`（TEE：私钥在 Privy 服务端）

## 结论

**可行。** Privy SDK 自带 experimental 多用户模式，实测多个 embedded 用户可同机并存、免重新认证切换，
切换后 embedded 钱包签名归属正确，冷启保留。

⚠️ 该能力在 SDK 类型里标 `@experimental`，官方文档（docs.privy.io）检索不到——上生产前须向 Privy 确认支持状态 / 稳定性承诺。

## 接法

```ts
const client = createPrivyClient({ appId, clientId, supportedChains, sessions: { mode: "multi-user" } });
<PrivyProvider appId={appId} client={client} ...>
// hooks：useStoredUsers() → { users: {id}[] }；useSwitchUser() → switchUser({ userId })
```

`PrivyProviderProps` 本身没有 `sessions` 字段，必须走 `createPrivyClient` + `client` prop。

## 实测（R = 存量用户，B = 新邮箱用户）

| 项 | 结果 |
|---|---|
| 存量 single-user 登录态 → multi-user | 自动迁入 stored 并为 active，无需重登 |
| R 登录中再用邮箱 OTP 登录新用户 B | ✅ B 独立 id + 独立钱包（`createOnLogin` 照常自动建），R 留在 stored |
| 切换 R ⇄ B | ✅ 免认证，1.08–1.44s（含 refreshSession 网络往返 + embedded reload） |
| 切换后签名 | ✅ `eth_signTypedData_v4` recover 地址 = 当前用户钱包，全部 match |
| 现有 ReadIdentity 层 | ✅ 切换后 `readIdentity.address` 跟随 active 用户，无串台 |
| 冷启 | ✅ 恢复为**最后活跃**用户，stored 保留 |
| logout 当前用户 | 只移除当前用户；**activeUser=null，不自动落到剩余用户**；再 switch 免认证 |

## 坑

1. **已登录时不能建 guest**：hook 层拦 `Already logged in`；core 层服务端拒 `Cannot link a guest account to an existing logged-in user`。邮箱 OTP 登录不受影响（multi-user 下登录走 `fetchForLogin`，不带当前用户 token）。产品「添加账户」不走 guest，无影响。
2. **同一身份登录 = 同一用户**：用已存在用户的邮箱登录返回同一 `did`，不会新增（`forsigner@gmail.com` 即 R）。添加账户 UI 要处理「这个账户已在列表里」。
3. **没有「删除非当前用户」API**：只能 switch 过去再 logout。
4. **logout 后无 active**：产品需在删账户后自行选下一个账户（或回登录页）。
5. SecureStore key 由 SDK 把 `[:/]` 转 `-`（`privy:active-user` → `privy-active-user`）；直接操作 `SecureStorageAdapter` 要自己转义。
6. 切换期间约 1s 窗口：refreshSession 失败时 SDK 会 `destroyLocalState`（清掉该用户），需要错误态 UI。

## 未覆盖（进 ADR / 实现票）

- 外部钱包（Reown）账户与 Privy 账户混合列表：Reown 单连接，切到外部钱包账户的「master 不在线」语义（agent key 已按 `网络+master` 隔离，可下单；master 签名动作需重连）。
- 切换时各 context 的按地址缓存 / WS 用户订阅 / store 清理（防串号）——本 spike 只验了 ReadIdentity 层。
- 登出语义拆分：「切换」保留 agent key，「删除账户」才删（现 `MobileAccountProvider` 登出即删，SIGLA-1398 包 D）。
- `lastIdentityStore` 单条记录 → 账户列表。
- refresh token 过期（长期未用账户）时的重新认证流。
- Android。
