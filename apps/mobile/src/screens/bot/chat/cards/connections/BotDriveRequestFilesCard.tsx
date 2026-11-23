// 「去选文件」卡（SIGLA-2401，ADR-0291 §3.3；对齐 web 同名卡）：`google_drive__request_files` 附在结果里。「Choose files」就地在系统认证
// 会话里打开 Google Picker，选完写进这个连接的文件清单，bot 下一轮就能读。卡上只有品牌名与别名；没有会话只出说明。
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { BotOwnerSession } from "@sigla/bot";
import type { DriveRequestFilesCard } from "@sigla/connectors";

import { Button, FieldError } from "../../../../../ui";
import { useDriveFilePickerMobile } from "../../../useDriveFilePickerMobile";

export function BotDriveRequestFilesCard({
  card,
  session,
}: {
  card: DriveRequestFilesCard;
  session?: BotOwnerSession | undefined;
}) {
  const { t } = useLingui();
  const picker = useDriveFilePickerMobile(session);
  return (
    <View
      testID={`bot-card-drive-request-files-${card.connectionId}`}
      className="gap-[10px] rounded-card bg-card px-[14px] py-[12px]"
    >
      <View className="gap-[2px]">
        <Text className="text-body font-bold text-foreground" numberOfLines={1}>
          {`${card.title} · ${card.alias}`}
        </Text>
        <Text className="text-label text-text-3">
          {t`Your bot asked for more files. Choose the ones it may use; it can't see the rest of your Drive.`}
        </Text>
      </View>
      {picker.phase.kind === "failed" && (
        <FieldError testID="bot-card-drive-choose-error">
          {t`Couldn’t open Google Drive. Try again.`}
        </FieldError>
      )}
      {session !== undefined && (
        <View className="flex-row">
          <Button
            testID="bot-card-drive-choose-button"
            size="small"
            loading={picker.busy}
            onPress={() => picker.pick(card.connectionId)}
          >
            {t`Choose files`}
          </Button>
        </View>
      )}
    </View>
  );
}
