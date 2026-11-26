// 打开 Inbox 的深链：锁屏实时活动（Widget 的 widgetURL）点开时用。与
// plugins/live-activity/SigoLiveActivityWidget.swift 的 inboxURL 一致。
export const INBOX_LINK = "sigo://inbox";

export function isInboxLink(input: string): boolean {
  try {
    const url = new URL(input);
    return (
      url.protocol === "sigo:" &&
      url.host === "inbox" &&
      (url.pathname === "" || url.pathname === "/") &&
      !url.search
    );
  } catch {
    return false;
  }
}
