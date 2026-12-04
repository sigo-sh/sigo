import { FilterHeader, type FilterHeaderOption } from "../ui/index.ts";
import type { ComputerInbox } from "./account-inbox-feed.ts";
import { isOffline, type ComputerFilter } from "./inbox-view.ts";

// Inbox 顶部：按电脑筛选。iOS（IOSInbox）是玻璃胶囊下拉加大标题，Android（AndroidInbox）是 M3
// top app bar 加一排筛选 chip；两端的差异归组件库 FilterHeader，这里只给一份筛选项。

const ALL = "all";

function filterValue(filter: ComputerFilter) {
  return filter.kind === "all" ? ALL : `computer:${filter.id}`;
}

function filterOf(value: string): ComputerFilter {
  return value.startsWith("computer:")
    ? { kind: "computer", id: value.slice("computer:".length) }
    : { kind: "all" };
}

function filterOptions(inboxes: readonly ComputerInbox[]): FilterHeaderOption[] {
  return [
    { value: ALL, label: "All computers", testID: "inbox-filter-all" },
    ...inboxes.map((inbox) => ({
      value: filterValue({ kind: "computer", id: inbox.computer.id }),
      label: isOffline(inbox) ? `${inbox.computer.name} (Offline)` : inbox.computer.name,
      triggerLabel: inbox.computer.name,
      testID: `inbox-filter-${inbox.computer.id}`,
    })),
  ];
}

export function InboxHeader({
  inboxes,
  filter,
  onFilter,
  onSettings,
}: {
  inboxes: readonly ComputerInbox[];
  filter: ComputerFilter;
  onFilter: (filter: ComputerFilter) => void;
  /** 右上角齿轮：打开设置页。 */
  onSettings: () => void;
}) {
  return (
    <FilterHeader
      title="Inbox"
      actions={[
        {
          icon: "settings-outline",
          accessibilityLabel: "Settings",
          onPress: onSettings,
          testID: "inbox-settings",
        },
      ]}
      {...(inboxes.length > 1 && {
        filter: {
          label: "Filter by computer",
          options: filterOptions(inboxes),
          value: filterValue(filter),
          onSelect: (value: string) => onFilter(filterOf(value)),
          testID: "inbox-filter",
        },
      })}
    />
  );
}
