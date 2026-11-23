// 新建 / 编辑 bot 表单 sheet 的持有句柄（ADR-0233，SIGLA-1916）：持有屏调用，交给同屏的 `BotFormSheetHost`。
import type { BotView } from "@sigla/bot";

import type { UserSessionMetadata } from "../../../../platform/users/userSessionAccess";
import type { SubjectSheet } from "../../../../ui";
import { useOwnerSessionSheet } from "../../useOwnerSessionSheet";
import type { BotFormResult } from "./BotFormSheet";

export interface BotFormSubject {
  readonly session: UserSessionMetadata;
  /** 不传 = 新建。 */
  readonly bot?: BotView;
}

export type BotFormSheetHandle = SubjectSheet<BotFormSubject, BotFormResult>;

/** 持有者的表单 sheet；所有者会话一变（切账户 / 重新登录 / 退出）即按取消收起，旧会话的表单不再提交。 */
export function useBotFormSheet(
  session: UserSessionMetadata | null | undefined,
): BotFormSheetHandle {
  return useOwnerSessionSheet<BotFormSubject, BotFormResult>(session);
}
