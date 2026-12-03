import type {
  CoreLogEntry,
  CoreLogOutcome,
  CoreLogScope,
  CoreLogStage,
} from "@sigo/environment/contract";
import { AlertTriangle } from "lucide-react";
import { useState } from "react";

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Skeleton,
} from "../../ui/index.ts";
import { useCoreLog, useLocalCore } from "../environment/use-local-environment.ts";
import type { ReconnectSnapshot } from "../workbench/core-link.ts";
import { CorePicker, sourceSockets } from "./desktop-core.tsx";

// DeskStateCoreLost 画板：本机 core 断开时，横幅压在主区顶部，下面是调暗的最后一帧（不能输入），
// 底部一行说明和「查看连接日志」。侧栏和底栏照常可用（账号与设置入口）。横幅只盖主区，不替换整块。
// 桌面与本机浏览器共用：候选、改选与连接日志都来自本机 Companion。

function retryText({ retries, secondsLeft }: ReconnectSnapshot) {
  if (secondsLeft === undefined) return "正在重连…";
  if (retries === 0) return `${secondsLeft} 秒后重连`;
  return `已重试 ${retries} 次，下次 ${secondsLeft} 秒后`;
}

/** 横幅：哪个 socket 没响应、重试倒计时、最后一帧时间、立即重连与换一个 socket。 */
export function DesktopCoreLost({
  reconnect,
  retrying,
  hasFrame,
  lastFrameAt,
  onRetry,
}: {
  reconnect: ReconnectSnapshot;
  retrying: boolean;
  /** 断开前已有画面：下面调暗的是最后一帧。 */
  hasFrame: boolean;
  /** 最后一帧留下的时间戳（毫秒），展示给用户判断画面新鲜度。 */
  lastFrameAt?: number | null | undefined;
  onRetry: () => void;
}) {
  const query = useLocalCore();
  const core = query.data;
  const [picking, setPicking] = useState(false);
  const sockets = core ? sourceSockets(core) : [];
  const explicit = core?.current.source.kind === "explicit";
  let detail = "本机没有找到 herdr-core。先在终端里运行 hc server start。";
  if (sockets.length) detail = `${sockets.join("、")} 没有响应。`;
  if (explicit) detail += "core 由 HC_SOCKET 指定，改选前先去掉这个环境变量。";
  return (
    <section
      aria-label="连不上本机 core"
      data-slot="desktop-core-lost"
      data-scope="local_core"
      className="core-lost-banner flex flex-wrap items-center gap-3.5 border-b border-line-hair bg-status-attention-dim px-4.5 py-3.5 text-body"
    >
      <AlertTriangle aria-hidden="true" className="size-4.5 flex-none text-status-attention" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span role="alert" className="flex flex-col gap-0.5">
          <span className="font-semibold">连不上本机 core</span>
          <span className="text-body-sm break-all text-fg-muted">{detail}</span>
        </span>
        <span className="text-body-sm text-fg-muted">
          {retryText(reconnect)}
          {hasFrame && "。下面是断开前的画面，不能输入。"}
          {hasFrame && lastFrameAt ? `最后画面留于 ${formatTime(lastFrameAt)}。` : ""}
        </span>
      </span>
      <Button
        type="button"
        size="small"
        variant="primary"
        disabled={retrying}
        onClick={() => {
          onRetry();
          void query.refetch();
        }}
      >
        立即重连
      </Button>
      {core && !explicit && (
        <Button type="button" size="small" variant="outline" onClick={() => setPicking(true)}>
          换一个 socket
        </Button>
      )}
      {core && !explicit && <CorePicker core={core} open={picking} onOpenChange={setPicking} />}
    </section>
  );
}

/** 主区底部：core 进程本身停了怎么确认，以及连接日志。 */
export function DesktopCoreLostFooter() {
  const [open, setOpen] = useState(false);
  return (
    <div className="core-lost-footer flex flex-none items-center gap-3 border-t border-line-hair px-4.5 py-3 text-body-sm text-fg-muted">
      <span className="flex-1">
        终端跑在 core 里。如果 core 进程本身停了，先在终端里用 <code>hc ls</code> 确认终端是否还在。
      </span>
      <Button type="button" variant="link" size="small" onClick={() => setOpen(true)}>
        查看连接日志
      </Button>
      <CoreLogDialog open={open} onOpenChange={setOpen} />
    </div>
  );
}

const SCOPE_LABEL: Record<CoreLogScope, string> = {
  local_core: "本机 core",
  companion: "Companion",
  terminal_host: "终端 Host",
  machine_target: "机器目标",
  pane: "终端窗格",
};

