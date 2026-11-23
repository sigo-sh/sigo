// 确认卡里要现取数据的那几行（在场 skill 的名字与只读正文，SIGLA-2488 / SIGLA-2496）用的所有者会话与 demand：由 `BotThread` 提供，免得十几张卡逐个透传。
// 没有提供（卡片单测）时为 null：只显示 id 与版本号，不发请求。
import { createContext, useContext } from "react";

import type { MarketDataDemand } from "@sigla/shared-kernel";

import type { UserSessionMetadata } from "../../../../platform/users/userSessionAccess";

export interface ApprovalSession {
  readonly session: UserSessionMetadata;
  readonly demand: MarketDataDemand;
}

export const ApprovalSessionContext = createContext<ApprovalSession | null>(null);

export function useApprovalSession(): ApprovalSession | null {
  return useContext(ApprovalSessionContext);
}
