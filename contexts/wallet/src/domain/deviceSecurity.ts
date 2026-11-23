// 设备安全门（ADR-0177 决策 6）：创建 / 导入本地钱包前的硬门。
// 判官只有一个——原生金库（它知道自己是不是 Debug 包、是不是模拟器）。JS 侧只预判「锁屏密码」这一条可引导的原因，
// 硬件级别不在 JS 重复判：重复判就得在 JS 复刻原生的构建档放行规则，两边迟早不一致。

/**
 * 密钥包裹的硬件级别（Android 探测 StrongBox → TEE；iOS 的 Keychain 数据保护密钥由 Secure Enclave 守，报 `tee`）。
 *
 * - `software` = 软件级 keystore / 无硬件密封，但当前构建允许创建（ADR-0177：仅 Debug + 模拟器 / 模拟机）
 * - `softwareRefused` = 同样无硬件保护，且金库拒绝创建 / 导入（Release 或非模拟器上的软件级）
 *
 * 无锁屏是另一道检查（`deviceNotSecure`）。级别由原生上报，JS 不复刻构建档放行规则。
 */
export type VaultSecurityLevel = "strongBox" | "tee" | "software" | "softwareRefused";

export type DeviceSecurityRejection =
  /** 设备未设锁屏密码：引导先去系统设置设密码。 */
  | "deviceNotSecure"
  /** 无硬件级密钥保护且当前构建拒建。 */
  | "securityLevelRefused";
