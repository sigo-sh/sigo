import { Hono } from "hono";

import { mountEndpoint } from "@sigla/contract-kit/hono";
import { computerEndpoint, resetComputerEndpoint } from "@sigla/execution-target/contract";

import type { BotEnv } from "../app";
import { open, ownerStub } from "./session";

// 云电脑的所有者级动作（SIGLA-2206，ADR-0254 §7 / ADR-0258 §2）：Bot 设置「云电脑」区读状态、重置。一台电脑归所有者、
// 名下 bot 共用，故不挂 `/bots/:botId`。
export const computerRoutes = new Hono<BotEnv>();

/** `GET /computer` → `ComputerSettingsView`（状态 + 最近一次重置）。 */
mountEndpoint(
  computerRoutes,
  computerEndpoint,
  async (_input, c) => {
    const { owner, stub } = ownerStub(c);
    return stub.executionTarget().computerView(owner);
  },
  open,
);

/**
 * `POST /computer/reset` → 204：销毁实例、删 snapshot 与 R2 工作区备份 / 上传暂存，产物保留；在跑的命令回 `computer_reset`，
 * Run 不中止。二次确认在客户端；落所有者级审计（`bot_id` 为空，记触发 client）。
 */
mountEndpoint(
  computerRoutes,
  resetComputerEndpoint,
  async (_input, c) => {
    const { owner, stub } = ownerStub(c);
    await stub.executionTarget().resetComputer(owner);
    return undefined;
  },
  open,
);
