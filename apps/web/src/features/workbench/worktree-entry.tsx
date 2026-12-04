import type { NewWorktree } from "@sigo/layout/contract";
import { HTTPError } from "ky";
import { GitBranch } from "lucide-react";
import { useId, useRef, useState, type FormEvent } from "react";

import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "../../ui/index.ts";
import type { EnvironmentClient } from "../environment/environment-api.ts";
import type { ComputerSpace } from "./computer-spaces.ts";
import { firstPaneOfSpace, useCreateSpace } from "./create-space.ts";
import { keepCloseFocus } from "./focus-return.ts";
import type { LayoutView } from "./layout-api.ts";
import { createFailure, parseWorktreeDraft, type WorktreeDraft } from "./new-terminal.ts";
import { NewWorktreeFields } from "./new-worktree-fields.tsx";
import { useOpenScene } from "./use-open-scene.ts";
import {
  gestureCreation,
  worktreeBase,
  worktreeChoices,
  type CreationGesture,
} from "./worktree-entry.ts";

// 工作树入口（SIGO-199）：侧栏电脑组头打开的弹窗，列出当前 Space 实际仓库里的检出。
// 已有 Space 的检出直接进入那个 Space 和原终端，不再开 shell；还没有 Space 的以该检出目录一步新建 Space。
// 新建工作树复用环境已有的 addWorktree 路径：先建工作树，再在它的目录里建 Space；失败后重试复用同一个工作树。

