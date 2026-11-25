import { useEffect, useState, useSyncExternalStore } from "react";

import { refusalMessages } from "../account/computer-screen.tsx";
import { subscribeInbox } from "../environment-api.ts";
import { AccessRefused, ApprovalPending } from "../environment/join.ts";
import { relayConnectionFor } from "../environment/relay.ts";
import { AccountInboxFeed, type AccountComputer } from "./account-inbox-feed.ts";

function refusalOf(error: unknown): string | undefined {
  if (error instanceof AccessRefused) return refusalMessages[error.reason];
  if (error instanceof ApprovalPending)
    return "这台电脑要求批准新设备。请在 Spaces 里打开它，按提示在电脑上批准。";
  return undefined;
}

/**
 * 账号下每台电脑各一条 Inbox 流（经中继），在手机上合并。`computers` 来自「我的电脑」查询：
 * 电脑上线即订阅，离线停掉但保留最后的条目；App 在后台时（`active` 为 false）全部停掉。
 * 换服务时上层按服务重新挂载，这里不跟随 `service` 变化。
 */
export function useAccountInbox(
  service: URL,
  computers: readonly AccountComputer[] | undefined,
  active: boolean,
) {
  const [feed] = useState(
    () =>
      new AccountInboxFeed(
        (environmentId, signal) =>
          subscribeInbox(relayConnectionFor(service, environmentId), signal),
        refusalOf,
      ),
  );
  useEffect(() => {
    if (!active) return;
    feed.resume();
    return () => feed.suspend();
  }, [feed, active]);
  // React Query 的结构共享让内容不变的刷新保持同一个数组，只有电脑列表真的变了才重新对齐。
  useEffect(() => {
    if (computers) feed.sync(computers);
  }, [feed, computers]);
  const inboxes = useSyncExternalStore(feed.subscribe, feed.snapshot);
  return { inboxes, retry: (environmentId: string) => feed.retry(environmentId) };
}
