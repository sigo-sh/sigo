import { z } from "zod";

// Account.environmentQuota：每个账号能挂的电脑数，由中继在登记 EnvironmentLink 时执行。
// 计费出现前用静态配置（领域模型 §8）；手机和浏览器不占配额。

/** 未配置时每个账号最多挂 3 台电脑。 */
const DEFAULT_ENVIRONMENT_QUOTA = 3;

const quotaSchema = z.object({
  HERDBEAT_ENVIRONMENT_QUOTA: z
    .string()
    .regex(/^\d{1,4}$/)
    .transform(Number)
    .optional(),
});

/** 从 Worker 变量读取电脑配额；未配置或格式不对时用默认值。 */
export function readEnvironmentQuota(env: unknown): number {
  const parsed = quotaSchema.safeParse(env);
  return (
    (parsed.success ? parsed.data.HERDBEAT_ENVIRONMENT_QUOTA : undefined) ??
    DEFAULT_ENVIRONMENT_QUOTA
  );
}
