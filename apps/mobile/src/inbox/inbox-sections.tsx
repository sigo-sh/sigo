import { useState } from "react";
import { Text, View } from "react-native";

import { Inset } from "../ui/index.ts";
import { FoldedRow, GroupSection, InboxRows, type RowContext } from "./inbox-rows.tsx";
import type { AccountInboxView } from "./inbox-view.ts";

export function InboxSections({ view, context }: { view: AccountInboxView; context: RowContext }) {
  const [foldedOpen, setFoldedOpen] = useState(false);
  const [attention, active, done, idle] = view.sections;
  const later = view.snoozed.length
    ? {
        group: "attention" as const,
        rows: view.snoozed.map((entry) => ({ entry, helpers: [] })),
      }
    : undefined;

  return (
    <>
      <View>
        {[attention, active].map(
          (section) =>
            section &&
            section.rows.length > 0 && (
              <GroupSection key={section.group} section={section} context={context} />
            ),
        )}
        {(done?.rows.length ?? 0) + (idle?.rows.length ?? 0) + view.snoozed.length > 0 && (
          <FoldedRow
            done={done?.rows.length ?? 0}
            idle={idle?.rows.length ?? 0}
            snoozed={view.snoozed.length}
            open={foldedOpen}
            onToggle={() => setFoldedOpen(!foldedOpen)}
          />
        )}
        {foldedOpen && later && (
          <GroupSection
            section={later}
            label="稍后提醒"
            testID="inbox-group-snoozed"
            context={context}
          />
        )}
        {foldedOpen &&
          [done, idle].map(
            (section) =>
              section &&
              section.rows.length > 0 && (
                <GroupSection key={section.group} section={section} context={context} />
              ),
          )}
      </View>
      {view.offline.map(({ computer, rows, snoozed }) => (
        <View key={computer.id} testID={`inbox-offline-group-${computer.id}`}>
          <Inset className="pb-1 pt-3.5">
            <Text accessibilityRole="header" className="text-body font-semibold text-fg-muted">
              {`${computer.name} · 失联前的状态`}
            </Text>
          </Inset>
          <InboxRows rows={rows} context={context} />
          {snoozed.length > 0 && (
            <GroupSection
              section={{ group: "attention", rows: snoozed }}
              label="失联前的稍后提醒"
              testID={`inbox-offline-snoozed-${computer.id}`}
              context={context}
            />
          )}
          <Inset>
            <Text className="text-label text-fg-subtle">恢复连接后可打开终端并操作。</Text>
          </Inset>
        </View>
      ))}
    </>
  );
}
