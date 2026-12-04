import { useEffect, useState, useSyncExternalStore } from "react";

import { refusalMessages } from "../account/computer-screen.tsx";
import { subscribeInbox } from "../environment-api.ts";
import { AccessRefused, ApprovalPending } from "../environment/join.ts";
import { relayConnectionFor } from "../environment/relay.ts";
import { clearStalePresented } from "../push-notifications.ts";
import {
  AccountInboxFeed,
  type AccountComputer,
  type ComputerInbox,
} from "./account-inbox-feed.ts";

/** 对账要看的全部输入：哪些电脑已连上，以及它们各自还有哪些等你处理的请求。 */
function pendingRequestsKey(inboxes: readonly ComputerInbox[]) {
  return JSON.stringify(
    inboxes
      .filter(({ connected, inbox }) => connected && inbox)
      .map(({ computer, inbox }) => [
        computer.id,
        inbox?.entries.flatMap(({ request }) => (request ? [request] : [])),
      ]),
  );
}

function refusalOf(error: unknown): string | undefined {
  if (error instanceof AccessRefused) return refusalMessages[error.reason];
  if (error instanceof ApprovalPending)
    return "This computer requires new-device approval. Open it in Spaces and follow the instructions to approve on the computer.";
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
  // 打开 App 时把已显示的通知和 Inbox 对一遍：连上的电脑里已经没有的请求，从通知中心清掉。
  // 只在连上的电脑或它们的等你处理请求变化时重跑，避免每帧都去解密。
  const reconcileKey = active ? pendingRequestsKey(inboxes) : undefined;
  useEffect(() => {
    if (reconcileKey === undefined) return;
    void clearStalePresented(service, feed.snapshot()).catch(() => undefined);
  }, [service, feed, reconcileKey]);
  return { feed, inboxes, retry: (environmentId: string) => feed.retry(environmentId) };
}
