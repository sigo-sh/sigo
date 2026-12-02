import type { ClientTransportScope, LocalCoreStatus } from "@sigo/environment/contract";
import { AlertTriangle } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "../../ui/index.ts";
import type { ReconnectSnapshot } from "./core-link.ts";

// 四范围连接状态的环境层横幅（SIGO-262）：
// 1. TransportLostBanner：明确标出「客户端到环境传输中断」（Companion 不可达 / 中继断链），不误报为 core 失联；
// 2. RemoteCoreLostBanner：经中继 Web 下明确标出「远端电脑上的宿主 core 失联」（中继与 Companion 仍连通）。

function formatTime(at: number) {
  return new Date(at).toLocaleTimeString("zh-CN", { hour12: false });
}

function countdownText(retries: number, nextRetryAt: number | null, now: number): string {
  if (nextRetryAt === null) return "正在重连…";
  const seconds = Math.max(0, Math.ceil((nextRetryAt - now) / 1000));
  if (retries <= 0) return `${seconds} 秒后重试`;
  return `已重试 ${retries} 次，下次 ${seconds} 秒后`;
}

function coreRetryText({ retries, secondsLeft }: ReconnectSnapshot): string {
  if (secondsLeft === undefined) return "正在重连…";
  if (retries <= 0) return `${secondsLeft} 秒后重连`;
  return `已重试 ${retries} 次，下次 ${secondsLeft} 秒后`;
}

export function TransportLostBanner({
  transport,
  desktop,
  computerName,
  retries,
  nextRetryAt,
  retrying,
  onRetry,
}: {
  transport: Extract<ClientTransportScope, "companion_unavailable" | "relay_disconnected">;
  desktop: boolean;
  computerName?: string | undefined;
  retries: number;
  nextRetryAt: number | null;
  retrying: boolean;
  onRetry: () => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (nextRetryAt === null) return;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [nextRetryAt]);

  const title =
    transport === "companion_unavailable"
      ? "Companion 连接中断"
      : `${computerName || "这台电脑"}的环境传输已中断`;
  const detail =
    transport === "companion_unavailable"
      ? desktop
        ? "已打开的本机终端继续工作，目录与布局将在 Companion 恢复后自动同步。"
        : "正在等待本机 Companion 恢复，恢复后自动重新同步目录。"
      : "中继或目标电脑的 Companion 暂时不可达，恢复后自动重连。";

  return (
    <section
      aria-label={title}
      data-slot="transport-lost-banner"
      data-scope="client_transport"
      data-state={transport}
      className="flex flex-wrap items-center gap-3.5 border-b border-line-hair bg-status-attention-dim px-4.5 py-3 text-body"
    >
      <AlertTriangle aria-hidden="true" className="size-4.5 flex-none text-status-attention" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span role="status" className="flex flex-col gap-0.5">
          <span className="font-semibold">{title}</span>
          <span className="text-body-sm text-fg-muted">{detail}</span>
        </span>
        <span className="text-body-sm text-fg-muted">
          {countdownText(retries, nextRetryAt, now)}
        </span>
      </span>
      <Button type="button" size="small" variant="outline" disabled={retrying} onClick={onRetry}>
        立即重试
      </Button>
    </section>
  );
}

export function RemoteCoreLostBanner({
  computerName,
  coreStatus,
  reconnect,
  lastFrameAt,
  retrying,
  onRetry,
}: {
  computerName: string;
  coreStatus: LocalCoreStatus | undefined;
  reconnect: ReconnectSnapshot;
  lastFrameAt: number | null;
  retrying: boolean;
  onRetry: () => void;
}) {
  const state = coreStatus?.state ?? "unreachable";
  return (
    <section
      aria-label="远端电脑的 core 失联"
      data-slot="remote-core-lost-banner"
      data-scope="local_core"
      data-state={state}
      className="flex flex-wrap items-center gap-3.5 border-b border-line-hair bg-status-attention-dim px-4.5 py-3 text-body"
    >
      <AlertTriangle aria-hidden="true" className="size-4.5 flex-none text-status-attention" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span role="alert" className="flex flex-col gap-0.5">
          <span className="font-semibold">{computerName} 上的 core 失联</span>
          <span className="text-body-sm text-fg-muted">
            中继与 Companion 连接正常，正在等待这台电脑上的 herdr-core 恢复。
          </span>
        </span>
        <span className="text-body-sm text-fg-muted">
          {coreRetryText(reconnect)}
          {lastFrameAt ? `。最后画面留于 ${formatTime(lastFrameAt)}。` : "。"}
        </span>
      </span>
      <Button type="button" size="small" variant="primary" disabled={retrying} onClick={onRetry}>
        立即重试
      </Button>
    </section>
  );
}

/** 桌面终端 Host 进程单独退出/不可用横幅：明确范围仅限本机终端画面与输入，目录与远端电脑正常。 */
export function TerminalHostStatusBanner({
  state,
  attempt,
  nextRetryAt,
  reason,
  onRetry,
}: {
  state: "restarting" | "unavailable";
  attempt: number;
  nextRetryAt: number | null;
  reason?: string | undefined;
  onRetry: () => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (nextRetryAt === null) return;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [nextRetryAt]);

  const title = state === "restarting" ? "终端 Host 正在重启" : "终端 Host 不可用";
  const detail =
    reason ||
    "仅影响本机终端画面与输入，目录、布局与远端电脑正常。终端 Host 恢复后窗格将自动重连。";

  return (
    <section
      aria-label={title}
      data-slot="terminal-host-banner"
      data-scope="terminal_host"
      data-state={state}
      className="flex flex-wrap items-center gap-3.5 border-b border-line-hair bg-status-attention-dim px-4.5 py-3 text-body"
    >
      <AlertTriangle aria-hidden="true" className="size-4.5 flex-none text-status-attention" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span role="status" className="flex flex-col gap-0.5">
          <span className="font-semibold">{title}</span>
          <span className="text-body-sm text-fg-muted">{detail}</span>
        </span>
        {state === "restarting" && (
          <span className="text-body-sm text-fg-muted">
            {countdownText(attempt, nextRetryAt, now)}
          </span>
        )}
      </span>
      <Button type="button" size="small" variant="outline" onClick={onRetry}>
        立即重试
      </Button>
    </section>
  );
}
