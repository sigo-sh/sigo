import { layoutIds } from "@sigo/layout/contract";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { HTTPError } from "ky";
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";

import {
  Alert,
  AlertDescription,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
  Kbd,
  Label,
  SegmentedToggleGroup,
  SegmentedToggleGroupItem,
} from "../../ui/index.ts";
import { computerClient, environmentKey } from "../environment/environment-api.ts";
import { computerSpaces } from "./computer-spaces.ts";
import { keepCloseFocus } from "./focus-return.ts";
import {
  layoutQuery,
  LayoutWriteOutcomeUnknown,
  LayoutWriteUnsent,
  useLayout,
} from "./layout-api.ts";
import {
  canSplit,
  createTerminalIntent,
  defaultTarget,
  isRunPresetId,
  parseWorktreeDraft,
  presetOf,
  reconcileTerminalCreation,
  RUN_PRESETS,
  shouldAcceptCreateReceipt,
  terminalTargets,
  type CurrentPlace,
  type FocusedPane,
  type PendingTerminalCreation,
  type PlacementChoice,
  type RunPresetId,
  type DialogComputer,
  type TerminalTarget,
  type WorktreeDraft,
  createFailure,
} from "./new-terminal.ts";
import { NewWorktreeFields } from "./new-worktree-fields.tsx";
import { canRunShortcut, isComposingKey } from "./shortcuts.ts";
import { isApple } from "./shortcuts.ts";
import { TargetPicker } from "./terminal-target-picker.tsx";
import { useWorkbench } from "./workbench-context.ts";

// 新建终端弹窗（DeskNewTerminal 画板，ADR-0008）：选落点（电脑 / Space / worktree）、运行什么、任务名、放在哪，
// ⌘↵ 创建。标签栏 `+`、⌘T、⌘K「新建终端」打开它，可在表单里选择拆分方向。
// 「或 新建 worktree」让环境先建工作树（G5b），终端开在新工作树里。
// 桌面登录账号后落点可以选账号下其他在线电脑（F6b）：create-terminal intent 经 Web 的中继客户端发给那台电脑，
// 由那台电脑的 Access 校验本设备受信后执行；Web 一页只打开一台电脑。

const LAST_RUN_KEY = "sigo:new-terminal:last-run";

function readLastRun(): RunPresetId | undefined {
  try {
    const stored = localStorage.getItem(LAST_RUN_KEY);
    return isRunPresetId(stored) ? stored : undefined;
  } catch {
    // 无痕窗口或禁用存储时读不到，退回默认预设。
    return undefined;
  }
}

function saveLastRun(id: RunPresetId | undefined) {
  try {
    if (id) localStorage.setItem(LAST_RUN_KEY, id);
  } catch {
    // 记不住上次用过的预设只影响默认选中项。
  }
}

/** ⌘↵（Windows / Linux 上 Ctrl+↵）创建；输入法组字时的回车不算。 */
function submitOnModEnter(event: KeyboardEvent<HTMLFormElement>) {
  if (
    event.key !== "Enter" ||
    !(event.metaKey || event.ctrlKey) ||
    !canRunShortcut(event.nativeEvent)
  )
    return;
  event.preventDefault();
  event.currentTarget.requestSubmit();
}

export interface CreatedTerminal {
  environmentId: string;
  coreId: string;
  spaceId: string;
  tabId: string | undefined;
  paneId: string;
}

