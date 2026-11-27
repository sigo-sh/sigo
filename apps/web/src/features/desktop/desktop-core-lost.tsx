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
import type { ReconnectSnapshot } from "../workbench/core-reconnect.ts";
import { CorePicker, sourceSockets } from "./desktop-core.tsx";
import type { CoreLogEntry } from "./desktop-workbench.ts";
import { useCoreLog, useDesktopCore } from "./use-desktop.ts";

// DeskStateCoreLost 画板：本机 core 断开时，横幅压在主区顶部，下面是调暗的最后一帧（不能输入），
// 底部一行说明和「查看连接日志」。侧栏和底栏照常可用（账号与设置入口）。横幅只盖主区，不替换整块。

function retryText({ retries, secondsLeft }: ReconnectSnapshot) {
  if (secondsLeft === undefined) return "正在重连…";
  if (retries === 0) return `${secondsLeft} 秒后重连`;
  return `已重试 ${retries} 次，下次 ${secondsLeft} 秒后`;
}

/** 横幅：哪个 socket 没响应、重试倒计时、立即重连与换一个 socket。 */
export function DesktopCoreLost({
  reconnect,
  retrying,
  hasFrame,
  onRetry,
}: {
  reconnect: ReconnectSnapshot;
  retrying: boolean;
  /** 断开前已有画面：下面调暗的是最后一帧。 */
  hasFrame: boolean;
  onRetry: () => void;
}) {
  const query = useDesktopCore();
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
      className="core-lost-banner flex flex-wrap items-center gap-3.5 border-b border-hair bg-status-attention-dim px-4.5 py-3.5 text-body"
    >
      <AlertTriangle aria-hidden="true" className="size-4.5 flex-none text-status-attention" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span role="alert" className="flex flex-col gap-0.5">
          <span className="font-semibold">连不上本机 core</span>
          <span className="text-body-sm break-all text-muted-foreground">{detail}</span>
        </span>
        <span className="text-body-sm text-muted-foreground">
          {retryText(reconnect)}
          {hasFrame && "。下面是断开前的画面，不能输入。"}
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
    <div className="core-lost-footer flex flex-none items-center gap-3 border-t border-hair px-4.5 py-3 text-body-sm text-muted-foreground">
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

const KIND_LABEL: Record<CoreLogEntry["kind"], string> = {
  connected: "已连上",
  unreachable: "连不上",
  selected: "改选 core",
};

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
        <DialogDescription className="text-body text-muted-foreground">
          这次启动以来工作台连接本机 core 的记录，最新的在上面。
        </DialogDescription>
        {log.isPending && <Skeleton className="h-16 w-full" />}
        {log.isError && <p className="m-0 text-muted-foreground">读不到连接日志。</p>}
        {log.data && entries.length === 0 && (
          <p className="m-0 text-muted-foreground">还没有记录。</p>
        )}
        {entries.length > 0 && (
          <ol
            aria-label="连接记录"
            className="m-0 flex max-h-80 list-none flex-col gap-1.5 overflow-auto p-0 font-mono text-body-sm"
          >
            {entries.map((entry) => (
              <li key={`${entry.at}:${entry.kind}:${entry.detail}`} className="flex gap-3">
                <span className="flex-none text-muted-foreground">{formatTime(entry.at)}</span>
                <span className="flex-none">{KIND_LABEL[entry.kind]}</span>
                <span className="min-w-0 break-all text-muted-foreground">{entry.detail}</span>
              </li>
            ))}
          </ol>
        )}
      </DialogContent>
    </Dialog>
  );
}
