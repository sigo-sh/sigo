import { Platform, ScrollView, StyleSheet, Text, View } from "react-native";

import { useThemeColors } from "../platform/theme/useThemeColors.ts";
import { Chip, GlassBackdrop, Icon, Menu } from "../ui/index.ts";
import type { ComputerInbox } from "./account-inbox-feed.ts";
import { isOffline, type ComputerFilter } from "./inbox-view.ts";

// Inbox 顶部：按电脑筛选。iOS（IOSInbox）是左上角玻璃胶囊「全部电脑 ⌄」下拉，下面是大标题；
// Android（AndroidInbox）是小标题加一排筛选 chip。

const ALL = "all";

function filterValue(filter: ComputerFilter) {
  return filter.kind === "all" ? ALL : `computer:${filter.id}`;
}

function filterOf(value: string): ComputerFilter {
  return value.startsWith("computer:")
    ? { kind: "computer", id: value.slice("computer:".length) }
    : { kind: "all" };
}

function computerLabel(inbox: ComputerInbox) {
  return isOffline(inbox) ? `${inbox.computer.name}（离线）` : inbox.computer.name;
}

export function InboxHeader({
  inboxes,
  filter,
  onFilter,
}: {
  inboxes: readonly ComputerInbox[];
  filter: ComputerFilter;
  onFilter: (filter: ComputerFilter) => void;
}) {
  const colors = useThemeColors();
  const current = inboxes.find(
    ({ computer }) => filter.kind === "computer" && computer.id === filter.id,
  );
  if (Platform.OS === "android")
    return (
      <View>
        <Text
          accessibilityRole="header"
          style={[styles.androidTitle, { color: colors.foreground }]}
        >
          Inbox
        </Text>
        {inboxes.length > 1 && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            accessibilityLabel="按电脑筛选"
            contentContainerStyle={styles.chips}
          >
            <Chip
              on={filter.kind === "all"}
              {...(filter.kind === "all" && { leftIcon: "checkmark" as const })}
              onPress={() => onFilter({ kind: "all" })}
              testID="inbox-filter-all"
            >
              全部电脑
            </Chip>
            {inboxes.map((inbox) => {
              const on = current === inbox;
              return (
                <Chip
                  key={inbox.computer.id}
                  on={on}
                  {...(on && { leftIcon: "checkmark" as const })}
                  onPress={() => onFilter({ kind: "computer", id: inbox.computer.id })}
                  testID={`inbox-filter-${inbox.computer.id}`}
                >
                  {computerLabel(inbox)}
                </Chip>
              );
            })}
          </ScrollView>
        )}
      </View>
    );
  return (
    <View>
      {inboxes.length > 1 && (
        <View style={styles.iosBar}>
          <Menu
            title="按电脑筛选"
            testID="inbox-filter"
            accessibilityLabel={`按电脑筛选，当前${current ? current.computer.name : "全部电脑"}`}
            value={filterValue(filter)}
            options={[
              { value: ALL, label: "全部电脑" },
              ...inboxes.map((inbox) => ({
                value: filterValue({ kind: "computer", id: inbox.computer.id }),
                label: computerLabel(inbox),
              })),
            ]}
            onSelect={(value) => onFilter(filterOf(value))}
          >
            <View style={styles.capsule}>
              <GlassBackdrop shape="capsule" />
              <Text style={[styles.capsuleText, { color: colors.foreground }]}>
                {current ? current.computer.name : "全部电脑"}
              </Text>
              <Icon accessible={false} name="chevron-down" size={12} color={colors.foreground} />
            </View>
          </Menu>
        </View>
      )}
      <Text accessibilityRole="header" style={[styles.iosTitle, { color: colors.foreground }]}>
        Inbox
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  iosBar: { height: 52, flexDirection: "row", alignItems: "center", paddingHorizontal: 16 },
  capsule: {
    height: 44,
    paddingHorizontal: 16,
    borderRadius: 999,
    overflow: "hidden",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  capsuleText: { fontSize: 15, fontWeight: "500" },
  iosTitle: {
    paddingTop: 6,
    paddingHorizontal: 20,
    paddingBottom: 4,
    fontSize: 34,
    lineHeight: 41,
    fontWeight: "700",
  },
  androidTitle: {
    height: 64,
    paddingHorizontal: 16,
    fontSize: 22,
    lineHeight: 64,
    fontWeight: "400",
  },
  chips: { gap: 8, paddingHorizontal: 16, paddingTop: 4, paddingBottom: 8 },
});
