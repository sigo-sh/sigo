import { z } from "zod";

/** 开实盘审批的动作名（bot 的写 tool 名，审批执行表按它分派）。 */
export const START_LIVE_DEPLOYMENT_ACTION = "start_live_deployment";

/**
 * 开实盘审批存的意图（SIG-90）：`coin` / `scriptVersion` 是写进名册的那两项（bot 从确认卡上给，与卡面一致），`request` 是 bot 原样要
 * 交给 strategy 的开部署入参（执行环境不解，批准后 bot 读回去开部署）。
 */
export const LiveDeploymentIntentSchema = z.strictObject({
  coin: z.string().min(1).max(64),
  scriptVersion: z.string().min(1).max(128).nullable(),
  request: z.unknown(),
});
export type LiveDeploymentIntent = z.output<typeof LiveDeploymentIntentSchema>;

/** 批准后的结果（进 `approval.changed`）：授权 id（strategy 首笔写带着它绑部署）与作废时刻。 */
export interface LiveDeploymentGrantResult {
  readonly ok: true;
  readonly grantId: string;
  /** ISO：到这个时刻还没绑部署就作废。 */
  readonly expiresAt: string;
}

export const LiveDeploymentGrantResultSchema = z.strictObject({
  ok: z.literal(true),
  grantId: z.string().min(1).max(128),
  expiresAt: z.iso.datetime(),
}) satisfies z.ZodType<LiveDeploymentGrantResult>;
