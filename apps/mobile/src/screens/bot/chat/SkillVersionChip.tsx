// skill 版本 chip（SIGLA-2496，ADR-0307 §4.4 / §6.3 / §11）：线程里点名 chip 与确认卡「Skills in this run」共用——点开原生 sheet 看**钉住版本**的只读正文。
// 版本不可变，名字与正文按版本现取；已删 / 被裁剪的版本显示占位且不可点开。
import { Pressable, Text, useWindowDimensions, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { SkillVersionLookup } from "@sigla/skills";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import {
  Icon,
  Sheet,
  sheetBodyListMaxHeight,
  SheetHeader,
  SheetScrollView,
  useSheet,
} from "../../../ui";
import { skillVersionLabel } from "./skillVersionLabel";

export function SkillVersionChip({
  testID,
  lookup,
  fallbackLabel,
  version,
  untrusted = false,
  pinnedNote,
}: {
  readonly testID: string;
  /** 版本现取结果：undefined = 还在取 / 没有会话，"removed" = 已删。 */
  readonly lookup: SkillVersionLookup | undefined;
  /** 取到之前显示的名字（线程里 `Skill`，确认卡里是 skillId）。 */
  readonly fallbackLabel: string;
  readonly version: number;
  /** 不可信版本：chip 上挂「Unverified」，sheet 说明它来自你自己编辑之外。 */
  readonly untrusted?: boolean;
  /** sheet 副标题；缺省 = 钉住版本只读说明。 */
  readonly pinnedNote?: "message" | "run";
}) {
  const { t, i18n } = useLingui();
  const { height } = useWindowDimensions();
  const colors = useThemeColors();
  const sheet = useSheet();
  const view = lookup === undefined || lookup === "removed" ? null : lookup;
  const label = skillVersionLabel(lookup, fallbackLabel);
  const removed = lookup === "removed";
  const versionText = String(version);
  const note =
    pinnedNote === "run"
      ? untrusted
        ? i18n._(
            msg({
              message: `The version your bot used for this request (v${ph({ version: versionText })}). It came from outside your own edits, so it is unverified. Read-only.`,
            }),
          )
        : i18n._(
            msg({
              message: `The version your bot used for this request (v${ph({ version: versionText })}). Read-only.`,
            }),
          )
      : i18n._(
          msg({
            message: `The version pinned when you sent this message (v${ph({ version: versionText })}). Read-only.`,
          }),
        );
  return (
    <>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        disabled={view === null}
        onPress={() => void sheet.present()}
        className="h-[28px] flex-row items-center gap-[6px] self-start rounded-full bg-fill px-[10px]"
      >
        <Icon name="sparkles-outline" size={12} color={colors.text3} />
        <Text className="text-label text-foreground">{label}</Text>
        {!removed && <Text className="text-label text-text-3">{`v${versionText}`}</Text>}
        {untrusted && <Text className="text-label text-warning">{t`Unverified`}</Text>}
      </Pressable>
      <Sheet controller={sheet} testID={`${testID}-sheet`}>
        {view !== null && (
          <View testID={`${testID}-sheet-body`} className="gap-[12px] pb-8">
            <SheetHeader title={view.title ?? view.name} />
            <SheetScrollView style={{ maxHeight: sheetBodyListMaxHeight(height) }}>
              <View className="gap-[12px] px-gutter">
                <Text className="text-caption text-text-3">{note}</Text>
                <Text selectable className="text-body text-foreground">
                  {view.body}
                </Text>
              </View>
            </SheetScrollView>
          </View>
        )}
      </Sheet>
    </>
  );
}
