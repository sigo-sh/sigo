import { WorkerEntrypoint } from "cloudflare:workers";

import { sessionRevokeRpcContract, type SessionRevokeRpcContract } from "@sigla/bot/contract";
import { parseRpcInput, type RpcContract, type RpcInput } from "@sigla/contract-kit";
import type { TraceCarrier, TracedRpc } from "@sigla/observability";
import { withRpcSpan } from "@sigla/observability/cloudflare";

import type { Env } from "../bindings";

// 命名 RPC 入口 `SessionRevokeRpc`（SIGLA-1906，ADR-0310）：apps/server 结束会话（登出 / 撤会话 / 撤设备 / 配对顶替）后经
// service binding 推过来，按所有者转进 BotOwner DO 关掉挂在这些会话上的聊天连接。与 bot → server 的 `SessionRpc` 各管一个方向；
// 线上契约 `sessionRevokeRpcContract` 住 `@sigla/bot/contract`（ADR-0319，对象入参宽进）。命名入口只对同账户的 service binding
// 可达、不对公网。

// 末位参数是调用方的 `TraceCarrier`（ADR-0317 §4，SIG-56）：方法体在它的 trace 下开 span，`TracedRpc` 在 tsc 层面拦住漏掉的方法。
export class SessionRevokeRpc
  extends WorkerEntrypoint<Env>
  implements RpcContract<SessionRevokeRpcContract>, TracedRpc<SessionRevokeRpc>
{
  closeSessions(
    input: RpcInput<SessionRevokeRpcContract, "closeSessions">,
    trace: TraceCarrier,
  ): Promise<undefined> {
    return withRpcSpan(trace, "SessionRevokeRpc.closeSessions", async () => {
      // 形状对不上（非 UUID 的所有者等）直接抛，不为它建 DO。
      const request = parseRpcInput(sessionRevokeRpcContract, "closeSessions", input);
      if (request.sessionIds.length > 0)
        await this.env.BOT_OWNER.getByName(request.userId)
          .owner()
          .closeSessions(request.sessionIds);
      return undefined;
    });
  }
}
