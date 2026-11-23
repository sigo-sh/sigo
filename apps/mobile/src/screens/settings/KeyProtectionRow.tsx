import { Platform } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { useVaultSecurityLevel, type VaultSecurityLevel } from "@sigla/wallet";

import { keyVault } from "../../platform/key-vault/keyVault";
import { SettingsRow } from "../../ui";

interface KeyProtectionCopy {
  readonly value: string;
  readonly sub?: string;
}

/**
 * Security 页 Wallet 组的只读行（SIGLA-1494 / SIGLA-1512，审计包 L-21）：本机密钥包裹级别，与当前账户来源无关、恒显。
 * iOS 的 `tee` = Keychain 数据保护密钥由 Secure Enclave 守；Android 分 StrongBox / TEE。
 * `software` = 软件级 keystore 且原生已放行创建（Debug 模拟器）；`softwareRefused` 才是真不可用。
 * 级别由原生上报，这里只展示、不探测、不复刻构建豁免判定。
 */
export function KeyProtectionRow() {
  const { t } = useLingui();
  const level = useVaultSecurityLevel(keyVault).data;

  const describe = (current: VaultSecurityLevel): KeyProtectionCopy => {
    switch (current) {
      case "strongBox":
        return { value: "StrongBox", sub: t`Keys are sealed in a dedicated security chip` };
      case "tee":
        return Platform.OS === "ios"
          ? { value: "Secure Enclave", sub: t`Keys are sealed by the device's secure hardware` }
          : { value: "TEE", sub: t`Keys are sealed in the device's trusted execution environment` };
      case "software":
        return {
          value: t`Software`,
          sub: t`Keys use software-level protection without hardware sealing`,
        };
      case "softwareRefused":
        return {
          value: t`Not supported`,
          sub: t`This device has no hardware key protection, so on-device wallets are unavailable`,
        };
    }
  };
  const copy = level === undefined ? null : describe(level);

  return (
    <SettingsRow
      label={t`Key protection`}
      sub={copy?.sub}
      value={copy?.value ?? "—"}
      testID="key-protection-row"
    />
  );
}
