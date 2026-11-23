// 确认卡里要现取数据的那几行（在场 skill 的名字与只读正文，SIGLA-2488）用的所有者会话：由线程统一界面提供，免得十几张卡逐个透传。
// 没有提供（卡片单测）时为 null：只显示 id 与版本号，不发请求。
import { createContext, useContext } from "react";

import type { BotOwnerSession } from "@sigla/bot";

export const ApprovalSessionContext = createContext<BotOwnerSession | null>(null);

export function useApprovalSession(): BotOwnerSession | null {
  return useContext(ApprovalSessionContext);
}
