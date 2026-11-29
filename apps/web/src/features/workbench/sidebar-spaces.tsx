import { useQueries, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { GitBranch, Plus } from "lucide-react";
import { useRef, useState } from "react";

import { Button, SpaceTile, StatusDot, toast } from "../../ui/index.ts";
import { clearWaitingApproval } from "../environment/remote-access.ts";
import { computerSpaces, spaceOrder } from "./computer-spaces.ts";
import type { Computer, ComputerStatus } from "./computers.ts";
import { creationIdFor, useCreateSpace } from "./create-space.ts";
import { useFocusedTerminalCwd } from "./focused-terminal.ts";
import { layoutQuery } from "./layout-api.ts";
import { requestPaneFocus } from "./pane-requests.ts";
import { useSpaceOrdering } from "./space-order.ts";
import { useComputerClient } from "./workbench-context.ts";
import { spaceLink } from "./workbench-links.ts";
import { WorktreeDialog } from "./worktree-entry.tsx";

// 侧栏 Spaces 段的一个电脑分组（MainCards 画板）：组头是在线点、电脑名、工作树入口和 `+`，下面是这台电脑上各 core 的 Space 合并列表。
// 登录账号后每台电脑一组（SIGO-112）：远端掉线时组头换成离线点，已读到的 Space 照常列出。
// SIGO-198：只列共享布局里的真实 Space；关联工作树的 Space 缩进在仓库第一个主检出 Space 下。

type Selection = { coreId: string; spaceId: string };

/** 组头状态点：在线绿、离线灰、等批准琥珀；无法访问也按离线显示，旁边写原因。 */
const HEADER: Record<ComputerStatus, { dot: "done" | "idle" | "attention"; label: string }> = {
  online: { dot: "done", label: "在线" },
  offline: { dot: "idle", label: "离线" },
  approval: { dot: "attention", label: "等待这台电脑批准" },
  refused: { dot: "idle", label: "无法访问" },
};

/** `hc machine` 的连接状态：文案按 core 给出的状态词，恢复连接后目录和布局轮询会自动刷新。 */
function machineStatus(machine: { state: string; since: number | null }): string {
  switch (machine.state) {
    case "connected":
      return "在线";
    case "connecting":
      return "正在重连…";
    case "needs_login":
      return "需要重新登录";
    default: {
      if (!machine.since) return "已断开";
      const minutes = Math.max(1, Math.floor((Date.now() - machine.since) / 60_000));
      return `已断开 ${minutes} 分钟`;
    }
  }
}

export function ComputerSpaces({
  computer,
  selected,
  selectsFirst,
}: {
  computer: Computer;
  selected: Selection | undefined;
  /** 目录页没选过 Space 时，主区显示第一个 core 的第一个 Space，侧栏也把它标为选中。 */
  selectsFirst: boolean;
}) {
  const { environmentId, directory, status } = computer;
  const cores = directory?.cores ?? [];
  const client = useComputerClient(environmentId);
  const navigate = useNavigate();
  const layouts = useQueries({
    queries: cores.map(({ coreId }) => layoutQuery(client, coreId)),
  });
  const queryClient = useQueryClient();
  const createSpace = useCreateSpace();
  const [worktreeOpen, setWorktreeOpen] = useState(false);
  // 连点两下只发一次：mutation 的 isPending 要等下一次渲染。
  const creating = useRef(false);
  // 同一次手势的 id 保留到成功：响应丢失后用户再点「＋」复用同一个 id，不会建第二个 Space/终端。
  const pendingId = useRef<string | undefined>(undefined);
  // 被拒后组头不再自己轮询；用户在这里重试时忘掉等待中的批准（被拒绝的那次），重新读这台电脑的目录、重新接入。
  async function retry() {
    if (client.target.via === "relay") clearWaitingApproval(client.target);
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
    cores.flatMap(({ coreId }, index) => {
      const view = layouts[index]?.data;
      const target = order.get(coreId);
      if (!view?.value || !target) return [];
      // 落点未知的 Space（终端已退出、folder 也不可用）可能只是暂时读不到 Git：
      // 这一轮不写回，免得把它错误地移到顶层，等下一次读取再收敛（SIGO-198 review J4）。
      const ids = new Set(view.value.spaces.map(({ id }) => id));
      const complete = !view.pendingRepositories?.some((id) => ids.has(id));
      return [
        {
          coreId,
          version: view.version,
          current: view.value.spaces.map(({ id }) => id),
          order: target,
          complete,
        },
      ];
    }),
  );
  const first = spaces.find(({ coreId }) => coreId === cores[0]?.coreId);
  const shown =
    (selected &&
      spaces.find(
        ({ coreId, spaceId }) => coreId === selected.coreId && spaceId === selected.spaceId,
      )) ||
    (selectsFirst ? first : undefined);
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
  // 组头 `+` 的目标 core：当前选中的 Space 所在 core，否则这台电脑的第一个 core（与旧弹窗的默认一致）。
  const targetCoreId = shown?.coreId ?? cores[0]?.coreId;
  const targetMachine = cores.find(({ coreId }) => coreId === targetCoreId)?.machine;
  const targetReachable = !targetMachine || targetMachine.state === "connected";
  const targetCwd = useFocusedTerminalCwd(environmentId, targetCoreId ?? "");
  // 工作树入口（SIGO-199）按当前 Space 的实际仓库列出检出；这个电脑组还没有 Space 时入口不可用。
  const entrySpace = shown ?? spaces[0];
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
          if (created.paneId) requestPaneFocus(created.paneId);
          void navigate(spaceLink(environmentId, created.coreId, created.spaceId));
        },
        onError: () => toast.error("没有建成 Space，请重试。"),
        onSettled: () => {
          creating.current = false;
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
        {canCreate && (
          <button
            type="button"
            aria-label="打开或新建工作树"
            title={entrySpace?.repository ? undefined : "当前 Space 不在 Git 仓库里"}
            disabled={!entrySpace || !targetReachable}
            onClick={() => setWorktreeOpen(true)}
            className="grid size-5 flex-none cursor-pointer place-items-center rounded-control border-0 bg-transparent text-fg-subtle hover:bg-fill-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-line-focus focus-visible:outline-none disabled:cursor-default disabled:opacity-40"
          >
            <GitBranch aria-hidden="true" className="size-3" />
          </button>
        )}
        {canCreate && (
          <button
            type="button"
            aria-label="在这台机器新建 Space"
            disabled={cores.length === 0 || createSpace.isPending || !targetReachable}
            onClick={() => addSpace(targetCoreId, targetCwd)}
            className="grid size-5 flex-none cursor-pointer place-items-center rounded-control border-0 bg-transparent text-fg-subtle hover:bg-fill-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-line-focus focus-visible:outline-none disabled:cursor-default disabled:opacity-40"
          >
            <Plus aria-hidden="true" className="size-3" />
          </button>
        )}
      </div>
      {status === "approval" && (
        <p data-slot="computer-approval" className="m-0 px-2 text-body-sm text-fg-subtle">
          {computer.approvalCode
            ? `在那台电脑上批准这台电脑，核对码 ${computer.approvalCode}`
            : "在那台电脑上批准这台电脑"}
        </p>
      )}
      {status === "refused" && (
        <p data-slot="computer-refused" className="m-0 px-2 text-body-sm text-fg-subtle">
          这台电脑拒绝了访问，或已不在账号里。
          {!computer.local && client.target.via === "relay" && (
            <Button type="button" variant="link" size="small" onClick={() => void retry()}>
              重试
            </Button>
          )}
        </p>
      )}
      {!directory && status === "offline" && (
        <p className="m-0 px-2 text-body-sm text-fg-subtle">离线，还没读到 Space。</p>
      )}
      {offlineMachines.map((machine) => (
        <p
          key={`${machine.id}:${machine.state}`}
          data-slot="space-machine-status"
          data-target={machine.name}
          data-state={machine.state}
          className="m-0 flex items-center gap-1.5 px-2 text-body-sm text-fg-subtle"
        >
          <StatusDot status="idle" variant="dot" title={machineStatus(machine)} />
          <span className="truncate">{machine.name}</span>
          <span className="truncate">{machineStatus(machine)}</span>
        </p>
      ))}
      {emptyMachines.map((core) => (
        <div
          key={core.coreId}
          data-slot="space-machine-empty"
          data-target={core.machine?.name}
          className="flex h-row-dense items-center gap-1.5 px-2 text-body-sm text-fg-subtle"
        >
          <StatusDot status="done" variant="dot" title="在线" />
          <span className="min-w-0 flex-1 truncate">{core.machine?.name}</span>
          <span className="flex-none">在线 · 还没有 Space</span>
          {canCreate && (
            <button
              type="button"
              aria-label={`在 ${core.machine?.name ?? "这台机器"} 新建 Space`}
              disabled={createSpace.isPending}
              onClick={() => addSpace(core.coreId, undefined)}
              className="grid size-5 flex-none cursor-pointer place-items-center rounded-control border-0 bg-transparent text-fg-subtle hover:bg-fill-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-line-focus focus-visible:outline-none disabled:cursor-default disabled:opacity-40"
            >
              <Plus aria-hidden="true" className="size-3" />
            </button>
          )}
        </div>
      ))}
      {loaded && spaces.length === 0 && emptyMachines.length === 0 && (
        <p className="m-0 px-2 text-body-sm text-fg-subtle">还没有 Space</p>
      )}
      {spaces.map((space) => {
        const current = space === shown;
        const branch = space.repository?.branch;
        return (
          <button
            key={`${space.coreId}/${space.spaceId}`}
            type="button"
            aria-pressed={current}
            data-slot="space-row"
            data-space-id={space.spaceId}
            data-nested={space.nested ? "true" : undefined}
            onClick={() => void navigate(spaceLink(environmentId, space.coreId, space.spaceId))}
            className={`flex h-row-dense items-center gap-2 rounded-control border-0 bg-transparent text-left hover:bg-fill-hover aria-pressed:bg-fill-selected ${
              space.nested ? "pr-2 pl-8.5 text-body-sm text-fg-muted" : "px-2 text-body text-fg"
            }`}
          >
            {space.nested ? (
              <GitBranch aria-hidden="true" className="size-3 flex-none text-fg-subtle" />
            ) : (
              <SpaceTile name={space.name} />
            )}
            <span className="flex min-w-0 flex-1 items-baseline gap-2">
              <span className={space.nested ? "truncate" : "truncate font-medium"}>
                {space.name}
              </span>
              {space.nested && <span className="sr-only">关联工作树</span>}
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
                <span
                  data-slot="space-branch"
                  className="min-w-0 truncate text-caption text-fg-subtle"
                >
                  {branch}
                </span>
              )}
            </span>
            {space.repository?.behind && (
              <span
                data-slot="space-behind"
                title="落后远端"
                className="flex-none font-mono text-caption text-status-attention"
              >
                ↓{space.repository.behind}
              </span>
            )}
          </button>
        );
      })}
      {worktreeOpen && entrySpace && (
        <WorktreeDialog
          computer={name}
          client={client}
          spaces={spaces}
          space={entrySpace}
          layout={entryLayout}
          pending={entryPending}
          onClose={() => setWorktreeOpen(false)}
        />
      )}
    </section>
  );
}
