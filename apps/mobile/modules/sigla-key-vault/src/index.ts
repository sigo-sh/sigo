// sigla-key-vault 原生模块的 JS 入口（壳内消费）。`createNativeKeyVault` 是 contexts/wallet 的 KeyVault adapter。
export { SiglaKeyVault } from "./SiglaKeyVault";
export type {
  BackupSession,
  BiometryKind,
  DeviceSecurityStatus,
  SecretInputKind,
  VaultBatchStep,
  VaultCctpDepositIntent,
  VaultEntry,
  VaultEntryKind,
  VaultEvmTransaction,
  VaultPairingContext,
  VaultSignedTransaction,
  VaultStepSignature,
  VaultWalletImport,
} from "./SiglaKeyVault";
export { toKeyVaultError } from "./keyVaultError";
export type { DerivedAccountWithSignIn, SignInPreauthorization } from "./signInPreauthorization";
export { createNativeKeyVault } from "./nativeKeyVault";
export type { KeyVaultAuthReasons, NativeKeyVault } from "./nativeKeyVault";
export {
  mnemonicDisplayHeight,
  MnemonicDisplayView,
  mnemonicVerifyHeight,
  MnemonicVerifyView,
  PRIVATE_KEY_DISPLAY_HEIGHT,
  PrivateKeyDisplayView,
} from "./MnemonicViews";
export type {
  MnemonicDisplayViewProps,
  MnemonicSessionErrorEvent,
  MnemonicVerifyViewProps,
  MnemonicViewColors,
  PrivateKeyDisplayViewProps,
} from "./MnemonicViews";
export { PasswordInputView, passwordInputHeight } from "./PasswordInputView";
export type {
  PasswordInputMode,
  PasswordInputState,
  PasswordInputViewHandle,
  PasswordInputViewProps,
} from "./PasswordInputView";
export { SecretInputView } from "./SecretInputView";
export type {
  SecretInputStateEvent,
  SecretInputViewHandle,
  SecretInputViewProps,
} from "./SecretInputView";
