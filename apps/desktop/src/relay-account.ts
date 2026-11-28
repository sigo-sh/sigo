import { rmSync } from "node:fs";
import { join } from "node:path";

import { AccountSessionExpired, GrantRefused } from "@sigo/accounts/client";
import { deviceKeySchema, isRelayId, type DeviceKey } from "@sigo/relay/contract";

// 渲染进程经 Web 的中继客户端打开账号下其他电脑（SIGO-167、ADR-0014）：设备钥在渲染进程所在 session 分区的
// IndexedDB 里（不可导出），中继连接也由渲染进程自己开。账号 Bearer 仍只在主进程，渲染进程经 IPC 只能拿到：
// - 中继放行隧道用的账号 JWT（15 分钟，只证明账号，不能当 AccessSession 或账号会话用）；
// - 为它自己出示的设备公钥代签的一次性 BootstrapGrant（60 秒、只对那台电脑有效）。
// 账号会话的其余能力（读写账号、删号、签「添加手机」码）不开放给这条路径。

/** 主进程经账号会话代办的两件事；由 `DesktopAccount` 提供。 */
export interface RelayAccountSource {
  relayCredential(signal: AbortSignal): Promise<string | undefined>;
  issueGrant(environmentId: string, key: DeviceKey, signal: AbortSignal): Promise<string>;
}

/** 代签结果：账号不肯签或会话已失效统一回 `not_in_account`，不把错误详情交给渲染进程。 */
export type RelayGrantReply = { grant: string } | { refused: "not_in_account" };

const ACCOUNT_TIMEOUT_MS = 15_000;

/** 中继放行用的账号 JWT；未登录或会话已失效时为 null。 */
export async function readRelayCredential(
  account: Pick<RelayAccountSource, "relayCredential">,
): Promise<string | null> {
  return (await account.relayCredential(AbortSignal.timeout(ACCOUNT_TIMEOUT_MS))) ?? null;
}

/** 为渲染进程出示的设备公钥申请 grant；参数来自 IPC，先按外部输入校验，不合法直接抛错、不请求账号服务。 */
export async function issueRelayGrant(
  account: Pick<RelayAccountSource, "issueGrant">,
  environmentId: unknown,
  key: unknown,
): Promise<RelayGrantReply> {
  const device = deviceKeySchema.strict().safeParse(key);
  if (!isRelayId(environmentId) || !device.success) throw new Error("Invalid grant request.");
  try {
    return {
      grant: await account.issueGrant(
        environmentId,
        device.data,
        AbortSignal.timeout(ACCOUNT_TIMEOUT_MS),
      ),
    };
  } catch (error) {
    if (error instanceof GrantRefused || error instanceof AccountSessionExpired)
      return { refused: "not_in_account" };
    throw error;
  }
}

/**
 * 升级前主进程用 safeStorage 存的各电脑设备钥（`remote-devices.bin`）：不再读取，启动时删掉。
 * 桌面在那些电脑上按新设备经 grant 重新接入（ADR-0014「后果」），不写兼容层。
 */
export function forgetLegacyDeviceKeys(userData: string): void {
  rmSync(join(userData, "remote-devices.bin"), { force: true });
}
