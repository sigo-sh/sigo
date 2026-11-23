import { RunRejectedError as CoreRunRejectedError } from "@sigla/bot/server";
import { RunRejectedError } from "@sigla/routines/server";

// routines 声明的端口在 `apps/bot` 的实现（宿主 / 连接两个端口的实现住核心 `createRoutineHost`，这里是要用交易 / skills context 的那几个）（ADR-0327 规则一 / 规则四：组合根实现全部跨 context 端口）。
// routines 不 import 核心 / connectors / skills / 交易 context；这里用它们的仓储与 HL 读实现 routines 要的事实。

/**
 * 核心派活被拒（`RunRejectedError`）→ routines 的同名错：routines 的三个入口（到点 / 检查 / 来件）按它判「不生效」，不起 Run。
 * 别的错照抛。
 */
export async function bridgeRunRejection<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof CoreRunRejectedError) throw new RunRejectedError(error.reason);
    throw error;
  }
}
