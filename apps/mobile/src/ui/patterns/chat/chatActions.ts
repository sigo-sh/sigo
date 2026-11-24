// 菜单里会出现的操作：`retry` 走气泡下的状态行，不进菜单。
import type { ChatAction } from "./chatTypes.ts";

export const CHAT_MENU_ACTIONS: readonly ChatAction[] = [
  "copy",
  "reply",
  "react",
  "edit",
  "remove",
  "report",
  "report-author",
  "discard",
  "pin",
  "moderate",
  "save-skill",
];

export function hasMenuActions(actions: readonly ChatAction[]): boolean {
  return actions.some((action) => CHAT_MENU_ACTIONS.includes(action));
}
