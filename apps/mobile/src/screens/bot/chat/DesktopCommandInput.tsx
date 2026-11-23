// 后台命令结束唤起的输入消息（SIGLA-2256，ADR-0277 §6）：不是用户本人发言，按「你的电脑」来源展示——哪条命令、跑完还是被停了；
// 给模型看的那段英文提示不显示（bot 的回报紧随其后）。SIG-248 抽出为独立卡片，统一界面按卡片插槽渲染。
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { DesktopCommandInputMetadata } from "@sigla/bot";

import { Tag } from "../../../ui";

export function DesktopCommandInput({
  input,
}: {
  readonly input: DesktopCommandInputMetadata | null;
}) {
  const { t, i18n } = useLingui();
  const code = String(input?.exitCode ?? 0);
  const headline =
    input === null
      ? t`A background command on your computer ended.`
      : input.state === "exited"
        ? i18n._(
            msg({
              message: `A background command on your computer finished with exit code ${ph({ code })}.`,
            }),
          )
        : t`A background command on your computer was stopped.`;
  return (
    // radius-exempt: 同 routine 输入气泡（稿 `MobileChatBubble` 圆角 22）
    <View className="max-w-[88%] gap-[6px] self-start rounded-[22px] bg-card px-gutter py-[12px]">
      <Tag tone="accent">{t({ message: "Your computer", context: "bot-run-source" })}</Tag>
      <Text className="text-body text-muted-foreground">{headline}</Text>
      {input !== null && (
        <Text selectable className="font-mono text-label text-muted-foreground">
          {input.summary}
        </Text>
      )}
    </View>
  );
}
