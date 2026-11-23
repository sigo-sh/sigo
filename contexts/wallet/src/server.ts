// `@sigla/wallet/server`：React-free 门（无 headless / zustand），只给 Worker 壳与其它 context。消费方：
// - contexts/account（application / domain 判备份态、认金库失败），跨 context 只取纯谓词与失败契约。
// 两壳的非渲染代码走 `/shell`。
export { isBackedUp } from "./domain/localWallet";
export { KeyVaultError } from "./application/keyVaultError";
export { isBackupSecretEntry } from "./application/localWalletCommands";
