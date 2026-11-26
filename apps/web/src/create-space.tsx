import { layoutIds } from "@sigo/layout/contract";
import type { TerminalDirectory } from "@sigo/terminals/contract";
import { useId, useState, type FormEvent } from "react";

import { useLayout } from "./layout-api.ts";
import { environmentHref } from "./relay-route.ts";
import { paneTerminals } from "./tab-status.ts";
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

/**
 * 侧栏组头 `+` 和 ⌘K「新建 Space」共用（Main 画板 F2/F3）：在这台电脑上新建 Space。
 * 多个 core 时选写进哪个 core 的布局（只列 core 展示名）。布局 intent `create-space` 要带一个已有终端作第一个窗格：
 * 取这个 core 上还没放进任何窗格的运行中终端，都放过了就取第一个运行中的。新建终端（ADR-0008，G5）上线后改为同时开一个新终端。
 */
export function CreateSpaceDialog({
  environmentId,
  cores,
  initialCore,
  suggestedName,
  onClose,
}: {
  environmentId: string;
  cores: readonly Core[];
  initialCore: string | undefined;
  suggestedName: string;
  onClose: () => void;
}) {
  const nameId = useId();
  const coreFieldId = useId();
  const [coreId, setCoreId] = useState(initialCore ?? "");
  const core = cores.find((candidate) => candidate.coreId === coreId) ?? cores[0];
  const { layout, edit } = useLayout(environmentId, core?.coreId ?? "");
  const shown = new Set(
    (layout.data?.value?.spaces ?? []).flatMap(({ tabs }) =>
      tabs.flatMap(({ root }) => paneTerminals(root)),
    ),
  );
  const live = core?.terminals.filter(({ state }) => state === "live") ?? [];
  const terminal = (live.find(({ address }) => !shown.has(address)) ?? live[0])?.address;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = new FormData(event.currentTarget).get("name");
    if (!core || !terminal || !layout.data || typeof name !== "string" || !name.trim()) return;
    const id = crypto.randomUUID();
    edit.mutate(
      {
        version: layout.data.version,
        intent: { kind: "create-space", id, name: name.trim(), terminal },
      },
      {
        onSuccess: ({ obsolete }) => {
          onClose();
          if (!obsolete)
            navigate(environmentHref(spaceHref(core.coreId, layoutIds({ id }).spaceId)));
        },
      },
    );
  }

  let problem = "";
  if (!core) problem = "这台电脑上还没有 core。";
  else if (layout.isError) problem = "读不到这个 core 的布局，稍后重试。";
  else if (layout.data && !terminal)
    problem = "这个 core 上还没有运行中的终端，先在终端里启动一个程序。";
  else if (edit.isError) problem = "没有建成，请重试。";

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="default" className="flex flex-col gap-4">
        <DialogTitle className="text-title font-semibold">新建 Space</DialogTitle>
        <DialogDescription className="text-body text-muted-foreground">
          新 Space 先放一个这台电脑上正在运行的终端。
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
            <Button type="button" variant="secondary" onClick={onClose}>
              取消
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={!terminal || !layout.data || edit.isPending}
            >
              新建
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