export function WorktreeDialog({
  computer,
  client,
  spaces,
  space,
  layout,
  pending,
  onClose,
  onEntered,
}: {
  /** 电脑展示名，只在说明里用。 */
  computer: string;
  client: EnvironmentClient;
  /** 这台电脑按检出归组后的 Space 行；用来认出哪个检出已经有 Space。 */
  spaces: readonly ComputerSpace[];
  /** 当前 Space；它的仓库决定列出哪些检出。 */
  space: ComputerSpace;
  /** 当前 Space 所在 core 的布局；已有 Space 时把焦点交给它的第一个终端。 */
  layout: LayoutView | undefined;
  /** 这个 Space 的落点暂时算不出（终端退出、folder 也不可用）：原因不是「不在 Git 仓库」。 */
  pending: boolean;
  /** Esc、取消或点外面：打开方把焦点还回组头的工作树按钮。 */
  onClose: () => void;
  /** 进入了已有或新建的 Space：焦点跟随新页面，不再还给打开方。 */
  onEntered: () => void;
}) {
  const openScene = useOpenScene();
  const environmentId = client.target.environmentId;
  const { coreId } = space;
  const repository = space.repository;
  const choices = worktreeChoices(repository, spaces, coreId);
  const base = worktreeBase(repository, choices);
  const createSpace = useCreateSpace();
  const [draft, setDraft] = useState<WorktreeDraft>();
  const [problem, setProblem] = useState("");
  // 同一次手势的重试复用同一个 id：环境按 id 去重，不会建出第二个 Space 或第二个首个终端；
  // 换了检出或工作树名字/分支就换新 id，免得响应丢失后改选别的检出却导航回旧 Space（review K5）。
  const pendingGesture = useRef<CreationGesture | undefined>(undefined);
  const creating = useRef(false);
  const ids = { repository: useId() };

  function enter(created: {
    coreId: string;
    spaceId: string;
    tabId: string | undefined;
    paneId: string | undefined;
  }) {
    onEntered();
    openScene({
      kind: "workspace",
      environmentId,
      coreId: created.coreId,
      spaceId: created.spaceId,
      ...(created.tabId && { tabId: created.tabId }),
      ...(created.paneId && { paneId: created.paneId }),
    });
  }

  function chooseExisting(choice: (typeof choices)[number]) {
    if (creating.current) return;
    if (choice.space) {
      // 已有 Space：进入布局里原有的标签和终端，不再开 shell。
      const target = firstPaneOfSpace(layout ?? { version: 0, value: null }, choice.space.spaceId);
      enter({ coreId: choice.space.coreId, spaceId: choice.space.spaceId, ...target });
      return;
    }
    // 不带 folder：环境按 worktree 核对这个检出仍在，已删目录会拒绝而不是退回主目录（review K2）。
    create({ worktree: choice.path }, "Could not create Space. Please try again.");
  }

  function create(
    request: { cwd?: string; worktree?: string; newWorktree?: NewWorktree },
    failure: string,
  ) {
    if (creating.current) return;
    creating.current = true;
    const gesture = gestureCreation(pendingGesture.current, {
      path: request.worktree ?? request.cwd ?? "",
      ...(request.newWorktree && {
        name: request.newWorktree.name,
        branch: request.newWorktree.branch,
      }),
    });
    pendingGesture.current = gesture;
    setProblem("");
    createSpace.mutate(
      {
        client,
        environmentId,
        coreId,
        id: gesture.id,
        cwd: request.cwd,
        ...(request.worktree && { worktree: request.worktree }),
        ...(request.newWorktree && { newWorktree: request.newWorktree }),
      },
      {
        onSuccess: (created) => {
          pendingGesture.current = undefined;
          setDraft(undefined);
          enter(created);
        },
        onError: async (error) => {
          setProblem(await failureProblem(error, failure));
        },
        onSettled: () => {
          creating.current = false;
        },
      },
    );
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!base || !draft || createSpace.isPending) return;
    const parsed = parseWorktreeDraft(draft);
    if ("problem" in parsed) return setProblem(parsed.problem);
    // 工作树已建但终端启动失败时，重试仍从同一个基准检出和同一组名字出发：环境认出已建好的工作树并复用。
    create(
      { cwd: base.path, worktree: base.path, newWorktree: parsed.newWorktree },
      "Could not create worktree Space. Please try again.",
    );
  }

  const baseTarget =
    base && space.repository
      ? {
          key: "worktree-base",
          environmentId,
          computer,
          coreId,
          spaceId: space.spaceId,
          spaceName: space.name,
          worktree: base.path,
          worktreeName: base.name,
          branch: base.branch || undefined,
        }
      : undefined;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        size="lg"
        anchor="top"
        // 焦点交给进入的 Space 的终端（或失败后留在弹窗内），不让 Radix 还给已经不存在的触发按钮。
        onCloseAutoFocus={keepCloseFocus}
      >
        <form style={{ display: "block", maxWidth: "none", margin: 0 }} onSubmit={submit}>
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <DialogTitle className="text-title font-semibold">Worktrees</DialogTitle>
              <DialogDescription className="text-body-sm text-fg-subtle">
                Checkouts in the current Space&apos;s repository: open an existing Space or create a
                new Space in that checkout.
              </DialogDescription>
            </div>

            {!repository || !base ? (
              <p data-slot="worktree-no-repository" className="m-0 text-body-sm text-fg-subtle">
                {pending
                  ? `Could not confirm the repository for ${space.name} yet. Try again shortly.`
                  : `${space.name} is not in a Git repository. Open worktrees from a Space inside a repository.`}
              </p>
            ) : (
              <>
                <div className="flex flex-col gap-1.5">
                  <span id={ids.repository} className="text-body-sm font-medium text-fg-muted">
                    {choices[0]?.name ?? base.name} checkouts
                  </span>
                  <div
                    role="group"
                    aria-labelledby={ids.repository}
                    className="flex max-h-72 flex-col gap-1 overflow-y-auto overscroll-contain pr-1"
                  >
                    {choices.map((choice) => (
                      <button
                        key={choice.path}
                        type="button"
                        data-slot="worktree-choice"
                        data-worktree-path={choice.path}
                        data-opened={choice.space ? "true" : undefined}
                        disabled={createSpace.isPending}
                        onClick={() => chooseExisting(choice)}
                        className="flex min-w-0 cursor-pointer items-center gap-2.5 rounded-card border border-line-input bg-surface-card px-2.5 py-2 text-left text-fg hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-line-focus focus-visible:outline-none disabled:cursor-default disabled:opacity-60"
                      >
                        <GitBranch
                          aria-hidden="true"
                          className="size-3.5 flex-none text-fg-subtle"
                        />
                        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span className="flex min-w-0 items-baseline gap-1.5">
                            <span className="truncate font-medium">{choice.name}</span>
                            {choice.main && (
                              <span className="flex-none text-caption text-fg-subtle">
                                Main checkout
                              </span>
                            )}
                            {choice.branch && (
                              <span
                                data-slot="worktree-branch"
                                className="min-w-0 truncate text-caption text-fg-subtle"
                              >
                                {choice.branch}
                              </span>
                            )}
                          </span>
                          <span className="truncate font-mono text-caption text-fg-subtle">
                            {choice.path}
                          </span>
                        </span>
                        {choice.space && (
                          <Badge
                            data-slot="worktree-opened"
                            variant="outline"
                            className="flex-none"
                          >
                            Open · {choice.space.name}
                          </Badge>
                        )}
                      </button>
                    ))}
                  </div>
                </div>

                {draft === undefined ? (
                  <Button
                    type="button"
                    variant="link"
                    size="small"
                    className="self-start"
                    onClick={() => {
                      setProblem("");
                      setDraft({ name: "", branch: "" });
                    }}
                  >
                    New worktree
                  </Button>
                ) : (
                  <div className="flex flex-col gap-2">
                    <NewWorktreeFields
                      target={baseTarget}
                      draft={draft}
                      onDraft={(next) => {
                        setProblem("");
                        setDraft(next);
                      }}
                    />
                    <p className="m-0 text-label text-fg-subtle">
                      Creates a new Space and opens its first terminal in this worktree.
                    </p>
                  </div>
                )}
              </>
            )}

            {problem && (
              <Alert variant="destructive">
                <AlertDescription>{problem}</AlertDescription>
              </Alert>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 pt-4">
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            {draft !== undefined && (
              <Button
                type="submit"
                variant="primary"
                disabled={!base || createSpace.isPending}
                loading={createSpace.isPending}
              >
                Create and open
              </Button>
            )}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** 环境拒绝时给用户看的提示；没有稳定错误码的启动失败也用调用方给的可重试说明。 */
async function failureProblem(error: unknown, fallback: string): Promise<string> {
  if (error instanceof HTTPError) {
    const body: unknown = await error.response
      .clone()
      .json()
      .catch(() => undefined);
    const code = typeof body === "object" && body && "error" in body ? body.error : undefined;
    const known = createFailure(code);
    if (known) return known;
  }
  return fallback;
}
