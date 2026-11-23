// 设名 / 改名屏的身份摘要（SIGLA-1632）：模式说明 + 当前用户名 + 服务端记录的下次可改时间。
// 只展示服务端值；不按本机时钟推断资格（资格由提交裁决）。
import { Text } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { Row } from "../../../../ui";

interface UsernameSummaryProps {
  readonly mode: "first" | "rename";
  readonly currentUsername: string | null;
  /** 已按 locale 格式化的服务端时间；null = 没有 / 解析不了。 */
  readonly nextChangeText: string | null;
}

export function UsernameSummary({ mode, currentUsername, nextChangeText }: UsernameSummaryProps) {
  const { t } = useLingui();

  return (
    <>
      <Text className="font-normal text-body leading-[20px] text-text-3">
        {mode === "first"
          ? t`Your username is your unique public handle on Sigla. You can change it once every 14 days after setting it.`
          : t`Changing your username is separate from your display name and avatar. You can change it once every 14 days.`}
      </Text>

      {mode === "rename" && (
        <Row
          testID="username-current"
          label={t`Current username`}
          value={currentUsername === null ? "—" : `@${currentUsername}`}
          mono={false}
          size="md"
        />
      )}

      {nextChangeText !== null && (
        <Text testID="username-cooldown" className="font-normal text-label text-text-3">
          {nextChangeText}
        </Text>
      )}
    </>
  );
}
