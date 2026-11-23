// Bot 各面的表单 sheet（ADR-0233，SIGLA-1916）：带主体的功能自持 sheet + 所有者会话守卫。
// 主体里带着呈现那一刻的会话；会话一变（切账户 / 重新登录 / 退出，按 `userFlowScopeKeyOf` 含 revision 判）即按取消收起，
// 旧会话的草稿不会再提交到新会话上。
import { userFlowScopeKeyOf } from "@sigla/users/shell";

import type { UserSessionMetadata } from "../../platform/users/userSessionAccess";
import { useSheetWith, type SubjectSheet } from "../../ui";
import { useCancelSheetOnIdentityChange } from "../trade/useCancelSheetOnIdentityChange";

export function useOwnerSessionSheet<S, T = void>(
  session: UserSessionMetadata | null | undefined,
): SubjectSheet<S, T> {
  const sheet = useSheetWith<S, T>();
  const scopeKey = userFlowScopeKeyOf(session);
  useCancelSheetOnIdentityChange(sheet.controller, scopeKey ?? "");
  return sheet;
}
