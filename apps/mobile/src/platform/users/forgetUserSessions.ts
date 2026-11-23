import { userProfileQueryKeyMatchesWallet } from "@sigla/users/shell";

import { mobileQueryClient } from "../query/mobileQueryClient";
import { mobileUserSession } from "./mobileUserSession";

/**
 * 移除钱包 / 重置钱包时清该地址的会话（SIGLA-1631）。
 *
 * 走 controller 而不是单删存储：若该地址正好是当前绑定身份，内存里的本人资料与在途请求也要
 * 立即作废（会话版本自增）；否则会在「账户已移除」之后继续显示旧资料。
 *
 * 本机凭据（canonical 记录 + 旧「网络 × 地址」键）的删除归安全存储 adapter：
 * `forgetWallet` 一路 await 到它，任何一条删失败都向上抛，聚合进 `forgetAccountLocalState`
 * 的既有失败反馈（「有些数据没清干净」），不谎称已清理；远端撤销仍只后台尽力，不阻塞本机。
 *
 * 旧键不读取、不迁移（token 无法绑定 API origin），受影响用户重新登录一次即可。
 */
export async function forgetUserSessions(address: string): Promise<void> {
  try {
    await mobileUserSession.forgetWallet(address);
  } finally {
    // 移除 / 重置的是哪个钱包就清哪个钱包的资料——包括当前不活跃、但本次 App 内读过的钱包。
    // 本机凭据即使没删干净，内存资料也不能继续展示（失败由本机清理错误原样上报）。
    mobileQueryClient.removeQueries({
      predicate: (query) => userProfileQueryKeyMatchesWallet(query.queryKey, address),
    });
  }
}
