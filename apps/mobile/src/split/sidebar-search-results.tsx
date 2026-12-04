import type { TerminalReference } from "@sigo/terminals/contract";

import type { TerminalPlace } from "../terminal-link.ts";
import { EmptyState, FormScrollView, SettingsGroup, SettingsRow } from "../ui/index.ts";
import type { SidebarSearchResult } from "./sidebar-search.ts";

// 侧栏搜索有输入时盖在 Inbox / Spaces 上的结果：终端一组、电脑一组；点终端在右栏打开，点电脑在 Spaces 里打开。

export function SidebarSearchResults({
  result,
  onOpenTerminal,
  onOpenComputer,
}: {
  result: SidebarSearchResult;
  onOpenTerminal: (reference: TerminalReference, title: string, place?: TerminalPlace) => void;
  onOpenComputer: (computer: { id: string; name: string }) => void;
}) {
  const { terminals, computers } = result;
  return (
    <FormScrollView
      className="bg-surface-grouped"
      contentContainerClassName="p-4 gap-6"
      testID="sidebar-search-results"
    >
      {terminals.length === 0 && computers.length === 0 && (
        <EmptyState
          icon="search"
          title="No results"
          text="Try a different terminal title, directory, or computer name."
        />
      )}
      {terminals.length > 0 && (
        <SettingsGroup caption="Terminals">
          {terminals.map(({ reference, title, folder, computerName, offline }) => (
            <SettingsRow
              key={`${reference.environmentId}:${reference.coreId}:${reference.address}`}
              label={title}
              sub={offline ? `${computerName} · Offline` : computerName}
              chevron={!offline}
              accessibilityRole="button"
              accessibilityState={{ disabled: offline }}
              testID={`sidebar-search-terminal-${reference.environmentId}-${reference.address}`}
              {...(!offline && {
                onPress: () =>
                  onOpenTerminal(reference, title, {
                    ...(folder ? { folder } : {}),
                    computer: computerName,
                  }),
              })}
            />
          ))}
        </SettingsGroup>
      )}
      {computers.length > 0 && (
        <SettingsGroup caption="Computers">
          {computers.map(({ id, name, offline }) => (
            <SettingsRow
              key={id}
              label={name}
              sub={offline ? "Offline" : "Online"}
              chevron={!offline}
              accessibilityRole="button"
              accessibilityState={{ disabled: offline }}
              testID={`sidebar-search-computer-${id}`}
              {...(!offline && { onPress: () => onOpenComputer({ id, name }) })}
            />
          ))}
        </SettingsGroup>
      )}
    </FormScrollView>
  );
}
