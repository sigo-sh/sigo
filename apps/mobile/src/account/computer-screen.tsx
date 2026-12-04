import type { EnvironmentProjectionState } from "@sigo/environment/contract";
import { computerSpaces } from "@sigo/layout/client";
import type { TerminalDirectory, TerminalReference } from "@sigo/terminals/contract";
import { useEffect, useState, type ReactNode } from "react";

import { cancelApproval } from "../environment-api.ts";
import {
  resolveSpaceMachineIssue,
  type ComputerConnectionBanner,
} from "../environment/connection-scope.ts";
import type { EnvironmentConnection } from "../environment/connection.ts";
import { mobileDeviceLabel } from "../environment/device-label.ts";
import type { ComputerRefusal } from "../environment/open-computer.ts";
import { relayConnectionFor } from "../environment/relay.ts";
import type { TerminalPlace } from "../terminal-link.ts";
import { Callout, FormScrollView, SkeletonList } from "../ui/index.ts";
import { ApprovalRequests, WaitingForApproval } from "./approval-views.tsx";
import { SpaceDetail } from "./space-detail.tsx";
import { SpaceList } from "./space-list.tsx";
import { findOpenedSpace } from "./space-views.ts";
import { useComputerLayouts } from "./use-computer-layouts.ts";
import { useApprovalRequests, useComputerAccess } from "./use-computer.ts";

// 打开一台电脑：经中继订阅统一环境投影流（已受信设备直接连接，首次打开由账号代签 grant），列出它的终端。
// 电脑开了「新设备需批准」时先停在等待批准页；本机已受信时顺带显示其他设备的批准请求。

export const refusalMessages: Record<ComputerRefusal, string> = {
  not_in_account: "This computer is no longer linked to your account.",
  grant_rejected:
    "This computer did not accept this device's access credentials. Go back and try again.",
  device_revoked:
    "This phone was revoked on the computer. If that was a mistake, run sigo devices restore on the computer and try again.",
  approval_denied:
    "The computer denied this phone's access request. If that was a mistake, run sigo devices restore on the computer and try again.",
};

export function ComputerScreen({
  service,
  environmentId,
  computerName,
  active,
  networkEpoch = 0,
  onOpenTerminal,
  onLeave,
}: {
  service: URL;
  environmentId: string;
  computerName: string;
  /** Spaces 当前可见且 App 在前台；不可见时停止目录投影流、布局和批准轮询。 */
  active: boolean;
  /** 网络恢复计数：恢复时立即唤醒环境投影流重连对齐快照。 */
  networkEpoch?: number | undefined;
  /** `title`：列表里显示的终端名；`place`：前台 cwd 与电脑名，iPad 右栏副标题用它。 */
  onOpenTerminal: (reference: TerminalReference, title: string, place?: TerminalPlace) => void;
  /** 等待页「取消」后回到「我的电脑」。 */
  onLeave: () => void;
}) {
  const connection = relayConnectionFor(service, environmentId);
  const [cancelling, setCancelling] = useState(false);
  const { state, projection, banner, readAt, recoveries, reconnecting, retry } = useComputerAccess(
    connection,
    active,
    networkEpoch,
  );
  const requests = useApprovalRequests(
    connection,
    active && state.kind === "ready" && !reconnecting,
  );

  function cancel() {
    if (cancelling) return;
    setCancelling(true);
    // 撤回失败也离开：请求 10 分钟后自然过期，下次打开会换新码。
    cancelApproval(connection, AbortSignal.timeout(10_000))
      .catch(() => undefined)
      .then(onLeave, onLeave);
  }

  const retryAction = { label: "Retry", onPress: retry };
  if (state.kind === "loading")
    return (
      <FormScrollView className="bg-surface-grouped" contentContainerClassName="p-4">
        <SkeletonList
          count={3}
          accessibilityLabel="Opening this computer"
          itemClassName="h-[52px] w-full rounded-card"
          className="gap-2"
        />
      </FormScrollView>
    );
  if (state.kind === "waiting")
    return (
      <WaitingForApproval
        computerName={computerName}
        deviceName={mobileDeviceLabel().name}
        waiting={state.waiting}
        now={readAt}
        cancelling={cancelling}
        onCancel={cancel}
      />
    );
  if (state.kind === "refused")
    return (
      <FormScrollView className="bg-surface-grouped" contentContainerClassName="p-4">
        <Callout tone="destructive" alert testID="computer-refused">
          {refusalMessages[state.reason]}
        </Callout>
      </FormScrollView>
    );
  if (state.kind === "failed")
    return (
      <FormScrollView className="bg-surface-grouped" contentContainerClassName="p-4">
        <Callout tone="destructive" alert action={retryAction} testID="computer-failed">
          Could not reach this computer. Please try again.
        </Callout>
      </FormScrollView>
    );

  const approvals = (
    <ApprovalRequests
      requests={requests.approvals}
      now={requests.readAt}
      pending={requests.pending}
      failed={requests.failed}
      onDecide={requests.onDecide}
    />
  );
  return (
    <ComputerSpaces
      connection={connection}
      directory={state.directory}
      projection={projection}
      banner={banner}
      recoveries={recoveries}
      approvals={approvals}
      active={active}
      reconnecting={reconnecting}
      onOpenTerminal={onOpenTerminal}
    />
  );
}

