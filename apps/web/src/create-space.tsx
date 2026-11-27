import { layoutIds } from "@sigo/layout/contract";
import type { TerminalDirectory } from "@sigo/terminals/contract";
import { useId, useState, type FormEvent } from "react";

import { captureFocus, keepCloseFocus, returnFocus } from "./focus-return.ts";
import { useLayout } from "./layout-api.ts";
import { requestPaneFocus } from "./pane-requests.ts";
import { environmentHref } from "./relay-route.ts";
import {
  Alert,
  AlertDescription,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
  Label,
  NativeSelect,
  NativeSelectOption,
} from "./ui/index.ts";
import { navigate, spaceHref } from "./workbench-route.ts";

type Core = TerminalDirectory["cores"][number];

/** 默认在主区这台电脑里打开新 Space。 */
function openInThisComputer(path: string) {
  navigate(environmentHref(path));
}

/**
 * 侧栏组头 `+` 和 ⌘K「新建 Space」共用（MainCards 画板 F2/F3）：在这台电脑上新建 Space。
 * 多个 core 时选写进哪个 core 的布局（只列 core 展示名）。新 Space 的第一个窗格是同时开的新终端
 * （ADR-0008 的 create-terminal，放在新 Space）：新 Space 还没有所在仓库，在环境用户的主目录开登录 shell。
 * 建好后焦点交给新 Space 的终端；取消时还给打开前的元素（组头 `+`），它已不在（从 ⌘K 打开）时调 onReturnFocus。
 */
export function CreateSpaceDialog({
  environmentId,
  cores,
  initialCore,
  suggestedName,
  onClose,
  onReturnFocus,
  open = openInThisComputer,
}: {
  environmentId: string;
  cores: readonly Core[];
  initialCore: string | undefined;
  suggestedName: string;
  onClose: () => void;
  /** 取消时打开前的元素已经不在（⌘K 面板已关），由打开方交还焦点。 */
  onReturnFocus?: (() => void) | undefined;
  /** 建好后打开新 Space；侧栏按电脑汇总时由组头给出（新 Space 可能不在主区那台电脑上）。 */
  open?: (path: string) => void;
}) {
  const nameId = useId();
  const coreFieldId = useId();
  const [coreId, setCoreId] = useState(initialCore ?? "");
  const core = cores.find((candidate) => candidate.coreId === coreId) ?? cores[0];
  const { layout, edit } = useLayout(environmentId, core?.coreId ?? "");
  // 每次打开弹窗用一个 id：重试不会开出第二个终端（环境按 id 去重）。
  const [id] = useState(() => crypto.randomUUID());
  // 打开前的焦点（弹窗挂上时 Radix 还没把焦点移进来）。
  const [opener] = useState(captureFocus);

  function cancel() {
    onClose();
    returnFocus(opener, onReturnFocus);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = new FormData(event.currentTarget).get("name");
    if (!core || !layout.data || typeof name !== "string" || !name.trim()) return;
    edit.mutate(
      {
        version: layout.data.version,
        intent: {
          kind: "create-terminal",
          id,
          placement: { kind: "space", name: name.trim() },
          run: { kind: "shell" },
          worktree: null,
        },
      },
      {
        onSuccess: ({ obsolete }) => {
          if (obsolete) {
            cancel();
            return;
          }
          onClose();
          const { spaceId, paneId } = layoutIds({ id });
          requestPaneFocus(paneId);
          open(spaceHref(core.coreId, spaceId));
        },
      },
    );
  }

  let problem = "";
  if (!core) problem = "这台电脑上还没有 core。";
  else if (layout.isError) problem = "读不到这个 core 的布局，稍后重试。";
  else if (edit.isError) problem = "没有建成，请重试。";

  return (
    <Dialog open onOpenChange={(open) => !open && cancel()}>
      <DialogContent
        size="default"
        className="flex flex-col gap-4"
        onCloseAutoFocus={keepCloseFocus}
      >
        <DialogTitle className="text-title font-semibold">新建 Space</DialogTitle>
        <DialogDescription className="text-body text-muted-foreground">
          新 Space 会在主目录开一个终端，之后可以用新建终端换到仓库的 worktree 里。
        </DialogDescription>
        <form className="flex flex-col gap-3" onSubmit={submit}>
          <div className="grid gap-1">
            <Label htmlFor={nameId}>名称</Label>
            <Input
              id={nameId}
              name="name"
              defaultValue={suggestedName}
              maxLength={100}
              required
              autoFocus
              onFocus={(event) => event.currentTarget.select()}
            />
          </div>
          {cores.length > 1 && (
            <div className="grid gap-1">
              <Label htmlFor={coreFieldId}>core</Label>
              <NativeSelect
                id={coreFieldId}
                value={core?.coreId}
                onChange={(event) => setCoreId(event.currentTarget.value)}
              >
                {cores.map((candidate, index) => (
                  <NativeSelectOption key={candidate.coreId} value={candidate.coreId}>
                    {candidate.name || `core ${index + 1}`}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </div>
          )}
          {problem && (
            <Alert variant="destructive">
              <AlertDescription>{problem}</AlertDescription>
            </Alert>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={cancel}>
              取消
            </Button>
            <Button type="submit" variant="primary" disabled={!layout.data || edit.isPending}>
              新建
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
