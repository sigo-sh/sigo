import { layoutIds } from "@sigo/layout/contract";
import type { TerminalDirectory } from "@sigo/terminals/contract";
import { useQueries } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useId, useState, type FormEvent } from "react";

import { computerSpaces } from "./computer-spaces.ts";
import { layoutQuery, useLayout } from "./layout-api.ts";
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
  SpaceTile,
  StatusDot,
} from "./ui/index.ts";
import { navigate, spaceHref } from "./workbench-route.ts";
import { paneTerminals } from "./workspace-layout.tsx";

// 侧栏 Spaces 段的一个电脑分组（Main 画板）：组头是在线点、电脑名和 `+`，下面是这台电脑上各 core 的 Space 合并列表。
// 跨电脑（F6）之前只有本机这一组；目录能读到就说明这台电脑在线。

type Core = TerminalDirectory["cores"][number];
type Selection = { coreId: string; spaceId: string };

export function ComputerSpaces({
  directory,
  selected,
  selectsFirst,
}: {
  directory: TerminalDirectory;
  selected: Selection | undefined;
  /** 目录页没选过 Space 时，主区显示第一个 core 的第一个 Space，侧栏也把它标为选中。 */
  selectsFirst: boolean;
}) {
  const { environmentId, cores } = directory;
  const layouts = useQueries({
    queries: cores.map(({ coreId }) => layoutQuery(environmentId, coreId)),
  });
  const [creating, setCreating] = useState(false);
  const spaces = computerSpaces(
    cores,
    layouts.map(({ data }) => data),
  );
  const first = spaces.find(({ coreId }) => coreId === cores[0]?.coreId);
  const shown =
    (selected &&
      spaces.find(
        ({ coreId, spaceId }) => coreId === selected.coreId && spaceId === selected.spaceId,
      )) ||
    (selectsFirst ? first : undefined);
  const name = directory.name || "这台电脑";
  const loaded = layouts.every(({ data }) => data);
  return (
    <section aria-label={name} data-slot="computer-spaces" className="flex flex-col gap-px">
      {/* 组头吸顶：Space 多、段内滚动时 `+` 仍在手边。 */}
      <div className="sticky top-0 z-10 flex h-5.5 flex-none items-center gap-1.5 bg-sidebar pr-1 pl-2 text-caption font-medium text-text-3">
        <StatusDot status="done" variant="dot" title="在线" />
        <span className="min-w-0 flex-1 truncate">{name}</span>
        <button
          type="button"
          aria-label="在这台机器新建 Space"
          disabled={cores.length === 0}
          onClick={() => setCreating(true)}
          className="grid size-5 flex-none cursor-pointer place-items-center rounded-control border-0 bg-transparent text-text-3 hover:bg-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <Plus aria-hidden="true" className="size-3" />
        </button>
      </div>
      {loaded && spaces.length === 0 && (
        <p className="m-0 px-2 text-body-sm text-text-3">还没有 Space</p>
      )}
      {spaces.map((space) => (
        <button
          key={`${space.coreId}/${space.spaceId}`}
          type="button"
          aria-pressed={space === shown}
          onClick={() => navigate(environmentHref(spaceHref(space.coreId, space.spaceId)))}
          data-slot="space-row"
          className="flex h-row-dense items-center gap-2 rounded-control border-0 bg-transparent px-2 text-left text-body text-foreground hover:bg-hover aria-pressed:bg-selected"
        >
          <SpaceTile name={space.name} />
          <span className="flex min-w-0 flex-1 items-baseline gap-2">
            <span className="truncate font-medium">{space.name}</span>
            {space.core && (
              <span data-slot="space-core" className="truncate text-caption text-text-3">
                {space.core}
              </span>
            )}
          </span>
        </button>
      ))}
      {creating && cores.length > 0 && (
        <CreateSpaceDialog
          environmentId={environmentId}
          cores={cores}
          initialCore={shown?.coreId ?? cores[0]?.coreId}
          suggestedName={`Space ${spaces.length + 1}`}
          onClose={() => setCreating(false)}
        />
      )}
    </section>
  );
}

/**
 * 组头 `+`：在这台电脑上新建 Space。多个 core 时选写进哪个 core 的布局（只列 core 展示名）。
 * 布局 intent `create-space` 要带一个已有终端作第一个窗格：取这个 core 上还没放进任何窗格的运行中终端，
 * 都放过了就取第一个运行中的。新建终端（ADR-0008，G5）上线后改为同时开一个新终端。
 */
function CreateSpaceDialog({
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
