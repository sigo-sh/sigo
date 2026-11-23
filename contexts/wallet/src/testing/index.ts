/** @sigla/wallet/testing —— Wallet context 测试摆设：内存 fake 密钥金库（记录调用与策略档）+ 内存仓储。 */
export {
  createFakeCloud,
  createFakeKeyVault,
  type FakeCloud,
  type FakeCloudFile,
  type FakeDeviceSecurityPolicy,
  type FakeKeyVault,
  type FakeKeyVaultOptions,
  type KeyVaultCall,
  type KeyVaultMethod,
  type SecretInputKind,
} from "./fakeKeyVault";
export {
  createMemoryLocalWalletRepository,
  type MemoryLocalWalletRepository,
} from "./memoryLocalWalletRepository";

// —— 测试摆设 re-export ——（壳 / 下游测试构造失败、装配命令、直接验纯投影用；生产代码经 `.` 门的读模型 hook）
export { KeyVaultError } from "../application/keyVaultError";
export {
  createLocalWalletCommands,
  restorableBackupCount,
} from "../application/localWalletCommands";
export { localWalletViewOf } from "../domain/localWalletView";
