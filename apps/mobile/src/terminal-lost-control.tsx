import type { ControlHolder } from "@sigo/terminals/contract";
import { StyleSheet, View } from "react-native";

import { useThemeColors } from "./platform/theme/useThemeColors.ts";
import { Button, Callout, Card, Divider, Input } from "./ui/index.ts";

/** 接手者在手机上的称呼：桌面工作台是「这台电脑」，未命名的设备是「另一台设备」。 */
export function holderLabel(holder: ControlHolder | undefined): string {
  if (holder?.kind === "computer") return "这台电脑";
  return holder?.name || "另一台设备";
}

/**
 * 控制权被接走（IOSStateLostControl）：转为只读，说明是谁接走的；没发出去的内容留在输入框里，
 * 由用户选「继续只读」或「接回来并发送」。
 */
export function TerminalLostControl({
  holder,
  draft,
  setDraft,
  busy,
  onStayReadOnly,
  onTakeBackAndSend,
}: {
  holder: ControlHolder | undefined;
  draft: string;
  setDraft: (draft: string) => void;
  busy: boolean;
  onStayReadOnly: () => void;
  onTakeBackAndSend: () => void;
}) {
  const colors = useThemeColors();
  return (
    <>
      <View style={styles.notice}>
        <Callout tone="warning" alert title={`${holderLabel(holder)} 接管了这个终端`}>
          刚才 · 你的输入不会再送达。没发出去的内容留在输入框里。
        </Callout>
      </View>
      <Divider />
      <Card pad="sm" className="gap-2">
        <Input
          style={[
            styles.draft,
            {
              color: colors.foreground,
              backgroundColor: colors.fill2,
              borderColor: colors.inputWellEdge,
            },
          ]}
          accessibilityLabel="未发送的回复"
          placeholder="未发送的回复"
          multiline
          submitBehavior="newline"
          disableFullscreenUI
          autoCapitalize="none"
          autoCorrect={false}
          editable={!busy}
          value={draft}
          onChangeText={setDraft}
        />
        <View style={styles.actions}>
          <Button size="regular" variant="secondary" disabled={busy} onPress={onStayReadOnly}>
            继续只读
          </Button>
          <Button
            size="regular"
            loading={busy}
            disabled={busy || !draft}
            onPress={onTakeBackAndSend}
          >
            {busy ? "正在接回…" : "接回来并发送"}
          </Button>
        </View>
      </Card>
    </>
  );
}

const styles = StyleSheet.create({
  notice: { paddingHorizontal: 16, paddingVertical: 4 },
  draft: {
    borderWidth: 1,
    borderRadius: 12,
    minHeight: 44,
    maxHeight: 96,
    padding: 8,
  },
  actions: { flexDirection: "row", gap: 8, justifyContent: "flex-end" },
});
