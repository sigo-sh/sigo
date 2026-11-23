import type { SignRequestKind, SignRequestStatus } from "./signRequest";

/**
 * 手机看到的一条待签请求（server `phoneView` 的线格式解码后）。payload 原样，由
 * `decodePhoneSignPayload` 按契约解出后交金库；发起端露设备类型、名字、城市与是否同网。
 */
export interface PhoneSignRequest {
  readonly requestId: string;
  readonly kind: SignRequestKind;
  readonly payload: unknown;
  readonly initiator: {
    readonly client: "web" | "desktop";
    readonly deviceLabel: string | null;
    /** server 报的电脑所在「城市, 国家」；拿不到为 null（ADR-0250 §5 非签名上下文）。 */
    readonly city: string | null;
    /** 电脑与本机是否同一出口网络（server 按本机连接算）；判定不了为 null，原生按异网警示。 */
    readonly sameNetwork: boolean | null;
  };
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly status: SignRequestStatus;
}
