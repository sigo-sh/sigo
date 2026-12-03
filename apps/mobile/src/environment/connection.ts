import type { DeviceSigner, EnvironmentReply } from "@sigo/access/client";
import type { TerminalImageUpload } from "@sigo/terminals/client";

// 手机到环境的连接：经中继打开账号下的电脑（端到端加密隧道）。
// 上层的环境 API（证明、观察、接管）只认这个接口，不关心字节走哪条路。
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

export interface EnvironmentConnection {
  /** 连接身份：服务与环境 id；用于设备钥的存储键。 */
  readonly id: string;
  post: (
    path: string,
    body: object,
    signal: AbortSignal,
    beforeSend?: () => void,
  ) => Promise<EnvironmentReply>;
  openImageUpload?: (signal: AbortSignal) => Promise<TerminalImageUpload>;
  /** 本设备在这台环境上的签名钥。 */
  device(): Promise<DeviceSigner | undefined>;
  /**
   * 建立 AccessSession：已受信设备凭自己的密钥连接；新设备先请账号服务代签 grant。
   * 无法接入时抛 EnvironmentError(401) 或 AccessRefused。
   */
  join(signal: AbortSignal): Promise<void>;
}
