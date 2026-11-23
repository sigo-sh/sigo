import type { z } from "zod";

/** Worker 验过会话后由内部头交给会话 / 收件箱 DO 的连接者 user_id（DO 自己再核成员）。不进 DO 文件：路由在 node 池单测里也要加载。 */
export const CHANNEL_USER_HEADER = "x-sigla-social-user";
/** 连接者当前的已读回执开关（SOCIAL_DB 设置快照，SIGLA-2136）：`"0"` / `"1"`，缺省 = 不改 DO 里的镜像。 */
export const CHANNEL_READ_RECEIPTS_HEADER = "x-sigla-social-read-receipts";
/** Worker 验过群票据后交给扇出分片的连接身份（JSON：groupId / userId / role）。分片不再验签。 */
export const GROUP_CONNECTION_HEADER = "x-sigla-group-connection";

/** 扇出分片 DO 名：`groupId:shardIndex`。 */
export function groupFanoutName(groupId: string, shard: number): string {
  return `${groupId}:${shard}`;
}

/**
 * WS 客户端帧按契约 schema 严格解析（ADR-0319 §4）。不合契约时带得出请求号就回拒绝：入参里能定位到的字段给领域原有的
 * 拒绝码（如卡片 → `INVALID_CARD`、图片票据 → `INVALID_ATTACHMENT`，壳按码选文案），其余 `BAD_REQUEST`；
 * 请求号都拿不到就丢掉。业务校验（长度、时限、权限）仍在 DO 的用例里。
 */
export function parseClientFrame<S extends z.ZodType, E extends string>(
  schema: S,
  value: unknown,
  fieldErrors: Readonly<Record<string, E>>,
):
  | { readonly ok: true; readonly frame: z.output<S> }
  | { readonly ok: false; readonly id: string | null; readonly error: E | "BAD_REQUEST" } {
  const parsed = schema.safeParse(value);
  if (parsed.success) return { ok: true, frame: parsed.data };
  const raw = (value as { readonly id?: unknown } | null)?.id;
  const id = typeof raw === "string" && raw.length > 0 && raw.length <= 64 ? raw : null;
  for (const issue of parsed.error.issues) {
    const field = issue.path[0] === "params" ? issue.path[1] : undefined;
    if (typeof field === "string" && Object.hasOwn(fieldErrors, field))
      return { ok: false, id, error: fieldErrors[field]! };
  }
  return { ok: false, id, error: "BAD_REQUEST" };
}

/** 在 DO 里回一帧（连接已断就算了：客户端重连后按幂等键重发 / 按事件日志补状态）。 */
export function sendFrame(ws: WebSocket, frame: unknown): void {
  try {
    ws.send(JSON.stringify(frame));
  } catch {
    // 连接已断。
  }
}
