// 私信静音时长选择（ADR-0252 §6，SIGLA-2140）：1 小时 / 8 小时 / 永久；已静音时给「取消静音」。
// sheet 由 Chats 列表屏持有（ADR-0233），选中即提交并关闭。
import { useLingui } from "@lingui/react/macro";

import type { DmMuteDuration } from "@sigla/social";

import { SettingsGroup, SettingsRow, SheetHeader } from "../../ui";

export function DmMuteSheet({
  muted,
  onSelect,
}: {
  readonly muted: boolean;
  readonly onSelect: (duration: DmMuteDuration | null) => void;
}) {
  const { t } = useLingui();
  return (
    <>
      <SheetHeader title={t`Mute conversation`} />
      <SettingsGroup>
        <SettingsRow testID="dm-mute-1h" label={t`For 1 hour`} onPress={() => onSelect("1h")} />
        <SettingsRow testID="dm-mute-8h" label={t`For 8 hours`} onPress={() => onSelect("8h")} />
        <SettingsRow
          testID="dm-mute-forever"
          label={t`Until I turn it back on`}
          onPress={() => onSelect("forever")}
        />
        {muted && (
          <SettingsRow testID="dm-mute-off" label={t`Unmute`} onPress={() => onSelect(null)} />
        )}
      </SettingsGroup>
    </>
  );
}