export function NewTerminalDialog({
  computers,
  current,
  focused,
  initialPlacement,
  onCreated,
  onClose,
}: {
  /** 可选的电脑，主区那台在最前。 */
  computers: readonly DialogComputer[];
  /** 打开时所在的 Space 和焦点窗格终端的 cwd：默认落点取它所在的 worktree。 */
  current: CurrentPlace | undefined;
  /** 当前标签的焦点窗格；拆分作用于它。 */
  focused: FocusedPane | undefined;
  initialPlacement: PlacementChoice;
  onCreated: (created: CreatedTerminal) => void;
  onClose: () => void;
}) {
  const ids = { command: useId(), name: useId(), where: useId() };
  const workbench = useWorkbench();
  const places = computers.flatMap((computer) =>
    computer.cores.map(({ coreId }) => ({ environmentId: computer.environmentId, coreId })),
  );
  const layouts = useQueries({
    queries: places.map(({ environmentId, coreId }) =>
      layoutQuery(computerClient(workbench, environmentId), coreId),
    ),
  });
  // 布局查询按电脑、再按 core 平铺；逐台切回各自的 core 段。
  const targets: TerminalTarget[] = [];
  for (let index = 0, offset = 0; index < computers.length; index++) {
    const computer = computers[index];
    if (!computer) continue;
    const views = layouts.slice(offset, offset + computer.cores.length).map(({ data }) => data);
    offset += computer.cores.length;
    targets.push(...terminalTargets(computer, computerSpaces(computer.cores, views)));
  }
  const [chosen, choose] = useState<string>();
  const target = targets.find(({ key }) => key === chosen) ?? defaultTarget(targets, current);
  const [command, setCommand] = useState<string>(() => {
    const last = readLastRun();
    return RUN_PRESETS.find(({ id }) => id === (last ?? "claude"))?.command ?? "";
  });
  const [lastRun] = useState(readLastRun);
  const [placement, setPlacement] = useState<PlacementChoice>(initialPlacement);
  const splittable = canSplit(target, focused);
  const where: PlacementChoice = splittable ? placement : "tab";
  // 每次打开弹窗用一个 id：同一次的重试不会开出第二个终端（环境按 id 去重）；
  // 核对确认未创建后由用户手动发起新一次提交时，重置为新 id。
  const [id, setId] = useState(() => crypto.randomUUID());
  const queryClient = useQueryClient();
  const layoutComputer = target?.environmentId ?? computers[0]?.environmentId;
  const activeComputerClient = layoutComputer
    ? computerClient(workbench, layoutComputer)
    : undefined;
  const {
    layout,
    edit,
    refresh: refreshLayout,
  } = useLayout(activeComputerClient, target?.coreId ?? "");
  const checked = presetOf(command);
  const [worktreeDraft, setWorktreeDraft] = useState<WorktreeDraft>();
  // 落点换到没有仓库的 Space（主目录）时，新建 worktree 不再适用。
  const drafting = target?.worktree ? worktreeDraft : undefined;
  const [draftProblem, setDraftProblem] = useState("");
  const [rejection, setRejection] = useState<string>();
  const [pendingUnknown, setPendingUnknown] = useState<PendingTerminalCreation>();
  const [manualRecheckDone, setManualRecheckDone] = useState(false);

  const requestSeqRef = useRef(0);
  const activeGenerationRef = useRef<number | undefined>(undefined);
  const hasPendingUnknownRef = useRef(false);

  const pendingComputer = pendingUnknown
    ? computers.find(({ environmentId }) => environmentId === pendingUnknown.environmentId)
    : target
      ? computers.find(({ environmentId }) => environmentId === target.environmentId)
      : computers[0];
  const activeCoreStatus = pendingComputer?.coreStatus;
  const activeGeneration = activeCoreStatus?.generation;
  const hasPendingUnknown = pendingUnknown !== undefined;

  useEffect(() => {
    activeGenerationRef.current = activeGeneration;
    hasPendingUnknownRef.current = hasPendingUnknown;
  }, [activeGeneration, hasPendingUnknown]);

  const pendingDirectoryCore = pendingUnknown
    ? pendingComputer?.cores.find(({ coreId }) => coreId === pendingUnknown.coreId)
    : undefined;
  const pendingSyncedAt = activeCoreStatus?.lastSyncedAt ?? undefined;
  const syncedByStatus =
    pendingUnknown !== undefined &&
    activeCoreStatus !== undefined &&
    activeCoreStatus.state === "connected" &&
    activeCoreStatus.freshness === "fresh" &&
    ((pendingUnknown.startedGeneration !== undefined &&
      activeCoreStatus.generation > pendingUnknown.startedGeneration) ||
      (pendingSyncedAt !== undefined &&
        pendingUnknown.baselineSyncedAt !== undefined &&
        pendingSyncedAt > pendingUnknown.baselineSyncedAt));

  // 进入结果未知态后，主动触发一次只读目录与布局核对（绝不重发创建请求）。
  useEffect(() => {
    if (!pendingUnknown || !activeComputerClient) return;
    let cancelled = false;
    const targetClient = activeComputerClient;
    const identity = environmentKey(targetClient.target);
    refreshLayout();
    void queryClient
      .invalidateQueries({ queryKey: ["environment", "terminals", identity] })
      .then(async () => {
        if (cancelled) return;
        // 触发一次显式只读目录核对，处理单次 RPC 超时但控制连接未断的场景。
        if (targetClient.target.via === "local") {
          await targetClient.api
            .post("/api/terminals", { json: { refresh: true } })
            .json()
            .catch(() => undefined);
        }
        if (!cancelled) {
          refreshLayout();
          setManualRecheckDone(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [pendingUnknown, activeComputerClient, queryClient, refreshLayout]);

  const reconciliation = pendingUnknown
    ? reconcileTerminalCreation(pendingUnknown, {
        directoryCore: pendingDirectoryCore,
        layout: layout.data,
        coreStatus: activeCoreStatus,
        directorySyncedAfterUnknown: syncedByStatus || manualRecheckDone,
      })
    : undefined;

  function submit(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (!target || !layout.data || edit.isPending) return;
    // 结果未知尚未核对完成，或已从目录/布局确认终端存在时，禁止重复提交创建。
    if (
      pendingUnknown &&
      reconciliation &&
      (reconciliation.status === "checking" ||
        reconciliation.status === "found_in_layout" ||
        reconciliation.status === "found_in_directory")
    )
      return;
    let newWorktree;
    if (drafting) {
      const parsed = parseWorktreeDraft(drafting);
      if ("problem" in parsed) return setDraftProblem(parsed.problem);
      newWorktree = parsed.newWorktree;
    }
    setDraftProblem("");
    setRejection(undefined);
    const nextId =
      pendingUnknown && reconciliation?.status === "not_found" ? crypto.randomUUID() : id;
    if (nextId !== id) setId(nextId);
    setPendingUnknown(undefined);
    setManualRecheckDone(false);

    const name = event ? new FormData(event.currentTarget).get("name") : undefined;
    const taskName = typeof name === "string" ? name.trim() : "";
    const intent = createTerminalIntent({
      id: nextId,
      target,
      placement: where,
      focused,
      command,
      name: taskName,
      newWorktree,
    });
    if (!intent) return;

    const requestSeq = ++requestSeqRef.current;
    const targetComputer = computers.find(
      ({ environmentId }) => environmentId === target.environmentId,
    );
    const startedGeneration = targetComputer?.coreStatus?.generation;
    const baselineSyncedAt = targetComputer?.coreStatus?.lastSyncedAt ?? undefined;
    const targetCore = targetComputer?.cores.find(({ coreId }) => coreId === target.coreId);
    const knownAddresses = (targetCore?.terminals ?? []).map(({ address }) => address);
    const { tabId, paneId } = layoutIds(intent);
    const pendingCandidate: PendingTerminalCreation = {
      requestSeq,
      startedGeneration,
      baselineSyncedAt,
      knownAddresses,
      environmentId: target.environmentId,
      coreId: target.coreId,
      spaceId: target.spaceId,
      tabId: intent.placement.kind === "tab" ? tabId : focused?.tabId,
      paneId,
      name: taskName || undefined,
      layoutVersion: layout.data.version,
    };

    saveLastRun(checked);
    edit.mutate(
      { version: layout.data.version, intent },
      {
        onSuccess: ({ obsolete }) => {
          if (
            !shouldAcceptCreateReceipt(
              requestSeqRef.current,
              requestSeq,
              activeGenerationRef.current,
              startedGeneration,
              hasPendingUnknownRef.current,
            )
          ) {
            return;
          }
          if (obsolete) return;
          onCreated({
            environmentId: target.environmentId,
            coreId: target.coreId,
            spaceId: target.spaceId,
            tabId: pendingCandidate.tabId,
            paneId,
          });
        },
        onError: async (error) => {
          if (requestSeq !== requestSeqRef.current || hasPendingUnknownRef.current) return;
          // 断链重连可能先于 504 outcome_unknown 回执推进代次；只要仍是当前请求，结果未知必须进入目录核对。
          if (error instanceof LayoutWriteOutcomeUnknown) {
            setManualRecheckDone(false);
            setPendingUnknown(pendingCandidate);
            return;
          }
          if (
            !shouldAcceptCreateReceipt(
              requestSeqRef.current,
              requestSeq,
              activeGenerationRef.current,
              startedGeneration,
              hasPendingUnknownRef.current,
            )
          ) {
            return;
          }
          if (error instanceof LayoutWriteUnsent) {
            setRejection("Create request was not sent. Check your connection and try again.");
            return;
          }
          if (!(error instanceof HTTPError)) return;
          const body: unknown = await error.response
            .clone()
            .json()
            .catch(() => undefined);
          const code = typeof body === "object" && body && "error" in body ? body.error : undefined;
          setRejection(createFailure(code));
        },
      },
    );
  }

  let problem = "";
  let outcomeBanner:
    | {
        readonly tone: "default" | "destructive";
        readonly text: string;
        readonly openCreated?: CreatedTerminal;
      }
    | undefined;
  if (pendingUnknown && reconciliation) {
    if (reconciliation.status === "checking") {
      outcomeBanner = {
        tone: "default",
        text: "Creation outcome unknown. Checking the shared directory; do not create again.",
      };
    } else if (reconciliation.status === "found_in_layout") {
      outcomeBanner = {
        tone: "default",
        text: "Confirmed in the shared directory and layout that the terminal was created.",
        openCreated: {
          environmentId: pendingUnknown.environmentId,
          coreId: pendingUnknown.coreId,
          spaceId: pendingUnknown.spaceId,
          tabId: reconciliation.tabId ?? pendingUnknown.tabId,
          paneId: reconciliation.paneId,
        },
      };
    } else if (reconciliation.status === "found_in_directory") {
      outcomeBanner = {
        tone: "default",
        text: `Found the new terminal (${reconciliation.address}) in the shared directory. Do not create again.`,
      };
    } else {
      outcomeBanner = {
        tone: "destructive",
        text: "Checked the shared directory after reconnecting and did not find a new terminal. You can submit again.",
      };
    }
  } else if (!targets.length && layouts.every(({ data }) => data))
    problem = "No Spaces on this computer yet. Create one from the sidebar first.";
  else if (draftProblem) problem = draftProblem;
  else if (layout.isError) problem = "Could not read this Space's layout. Try again later.";
  else if (edit.error) problem = rejection ?? "Could not create terminal. Please try again.";
  else if (edit.data?.obsolete)
    problem = "The pane to split is no longer there. Choose another placement.";

  const submitBlockedByUnknown =
    pendingUnknown !== undefined &&
    reconciliation !== undefined &&
    reconciliation.status !== "not_found";

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        size="lg"
        anchor="top"
        className="gap-0 overflow-hidden p-0"
        // 焦点由打开方处理：取消时还给打开前的元素，建成后交给新窗格的终端。
        onCloseAutoFocus={keepCloseFocus}
        onEscapeKeyDown={(event) => {
          if (isComposingKey(event)) event.preventDefault();
        }}
      >
        <div className="flex items-center justify-between px-5 pt-4 pb-1">
          <DialogTitle className="text-title font-semibold">New terminal</DialogTitle>
        </div>
        <DialogDescription className="sr-only">
          Start a new terminal in the selected computer&apos;s core and place it in the layout.
        </DialogDescription>
        {/* styles.css 给全站 form 设了窄栏网格（不在 Tailwind 层里，类名压不过），这里用行内样式还原成整宽。 */}
        <form
          style={{ display: "block", maxWidth: "none", margin: 0 }}
          onSubmit={submit}
          onKeyDown={submitOnModEnter}
        >
          <div className="flex flex-col gap-4.5 px-5 pt-3 pb-5">
            <div className="flex flex-col gap-1.5">
              <span id={ids.where} className="text-body-sm font-medium text-fg-muted">
                Where
              </span>
              <TargetPicker
                labelledBy={ids.where}
                computer={target?.computer ?? computers[0]?.name ?? "This computer"}
                targets={targets}
                target={target}
                onChoose={choose}
              />
              <NewWorktreeFields
                target={target}
                draft={drafting}
                onDraft={(draft) => {
                  setWorktreeDraft(draft);
                  setDraftProblem("");
                }}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-body-sm font-medium text-fg-muted">Program</span>
              <div role="radiogroup" aria-label="Program" className="grid grid-cols-4 gap-1.5">
                {RUN_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    role="radio"
                    aria-checked={checked === preset.id}
                    onClick={() => setCommand(preset.command)}
                    className="flex h-13 min-w-0 cursor-pointer flex-col items-start justify-center gap-0.5 rounded-card border border-line-input bg-surface-card px-2.5 text-left text-fg focus-visible:ring-2 focus-visible:ring-line-focus focus-visible:outline-none aria-checked:border-accent aria-checked:bg-accent-dim"
                  >
                    <span className="max-w-full truncate font-medium">{preset.label}</span>
                    <span className="text-label text-fg-subtle">
                      {preset.id === "shell"
                        ? "Login shell"
                        : preset.id === lastRun
                          ? "Last used"
                          : ""}
                    </span>
                  </button>
                ))}
              </div>
              <Label htmlFor={ids.command} className="sr-only">
                Command
              </Label>
              <Input
                id={ids.command}
                value={command}
                placeholder="Start a login shell, or enter a command to run"
                maxLength={1000}
                spellCheck={false}
                autoComplete="off"
                className="font-mono"
                onChange={(event) => setCommand(event.currentTarget.value)}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor={ids.name} className="text-body-sm font-medium text-fg-muted">
                Task name{" "}
                <span className="font-normal text-fg-subtle">
                  optional; the agent updates it itself
                </span>
              </Label>
              <Input
                id={ids.name}
                name="name"
                maxLength={100}
                placeholder="e.g. SIGO-23 implementation"
                autoComplete="off"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-body-sm font-medium text-fg-muted">Place</span>
              <SegmentedToggleGroup
                type="single"
                segmentSize="sm"
                aria-label="Placement"
                className="w-full"
                value={where}
                onValueChange={(value) => {
                  if (value === "tab" || value === "right" || value === "down") setPlacement(value);
                }}
              >
                <SegmentedToggleGroupItem value="tab" className="flex-1">
                  New tab
                </SegmentedToggleGroupItem>
                <SegmentedToggleGroupItem value="right" className="flex-1" disabled={!splittable}>
                  Split right
                </SegmentedToggleGroupItem>
                <SegmentedToggleGroupItem value="down" className="flex-1" disabled={!splittable}>
                  Split below
                </SegmentedToggleGroupItem>
              </SegmentedToggleGroup>
            </div>

            {outcomeBanner && (
              <Alert
                variant={outcomeBanner.tone}
                data-slot="create-outcome-banner"
                data-outcome={reconciliation?.status ?? "unknown"}
              >
                <AlertDescription>{outcomeBanner.text}</AlertDescription>
              </Alert>
            )}
            {problem && (
              <Alert variant="destructive">
                <AlertDescription>{problem}</AlertDescription>
              </Alert>
            )}
          </div>

          <div className="flex items-center gap-2 border-t border-line px-5 py-3">
            <span className="flex-1 text-body-sm text-fg-subtle">
              Terminals run in the core and keep running when the window is closed
            </span>
            <Button type="button" variant="secondary" onClick={onClose}>
              {reconciliation?.status === "found_in_directory" ? "Close" : "Cancel"}
            </Button>
            {outcomeBanner?.openCreated ? (
              <Button
                type="button"
                variant="primary"
                onClick={() => onCreated(outcomeBanner.openCreated!)}
              >
                Open new terminal
              </Button>
            ) : (
              <Button
                type="submit"
                variant="primary"
                disabled={!target || !layout.data || edit.isPending || submitBlockedByUnknown}
                loading={edit.isPending || reconciliation?.status === "checking"}
              >
                {reconciliation?.status === "not_found" ? "Create again" : "Create"}{" "}
                <Kbd className="bg-transparent text-current opacity-70">
                  {isApple ? "⌘↵" : "Ctrl+↵"}
                </Kbd>
              </Button>
            )}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
