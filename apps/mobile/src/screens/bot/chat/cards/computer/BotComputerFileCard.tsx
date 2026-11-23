// 云电脑文件卡（SIGLA-2210，规格 `docs/bot/computer.md` §9.1；视觉照 Sigla Design `mobile-bot-chat-computer`）：
// - `read_file`：一行「Read + 路径 + 行范围」，不展示内容；
// - `write_file` / `edit_file`：路径 + diff（来自结构化入参），头部给增删行数，展开看 diff；新建文件只出前 8 行、余下折叠。
// 失败的调用不出卡（设计稿没有失败态，正文会说明）；等宽走 mobile 既有 `font-mono`。
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Plural, Trans, useLingui } from "@lingui/react/macro";

import type { ComputerFileDiffRow, ComputerFileView } from "@sigla/execution-target";

import { useThemeColors } from "../../../../../platform/theme/useThemeColors";
import { Icon } from "../../../../../ui";
import { BotExecutionTargetLabel } from "../BotExecutionTargetLabel";

/** 一行 diff：符号列 28 px（设计稿），新增 / 删除各自带底色。 */
function DiffRow({ row }: { row: ComputerFileDiffRow }) {
  return (
    <View
      className={`flex-row pr-[14px] ${
        row.sign === "+" ? "bg-long/10" : row.sign === "-" ? "bg-short/10" : ""
      }`}
    >
      <Text
        className={`w-[28px] shrink-0 text-center font-mono text-caption leading-[16px] ${
          row.sign === "+" ? "text-long" : row.sign === "-" ? "text-short" : "text-text-3"
        }`}
      >
        {row.sign === " " ? "" : row.sign}
      </Text>
      <Text
        numberOfLines={1}
        className={`min-w-0 flex-1 font-mono text-caption leading-[16px] ${
          row.sign === " " ? "text-muted-foreground" : "text-foreground"
        }`}
      >
        {row.text === "" ? " " : row.text}
      </Text>
    </View>
  );
}

function ReadFileCard({ view }: { view: Extract<ComputerFileView, { tool: "read" }> }) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const firstLine = String(view.firstLine);
  const lastLine = String(view.lastLine);
  const range =
    view.firstLine !== null && view.lastLine !== null ? (
      <Trans>
        Lines {firstLine}–{lastLine}
      </Trans>
    ) : null;
  return (
    <View
      testID={`bot-computer-file-${view.toolCallId}`}
      className="min-h-[40px] flex-row items-center gap-2 rounded-card bg-card px-[14px]"
    >
      <Icon name="document-text-outline" size={15} color={colors.text3} />
      <Text className="shrink-0 text-body text-muted-foreground">{t`Read`}</Text>
      <Text
        numberOfLines={1}
        className="min-w-0 flex-1 font-mono text-label text-foreground"
        testID="bot-computer-file-path"
      >
        {view.path}
      </Text>
      {range !== null && (
        <Text className="shrink-0 text-label text-text-3" testID="bot-computer-file-range">
          {range}
        </Text>
      )}
    </View>
  );
}

function DiffFileCard({ view }: { view: Extract<ComputerFileView, { tool: "write" | "edit" }> }) {
  const { t } = useLingui();
  const colors = useThemeColors();
  // 用户点过以用户为准；没点过按设计稿默认展开（新建 / 编辑都直接给 diff）。
  const [toggled, setToggled] = useState<boolean | null>(null);
  const open = toggled ?? true;
  const verb =
    view.verb === "created" ? t`Created` : view.verb === "updated" ? t`Updated` : t`Edited`;
  return (
    <View
      testID={`bot-computer-file-${view.toolCallId}`}
      className="overflow-hidden rounded-card bg-card"
    >
      <View className="min-h-[44px] flex-row items-center gap-2 pl-[14px] pr-1.5">
        <Icon name="create-outline" size={15} color={colors.text3} />
        <Text className="shrink-0 text-body text-muted-foreground">{verb}</Text>
        <Text
          numberOfLines={1}
          className="min-w-0 flex-1 font-mono text-label text-foreground"
          testID="bot-computer-file-path"
        >
          {view.path}
        </Text>
        <Text className="shrink-0 text-label text-long" testID="bot-computer-file-adds">
          {`+${String(view.adds)}`}
        </Text>
        {view.dels > 0 && (
          <Text className="shrink-0 text-label text-short" testID="bot-computer-file-dels">
            {`−${String(view.dels)}`}
          </Text>
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={open ? t`Hide changes` : t`Show changes`}
          accessibilityState={{ expanded: open }}
          onPress={() => setToggled(!open)}
          hitSlop={8}
          className="size-8 shrink-0 items-center justify-center"
        >
          <View style={{ transform: [{ rotate: open ? "180deg" : "0deg" }] }}>
            <Icon name="chevron-down" size={14} color={colors.text3} />
          </View>
        </Pressable>
      </View>
      {open && (
        <View
          testID="bot-computer-file-diff"
          className="gap-0 overflow-hidden border-t border-hair bg-fill-3 py-1.5"
        >
          {view.rows.map((row, index) => (
            // diff 行没有稳定 id，按位置 + 符号 + 文本即身份（只读、不重排）。
            <DiffRow key={`${row.sign}:${String(index)}:${row.text}`} row={row} />
          ))}
          {view.more > 0 && (
            <Text
              className="pl-[28px] pr-[14px] pt-1 text-label text-text-3"
              testID="bot-computer-file-more"
            >
              <Plural value={view.more} one="# more line" other="# more lines" />
            </Text>
          )}
        </View>
      )}
    </View>
  );
}

export function BotComputerFileCard({ view }: { view: ComputerFileView }) {
  return (
    <View className="gap-1">
      <BotExecutionTargetLabel target={view.executionTarget} />
      {view.tool === "read" ? <ReadFileCard view={view} /> : <DiffFileCard view={view} />}
    </View>
  );
}
