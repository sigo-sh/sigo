import { Hono } from "hono";

import { mountEndpoint } from "@sigla/contract-kit/hono";
import {
  killSwitchEndpoint,
  saveTradingPolicyEndpoint,
  tradingPolicyEndpoint,
} from "@sigla/trade-execution/contract";

import type { ExecutionEnv } from "../app";
import { HttpError } from "../http";
import { open, ownerOf } from "./session";

/**
 * 交易策略与 kill switch（SIGLA-1833，ADR-0218 §2 / §3）。查看与收紧三端都可以；调松（切闸内自动、调高额度 / 预算 / 价格保护
 * / 杠杆、扩白名单）与解除 kill switch 只在手机会话，Web / 桌面回 403 `PHONE_REQUIRED`（判定在 DO 按会话 `client` 做，
 * 不信客户端自报）。拉下 kill switch 三端都能。失败体恒 `{ error, … }`。
 */
export const tradingPolicyRoutes = new Hono<ExecutionEnv>();

mountEndpoint(
  tradingPolicyRoutes,
  tradingPolicyEndpoint,
  async (_input, c) => {
    const { owner, stub } = ownerOf(c);
    return stub.tradingPolicyView(owner);
  },
  open,
);

/** 200 视图 | 422 `INVALID_POLICY`（`field` / `message`）| 403 `PHONE_REQUIRED`（`loosened` = 调松了哪些维度）。 */
mountEndpoint(
  tradingPolicyRoutes,
  saveTradingPolicyEndpoint,
  async ({ policy }, c) => {
    const { owner, stub } = ownerOf(c);
    const result = await stub.updateTradingPolicy(owner, policy);
    if (result.ok) return result.view;
    if (result.error === "phone_required")
      throw new HttpError(403, "PHONE_REQUIRED", { loosened: result.loosened });
    throw new HttpError(422, "INVALID_POLICY", { field: result.field, message: result.message });
  },
  open,
);

/** 200 视图 | 403 `PHONE_REQUIRED`（非手机解除）。 */
mountEndpoint(
  tradingPolicyRoutes,
  killSwitchEndpoint,
  async ({ engaged }, c) => {
    const { owner, stub } = ownerOf(c);
    const result = await stub.setKillSwitch(owner, engaged);
    if (!result.ok) throw new HttpError(403, "PHONE_REQUIRED");
    return result.view;
  },
  open,
);
