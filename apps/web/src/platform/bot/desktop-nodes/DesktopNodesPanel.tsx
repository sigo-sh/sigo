// 设置页「执行端」区与交易页侧栏共用的面板（SIGLA-2245 / 2264，规格 `docs/bot/desktop-node.md` §10.1，ADR-0262 §3）：
// 一张卡里云电脑摘要 + 每台电脑摘要（名字 · 在线 / 最后在线 · 已信任 / 需确认 / 已关），点电脑行就地进详情；桌面壳里
// 「这台电脑」排第一并带标签，本机还没接入时显示 Connect 行；web 壳没有电脑时一行安装引导。
import { useState } from "react";
import { useLingui } from "@lingui/react/macro";
import { ChevronRight, Cloud, Laptop } from "lucide-react";

import type { BotOwnerSession } from "@sigla/bot";
import { useBotComputer, useBotDesktopNodes, type DesktopNodeView } from "@sigla/execution-target";
import type { MarketDataDemand } from "@sigla/shared-kernel";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";

import { computerStatusKey } from "./computerStatusKey";
import { connectionDotClass, connectionTone, useConnectionLabel } from "./connectionCopy";
import { DesktopNodeDetail, type LocalNodeControls } from "./DesktopNodeDetail";
import { DesktopOnboardingDialog } from "./DesktopOnboarding";
import { ApproverPairingDialog, ConnectThisComputer, useApproverPairing } from "./ThisComputer";
import { useDesktopOnboarding } from "./useDesktopOnboarding";
import { useNodePresence } from "./useNodePresence";
import { useThisComputer } from "./useThisComputer";

/** 「Get Sigla for Mac」的落地页（SIGLA-2264 由本票定；仓库里还没有独立的 Mac 下载页）。 */
export const MAC_DOWNLOAD_URL = "https://sigla.pro/desktop";

/**
 * 执行端名单 + 详情（设置页与侧栏窄列共用）。`narrow` 只影响标题与间距；`showTitle` 由宿主决定（设置页有区标题，
 * 侧栏有自己的页头）。
 */