/** 已接入后的 Spaces：列表按共享布局展示 Space 与关联工作树，点开 Space 再看标签和窗格。 */
function ComputerSpaces({
  connection,
  directory,
  projection,
  banner,
  recoveries,
  approvals,
  active,
  reconnecting,
  onOpenTerminal,
}: {
  connection: EnvironmentConnection;
  directory: TerminalDirectory;
  projection: EnvironmentProjectionState | undefined;
  banner: ComputerConnectionBanner | undefined;
  recoveries: number;
  approvals: ReactNode;
  active: boolean;
  reconnecting: boolean;
  onOpenTerminal: (reference: TerminalReference, title: string, place?: TerminalPlace) => void;
}) {
  const [opened, setOpened] = useState<{ coreId: string; spaceId: string }>();
  const [closedNotice, setClosedNotice] = useState(false);
  // 环境传输中断或本机 core 失联时暂停布局轮询、保留已读布局；恢复时由 recoveries 立即补读。
  const layoutsActive = active && banner?.scope !== "transport" && banner?.scope !== "local_core";
  const layouts = useComputerLayouts(connection, directory.cores, layoutsActive, recoveries);
  const rows = computerSpaces(directory.cores, layouts.views);
  const openedSpace = findOpenedSpace(rows, opened);
  const openedIndex = openedSpace
    ? directory.cores.findIndex(({ coreId }) => coreId === openedSpace.coreId)
    : -1;
  // 打开着的 Space 被另一端删掉时，rows 里没有它：清掉选择并短暂提示，而不是静默回列表（reviewer N1）。
  const openedMissing = Boolean(opened) && !openedSpace && !layouts.failed && !layouts.loading;
  useEffect(() => {
    if (!openedMissing) return;
    // 等这一帧渲染完再清选择，避免在 effect 里同步 setState 造成级联渲染。
    const timer = setTimeout(() => {
      setOpened(undefined);
      setClosedNotice(true);
    }, 0);
    return () => clearTimeout(timer);
  }, [openedMissing]);
  useEffect(() => {
    if (!closedNotice) return;
    const timer = setTimeout(() => setClosedNotice(false), 5_000);
    return () => clearTimeout(timer);
  }, [closedNotice]);
  if (openedSpace)
    return (
      <SpaceDetail
        space={openedSpace}
        directory={directory}
        layout={openedIndex >= 0 ? layouts.views[openedIndex] : undefined}
        loading={layouts.loading}
        failed={layouts.failed}
        banner={banner}
        machineIssue={resolveSpaceMachineIssue(projection, openedSpace.coreId)}
        active={active}
        onRetry={layouts.retry}
        onBack={() => setOpened(undefined)}
        onOpenTerminal={onOpenTerminal}
      />
    );
  return (
    <SpaceList
      directory={directory}
      layouts={layouts.views}
      loading={layouts.loading}
      failed={layouts.failed}
      failedCoreIds={layouts.failedCoreIds}
      banner={banner}
      reconnecting={reconnecting}
      notice={closedNotice ? "This Space was closed on another device." : undefined}
      onRetry={layouts.retry}
      approvals={approvals}
      onOpenSpace={setOpened}
      onOpenTerminal={onOpenTerminal}
    />
  );
}
