import type { ComputerSpace, LayoutView } from "@sigo/layout/client";
import type { TerminalDirectory, TerminalReference } from "@sigo/terminals/contract";
import { useEffect } from "react";
import { BackHandler, Pressable, StyleSheet, Text, View } from "react-native";

import type {
  ComputerConnectionBanner,
  SpaceMachineIssue,
} from "../environment/connection-scope.ts";
import { useThemeColors } from "../platform/theme/useThemeColors.ts";
import type { TerminalPlace } from "../terminal-link.ts";
import {
  Callout,
  EmptyState,
  FormScrollView,
  Icon,
  SettingsGroup,
  SettingsRow,
  SkeletonList,
} from "../ui/index.ts";
import { spaceTabs, type SpaceTabView } from "./space-views.ts";
import { TerminalTile } from "./terminal-tile.tsx";

// 手机 Space 详情（SIGO-201，IOSSpaces）：按共享布局列出这个 Space 的标签和窗格，
// 点运行中的窗格导航到与桌面相同的终端地址。手机只浏览和接续，不改布局。

export function SpaceDetail({
  space,
  directory,
  layout,
  loading,
  failed,
  banner,
  machineIssue,
  active,
  onRetry,
  onBack,
  onOpenTerminal,
}: {
  space: ComputerSpace;
  directory: TerminalDirectory;
  layout: LayoutView | undefined;
  loading: boolean;
  failed: boolean;
  /** 环境级连接/目录同步横幅（环境传输中断、本机 core 失联、目录滞后）。 */
  banner?: ComputerConnectionBanner | undefined;
  /** 当前 Space 所属机器目标故障（仅影响本机器目标，不波及本机与其他目标）。 */
  machineIssue?: SpaceMachineIssue | undefined;
  /** Spaces 可见且在前台；终端页盖住它时不抢 Android 返回。 */
  active: boolean;
  onRetry: () => void;
  onBack: () => void;
  onOpenTerminal: (reference: TerminalReference, title: string, place?: TerminalPlace) => void;
}) {
  const colors = useThemeColors();
  const tabs = spaceTabs(layout, space.spaceId, directory, space.coreId);
  const branch = space.repository?.branch;
  const meta = [space.machine?.name, space.core, branch].filter(Boolean).join(" · ");
  // Android 系统返回先回 Space 列表，不直接退出 App（reviewer N4）。
  useEffect(() => {
    if (!active) return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      onBack();
      return true;
    });
    return () => back.remove();
  }, [active, onBack]);
  return (
    <FormScrollView
      className="bg-surface-grouped"
      contentContainerClassName="p-4 gap-6"
      testID="space-detail"
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Back to Spaces"
        onPress={onBack}
        style={styles.back}
      >
        <Icon name="chevron-back" size={17} color={colors.accent} />
        <Text className="text-body text-accent">Spaces</Text>
      </Pressable>
      <View className="flex-row items-center gap-3 px-1">
        <TerminalTile label={space.name} />
        <View className="min-w-0 flex-1">
          <Text accessibilityRole="header" className="text-title font-semibold text-fg">
            {space.name}
          </Text>
          {meta.length > 0 && (
            <Text className="mt-0.5 text-label text-fg-subtle" numberOfLines={1}>
              {meta}
            </Text>
          )}
        </View>
      </View>
      {loading && !layout && (
        <SkeletonList
          count={2}
          accessibilityLabel="Loading Space"
          itemClassName="h-[52px] w-full rounded-card"
          className="gap-2"
        />
      )}
      {banner && (
        <Callout
          tone={banner.tone}
          alert={banner.scope === "transport" || banner.scope === "local_core"}
          testID={`space-banner-${banner.scope}`}
        >
          {`${banner.title}. ${banner.detail}`}
        </Callout>
      )}
      {machineIssue && (
        <Callout
          tone={machineIssue.state === "identity_mismatch" ? "destructive" : "warning"}
          alert
          testID="space-machine-issue"
        >
          {`${machineIssue.title}. ${machineIssue.detail}`}
        </Callout>
      )}
      {failed &&
        !machineIssue &&
        banner?.scope !== "transport" &&
        banner?.scope !== "local_core" && (
          <Callout
            tone="neutral"
            action={{ label: "Retry", onPress: onRetry }}
            testID="space-retry"
          >
            Could not load layout, reconnecting. The latest layout will appear once restored.
          </Callout>
        )}
      {tabs.map((tab) => (
        <TabSection
          key={tab.id}
          tab={tab}
          directory={directory}
          coreId={space.coreId}
          onOpenTerminal={onOpenTerminal}
        />
      ))}
      {tabs.length === 0 && (
        <EmptyState
          icon="terminal-outline"
          title="No tabs in this Space"
          text="Tabs opened on your computer will appear here."
        />
      )}
    </FormScrollView>
  );
}

function TabSection({
  tab,
  directory,
  coreId,
  onOpenTerminal,
}: {
  tab: SpaceTabView;
  directory: TerminalDirectory;
  coreId: string;
  onOpenTerminal: (reference: TerminalReference, title: string, place?: TerminalPlace) => void;
}) {
  // 同一标签里同一终端可以在两个窗格各出现一次；用出现序号区分，不用数组下标（reviewer N5）。
  const paneOccurrences = new Map<string, number>();
  return (
    <SettingsGroup caption={tab.name}>
      {tab.panes.length === 0 ? (
        <SettingsRow
          label="No panes in this tab"
          sub="Terminals opened on your computer will appear here."
        />
      ) : (
        tab.panes.map((pane) => {
          const occurrence = paneOccurrences.get(pane.address) ?? 0;
          paneOccurrences.set(pane.address, occurrence + 1);
          return (
            <SettingsRow
              key={`${pane.address}:${occurrence}`}
              label={pane.label}
              sub={`${pane.address} · ${pane.live ? "Running" : "Not running"}`}
              leading={<TerminalTile label={pane.label} />}
              chevron={pane.live}
              accessibilityRole="button"
              accessibilityState={{ disabled: !pane.live }}
              testID={`space-pane-${pane.address}-${occurrence}`}
              {...(pane.live && {
                onPress: () =>
                  onOpenTerminal(
                    {
                      environmentId: directory.environmentId,
                      coreId,
                      address: pane.address,
                    },
                    pane.label,
                    pane.place,
                  ),
              })}
            />
          );
        })
      )}
    </SettingsGroup>
  );
}

const styles = StyleSheet.create({
  back: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 4 },
});
