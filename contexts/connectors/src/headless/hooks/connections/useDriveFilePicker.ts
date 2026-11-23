// Google Drive「添加文件」的交接（SIGLA-2401，ADR-0291 §3.3）：两壳共用。点「Add files」/ 聊天里「去选文件」卡的「Choose files」→
// `POST /connections/:id/picker` 拿 bot 域名下的一次性 Picker 页地址 → 按端交出去（与授权交接同一个端口，ADR-0295 §5）：
// - `popup`（web）：点击的同步段里先开空白窗（避开弹窗拦截），拿到地址后导航；被拦停在 `blocked`，再点一次用同一个地址开；
// - `session`（mobile）：系统认证会话，页面选完跳 `sigla://connections/done` 即关；
// - `external`（桌面）：系统默认浏览器，选完页面深链把窗口带回前台。
// 结果从连接的文件清单得知：交接期间每 2 秒刷一次连接列表；窗关了 / 会话结束 / 回到 Sigla / 所有者状态推送到达时立即刷，然后回空闲。
import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { useCurrentNetwork } from "@sigla/runtime-registry";

import type { OwnerSessionRef } from "../../../infrastructure/client/connectorsRuntime";
import { useConnectorsRuntime } from "../../providers/connectorsRuntimeSlot";
import { withConnectorsApi } from "../connectorsSupport";
import { connectionsKey } from "./connectionKeys";
import {
  CONNECT_DRAFT_POLL_MS,
  type ConnectAuthPort,
  type ConnectAuthWindow,
} from "./useConnectConnector";

type Session = OwnerSessionRef | null | undefined;

export type DrivePickerPhase =
  | { readonly kind: "idle" }
  | { readonly kind: "starting"; readonly connectionId: string }
  /** 弹窗被拦（仅 `popup`）：等所有者再点一次。 */
  | { readonly kind: "blocked"; readonly connectionId: string }
  /** Picker 开着：所有者在浏览器里选文件。 */
  | { readonly kind: "picking"; readonly connectionId: string }
  | { readonly kind: "failed"; readonly connectionId: string };

interface Attempt {
  readonly connectionId: string;
  readonly pickerUrl: string | null;
  readonly window: ConnectAuthWindow | null;
  readonly failed: boolean;
}

const WINDOW_POLL_MS = 500;

export function useDriveFilePicker(session: Session, port: ConnectAuthPort) {
  const runtime = useConnectorsRuntime();
  const network = useCurrentNetwork();
  const queryClient = useQueryClient();
  const [attempt, setAttempt] = useState<Attempt | null>(null);

  const start = useMutation({
    mutationFn: (connectionId: string) =>
      withConnectorsApi(runtime, queryClient, session, (api) =>
        api.startDrivePicker(connectionId, port.client),
      ),
  });

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: connectionsKey(runtime, network, session) });

  const picking = attempt !== null && attempt.pickerUrl !== null && !attempt.failed;
  const window = attempt?.window ?? null;

  // Picker 开着：定时刷连接列表（结果只从文件清单得知）；web 窗被关掉 → 刷一次、回空闲。外部系统（定时器 / 弹窗）的信号，故用 effect。
  useEffect(() => {
    if (!picking) return;
    const refresh = () =>
      queryClient.invalidateQueries({ queryKey: connectionsKey(runtime, network, session) });
    const poll = setInterval(() => void refresh(), CONNECT_DRAFT_POLL_MS);
    const watch =
      window === null
        ? null
        : setInterval(() => {
            if (!window.closed()) return;
            void refresh();
            setAttempt(null);
          }, WINDOW_POLL_MS);
    return () => {
      clearInterval(poll);
      if (watch !== null) clearInterval(watch);
    };
  }, [picking, window, queryClient, runtime, network, session]);

  // 所有者回到 Sigla（App 回前台 / 桌面深链带回前台）：刷一次、回空闲。
  useEffect(() => {
    if (!picking) return;
    const refresh = () =>
      queryClient.invalidateQueries({ queryKey: connectionsKey(runtime, network, session) });
    const back = () => {
      void refresh();
      if (port.kind === "external") setAttempt(null);
    };
    const offVisibility = runtime.visibility.subscribe((visible) => {
      if (visible) void refresh();
    });
    const offReturn = port.kind === "external" ? port.onReturn(back) : () => undefined;
    return () => {
      offVisibility();
      offReturn();
    };
  }, [picking, queryClient, runtime, network, session, port]);

  const handOff = (pickerUrl: string, opened: ConnectAuthWindow | null) => {
    switch (port.kind) {
      case "popup":
        opened?.navigate(pickerUrl);
        return;
      case "external":
        port.openExternal(pickerUrl);
        return;
      case "session":
        void port
          .openSession(pickerUrl)
          .catch(() => undefined)
          .then(() => refresh())
          .finally(() => setAttempt(null));
        return;
    }
  };

  /** 打开 Picker（web 必须在点击的同步段里调：先开窗）。 */
  const pick = (connectionId: string) => {
    const opened = port.kind === "popup" ? port.openWindow() : null;
    const base: Attempt = { connectionId, pickerUrl: null, window: opened, failed: false };
    setAttempt(base);
    start.mutate(connectionId, {
      onSuccess: (pickerUrl) => {
        setAttempt({ ...base, pickerUrl });
        handOff(pickerUrl, opened);
      },
      onError: () => {
        opened?.close();
        setAttempt({ ...base, window: null, failed: true });
      },
    });
  };

  /** web 弹窗被拦后再点一次（同步开窗）；桌面浏览器标签页被关了再开。 */
  const reopen = () => {
    if (attempt?.pickerUrl == null) return;
    if (port.kind === "external") {
      port.openExternal(attempt.pickerUrl);
      return;
    }
    if (port.kind !== "popup") return;
    const opened = port.openWindow();
    if (opened === null) return;
    opened.navigate(attempt.pickerUrl);
    setAttempt({ ...attempt, window: opened });
  };

  /** 不等了：关窗、回空闲（选择交回与否以服务端为准，列表照常刷新）。 */
  const reset = () => {
    attempt?.window?.close();
    setAttempt(null);
    void refresh();
  };

  return { phase: phaseOf(attempt, port), pick, reopen, reset };
}

function phaseOf(attempt: Attempt | null, port: ConnectAuthPort): DrivePickerPhase {
  if (attempt === null) return { kind: "idle" };
  const { connectionId } = attempt;
  if (attempt.failed) return { kind: "failed", connectionId };
  if (port.kind === "popup" && attempt.window === null) return { kind: "blocked", connectionId };
  if (attempt.pickerUrl === null) return { kind: "starting", connectionId };
  return { kind: "picking", connectionId };
}

/** 移出一个文件（Drive 上的文件不动）。 */
export function useRemoveDriveFile(session: Session) {
  const runtime = useConnectorsRuntime();
  const network = useCurrentNetwork();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { readonly connectionId: string; readonly fileId: string }) =>
      withConnectorsApi(runtime, queryClient, session, (api) =>
        api.removeDriveFile(input.connectionId, input.fileId),
      ),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: connectionsKey(runtime, network, session) }),
  });
}
