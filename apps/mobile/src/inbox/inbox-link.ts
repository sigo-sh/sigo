// Deep link to open Inbox: used when tapping a lock-screen Live Activity (Widget's widgetURL). Matches
// inboxURL in plugins/live-activity/SigoLiveActivityWidget.swift.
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
