// 对外写确认卡的结算端标注（ADR-0306 §7，SIGLA-2475）：所有者在 Telegram 里点按钮结算的，卡上写「已在 Telegram 批准 / 拒绝」。
// 正式视觉等设计稿 SIGLA-2476，先用卡上既有的灰字行。
import { Text } from "react-native";
import { useLingui } from "@lingui/react/macro";

export function TelegramDecidedNote({
  declined,
  testID,
}: {
  /** 拒绝的（卡结论为 declined）；其余结论都是批准过的。 */
  readonly declined: boolean;
  readonly testID: string;
}) {
  const { t } = useLingui();
  return (
    <Text testID={testID} className="text-caption text-muted-foreground">
      {declined
        ? t({ message: "Declined in Telegram", context: "approval-decided-by" })
        : t({ message: "Approved in Telegram", context: "approval-decided-by" })}
    </Text>
  );
}