const KIND_LABEL: Record<CoreLogEntry["kind"], string> = {
  connected: "已连上",
  unreachable: "连不上",
  selected: "改选 core",
  reconnecting: "重连中",
  degraded: "待同步",
};

const STAGE_LABEL: Record<CoreLogStage, string> = {
  connect: "建连",
  handshake: "握手",
  rpc: "RPC",
  heartbeat: "心跳",
  close: "关闭",
  identity: "身份",
  select: "改选",
};

const OUTCOME_LABEL: Record<CoreLogOutcome, string> = {
  ok: "正常",
  recovered: "已恢复",
  failed: "失败",
  reconnecting: "重连中",
  stale: "缓存",
  suspended: "休眠",
  probing: "复核中",
  identity_changed: "身份变化",
  selected: "已改选",
};

const CODE_LABEL: Readonly<Record<string, string>> = {
  ok: "正常",
  timeout: "超时",
  closed: "连接关闭",
  connect_failed: "建连失败",
  handshake_failed: "握手失败",
  protocol_error: "协议异常",
  backpressure: "背压超限",
  identity_changed: "core 身份变化",
  aborted: "已取消",
  unavailable: "不可用",
  no_socket: "未找到本机 core socket",
  power_suspend: "系统休眠",
  power_resume: "系统唤醒复核",
  selected: "已切换",
  companion_exited: "Companion 退出",
  holder_exited: "外部 Companion 退出",
  host_disconnected: "终端 Host 断流",
  restart_exhausted: "重启次数已达上限",
};

/** 在客户端壳将结构化诊断日志条目格式化为简洁展示摘要。 */
export function formatCoreLogSummary(entry: CoreLogEntry): string {
  const parts: string[] = [];
  if (entry.detail && entry.detail !== "companion" && entry.detail !== "terminal_host") {
    parts.push(entry.detail);
  }
  if (entry.code && entry.code !== "ok" && entry.code !== "selected") {
    parts.push(CODE_LABEL[entry.code] ?? entry.code);
  }
  if (entry.attempt !== undefined && entry.attempt > 0) {
    parts.push(`第 ${entry.attempt} 次重试`);
  }
  return parts.join(" · ");
}

function formatTime(at: number) {
  return new Date(at).toLocaleTimeString("zh-CN", { hour12: false });
}

function CoreLogDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const log = useCoreLog(open);
  const entries = log.data ? log.data.toReversed() : [];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="default" className="flex flex-col gap-4">
        <DialogTitle className="text-title font-semibold">连接日志</DialogTitle>
        <DialogDescription className="text-body text-fg-muted">
          本机 core、Companion 与终端 Host 的连接诊断记录，最新的在上面。
        </DialogDescription>
        {log.isPending && <Skeleton className="h-16 w-full" />}
        {log.isError && <p className="m-0 text-fg-muted">读不到连接日志。</p>}
        {log.data && entries.length === 0 && <p className="m-0 text-fg-muted">还没有记录。</p>}
        {entries.length > 0 && (
          <ol
            aria-label="连接记录"
            className="m-0 flex max-h-80 list-none flex-col gap-1.5 overflow-auto p-0 font-mono text-body-sm"
          >
            {entries.map((entry) => {
              const summary = formatCoreLogSummary(entry);
              return (
                <li
                  key={`${entry.at}:${entry.scope ?? ""}:${entry.kind}:${entry.stage ?? ""}:${entry.code ?? ""}:${entry.attempt ?? ""}:${entry.detail}`}
                  data-scope={entry.scope}
                  data-stage={entry.stage}
                  data-code={entry.code}
                  data-outcome={entry.outcome}
                  className="flex flex-wrap gap-x-2.5 gap-y-0.5"
                >
                  <span className="flex-none text-fg-muted">{formatTime(entry.at)}</span>
                  {entry.scope && (
                    <span className="flex-none text-fg-muted">{SCOPE_LABEL[entry.scope]}</span>
                  )}
                  <span className="flex-none">{KIND_LABEL[entry.kind]}</span>
                  {entry.stage && (
                    <span className="flex-none text-fg-muted">[{STAGE_LABEL[entry.stage]}]</span>
                  )}
                  {entry.outcome && (
                    <span className="flex-none text-fg-muted">{OUTCOME_LABEL[entry.outcome]}</span>
                  )}
                  {entry.durationMs !== undefined && (
                    <span className="flex-none text-fg-muted">{`${entry.durationMs} 毫秒`}</span>
                  )}
                  {summary && <span className="min-w-0 break-all text-fg-muted">{summary}</span>}
                </li>
              );
            })}
          </ol>
        )}
      </DialogContent>
    </Dialog>
  );
}
