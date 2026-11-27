import type { ControlHolder, TerminalDirectory } from "@sigo/terminals/contract";
import { getRouteApi, Link } from "@tanstack/react-router";
import { createContext, use } from "react";

import { TerminalObserver } from "../../terminal-observer.tsx";
import {
  Alert,
  AlertDescription,
  buttonVariants,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  cn,
} from "../../ui/index.ts";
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
            <h1 id="terminal-unavailable-heading">终端不可用</h1>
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
              "text-primary-foreground! no-underline",
            )}
          >
            返回工作台
          </Link>
        </CardContent>
      </section>
    </Card>
  );
}

/**
 * 终端查看页：按路径参数在目录里找这个终端。目录是这台电脑的、却找不到这个 core 或终端时，显示可返回的错误态；
 * 找到了（或目录属于别的环境、无从判断）就连上终端流。已退出的终端仍在目录里，由查看器显示退出条。
 */
export function TerminalRoutePage() {
  const { directory, recoveries, onConnectionEnd, onViewers } = useTerminalPageHost();
  const { environmentId, coreId, terminalId } = route.useParams();
  const reference = { environmentId, coreId, address: terminalId };
  const sameComputer = directory.environmentId === environmentId;
  const core = sameComputer ? directory.cores.find((entry) => entry.coreId === coreId) : undefined;
  const terminal = core?.terminals.find(({ address }) => address === terminalId);
  if (sameComputer && !terminal)
    return (
      <TerminalUnavailable
        environmentId={environmentId}
        reason={
          core
            ? "终端链接已失效：这个终端已不存在。"
            : "终端链接已失效：终端所在的 core 已不在这台电脑上。"
        }
      />
    );
  return (
    <TerminalObserver
      // 换终端或断开后恢复：换 key 重新挂载，重新连上终端流。
      key={`${JSON.stringify(reference)}:${recoveries}`}
      reference={reference}
      title={terminal?.name || terminal?.title || terminalId}
      coreName={directory.cores.length > 1 ? core?.name || undefined : undefined}
      onConnectionEnd={onConnectionEnd}
      onViewers={onViewers}
    />
  );
}

/** 路径参数不合法（例如超长）：同样给回到工作台的入口。 */
export function TerminalRouteError() {
  const { environmentId } = useWorkbench();
  return <TerminalUnavailable environmentId={environmentId} reason="终端链接已失效。" />;
}
