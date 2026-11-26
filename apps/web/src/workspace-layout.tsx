import { layoutIds, type LayoutIntent, type LayoutNode } from "@sigo/layout/contract";
import type { TerminalDirectory } from "@sigo/terminals/contract";
import { useState, type FormEvent, type ReactNode, type SetStateAction } from "react";

import { useLayout } from "./layout-api.ts";
import { environmentHref } from "./relay-route.ts";
import { TerminalObserver, terminalControlScope } from "./terminal-observer.tsx";
import {
  Alert,
  AlertDescription,
  Button,
  ButtonGroup,
  Input,
  Label,
  NativeSelect,
  NativeSelectOption,
  PaneFrame,
} from "./ui/index.ts";
import { navigate, spaceHref } from "./workbench-route.ts";

type Core = TerminalDirectory["cores"][number];

export function WorkspaceLayout({
  directory,
  refreshTerminals,
  selectedSpace,
}: {
  directory: TerminalDirectory;
  refreshTerminals: () => void;
  /** 侧栏 Spaces 里选中的 Space（地址栏里的 `space`）；没选时显示第一个。 */
  selectedSpace: { coreId: string; spaceId: string } | undefined;
}) {
  const [chosenCore, setCore] = useState("");
  const selectedCore = selectedSpace?.coreId ?? chosenCore;
  const core = directory.cores.find(({ coreId }) => coreId === selectedCore) ?? directory.cores[0];
  if (!core) return null;
  return (
    <section className="workspace" aria-labelledby="workspace-heading">
      <div className="workspace-heading">
        <h1 id="workspace-heading">Workspace</h1>
        {directory.cores.length > 1 && (
          <div className="grid gap-1">
            <Label htmlFor="layout-core">Layout core</Label>
            <NativeSelect
              id="layout-core"
              value={core.coreId}
              onChange={(event) => {
                setCore(event.target.value);
                if (selectedSpace) navigate(environmentHref("/"));
              }}
            >
              {directory.cores.map(({ coreId }) => (
                <NativeSelectOption key={coreId}>{coreId}</NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
        )}
      </div>
      <CoreLayout
        key={core.coreId}
        environmentId={directory.environmentId}
        core={core}
        refreshTerminals={refreshTerminals}
        spaceId={selectedSpace?.coreId === core.coreId ? selectedSpace.spaceId : undefined}
      />
    </section>
  );
}

function CoreLayout({
  environmentId,
  core,
  refreshTerminals,
  spaceId,
}: {
  environmentId: string;
  core: Core;
  refreshTerminals: () => void;
  spaceId: string | undefined;
}) {
  const { layout, edit } = useLayout(environmentId, core.coreId);
  // Space 由侧栏经地址栏选；这里只记每个 Space 里选的标签。
  const [selection, select] = useState<{ spaceId: string; tabId?: string }>({
    spaceId: "",
  });
  const [expandedPane, expand] = useState<string>();
  // 焦点窗格只是本机视图状态（键盘在哪个窗格），不写进布局。
  const [focusedPane, focusPane] = useState<string>();
  const [selectedTerminal, chooseTerminal] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  function updateDraft(key: string, value: SetStateAction<string>) {
    setDrafts((current) => {
      const draft = typeof value === "function" ? value(current[key] ?? "") : value;
      return { ...current, [key]: draft };
    });
  }
  const spaces = layout.data?.value?.spaces ?? [];
  const space = spaces.find(({ id }) => id === spaceId) ?? spaces[0];
  const tab =
    (selection.spaceId === space?.id
      ? space.tabs.find(({ id }) => id === selection.tabId)
      : undefined) ?? space?.tabs[0];
  const live = core.terminals.filter(({ state }) => state === "live");
  const terminal =
    live.find(({ address }) => address === selectedTerminal)?.address ?? live[0]?.address;
  const disabled = !layout.data || layout.isError || edit.isPending;

  function submit(intent: LayoutIntent) {
    if (!layout.data || disabled) return;
    edit.mutate(
      { version: layout.data.version, intent },
      {
        onSuccess: ({ obsolete }) => {
          if (obsolete) return;
          if (intent.kind === "create-space") {
            navigate(environmentHref(spaceHref(core.coreId, layoutIds(intent).spaceId)));
            expand(undefined);
          }
          if (intent.kind === "create-tab") {
            select({ spaceId: intent.spaceId, tabId: layoutIds(intent).tabId });
            expand(undefined);
          }
        },
      },
    );
  }

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!terminal) return;
    const form = new FormData(
      event.currentTarget,
      event.nativeEvent instanceof SubmitEvent ? event.nativeEvent.submitter : null,
    );
    const name = form.get("name");
    if (typeof name !== "string" || !name.trim()) return;
    const id = crypto.randomUUID();
    submit(
      form.get("action") === "tab" && space
        ? { kind: "create-tab", id, name, terminal, spaceId: space.id }
        : { kind: "create-space", id, name, terminal },
    );
  }

  const expanded =
    tab && expandedPane && containsPane(tab.root, expandedPane) ? expandedPane : undefined;

  return (
    <>
      {layout.isPending && <p role="status">Loading shared layout…</p>}
      {layout.isError && (
        <Alert variant="destructive">
          <AlertDescription>Could not load the shared layout. Retrying…</AlertDescription>
        </Alert>
      )}
      {edit.isError && (
        <Alert variant="destructive">
          <AlertDescription>
            <span>Could not confirm the layout change.</span>
            <Button
              type="button"
              variant="secondary"
              size="small"
              disabled={disabled}
              onClick={() => edit.variables && submit(edit.variables.intent)}
            >
              Retry change
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {edit.data?.obsolete && (
        <p role="status">The item changed on another device. Choose a current pane or tab.</p>
      )}
      {layout.data && (
        <>
          <form className="layout-form" onSubmit={create}>
            <div className="grid gap-1">
              <Label htmlFor="terminal-for-new-panes">Terminal for new panes</Label>
              <NativeSelect
                id="terminal-for-new-panes"
                value={terminal ?? ""}
                disabled={!terminal}
                onChange={(event) => chooseTerminal(event.target.value)}
              >
                {!terminal && (
                  <NativeSelectOption value="">No running terminals</NativeSelectOption>
                )}
                {live.map(({ address, name, title }) => (
                  <NativeSelectOption key={address} value={address}>
                    {name || title || address} ({address})
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </div>
            <div className="grid w-56 gap-1">
              <Label htmlFor="layout-name">Layout name</Label>
              <Input id="layout-name" name="name" maxLength={100} required disabled={!terminal} />
            </div>
            <Button
              name="action"
              value="space"
              type="submit"
              variant="primary"
              disabled={disabled || !terminal}
            >
              New space
            </Button>
            {space && (
              <Button
                name="action"
                value="tab"
                type="submit"
                variant="secondary"
                disabled={disabled || !terminal}
              >
                New tab
              </Button>
            )}
          </form>
          {space && (
            <nav className="layout-picker" aria-label="Tabs">
              {space.tabs.map(({ id, name }, index) => (
                <Button
                  key={id}
                  type="button"
                  variant="secondary"
                  size="small"
                  aria-pressed={id === tab?.id}
                  onClick={() => {
                    select({ spaceId: space.id, tabId: id });
                    expand(undefined);
                  }}
                >
                  {name || `Tab ${index + 1}`}
                </Button>
              ))}
            </nav>
          )}
          {tab && <p>{terminalControlScope}</p>}
          {space && tab && (
            <LayoutTree
              key={tab.id}
              node={tab.root}
              expanded={expanded}
              renderPane={(node) => {
                const target = {
                  spaceId: space.id,
                  tabId: tab.id,
                  paneId: node.id,
                };
                const split = (direction: "right" | "down") => {
                  if (terminal)
                    submit({
                      ...target,
                      kind: "split-pane",
                      id: crypto.randomUUID(),
                      terminal,
                      direction,
                    });
                };
                const address = node.type === "block" ? node.content?.terminal : undefined;
                const entry = core.terminals.find((item) => item.address === address);
                const viewportKey = `sigo:viewport:${JSON.stringify([environmentId, core.coreId, tab.id, node.id, address])}`;
                const title = node.title || entry?.name || entry?.title || address || "Pane";
                const focused =
                  (focusedPane !== undefined && containsPane(tab.root, focusedPane)
                    ? focusedPane
                    : firstPane(tab.root)) === node.id;
                return (
                  <PaneFrame
                    className="layout-pane"
                    focused={focused}
                    title={title}
                    onFocusCapture={() => focusPane(node.id)}
                    onPointerDownCapture={() => focusPane(node.id)}
                    actions={
                      <ButtonGroup>
                        <Button
                          type="button"
                          variant="secondary"
                          size="small"
                          onClick={() => expand(expanded ? undefined : node.id)}
                        >
                          {expanded ? "Show all panes" : "Expand pane"}
                        </Button>
                        {node.type === "block" && (
                          <>
                            <Button
                              type="button"
                              variant="secondary"
                              size="small"
                              disabled={disabled || !terminal}
                              onClick={() => split("right")}
                            >
                              Split right
                            </Button>
                            <Button
                              type="button"
                              variant="secondary"
                              size="small"
                              disabled={disabled || !terminal}
                              onClick={() => split("down")}
                            >
                              Split down
                            </Button>
                            <Button
                              type="button"
                              variant="secondary"
                              size="small"
                              disabled={disabled}
                              onClick={() => submit({ ...target, kind: "close-pane" })}
                            >
                              Close pane
                            </Button>
                          </>
                        )}
                      </ButtonGroup>
                    }
                  >
                    {entry?.state === "live" && address ? (
                      <TerminalObserver
                        key={viewportKey}
                        viewportKey={viewportKey}
                        draft={drafts[viewportKey] ?? ""}
                        setDraft={(value) => updateDraft(viewportKey, value)}
                        reference={{
                          environmentId,
                          coreId: core.coreId,
                          address,
                        }}
                        title={node.title || entry.name || entry.title || address}
                        onConnectionEnd={refreshTerminals}
                      />
                    ) : (
                      <p role="status">
                        {address ? `Terminal unavailable (${address})` : "Pane content unavailable"}
                      </p>
                    )}
                  </PaneFrame>
                );
              }}
            />
          )}
        </>
      )}
    </>
  );
}

/** 布局树里第一个窗格（深度优先）：没点过任何窗格时，焦点落在这里。 */
function firstPane(node: LayoutNode): string {
  if (node.type === "row" || node.type === "column") {
    const [child] = node.children ?? [];
    return child ? firstPane(child) : node.id;
  }
  return node.id;
}

function containsPane(node: LayoutNode, paneId: string): boolean {
  if (node.type === "row" || node.type === "column")
    return node.children?.some((child) => containsPane(child, paneId)) ?? false;
  return node.id === paneId;
}

function LayoutTree({
  node,
  expanded,
  renderPane,
}: {
  node: LayoutNode;
  expanded: string | undefined;
  renderPane: (node: LayoutNode) => ReactNode;
}) {
  const hidden = !!expanded && !containsPane(node, expanded);
  const weight = node.size?.weight;
  const style = typeof weight === "number" && weight > 0 ? { flexGrow: weight } : undefined;
  if (node.type === "row" || node.type === "column") {
    return (
      <div className={`layout-branch layout-${node.type}`} hidden={hidden} style={style}>
        {node.children?.map((child) => (
          <LayoutTree key={child.id} node={child} expanded={expanded} renderPane={renderPane} />
        ))}
      </div>
    );
  }
  return (
    <div className="layout-leaf" hidden={hidden} style={style}>
      {renderPane(node)}
    </div>
  );
}
