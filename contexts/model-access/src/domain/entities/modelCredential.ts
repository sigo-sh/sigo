import type { CredentialStatus, PresetProvider, ProviderRegion } from "@sigla/agent-tooling";

import type { CustomEndpoint } from "../value-objects/model/customEndpoint";

/**
 * 模型凭证的可回读面：只有 provider、末 4 位、状态与（自定义端点的）地址和模型。明文 key 永不出 DO；
 * 密文信封只在 DO 内存里解密发请求的那一刻用到（SIGLA-1635）。
 */
interface ModelCredentialBase {
  readonly id: string;
  readonly keyLast4: string;
  readonly kekVersion: number;
  readonly status: CredentialStatus;
  readonly statusChangedAt: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** 预设服务商的凭证：每家至多一份，地址与模型白名单由目录给。 */
export interface PresetModelCredential extends ModelCredentialBase {
  readonly provider: PresetProvider;
  /** 验活时先通过的区域，模型调用都发到那里。null = 这家不分区。 */
  readonly region: ProviderRegion | null;
  readonly endpoint: null;
}

/** 自定义端点的凭证（SIGLA-1996）：可有多份，地址和模型由用户填。 */
export interface CustomEndpointCredential extends ModelCredentialBase {
  readonly provider: "custom";
  readonly region: null;
  readonly endpoint: CustomEndpoint;
}

export type ModelCredential = PresetModelCredential | CustomEndpointCredential;

/** 一个模型槽选中的「凭证 + 模型 id」。 */
export interface ModelSlotChoice {
  readonly credentialId: string;
  readonly modelId: string;
}

/** 所有者的两个模型槽，可跨凭证（ADR-0241）；巡检槽同对话槽 = 两边选择相同。 */
export interface ModelSlots {
  readonly chat: ModelSlotChoice;
  readonly check: ModelSlotChoice;
}
