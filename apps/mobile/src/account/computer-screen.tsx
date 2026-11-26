import type { TerminalReference } from "@sigo/terminals/contract";
import { useState } from "react";

import { cancelApproval } from "../environment-api.ts";
import { mobileDeviceLabel } from "../environment/device-label.ts";
import type { ComputerRefusal } from "../environment/open-computer.ts";
import { relayConnectionFor } from "../environment/relay.ts";
import {
  Callout,
  EmptyState,
  FormScrollView,
  SettingsGroup,
  SettingsRow,
  SpaceTile,
  spaceTileTone,
  SkeletonList,
} from "../ui/index.ts";
import { ApprovalRequests, WaitingForApproval } from "./approval-views.tsx";
import { useApprovalRequests, useComputerAccess } from "./use-computer.ts";

// 打开一台电脑：经中继接入（已受信设备直接连接，首次打开由账号代签 grant），列出它的终端。
// 电脑开了「新设备需批准」时先停在等待批准页；本机已受信时顺带显示其他设备的批准请求。

export const refusalMessages: Record<ComputerRefusal, string> = {
  not_in_account: "这台电脑已不在你的账号里。",
  grant_rejected: "这台电脑没有接受本机的接入凭据，请返回后重试。",
  device_revoked:
    "这台手机已在电脑上被撤销。是误操作的话，在电脑上运行 sigo devices restore 解除后再打开。",
  approval_denied:
    "电脑上拒绝了这台手机的访问请求。是误操作的话，在电脑上运行 sigo devices restore 解除后再打开。",
};

export function ComputerScreen({
  service,
  environmentId,
  computerName,
  onOpenTerminal,
  onLeave,
}: {
  service: URL;
  environmentId: string;
  computerName: string;
  /** `title`：列表里显示的终端名，iPad 右栏标题用它。 */
  onOpenTerminal: (reference: TerminalReference, title: string) => void;
  /** 等待页「取消」后回到「我的电脑」。 */
  onLeave: () => void;
}) {
  const connection = relayConnectionFor(service, environmentId);
  const [attempt, setAttempt] = useState(0);
  const [cancelling, setCancelling] = useState(false);
  const { state, readAt } = useComputerAccess(connection, attempt);
  const requests = useApprovalRequests(connection, state.kind === "ready");

  function cancel() {
    if (cancelling) return;
    setCancelling(true);
    // 撤回失败也离开：请求 10 分钟后自然过期，下次打开会换新码。
    cancelApproval(connection, AbortSignal.timeout(10_000))
      .catch(() => undefined)
      .then(onLeave, onLeave);
  }

  const retry = { label: "重试", onPress: () => setAttempt((value) => value + 1) };
  if (state.kind === "loading")
    return (
      <FormScrollView className="bg-grouped-background" contentContainerClassName="p-4">
        <SkeletonList
          count={3}
          accessibilityLabel="正在打开这台电脑"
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
      <FormScrollView className="bg-grouped-background" contentContainerClassName="p-4">
        <Callout tone="destructive" alert testID="computer-refused">
          {refusalMessages[state.reason]}
        </Callout>
      </FormScrollView>
    );
  if (state.kind === "failed")
    return (
      <FormScrollView className="bg-grouped-background" contentContainerClassName="p-4">
        <Callout tone="destructive" alert action={retry} testID="computer-failed">
          暂时连不上这台电脑，请重试。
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
  // 目录里也带已结束的终端（桌面窗格显示退出码用）；手机列表照旧只列运行中的。
  const cores = state.directory.cores
    .map((core) => ({ ...core, terminals: core.terminals.filter(({ state }) => state === "live") }))
    .filter(({ terminals }) => terminals.length > 0);
  if (cores.length === 0)
    return (
      <FormScrollView className="bg-grouped-background" contentContainerClassName="p-4 gap-6">
        {approvals}
        <EmptyState icon="laptop-outline" title="没有终端" text="这台电脑上还没有打开的终端。" />
      </FormScrollView>
    );
  return (
    <FormScrollView className="bg-grouped-background" contentContainerClassName="p-4 gap-6">
      {approvals}
      {cores.map((core) => (
        <SettingsGroup key={core.coreId} caption={core.coreId}>
          {core.terminals.map((terminal) => (
            <SettingsRow
              key={terminal.address}
              label={terminalLabel(terminal)}
              leading={<TerminalTile label={terminalLabel(terminal)} />}
              sub={`${terminal.address} · ${terminal.state === "live" ? "运行中" : "已结束"}`}
              chevron
              accessibilityRole="button"
              onPress={() =>
                onOpenTerminal(
                  {
                    environmentId: state.directory.environmentId,
                    coreId: core.coreId,
                    address: terminal.address,
                  },
                  terminalLabel(terminal),
                )
              }
            />
          ))}
        </SettingsGroup>
      ))}
    </FormScrollView>
  );
}

function terminalLabel(terminal: { name: string | null; title: string; address: string }) {
  return terminal.name ?? (terminal.title || terminal.address);
}

/** IOSSpaces 的首字母方块：字母和四色都按终端名取，同名同色（与 Inbox、桌面同一算法）。 */
function TerminalTile({ label }: { label: string }) {
  const first = label.codePointAt(0);
  const letter = first === undefined ? "" : String.fromCodePoint(first).toUpperCase();
  return <SpaceTile letter={letter} tone={spaceTileTone(label)} />;
}
