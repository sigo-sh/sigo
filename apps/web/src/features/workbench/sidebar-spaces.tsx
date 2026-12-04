import { useQueries, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { GitBranch, Plus } from "lucide-react";
import { useRef, useState } from "react";

import { Button, SpaceTile, StatusDot, toast } from "../../ui/index.ts";
import { reconnectEnvironmentProjection } from "../environment/environment-projection.ts";
import { clearWaitingApproval } from "../environment/remote-access.ts";
import {
  computerSpaces,
  machineStatusText,
  spaceOrder,
  type ComputerSpace,
} from "./computer-spaces.ts";
import type { Computer, ComputerStatus } from "./computers.ts";
import { creationIdFor, spaceCreationFailure, useCreateSpace } from "./create-space.ts";
import { isDirectoryStale } from "./directory-freshness.ts";
import { useFocusReturn } from "./focus-return.ts";
import { useFocusedTerminal, useFocusedTerminalCwd } from "./focused-terminal.ts";
import { layoutQuery } from "./layout-api.ts";
import { layoutReadable } from "./layout-status.ts";
import { useSpaceRowSelected } from "./pending-choice.ts";
import { useSpaceOrdering } from "./space-order.ts";
import { spaceTargetCore } from "./space-target.ts";
import { opensHere, useOpenScene } from "./use-open-scene.ts";
import { useSpaceChosen } from "./use-workbench-selection.ts";
import { useComputerClient } from "./workbench-context.ts";
import { spaceLink } from "./workbench-links.ts";
import { WorktreeDialog } from "./worktree-entry.tsx";

// 侧栏 Spaces 段的一个电脑分组（MainCards 画板）：组头是在线点、电脑名、工作树入口和 `+`，下面是这台电脑上各 core 的 Space 合并列表。
// 登录账号后每台电脑一组（SIGO-112）：远端掉线时组头换成离线点，已读到的 Space 照常列出。
// SIGO-198：只列共享布局里的真实 Space；关联工作树的 Space 缩进在仓库第一个主检出 Space 下。

type Selection = { coreId: string; spaceId: string };

/** 这台电脑上的一个 core 是否值得继续挂布局推送和轮询：离线电脑、断线机器都不挂。 */
function coreLayoutReadable(
  status: ComputerStatus,
  core: { machine?: { state: string } | undefined },
) {
  return layoutReadable(status, core.machine);
}

/** 组头状态点：在线绿、离线灰、等批准琥珀；无法访问也按离线显示，旁边写原因。 */
const HEADER: Record<ComputerStatus, { dot: "done" | "idle" | "attention"; label: string }> = {
  online: { dot: "done", label: "Online" },
  offline: { dot: "idle", label: "Offline" },
  approval: { dot: "attention", label: "Waiting for approval on this computer" },
  refused: { dot: "idle", label: "Unable to access" },
};

export function ComputerSpaces({
  computer,
  selected,
}: {
  computer: Computer;
  /** 默认 Space 由外框算一次后同时喂侧栏和主区，避免两边按不同顺序各选一个（SIGO-195 review A7）。 */
  selected: Selection | undefined;
}) {
  const { environmentId, directory, status } = computer;
  const cores = directory?.cores ?? [];
  const client = useComputerClient(environmentId);
  const openWorkspace = useOpenScene();
  const layouts = useQueries({
    queries: cores.map((core) =>
      layoutQuery(client, core.coreId, coreLayoutReadable(status, core)),
    ),
  });
  const queryClient = useQueryClient();
  const createSpace = useCreateSpace();
  const [worktreeOpen, setWorktreeOpen] = useState(false);
  // 工作树弹窗打开前的焦点：Esc/取消后还回去，和新建终端弹窗一致（SIGO-195 review A3）。
  const worktreeFocus = useFocusReturn();
  // 连点两下只发一次：mutation 的 isPending 要等下一次渲染。
  const creating = useRef(false);
  // 同一次手势的 id 保留到成功：响应丢失后用户再点「＋」复用同一个 id，不会建第二个 Space/终端。
  const pendingId = useRef<string | undefined>(undefined);
  const pendingUnknown = useRef(false);
  // 被拒后组头不再自己轮询；用户在这里重试时忘掉等待中的批准（被拒绝的那次），重新读这台电脑的目录、重新接入。
  async function retry() {
    if (client.target.via === "relay") clearWaitingApproval(client.target);
    await reconnectEnvironmentProjection(client, { force: true });
    await queryClient.invalidateQueries({ queryKey: ["computer-directory", environmentId] });
  }
  const spaces = computerSpaces(
    cores,
    layouts.map(({ data }) => data),
  );
  // 归组结果写回共享布局（SIGO-198）：Herdr App 的 space.move 也收敛到同一顺序。
  const order = spaceOrder(spaces);
  useSpaceOrdering(
    client,
    cores.flatMap((core, index) => {
      const view = layouts[index]?.data;
      const target = order.get(core.coreId);
      if (!view?.value || !target) return [];
      // 落点未知的 Space（终端已退出、folder 也不可用）可能只是暂时读不到 Git：
      // 这一轮不写回，免得把它错误地移到顶层，等下一次读取再收敛（SIGO-198 review J4）。
      const ids = new Set(view.value.spaces.map(({ id }) => id));
      const complete = !view.pendingRepositories?.some((id) => ids.has(id));
      return [
        {
          coreId: core.coreId,
          version: view.version,
          current: view.value.spaces.map(({ id }) => id),
          order: target,
          complete,
          // 离线电脑和断线机器不尝试写回；恢复后 status/machine.state 变化会重新排（SIGO-195 review A6）。
          reachable: coreLayoutReadable(status, core),
        },
      ];
    }),
  );
  const shown = selected
    ? spaces.find(
        ({ coreId, spaceId }) => coreId === selected.coreId && spaceId === selected.spaceId,
      )
    : undefined;
  const { name } = computer;
  const header = HEADER[status];
  const loaded = Boolean(directory) && layouts.every(({ data }) => data);
  // `hc machine` 目标（SIGO-200）：同一台机器可能经多条入口发现，目录已按永久 id 归并；
  // 断线时仍列在这里，组头写明连接状态，恢复后布局轮询会补读最新文档。
  const machines = cores.flatMap((core) => (core.machine ? [core.machine] : []));
  const offlineMachines = machines.filter((machine) => machine.state !== "connected");
  // 在线但还没有 Space 的机器也要有可见入口：组头 `+` 默认落在本机，空机器上没有 Space 可选（review L7）。
  // 只有该机器布局真的读到且没有错误时才说「还没有 Space」，避免首读失败时给出会重复建的入口（review M2）。
  const emptyMachines = cores.filter((core, index) => {
    const layout = layouts[index];
    return (
      core.machine?.state === "connected" &&
      Boolean(layout?.data) &&
      !layout?.isError &&
      !spaces.some((space) => space.coreId === core.coreId)
    );
  });
  // 组头 `+` 与工作树入口共用「焦点终端 core → 选中 Space core → cores[0]」（SIGO-195 review A2）。
  const focus = useFocusedTerminal();
  const targetCoreId = spaceTargetCore({
    directory: directory && { environmentId: directory.environmentId, cores },
    focus,
    selected: selected && { environmentId, coreId: selected.coreId },
  });
  const targetMachine = cores.find(({ coreId }) => coreId === targetCoreId)?.machine;
  const targetReachable =
    status === "online" && (!targetMachine || targetMachine.state === "connected");
  const targetCwd = useFocusedTerminalCwd(environmentId, targetCoreId ?? "");
  // 工作树入口（SIGO-199）同样按目标 core 上的 Space 列检出；焦点在机器终端时不会误用本机仓库。
  const entrySpace = spaces.find(({ coreId }) => coreId === targetCoreId) ?? shown ?? spaces[0];
  const entryIndex = entrySpace
    ? cores.findIndex(({ coreId }) => coreId === entrySpace.coreId)
    : -1;
  const entryLayout = entryIndex === -1 ? undefined : layouts[entryIndex]?.data;
  const entryPending = Boolean(
    entrySpace && entryLayout?.pendingRepositories?.includes(entrySpace.spaceId),
  );
  // 新建 Space 走布局 intent（F6b）：远端电脑经 Web 的中继客户端发出，由那台电脑的 Access 校验本设备受信后执行；
  // 等批准、被拒或离线时那台电脑不会接受，组头不给 `+`。
  const canCreate = computer.local || status === "online";

  /** 打开工作树入口前记下焦点；Esc/取消时还回去，不让焦点落到 body（SIGO-195 review A3）。 */
  function openWorktrees() {
    worktreeFocus.capture();
    setWorktreeOpen(true);
  }

  function cancelWorktrees() {
    setWorktreeOpen(false);
    worktreeFocus.restore();
  }

  /** 进入已有或新建的 Space：焦点跟随新页面，不再还给组头按钮。 */
  function enteredWorktrees() {
    setWorktreeOpen(false);
    worktreeFocus.forget();
  }

  /** 一步新建（SIGO-197）：不再先问名字；用时序里的实际 cwd，建好后进入新 Space 并把焦点交给首个终端。 */
  function addSpace(coreId: string | undefined, cwd: string | undefined) {
    if (!coreId || creating.current) return;
    creating.current = true;
    pendingId.current = creationIdFor(pendingId.current);
    createSpace.mutate(
      {
        client,
        environmentId,
        coreId,
        id: pendingId.current,
        cwd,
      },
      {
        onSuccess: (created) => {
          pendingId.current = undefined;
          pendingUnknown.current = false;
          creating.current = false;
          openWorkspace({
            kind: "workspace",
            environmentId,
            coreId: created.coreId,
            spaceId: created.spaceId,
            ...(created.tabId && { tabId: created.tabId }),
            ...(created.paneId && { paneId: created.paneId }),
          });
        },
        onError: async (error) => {
          try {
            const failure = await spaceCreationFailure(error, pendingUnknown.current);
            pendingUnknown.current = failure.uncertain;
            toast.error(failure.message);
          } finally {
            creating.current = false;
          }
        },
      },
    );
  }
  return (
    <section
      aria-label={name}
      data-slot="computer-spaces"
      data-status={status}
      className="flex flex-col gap-px"
    >
      {/* 组头吸顶：Space 多、段内滚动时 `+` 仍在手边。 */}
      <div className="sticky top-0 z-10 flex h-5.5 flex-none items-center gap-1.5 bg-surface-ground pr-1 pl-2 text-caption font-medium text-fg-subtle">
        <StatusDot status={header.dot} variant="dot" title={header.label} />
        <span className="sr-only">{header.label}</span>
        <span className="min-w-0 flex-1 truncate">{name}</span>
        {isDirectoryStale(directory) && (
          <span
            role="status"
            data-slot="directory-freshness"
            data-freshness={directory?.freshness}
            className="flex-none text-caption text-fg-muted"
          >
            Syncing
          </span>
        )}
        {canCreate && (
          <button
            type="button"
            aria-label="Open or create worktree"
            title={entrySpace?.repository ? undefined : "Current Space is not in a Git repository"}
            disabled={!entrySpace || !targetReachable}
            onClick={openWorktrees}
            className="grid size-5 flex-none cursor-pointer place-items-center rounded-capsule border-0 bg-transparent text-fg-subtle hover:bg-fill-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-line-focus focus-visible:outline-none disabled:cursor-default disabled:opacity-40"
          >
            <GitBranch aria-hidden="true" className="size-3" />
          </button>
        )}
        {canCreate && (
          <button
            type="button"
            aria-label="New Space on this computer"
            disabled={cores.length === 0 || createSpace.isPending || !targetReachable}
            onClick={() => addSpace(targetCoreId, targetCwd)}
            className="grid size-5 flex-none cursor-pointer place-items-center rounded-capsule border-0 bg-transparent text-fg-subtle hover:bg-fill-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-line-focus focus-visible:outline-none disabled:cursor-default disabled:opacity-40"
          >
            <Plus aria-hidden="true" className="size-3" />
          </button>
        )}
      </div>
      {status === "approval" && (
        <p data-slot="computer-approval" className="m-0 px-2 text-body-sm text-fg-subtle">
          {computer.approvalCode
            ? `Approve this computer on that computer. Verification code ${computer.approvalCode}`
            : "Approve this computer on that computer"}
        </p>
      )}
      {status === "refused" && (
        <p data-slot="computer-refused" className="m-0 px-2 text-body-sm text-fg-subtle">
          This computer refused access or is no longer in your account.
          {!computer.local && client.target.via === "relay" && (
            <Button type="button" variant="link" size="small" onClick={() => void retry()}>
              Retry
            </Button>
          )}
        </p>
      )}
      {!directory && status === "offline" && (
        <p className="m-0 px-2 text-body-sm text-fg-subtle">Offline; Spaces not loaded yet.</p>
      )}
      {offlineMachines.map((machine) => (
        <p
          key={`${machine.id}:${machine.state}`}
          data-slot="space-machine-status"
          data-target={machine.name}
          data-state={machine.state}
          className="m-0 flex items-center gap-1.5 px-2 text-body-sm text-fg-subtle"
        >
          <StatusDot status="idle" variant="dot" title={machineStatusText(machine)} />
          <span className="truncate">{machine.name}</span>
          <span className="truncate">{machineStatusText(machine)}</span>
        </p>
      ))}
      {emptyMachines.map((core) => (
        <div
          key={core.coreId}
          data-slot="space-machine-empty"
          data-target={core.machine?.name}
          className="flex h-row-dense items-center gap-1.5 px-2 text-body-sm text-fg-subtle"
        >
          <StatusDot status="done" variant="dot" title="Online" />
          <span className="min-w-0 flex-1 truncate">{core.machine?.name}</span>
          <span className="flex-none">Online · No Spaces yet</span>
          {canCreate && (
            <button
              type="button"
              aria-label={`New Space on ${core.machine?.name ?? "this remote machine"}`}
              disabled={createSpace.isPending || !coreLayoutReadable(status, core)}
              onClick={() => addSpace(core.coreId, undefined)}
              className="grid size-5 flex-none cursor-pointer place-items-center rounded-capsule border-0 bg-transparent text-fg-subtle hover:bg-fill-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-line-focus focus-visible:outline-none disabled:cursor-default disabled:opacity-40"
            >
              <Plus aria-hidden="true" className="size-3" />
            </button>
          )}
        </div>
      ))}
      {loaded && spaces.length === 0 && emptyMachines.length === 0 && (
        <p className="m-0 px-2 text-body-sm text-fg-subtle">No Spaces yet</p>
      )}
      {spaces.map((space) => (
        <SpaceRow
          key={`${space.coreId}/${space.spaceId}`}
          environmentId={environmentId}
          space={space}
          current={space === shown}
          onOpen={() =>
            openWorkspace({
              kind: "workspace",
              environmentId,
              coreId: space.coreId,
              spaceId: space.spaceId,
            })
          }
        />
      ))}
      {worktreeOpen && entrySpace && (
        <WorktreeDialog
          computer={name}
          client={client}
          spaces={spaces}
          space={entrySpace}
          layout={entryLayout}
          pending={entryPending}
          onClose={cancelWorktrees}
          onEntered={enteredWorktrees}
        />
      )}
    </section>
  );
}

/**
 * 侧栏的一行 Space。选中只订阅自己（SIGO-290）：本地呈现就地切换时由窗口的选中态 store 决定，否则按地址里
 * 已显示的 Space；完整交接准备期间底色跟随准备中的选择（ADR-0025 修订）。
 */
function SpaceRow({
  environmentId,
  space,
  current: routed,
  onOpen,
}: {
  environmentId: string;
  space: ComputerSpace;
  current: boolean;
  onOpen: () => void;
}) {
  const key = { environmentId, coreId: space.coreId, spaceId: space.spaceId };
  const current = useSpaceChosen(key, routed);
  const selected = useSpaceRowSelected(key, current);
  const branch = space.repository?.branch;
  return (
    <Link
      {...spaceLink(environmentId, space.coreId, space.spaceId)}
      role="button"
      aria-pressed={current}
      data-selected={selected || undefined}
      data-slot="space-row"
      data-environment-id={environmentId}
      data-core-id={space.coreId}
      data-space-id={space.spaceId}
      data-nested={space.nested ? "true" : undefined}
      onKeyDown={(event) => {
        if (event.key === " " && !event.repeat) {
          event.preventDefault();
          event.currentTarget.click();
        }
      }}
      onClick={(event) => {
        if (!opensHere(event)) return;
        event.preventDefault();
        onOpen();
      }}
      className={`flex h-row-dense items-center gap-2 rounded-row border-0 bg-transparent text-left no-underline hover:bg-fill-hover data-selected:bg-fill-selected ${
        space.nested ? "pr-2 pl-8.5 text-body-sm text-fg-muted!" : "px-2 text-body text-fg!"
      }`}
    >
      {space.nested ? (
        <GitBranch aria-hidden="true" className="size-3 flex-none text-fg-subtle" />
      ) : (
        <SpaceTile name={space.name} />
      )}
      <span className="flex min-w-0 flex-1 items-baseline gap-2">
        <span className={space.nested ? "truncate" : "truncate font-medium"}>{space.name}</span>
        {space.nested && <span className="sr-only">Linked worktree</span>}
        {space.machine && (
          <span
            data-slot="space-machine"
            title={`hc machine ${space.machine.name}`}
            className="flex-none text-caption text-fg-subtle"
          >
            {space.machine.name}
          </span>
        )}
        {space.core && (
          <span data-slot="space-core" className="flex-none text-caption text-fg-subtle">
            {space.core}
          </span>
        )}
        {branch && (
          <span data-slot="space-branch" className="min-w-0 truncate text-caption text-fg-subtle">
            {branch}
          </span>
        )}
      </span>
      {space.repository?.behind && (
        <span
          data-slot="space-behind"
          title="Behind remote"
          className="flex-none font-mono text-caption text-status-attention"
        >
          ↓{space.repository.behind}
        </span>
      )}
    </Link>
  );
}
