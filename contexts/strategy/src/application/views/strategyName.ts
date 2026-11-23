import { RenameScriptRequestSchema } from "../requests";

/** 策略名的长度上限（输入框 maxLength 用；校验仍以 `isValidStrategyName` 为准）。 */
export const STRATEGY_NAME_MAX_LENGTH = 80;

/** 策略名是否合规：去首尾空白后 1–80 字，同服务端创建 / 改名的校验（两壳改名表单即时校验用）。 */
export function isValidStrategyName(name: string): boolean {
  return RenameScriptRequestSchema.safeParse({ name }).success;
}
