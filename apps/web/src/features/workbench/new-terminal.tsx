import { layoutIds } from "@sigo/layout/contract";
import { useQueries } from "@tanstack/react-query";
import { HTTPError } from "ky";
import { useId, useState, type FormEvent, type KeyboardEvent } from "react";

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
import { computerClient } from "../environment/environment-api.ts";
import { computerSpaces } from "./computer-spaces.ts";
import { keepCloseFocus } from "./focus-return.ts";
import { layoutQuery, useLayout } from "./layout-api.ts";
import {
  canSplit,
  createTerminalIntent,
  defaultTarget,
  isRunPresetId,
  parseWorktreeDraft,
  presetOf,
  RUN_PRESETS,
  terminalTargets,
  type CurrentPlace,
  type FocusedPane,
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
// ⌘↵ 创建。标签栏 `+`、⌘T、⌘K「新建终端」和拆分按钮都打开它；拆分按钮预先选好「右侧 / 下方拆分」。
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
  // 每次打开弹窗用一个 id：同一次的重试不会开出第二个终端（环境按 id 去重）。
  const [id] = useState(() => crypto.randomUUID());
  const layoutComputer = target?.environmentId ?? computers[0]?.environmentId;
  const { layout, edit } = useLayout(
    layoutComputer ? computerClient(workbench, layoutComputer) : undefined,
    target?.coreId ?? "",
  );
  const checked = presetOf(command);
  const [worktreeDraft, setWorktreeDraft] = useState<WorktreeDraft>();
  // 落点换到没有仓库的 Space（主目录）时，新建 worktree 不再适用。
  const drafting = target?.worktree ? worktreeDraft : undefined;
  const [draftProblem, setDraftProblem] = useState("");
  const [rejection, setRejection] = useState<string>();

  function submit(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (!target || !layout.data || edit.isPending) return;
    let newWorktree;
    if (drafting) {
      const parsed = parseWorktreeDraft(drafting);
      if ("problem" in parsed) return setDraftProblem(parsed.problem);
      newWorktree = parsed.newWorktree;
    }
    setDraftProblem("");
    setRejection(undefined);
    const name = event ? new FormData(event.currentTarget).get("name") : undefined;
    const intent = createTerminalIntent({
      id,
      target,
      placement: where,
      focused,
      command,
      name: typeof name === "string" ? name : "",
      newWorktree,
    });
    if (!intent) return;
    saveLastRun(checked);
    edit.mutate(
      { version: layout.data.version, intent },
      {
        onSuccess: ({ obsolete }) => {
          if (obsolete) return;
          const { tabId, paneId } = layoutIds(intent);
          onCreated({
            environmentId: target.environmentId,
            coreId: target.coreId,
            spaceId: target.spaceId,
            tabId: intent.placement.kind === "tab" ? tabId : focused?.tabId,
            paneId,
          });
        },
        onError: async (error) => {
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
  if (!targets.length && layouts.every(({ data }) => data))
    problem = "这台电脑上还没有 Space，先在侧栏新建一个。";
  else if (draftProblem) problem = draftProblem;
  else if (layout.isError) problem = "读不到这个 Space 的布局，稍后重试。";
  else if (edit.error) problem = rejection ?? "没有建成，请重试。";
  else if (edit.data?.obsolete) problem = "要拆分的窗格已经不在了，请重新选择放在哪。";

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
          <DialogTitle className="text-title font-semibold">新建终端</DialogTitle>
        </div>
        <DialogDescription className="sr-only">
          在选中电脑的 core 里开一个新终端，放进布局。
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
                在哪里
              </span>
              <TargetPicker
                labelledBy={ids.where}
                computer={target?.computer ?? computers[0]?.name ?? "这台电脑"}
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
              <span className="text-body-sm font-medium text-fg-muted">运行</span>
              <div role="radiogroup" aria-label="运行什么" className="grid grid-cols-4 gap-1.5">
                {RUN_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    role="radio"
                    aria-checked={checked === preset.id}
                    onClick={() => setCommand(preset.command)}
                    className="flex h-13 min-w-0 cursor-pointer flex-col items-start justify-center gap-0.5 rounded-control border border-line-input bg-surface-card px-2.5 text-left text-fg focus-visible:ring-2 focus-visible:ring-line-focus focus-visible:outline-none aria-checked:border-accent aria-checked:bg-accent-dim"
                  >
                    <span className="max-w-full truncate font-medium">{preset.label}</span>
                    <span className="text-label text-fg-subtle">
                      {preset.id === "shell"
                        ? "登录 shell"
                        : preset.id === lastRun
                          ? "上次用过"
                          : ""}
                    </span>
                  </button>
                ))}
              </div>
              <Label htmlFor={ids.command} className="sr-only">
                命令
              </Label>
              <Input
                id={ids.command}
                value={command}
                placeholder="只开登录 shell，或输入要运行的命令"
                maxLength={1000}
                spellCheck={false}
                autoComplete="off"
                className="font-mono"
                onChange={(event) => setCommand(event.currentTarget.value)}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor={ids.name} className="text-body-sm font-medium text-fg-muted">
                任务名 <span className="font-normal text-fg-subtle">可选，agent 会自己更新</span>
              </Label>
              <Input
                id={ids.name}
                name="name"
                maxLength={100}
                placeholder="例如：SIGO-23 实现"
                autoComplete="off"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-body-sm font-medium text-fg-muted">放在</span>
              <SegmentedToggleGroup
                type="single"
                segmentSize="sm"
                aria-label="放在哪里"
                className="w-full"
                value={where}
                onValueChange={(value) => {
                  if (value === "tab" || value === "right" || value === "down") setPlacement(value);
                }}
              >
                <SegmentedToggleGroupItem value="tab" className="flex-1">
                  新标签
                </SegmentedToggleGroupItem>
                <SegmentedToggleGroupItem value="right" className="flex-1" disabled={!splittable}>
                  右侧拆分
                </SegmentedToggleGroupItem>
                <SegmentedToggleGroupItem value="down" className="flex-1" disabled={!splittable}>
                  下方拆分
                </SegmentedToggleGroupItem>
              </SegmentedToggleGroup>
            </div>

            {problem && (
              <Alert variant="destructive">
                <AlertDescription>{problem}</AlertDescription>
              </Alert>
            )}
          </div>

          <div className="flex items-center gap-2 border-t border-line px-5 py-3">
            <span className="flex-1 text-body-sm text-fg-subtle">
              终端跑在 core 里，关掉窗口也不会停
            </span>
            <Button type="button" variant="secondary" onClick={onClose}>
              取消
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={!target || !layout.data || edit.isPending}
              loading={edit.isPending}
            >
              创建{" "}
              <Kbd className="bg-transparent text-current opacity-70">
                {isApple ? "⌘↵" : "Ctrl+↵"}
              </Kbd>
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