export function DesktopNodesPanel({
  session,
  demand,
  narrow = false,
  showTitle = true,
  showDescription = true,
}: {
  readonly session: BotOwnerSession;
  readonly demand: MarketDataDemand;
  readonly narrow?: boolean;
  readonly showTitle?: boolean;
  readonly showDescription?: boolean;
}) {
  const { t } = useLingui();
  const nodes = useBotDesktopNodes(session, demand);
  const computer = useBotComputer(session, demand);
  const { host, status } = useThisComputer();
  const connectionLabel = useConnectionLabel();
  const pairing = useApproverPairing();
  const onboarding = useDesktopOnboarding();
  const [openNodeId, setOpenNodeId] = useState<string | null>(null);
  if (nodes.data === undefined || nodes.isError) return null;

  const connected = status !== null && status.name !== null && status.connection !== "removed";
  const localName = status?.name ?? null;
  // 本机 = DO 名单里同名的那个节点（名字所有者内唯一，SIGLA-2258）；按它排第一。
  const localNode =
    connected && localName !== null
      ? (nodes.data.nodes.find((node) => node.name === localName) ?? null)
      : null;
  const ordered =
    localNode === null
      ? nodes.data.nodes
      : [localNode, ...nodes.data.nodes.filter((node) => node.nodeId !== localNode.nodeId)];

  const open = ordered.find((node) => node.nodeId === openNodeId);
  if (open !== undefined) {
    const isLocal = localNode !== null && open.nodeId === localNode.nodeId;
    const local: LocalNodeControls | undefined =
      isLocal && host !== null && status !== null
        ? {
            status,
            onEnabled: (enabled) => host.setEnabled(enabled),
            onRequestTrust: () => host.requestTrust(),
            onCloseTrust: () => host.closeTrust(),
            onAddPhone: () => void pairing.start(false),
            onRemovePhone: (approverId) => host.removeApprover(approverId),
          }
        : undefined;
    return (
      <>
        <DesktopNodeDetail
          session={session}
          node={open}
          {...(local === undefined ? {} : { local })}
          onBack={() => setOpenNodeId(null)}
        />
        <ApproverPairingDialog
          dialog={pairing.dialog}
          approvers={status?.approvers ?? []}
          approverConfirming={status?.approverConfirming ?? null}
          onRefresh={() => void pairing.start(pairing.dialog?.onboarding ?? false)}
          onClose={pairing.close}
        />
      </>
    );
  }

  const computerStatusLabels = {
    banned: t`Turned off`,
    none: t`Not set up`,
    idle: t`Idle`,
    running: t`Running`,
  } as const;
  const computerStatus =
    computer.data === undefined ? null : computerStatusLabels[computerStatusKey(computer.data)];

  return (
    <div className="flex flex-col gap-3">
      {(showTitle || showDescription) && (
        <div className="flex flex-col gap-0.5">
          {showTitle && (
            <span className="text-title text-foreground font-semibold">{t`Where bots run`}</span>
          )}
          {showDescription && (
            <span className="text-label text-muted-foreground">
              {t`Computers your bots can read pages, read files and run commands on. None of them can sign or move funds.`}
            </span>
          )}
        </div>
      )}
      <div
        className="rounded-container bg-card ring-border divide-hair flex flex-col divide-y overflow-hidden ring-1"
        data-testid="bot-settings-execution-list"
        data-narrow={narrow}
      >
        <CloudRow status={computerStatus} />
        {host !== null && !connected && <ConnectThisComputer onConnect={onboarding.start} />}
        {ordered.map((node) => (
          <DesktopNodeRow
            key={node.nodeId}
            node={node}
            here={localNode !== null && node.nodeId === localNode.nodeId}
            localLabel={
              status !== null && localNode !== null && node.nodeId === localNode.nodeId
                ? connectionLabel(status.connection)
                : null
            }
            localTone={
              status !== null && localNode !== null && node.nodeId === localNode.nodeId
                ? connectionTone(status.connection)
                : null
            }
            localOff={
              status !== null &&
              localNode !== null &&
              node.nodeId === localNode.nodeId &&
              (status.connection === "disabled_remotely" || !status.enabled)
            }
            onOpen={() => setOpenNodeId(node.nodeId)}
          />
        ))}
        {ordered.length === 0 && host === null && (
          <div
            className="flex items-center gap-3 px-3 py-2.5"
            data-testid="bot-settings-execution-empty"
          >
            <span
              aria-hidden="true"
              className="bg-fill-2 rounded-control text-muted-foreground flex size-8 shrink-0 items-center justify-center"
            >
              <Laptop className="size-4" strokeWidth={1.5} />
            </span>
            <span className="text-label text-muted-foreground flex-1">
              {t`Install Sigla for Mac and turn on “Allow Bot to use this computer” to let your bots use your own Mac.`}
            </span>
            <a
              href={MAC_DOWNLOAD_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-label text-foreground shrink-0 font-medium underline underline-offset-[3px]"
            >
              {t`Get Sigla for Mac`}
            </a>
          </div>
        )}
      </div>
      {host !== null && <DesktopOnboardingDialog session={session} onboarding={onboarding} />}
    </div>
  );
}

function CloudRow({ status }: { readonly status: string | null }) {
  const { t } = useLingui();
  return (
    <div
      className="flex items-center gap-3 px-3 py-2.5"
      data-testid="bot-settings-execution-computer"
    >
      <span
        aria-hidden="true"
        className="bg-fill-2 rounded-control text-muted-foreground flex size-8 shrink-0 items-center justify-center"
      >
        <Cloud className="size-4" strokeWidth={1.5} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-body text-foreground font-medium">{t`Cloud computer`}</span>
        <span className="text-label text-muted-foreground">
          {t`A clean remote Linux machine, not signed in to anything.`}
        </span>
      </span>
      {status !== null && (
        <span className="text-label text-muted-foreground shrink-0">{status}</span>
      )}
    </div>
  );
}

function DesktopNodeRow({
  node,
  here,
  localLabel,
  localTone,
  localOff,
  onOpen,
}: {
  readonly node: DesktopNodeView;
  readonly here: boolean;
  readonly localLabel: string | null;
  readonly localTone: ReturnType<typeof connectionTone> | null;
  readonly localOff: boolean;
  readonly onOpen: () => void;
}) {
  const { t } = useLingui();
  const presence = useNodePresence(node);
  const pill = localOff
    ? t({ message: "Off", context: "toggle-state" })
    : !node.enabled
      ? t({ message: "Off", context: "toggle-state" })
      : node.trusted
        ? t`Trusted`
        : t`Asks first`;
  const dotTone = localTone === null ? (node.online ? "success" : "muted") : localTone;
  const presenceLabel = localLabel ?? presence.label;
  return (
    <Button
      type="button"
      variant="ghost"
      onClick={onOpen}
      data-testid="bot-settings-execution-node"
      className="hover:bg-fill-3 h-auto w-full justify-start gap-3 rounded-none px-3 py-2.5 text-left font-normal"
    >
      <span
        aria-hidden="true"
        className="bg-fill-2 rounded-control text-muted-foreground flex size-8 shrink-0 items-center justify-center"
      >
        <Laptop className="size-4" strokeWidth={1.5} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-body text-foreground flex min-w-0 items-center gap-1.5 font-medium">
          <span className="truncate">{node.name}</span>
          {here && (
            <span className="bg-fill-2 text-caption text-muted-foreground shrink-0 rounded-full px-1.5 font-medium">
              {t`This computer`}
            </span>
          )}
        </span>
        <span className="text-label text-muted-foreground flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className={cn("size-1.5 shrink-0 rounded-full", connectionDotClass(dotTone))}
          />
          <span className="truncate" data-testid="bot-settings-execution-node-presence">
            {presenceLabel}
          </span>
        </span>
      </span>
      <span
        className={cn(
          "bg-fill-2 text-label shrink-0 rounded-full px-2 py-0.5 leading-4 font-medium",
          (localOff || !node.enabled) && "text-muted-foreground",
        )}
        data-testid="bot-settings-execution-node-trust"
      >
        {pill}
      </span>
      <ChevronRight className="text-muted-foreground size-4 shrink-0" aria-hidden="true" />
    </Button>
  );
}
