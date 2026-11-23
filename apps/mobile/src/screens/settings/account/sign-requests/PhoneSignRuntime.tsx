// 手机待签请求的前台送达（ADR-0207 §2）：App 在前台且本机已登录 Sigla 时，
// ① 开 inbox 的可休眠 WebSocket（只下行：新请求 / 状态变化 → 刷新收件箱）；
// ② 回到前台即补拉一次收件箱（推送被划掉 / 后台期间到达的）；
// ③ 有新的待签就直接弹金库原生签名窗（ADR-0250 §5，同推送点开 / 收件箱点开，没有 RN 预览 sheet）。签 / 拒都走 HTTP
//    （要响应码、每次复验会话）。用户正开着任何 RN sheet 时不抢占，等全部关闭再弹；
//    组件按（API 环境 × 用户 × 会话版本）重挂，切账户 / 会话失效即卸载，旧请求不在新身份上接续。
// 后台不常驻：后台送达靠系统推送（`sign` 订阅），点开落到收件箱。
import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { useUserSession } from "@sigla/users";

import { useIsAppActive } from "../../../../platform/navigation/appForeground";
import {
  readUserSessionCredential,
  userSessionMetadataOf,
  type UserSessionMetadata,
} from "../../../../platform/users/userSessionAccess";
import { useIsSheetOpen } from "../../../../ui";
import { useDecideSignRequest } from "./useDecideSignRequest";
import { signRequestsQueryKey, usePendingSignRequests } from "./useSignRequests";

/** 断线重连：5 s 起指数退避到 60 s，连上即复位。 */
const RECONNECT_MIN_MS = 5_000;
const RECONNECT_MAX_MS = 60_000;
const BEARER_WS_PROTOCOL = "sigla.bearer";
/**
 * 已主动弹过的请求：模块级，前后台切换（本组件随之重挂）后不重弹被关掉 / 拒绝的那条。
 * 请求 2 分钟即过期，封顶清空即可。
 */
const presented = new Set<string>();
const PRESENTED_CAP = 200;

export function PhoneSignRuntime() {
  const metadata = userSessionMetadataOf(useUserSession());
  const active = useIsAppActive();
  if (metadata === null || !active) return null;
  return (
    <LiveInbox
      key={JSON.stringify([metadata.apiOrigin, metadata.userId, metadata.revision])}
      metadata={metadata}
    />
  );
}

function socketUrl(apiOrigin: string): string {
  return `${apiOrigin.replace(/^http/, "ws")}/api/user/v1/me/sign-requests/socket`;
}

function LiveInbox({ metadata }: { readonly metadata: UserSessionMetadata }) {
  const client = useQueryClient();
  const pending = usePendingSignRequests(metadata);

  // 外部系统同步：WebSocket 生命周期跟随本组件（前台 × 会话）。
  useEffect(() => {
    let socket: WebSocket | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;
    let delay = RECONNECT_MIN_MS;
    const connect = async () => {
      const credential = await readUserSessionCredential(metadata);
      // 会话已不是这次意图 / 已失效：不再重连（会话恢复后本组件按新 revision 重挂）。
      if (disposed || credential.kind !== "ok") return;
      socket = new WebSocket(socketUrl(metadata.apiOrigin), [
        BEARER_WS_PROTOCOL,
        credential.accessToken,
      ]);
      socket.onopen = () => {
        delay = RECONNECT_MIN_MS;
      };
      socket.onmessage = () => {
        void client.invalidateQueries({ queryKey: signRequestsQueryKey(metadata) });
      };
      socket.onclose = () => {
        if (disposed) return;
        timer = setTimeout(() => void connect(), delay);
        delay = Math.min(delay * 2, RECONNECT_MAX_MS);
      };
    };
    void connect();
    return () => {
      disposed = true;
      if (timer !== null) clearTimeout(timer);
      socket?.close();
    };
  }, [client, metadata]);

  // 新到的待签：每条只主动弹一次（取消 / 失败后留在收件箱或已上报拒绝，不反复打扰）。用户正开着任何 sheet 时不抢占：
  // 订阅「有无 sheet 在场」，全部关闭后 effect 重跑，排在后面的新请求再弹上来。
  const { decide } = useDecideSignRequest(metadata);
  const sheetOpen = useIsSheetOpen();
  const items = pending.data;
  useEffect(() => {
    if (sheetOpen) return;
    const next = (items ?? [])
      .filter((item) => item.status === "pending" && !presented.has(item.requestId))
      .at(-1);
    if (next === undefined) return;
    if (presented.size >= PRESENTED_CAP) presented.clear();
    presented.add(next.requestId);
    void decide(next);
  }, [items, sheetOpen, decide]);
  return null;
}
