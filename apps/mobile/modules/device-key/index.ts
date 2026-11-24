import { requireNativeModule } from "expo";

// 原生设备钥模块（iOS Secure Enclave / Android Keystore）。私钥在硬件里生成、签名，永不出现在
// JS 或应用内存；跨桥只传公钥与签名。返回值是原生边界的外部输入，由 src/environment/device-key.ts 校验。

/** 密钥所在的保护层级；模拟器没有 Secure Enclave 时为 simulatorKeychain。 */
export type DeviceKeyLevel =
  | "secureEnclave"
  | "strongBox"
  | "trustedEnvironment"
  | "software"
  | "simulatorKeychain";

export interface NativeDeviceKey {
  /** 未压缩公钥 `04‖X‖Y`（65 字节）的标准 base64。 */
  publicKey: string;
  level: DeviceKeyLevel;
  /** 原生侧实际尝试导出私钥的结果；硬件钥恒为 false，只有模拟器的钥串回退为 true。 */
  privateKeyExportable: boolean;
}

interface DeviceKeyModule {
  getKey(alias: string): Promise<NativeDeviceKey | null>;
  /** 已有则返回已有；原生侧加锁，同一别名并发调用不会生成两把。 */
  getOrCreateKey(alias: string): Promise<NativeDeviceKey>;
  /** 对 base64 消息做 ECDSA P-256 / SHA-256 签名，返回 X9.62 DER 的 base64。 */
  sign(alias: string, message: string): Promise<string>;
}

export const DeviceKeyNative = requireNativeModule<DeviceKeyModule>("HerdbeatDeviceKey");
