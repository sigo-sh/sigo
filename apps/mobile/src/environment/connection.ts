import type { DeviceSigner, EnvironmentReply } from "@sigo/access/client";

// 手机到环境的连接：经中继打开账号下的电脑（端到端加密隧道）。
// 上层的环境 API（证明、终端数据通道）只认这个接口，不关心字节走哪条路。
// 回复、错误与签名钥的形状和桌面主进程共用（@sigo/access/client）。

export {
  EnvironmentError,
  expectOk,
  readJson,
  type DeviceSigner,
  type EnvironmentPost,
  type EnvironmentReply,
} from "@sigo/access/client";

/** Inbox 写入在发送前失去发起操作时的连接，确定没有送达。 */
export class InboxConnectionChanged extends Error {}

/** 终端数据通道的隧道（ADR-0028）：下行记录字节分块不按记录对齐；上行一次一条或多条完整记录。 */
export interface RecordsTunnel {
  head: { status: number };
  body: AsyncIterable<Uint8Array>;
  send(message: Uint8Array): Promise<void>;
  close(): void;
}

/**
 * 一条 AccessSession 上的请求：环境的挑战绑定签发时的会话，取挑战与出示证明必须走同一个租约，
 * 期间别处重新接入换了连接的当前会话也不受影响。
 */
export interface SessionLease {
  post: EnvironmentConnection["post"];
  openRecords?: EnvironmentConnection["openRecords"];
}

export interface EnvironmentConnection {
  /** 连接身份：服务与环境 id；用于设备钥的存储键。 */
  readonly id: string;
  post: (
    path: string,
    body: object,
    signal: AbortSignal,
    beforeSend?: () => void,
  ) => Promise<EnvironmentReply>;
  /** 打开终端数据通道：`proof` 是 observe 用途持钥证明的 JSON。 */
  openRecords?: (proof: string, signal: AbortSignal) => Promise<RecordsTunnel>;
  /** 本设备在这台环境上的签名钥。 */
  device(): Promise<DeviceSigner | undefined>;
  /** 租下当前会话：带持钥证明的请求（取挑战 + 出示证明）整个走这个租约。 */
  lease(): SessionLease;
  /**
   * 建立 AccessSession：已受信设备凭自己的密钥连接；新设备先请账号服务代签 grant。
   * 同时发起的接入合并成一次；`stale` 是被拒请求用的租约，连接在那之后已换过会话时不再接入、直接返回。
   * 无法接入时抛 EnvironmentError(401) 或 AccessRefused。
   */
  join(signal: AbortSignal, stale?: SessionLease): Promise<void>;
}
