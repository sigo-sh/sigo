import { NativeModule, requireNativeModule } from "expo";

// 审批密钥原生模块的 JS 门面（SIGLA-2252，规格 §4.4）：入参 / 出参都是标准 base64；规范字节由调用方给。
// `hardware`：iOS `secure_enclave`（模拟器 `software`，仅开发用）；Android `strongbox` | `tee`（只有软件实现时原生直接拒绝）。

export type ApprovalKeyHardware = "secure_enclave" | "strongbox" | "tee" | "software";

declare class SiglaApprovalKeyModule extends NativeModule {
  /** 取（没有就生成）审批公钥：未压缩 P-256（65 字节）。 */
  publicKey(tag: string): Promise<{ publicKey: string; hardware: ApprovalKeyHardware }>;
  /** ECDSA P-256 SHA-256，回 DER；没有密钥抛 `no_key`。 */
  sign(tag: string, message: string): Promise<string>;
  hmacSha256(key: string, message: string): Promise<string>;
  deleteKey(tag: string): Promise<void>;
}

export const SiglaApprovalKey = requireNativeModule<SiglaApprovalKeyModule>("SiglaApprovalKey");
