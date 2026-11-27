import { coreDisplayName } from "@sigo/environment/contract";
import { useState } from "react";

import {
  Alert,
  AlertDescription,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Spinner,
} from "../../ui/index.ts";
import type { DesktopCore, DesktopCoreCandidate } from "./desktop-workbench.ts";
import { useDesktopCore, useSelectCore } from "./use-desktop.ts";

// 桌面 core 选择：DeskCoreMissing 画板第 1 步（「已连上本机 herdr-core」与「更改」，首次启动引导和
// 设置页「通用」共用）和 DeskStateCoreLost 画板的「换一个 socket」（见 desktop-core-lost.tsx）。候选来自主进程的本机扫描，
// 选中后主进程保存选择、通知托管的 Companion 改用新 core（不重启进程），并重新载入工作台。

export function sourceSockets(core: DesktopCore) {
  return core.current.source.sockets;
}

function candidateDetail(candidate: DesktopCoreCandidate | undefined) {
  if (!candidate) return "";
  return candidate.state === "reachable" ? `${candidate.terminals} 个终端` : "没有响应";
}

/** 「选择 core」对话框：列出本机扫描到的 core，选一个保存。 */
export function CorePicker({
  core,
  open,
  onOpenChange,
}: {
  core: DesktopCore;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const select = useSelectCore();
  const current = new Set(sourceSockets(core));
  let failure = "";
  if (select.isError) failure = "没有保存选择，请重试。";
  else if (select.data === "explicit")
    failure = "已用 HC_SOCKET 指定 core，去掉这个环境变量后再改选。";
  else if (select.data === "not_found") failure = "这个 core 已不在本机，换一个试试。";
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="default" className="flex flex-col gap-4">
        <DialogTitle className="text-title font-semibold">选择 core</DialogTitle>
        <DialogDescription className="text-body text-muted-foreground">
          工作台和后台的 Companion 会一起切到选中的 core，重启 Sigo 后仍然保留。
        </DialogDescription>
        {core.candidates.length === 0 ? (
          <p className="m-0 text-muted-foreground">
            本机没有找到 herdr-core。先在终端里运行 <code>hc server start</code>，再打开这里。
          </p>
        ) : (
          <ul aria-label="本机 core" className="m-0 flex list-none flex-col gap-2 p-0">
            {core.candidates.map((candidate) => {
              const inUse = current.has(candidate.socket) && core.current.source.kind !== "scanned";
              return (
                <li
                  key={candidate.socket}
                  aria-label={coreDisplayName(candidate.socket)}
                  className="flex items-center gap-3 rounded-container border border-border bg-sidebar px-3.5 py-3"
                >
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="font-medium">{coreDisplayName(candidate.socket)}</span>
                    <span className="truncate font-mono text-body-sm text-muted-foreground">
                      {candidate.socket}
                    </span>
                    <span className="text-body-sm text-muted-foreground">
                      {candidateDetail(candidate)}
                    </span>
                  </span>
                  {inUse ? (
                    <span className="text-body-sm text-muted-foreground">正在使用</span>
                  ) : (
                    <Button
                      type="button"
                      size="small"
                      variant="secondary"
                      disabled={select.isPending || candidate.state !== "reachable"}
                      onClick={() => select.mutate(candidate.socket)}
                    >
                      使用
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {select.isPending && (
          <span className="flex items-center gap-2 text-muted-foreground">
            <Spinner />
            正在切换…
          </span>
        )}
        {failure && (
          <Alert variant="destructive">
            <AlertDescription>{failure}</AlertDescription>
          </Alert>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** 「首次启动」第 1 步：已连上的 core 与「更改」。HC_SOCKET 指定时不能在这里改。 */
export function DesktopCoreCard() {
  const core = useDesktopCore().data;
  const [picking, setPicking] = useState(false);
  if (!core || core.current.state !== "reachable") return null;
  const sockets = sourceSockets(core);
  const [first] = sockets;
  const explicit = core.current.source.kind === "explicit";
  const terminals = core.candidates
    .filter((candidate) => sockets.includes(candidate.socket))
    .map((candidate) =>
      sockets.length === 1
        ? candidateDetail(candidate)
        : `${coreDisplayName(candidate.socket)} ${candidateDetail(candidate)}`,
    );
  return (
    <section aria-label="本机 core" className="flex flex-col gap-2.5 text-body">
      <h2 className="m-0 text-body font-semibold">已连上本机 herdr-core</h2>
      <div className="flex items-center gap-3 rounded-container border border-border bg-sidebar px-3.5 py-3">
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="font-medium">
            {sockets.length === 1 && first ? coreDisplayName(first) : `${sockets.length} 个 core`}
          </span>
          <span className="text-body-sm text-muted-foreground">
            {[explicit ? "由 HC_SOCKET 指定" : "", ...terminals].filter(Boolean).join(" · ")}
          </span>
        </span>
        {!explicit && (
          <Button type="button" variant="link" size="small" onClick={() => setPicking(true)}>
            更改
          </Button>
        )}
      </div>
      {!explicit && <CorePicker core={core} open={picking} onOpenChange={setPicking} />}
    </section>
  );
}
