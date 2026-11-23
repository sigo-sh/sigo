import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";

import { usageEndpoint } from "@sigla/bot/contract";
import { resolveUsageWindow } from "@sigla/bot/server";
import { mountEndpoint } from "@sigla/contract-kit/hono";

import type { BotEnv } from "../app";
import { open, ownerStub } from "./session";

/**
 * `GET /usage?from&to`（UTC 日 `YYYY-MM-DD`，闭区间；缺省含今天的近 7 日、跨度 ≤ 90 天）→ 按日 × bot 的 token 与约花费 +
 * 合计（SIGLA-1665）。只读会话所属所有者自己的 DO，路径 / 参数里没有任何能指向别的所有者的东西。今日配额余量走 `GET /quota`。
 */
export const usageRoute = new Hono<BotEnv>();

mountEndpoint(
  usageRoute,
  usageEndpoint,
  async ({ from, to }, c) => {
    const resolved = resolveUsageWindow({ from, to }, new Date());
    if (!resolved.ok) throw new HTTPException(400, { message: resolved.error });
    const { owner, stub } = ownerStub(c);
    return stub.owner().usageView(owner, resolved.window);
  },
  open,
);
