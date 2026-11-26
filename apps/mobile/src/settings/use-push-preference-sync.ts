import { useEffect } from "react";

import type { ComputerInbox } from "../inbox/account-inbox-feed.ts";
import { syncPushPreference } from "../push-notifications.ts";
import { flushPreferencePending } from "./push-preference-sync.ts";

/**
 * 电脑连上时，把改开关那会儿没同步到的「只在离开电脑时提醒」补登记给它。失败的电脑留在待同步里，
 * 下次连接变化时再试；这里不报错，设置页切换时的同步失败由设置页提示。
 */
export function usePushPreferenceSync(service: URL, inboxes: readonly ComputerInbox[]) {
  const connected = inboxes
    .filter((inbox) => inbox.connected)
    .map((inbox) => inbox.computer.id)
    .toSorted()
    .join("\n");
  useEffect(() => {
    if (connected === "") return;
    const controller = new AbortController();
    flushPreferencePending(service, connected.split("\n"), controller.signal, (ids, signal) =>
      syncPushPreference(service, ids, signal),
    ).catch(() => undefined);
    return () => controller.abort();
  }, [service, connected]);
}
