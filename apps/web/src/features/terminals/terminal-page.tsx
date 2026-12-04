import type { ControlHolder, TerminalDirectory, TerminalReference } from "@sigo/terminals/contract";
import { getRouteApi, Link } from "@tanstack/react-router";
import { createContext, use, useEffect, useEffectEvent, useState } from "react";

import {
  Alert,
  AlertDescription,
  buttonVariants,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  cn,
  Skeleton,
} from "../../ui/index.ts";
import { useComputerInbox } from "../inbox/inbox-api.ts";
import { useCoreLink } from "../workbench/core-link.ts";
import {
  isMachineTargetIdentityMismatch,
  isMachineTargetOffline,
  machineTargetPaneBarText,
  useMachineTargetRecovery,
} from "../workbench/machine-target-status.ts";
import { paneEntry } from "../workbench/pane-status.ts";
import { SingleTerminalStage } from "../workbench/single-terminal-stage.tsx";
import { TerminalObserver, type TargetLoss } from "../workbench/terminal-observer.tsx";
import { useNow } from "../workbench/use-now.ts";
import { useWorkbench } from "../workbench/workbench-context.ts";
import { workbenchLink } from "../workbench/workbench-links.ts";
import { TERMINAL_ROUTE } from "./terminal-links.ts";

// 终端查看页 `/computers/$environmentId/terminals/$coreId/$terminalId` 的页面。侧栏、电脑连接、core 失联与恢复
// 都归父路由的工作台：工作台把读到的目录和连接回调经 TerminalPageHost 交给这一页，页面只管终端流和输入。

const route = getRouteApi(TERMINAL_ROUTE);

/** 工作台交给终端页的东西。 */
export interface TerminalPageHost {
  /** 主区这台电脑的终端目录（失联期间是最后一次读到的）。 */
  readonly directory: TerminalDirectory;
  /** core 或电脑断开后恢复的次数：变了就重新挂载，重新连上终端流。 */
  readonly recoveries: number;
  /** 重读这台电脑的终端目录（重新发起一次读取）；读完时 resolve。 */
  readonly refreshTerminals: () => Promise<unknown>;
  /** 终端流结束（断线、关闭）时让工作台重读环境。 */
  readonly onConnectionEnd: () => void;
  /** 在场的其他查看者（SIGO-115）：标签栏右侧写「iPhone 正在查看」。 */
  readonly onViewers: (viewers: readonly ControlHolder[]) => void;
}

export const TerminalPageHostContext = createContext<TerminalPageHost | undefined>(undefined);

function useTerminalPageHost(): TerminalPageHost {
  const host = use(TerminalPageHostContext);
  if (!host) throw new Error("The terminal page must be rendered inside the computer workbench.");
  return host;
}

/** 地址指向的终端打不开：链接失效或已不存在。给一个回到这台电脑工作台的入口，不白屏。 */
function TerminalUnavailable({ environmentId, reason }: { environmentId: string; reason: string }) {
  return (
    <Card asChild>
      <section aria-labelledby="terminal-unavailable-heading" data-slot="terminal-unavailable">
        <CardHeader>
          <CardTitle>
            <h1 id="terminal-unavailable-heading">Terminal unavailable</h1>
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col items-start gap-3">
          <Alert variant="destructive">
            <AlertDescription>{reason}</AlertDescription>
          </Alert>
          {/* 全局 `a` 的强调色压过按钮文字色，链接按钮显式用按钮前景色、去掉下划线。 */}
          <Link
            {...workbenchLink(environmentId)}
            className={cn(
              buttonVariants({ variant: "primary" }),
              "text-fg-on-primary! no-underline",
            )}
          >
            Back to workbench
          </Link>
        </CardContent>
      </section>
    </Card>
  );
}

/**
 * 终端查看页：按路径参数在目录里找这个终端。目录是这台电脑的却找不到时，先请工作台重读一次目录（Web 的终端目录
 * 不轮询，上次读取之后新建的终端不在缓存里）；只有这次重读之后仍然找不到才显示可返回的错误态，重读期间既不报错也不开流。
 * 找到了（或目录属于别的环境、无从判断）就连上终端流；目录里已结束的终端不开流，只显示退出说明。
 */
export function TerminalRoutePage() {
  const { environmentId, coreId, terminalId } = route.useParams();
  const reference = { environmentId, coreId, address: terminalId };
  // 换一个终端地址就换一份「是否已重读」的状态。
  return <TerminalView key={JSON.stringify(reference)} reference={reference} />;
}

export function TerminalView({ reference }: { reference: TerminalReference }) {
  const { directory, recoveries, refreshTerminals, onConnectionEnd, onViewers } =
    useTerminalPageHost();
  const coreLink = useCoreLink();
  const { environmentId, coreId, address } = reference;
  const sameComputer = directory.environmentId === environmentId;
  const core = sameComputer ? directory.cores.find((entry) => entry.coreId === coreId) : undefined;
  const terminal = core?.terminals.find((entry) => entry.address === address);
  const missing = sameComputer && !terminal;
  const { inbox, disconnected } = useComputerInbox(environmentId);
  const now = useNow();
  const machine = core?.machine;
  const machineOffline = isMachineTargetOffline(machine);
  const machineRecoveries = useMachineTargetRecovery(coreId, machine);
  const targetLoss: TargetLoss | undefined =
    machine && machineOffline
      ? {
          scope: "machine_target",
          name: machine.name,
          state: machine.state,
          since: machine.since,
          message: machineTargetPaneBarText(machine, now),
          allowRetry: !isMachineTargetIdentityMismatch(machine),
          retry: () => void refreshTerminals(),
        }
      : undefined;
  // 打开这个地址之后发起并读完的那次目录重读；没读完之前不下「已不存在」的结论。
  const [rechecked, setRechecked] = useState(false);
  const recheck = useEffectEvent(() => {
    void refreshTerminals().finally(() => setRechecked(true));
  });
  useEffect(() => {
    if (missing && !rechecked) recheck();
  }, [missing, rechecked]);

  if (missing && !rechecked)
    return (
      <div role="status" className="flex items-center gap-3" data-slot="terminal-rechecking">
        <Skeleton className="h-4 w-48" />
        <span className="sr-only">Looking for this terminal…</span>
      </div>
    );
  if (missing)
    return (
      <TerminalUnavailable
        environmentId={environmentId}
        reason={
          core
            ? "Terminal link is no longer valid: this terminal no longer exists."
            : "Terminal link is no longer valid: its core is no longer on this computer."
        }
      />
    );
  return (
    <SingleTerminalStage terminal={address}>
      <TerminalObserver
        // 断开后恢复：换 key 重新挂载，重新连上终端流。
        key={`${recoveries}:${machineRecoveries}`}
        reference={reference}
        inboxEntry={disconnected ? undefined : paneEntry(inbox?.entries ?? [], reference)}
        title={terminal?.name || terminal?.title || address}
        coreName={directory.cores.length > 1 ? core?.name || undefined : undefined}
        visible={!coreLink.lost && !machineOffline}
        exited={terminal?.state === "finished"}
        targetLoss={targetLoss}
        recovered={machineRecoveries > 0}
        onConnectionEnd={onConnectionEnd}
        onViewers={onViewers}
      />
    </SingleTerminalStage>
  );
}

/** 路径参数不合法（例如超长）：同样给回到工作台的入口。 */
export function TerminalRouteError() {
  const { environmentId } = useWorkbench();
  return (
    <TerminalUnavailable environmentId={environmentId} reason="Terminal link is no longer valid." />
  );
}
