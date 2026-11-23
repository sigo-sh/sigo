import { z } from "zod";

// apps/bot 的 bot / Routine 写入口的调用方入参（ADR-0319 §4：客户端输入严格，`z.strictObject` 到每一层）。由 TS 编译器从 domain 请求
// schema 的 `z.input` 生成；长度 / 时区 / 币种 / 间隔等业务规则仍由 domain schema 在 handler 里复验。

/** 头像（形状 × 颜色）。 */
export const botAvatarInputSchema = z.strictObject({
  shape: z.enum([
    "coin",
    "candles",
    "bull",
    "bear",
    "diamond",
    "rocket",
    "bolt",
    "shield",
    "bell",
    "hourglass",
    "pie",
    "trend",
    "whale",
    "goldbar",
    "coins",
  ]),
  color: z.enum([
    "red",
    "orange",
    "amber",
    "green",
    "teal",
    "cyan",
    "blue",
    "indigo",
    "violet",
    "fuchsia",
    "pink",
    "slate",
  ]),
});

export const createBotInputSchema = z.strictObject({
  name: z.string(),
  instructions: z.string().optional(),
  avatar: botAvatarInputSchema.optional(),
});

export const updateBotInputSchema = z.strictObject({
  name: z.string().optional(),
  instructions: z.string().optional(),
  avatar: botAvatarInputSchema.optional(),
  notificationsMuted: z.boolean().optional(),
});

export const fromTemplateInputSchema = z.strictObject({
  templateKey: z.enum(["morning_brief", "risk_watch", "trade_review"]),
  timeZone: z.string(),
  copy: z
    .strictObject({
      name: z.string(),
      instructions: z.string(),
      routineName: z.string(),
      task: z.string(),
    })
    .optional(),
});
