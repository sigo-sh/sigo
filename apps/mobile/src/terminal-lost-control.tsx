import type { ControlHolder } from "@sigo/terminals/contract";
import { StyleSheet, Text, View } from "react-native";

import { useThemeColors } from "./platform/theme/useThemeColors.ts";
import { Button, Card, Divider, GlassBackdrop, Icon, Input, RAD } from "./ui/index.ts";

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
      {/* 画板是浮在终端上的玻璃横幅：按键底色的图标方块 + 标题 + 说明。 */}
      <View
        accessibilityRole="alert"
        testID="terminal-lost-control"
        className="mx-3 my-1 flex-row items-start gap-3 overflow-hidden rounded-grouped px-4 py-banner-pad"
      >
        <GlassBackdrop shape={{ cornerRadius: RAD.grouped }} />
        <View className="h-9 w-9 items-center justify-center rounded-lg bg-key">
          <Icon accessible={false} name="laptop-outline" size={18} color={colors.foreground} />
        </View>
        <View className="flex-1 gap-0.5">
          <Text className="text-body font-semibold text-foreground">
            {`${holderLabel(holder)} 接管了这个终端`}
          </Text>
          <Text className="text-label text-muted-foreground">
            刚才 · 你的输入不会再送达。没发出去的内容留在输入框里。
          </Text>
        </View>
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
  draft: {
    borderWidth: 1,
    borderRadius: 12,
    minHeight: 44,
    maxHeight: 96,
    padding: 8,
  },
  actions: { flexDirection: "row", gap: 8, justifyContent: "flex-end" },
});
