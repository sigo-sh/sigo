import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";

import {
  COMPUTER_BAN_REASONS,
  type ComputerBanDirection,
  type ComputerBanReason,
} from "@sigla/execution-target/server";

import type { BotEnv } from "../../app";
import { methodGate } from "../../http";

/** 服务端生成的 UUID（所有者 id = `BotOwner` DO 名）：只放行 UUID 形状，防路径注入。 */
const OWNER_ID_PATTERN = /^[0-9a-f-]{36}$/i;

const ComputerBanCommandSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("ban"), reason: z.enum(COMPUTER_BAN_REASONS) }),
  z.strictObject({ action: z.literal("unban") }),
]);
type ComputerBanCommand = z.output<typeof ComputerBanCommandSchema>;

/**
 * `POST /internal/computer-admin/:ownerId`：运营按所有者封禁 / 解封云电脑（SIGLA-2207，ADR-0256 §7 / ADR-0258 §2 §4）。
 * body = `{ action: "ban", reason }` 或 `{ action: "unban" }`；封禁写 `BotComputer` 存储、立即销毁实例（文件保留），
 * 之后 `computer__*` 回 `computer_unavailable`，聊天不受影响；两个方向都落所有者级审计 `computer_banned`。
 *
 * 🔒 鉴权形态（本票定）：Worker secret `COMPUTER_ADMIN_TOKEN` + `Authorization: Bearer <token>` 定长比较；secret 没录
 * （空 / 缺）= 入口不存在，一律 404（不暴露入口存在与否）。与 archive probe 的差别：**不按 `SIGLA_ENV` 关掉生产**——封禁正是
 * 在生产处置滥用，故 staging / 生产都可用，只由 secret 是否录入决定。
 */
export const computerAdminRoute = new Hono<BotEnv>().all(
  "/internal/computer-admin/:ownerId",
  methodGate("POST"),
  async (c) => {
    const token = c.env.COMPUTER_ADMIN_TOKEN;
    if (
      token === undefined ||
      token === "" ||
      !sameSecret(c.req.header("Authorization") ?? "", `Bearer ${token}`)
    ) {
      throw new HTTPException(404, { message: "NOT_FOUND" });
    }
    const ownerId = c.req.param("ownerId");
    if (!OWNER_ID_PATTERN.test(ownerId))
      throw new HTTPException(400, { message: "INVALID_OWNER_ID" });
    const command = ComputerBanCommandSchema.safeParse(await c.req.json().catch(() => null));
    if (!command.success) throw new HTTPException(400, { message: "INVALID_COMMAND" });
    const ban = await c.env.BOT_OWNER.getByName(ownerId)
      .executionTarget()
      .adminSetComputerBan(commandOf(command.data));
    if (ban === "owner_not_found") throw new HTTPException(404, { message: "OWNER_NOT_FOUND" });
    c.header("Cache-Control", "no-store");
    return c.json({
      banned: ban !== null,
      reason: ban?.reason ?? null,
      at: ban?.at ?? null,
    });
  },
);

function commandOf(command: ComputerBanCommand): {
  readonly direction: ComputerBanDirection;
  readonly reason: ComputerBanReason;
} {
  // 解封也带一个理由码进审计（运营侧处置记录格式统一）；用 `other` 表示「不再限制」。
  return command.action === "ban"
    ? { direction: "ban", reason: command.reason }
    : { direction: "unban", reason: "other" };
}

/** 定长比较（逐字节异或），不因首个不同字节提前返回。 */
function sameSecret(given: string, expected: string): boolean {
  const a = new TextEncoder().encode(given);
  const b = new TextEncoder().encode(expected);
  if (a.byteLength !== b.byteLength) return false;
  let diff = 0;
  for (let i = 0; i < a.byteLength; i += 1) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}
