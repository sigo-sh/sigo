import { useEffect } from "react";
import { AccessibilityInfo, StyleSheet, View } from "react-native";

import { terminalToolInfo, terminalToolOptions, type TerminalToolKey } from "./terminal-tools.ts";
import { ChoiceSheet, GlassIconButton, Sheet, Tag, useCopy, useSheet } from "./ui/index.ts";

// 终端页「更多」菜单：读取屏幕文字、平移 / 滚动历史、复制链接和回到 Spaces 收进一个可发现入口；
// 终端地址、core 和工作目录作为菜单信息行保留，不再常驻终端主体。无障碍能力只换入口，不删除。

export interface TerminalToolsMenuProps {
  readonly address: string;
  readonly coreId: string;
  readonly href: string;
  readonly folder: string | undefined;
  readonly computer: string | undefined;
  readonly canRead: boolean;
  readonly canToggleHistory: boolean;
  readonly historyOn: boolean;
  readonly onReadScreen: () => void;
  readonly onToggleHistory: () => void;
  /** 手机页头：回首页的 Spaces 标签；iPad 侧栏一直可见，不传。 */
  readonly onSpaces?: (() => void) | undefined;
  readonly testID?: string | undefined;
}

export function TerminalToolsMenu({
  address,
  coreId,
  href,
  folder,
  computer,
  canRead,
  canToggleHistory,
  historyOn,
  onReadScreen,
  onToggleHistory,
  onSpaces,
  testID = "terminal-more",
}: TerminalToolsMenuProps) {
  const sheet = useSheet<TerminalToolKey>();
  const { copy, isCopied, error } = useCopy();
  const copied = isCopied(href);
  const copyFailed = error === href;
  const options = terminalToolOptions({
    canRead,
    canToggleHistory,
    historyOn,
    canGoSpaces: onSpaces !== undefined,
  });
  const info = terminalToolInfo({ address, coreId, folder, computer });
  const footer = copyFailed ? `${info}\nCould not copy terminal link. Please try again.` : info;

  useEffect(() => {
    if (copyFailed) AccessibilityInfo.announceForAccessibility("Could not copy terminal link");
    else if (copied) AccessibilityInfo.announceForAccessibility("Terminal link copied");
  }, [copied, copyFailed]);

  function run(key: TerminalToolKey) {
    if (key === "read") onReadScreen();
    else if (key === "history") onToggleHistory();
    else if (key === "copy") copy(href);
    else onSpaces?.();
  }

  async function open() {
    const outcome = await sheet.present();
    if (outcome.status === "confirmed") run(outcome.value);
  }

  return (
    <>
      <View style={styles.tools}>
        {copyFailed ? (
          <Tag tone="destructive">Copy failed</Tag>
        ) : (
          copied && <Tag tone="success">Copied</Tag>
        )}
        <GlassIconButton
          name="ellipsis-horizontal"
          accessibilityLabel="More"
          onPress={() => void open()}
          testID={`${testID}-button`}
        />
      </View>
      <Sheet controller={sheet} testID={`${testID}-sheet`}>
        <ChoiceSheet<TerminalToolKey>
          title="Terminal"
          options={options}
          onSelect={sheet.confirm}
          testID={testID}
          footer={footer}
        />
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  tools: { flexDirection: "row", alignItems: "center", gap: 8 },
});
