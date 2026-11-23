// 空对话（SIGLA-1681，稿 `mobile-bot-chat` empty）：新 bot 还没有消息时，头像 80 + 名字 + 一句说明居上，
// 3 个派活起手提示贴在输入栏上方，点按即把该句当作用户消息发出去。浮在线程区上（顶栏与输入栏之间），由线程按两者实测高度定位。
// 空白处点按收键盘（没有消息列表可拖，起手提示之外的区域就是唯一的「空白」）。
import { Pressable, Text, View } from "react-native";
import { KeyboardController } from "react-native-keyboard-controller";
import { useLingui } from "@lingui/react/macro";

import type { BotAvatar as BotAvatarValue } from "@sigla/bot";

import { Chip } from "../../../ui";
import { BotAvatar } from "../BotAvatar";

export function BotThreadEmpty({
  name,
  avatar,
  insetTop,
  insetBottom,
  onSend,
}: {
  name: string;
  avatar: BotAvatarValue;
  /** 浮在上方的顶栏高度。 */
  insetTop: number;
  /** 浮在下方的输入栏（含提示条）高度。 */
  insetBottom: number;
  onSend: (text: string) => void;
}) {
  const { t } = useLingui();
  const starters = [
    t`Brief me every morning at 8`,
    t`Warn me when margin gets tight`,
    t`Watch HYPE funding for me`,
  ];
  return (
    <Pressable
      testID="bot-thread-empty"
      className="absolute inset-x-[16px]"
      style={{ top: insetTop, bottom: insetBottom }}
      onPress={() => void KeyboardController.dismiss()}
    >
      {/* 稿：头像块顶距屏顶 200 = 顶栏 108 + 92 */}
      <View className="items-center gap-[8px] pt-[92px]">
        <BotAvatar avatar={avatar} size={80} />
        <Text className="mt-[6px] text-center text-headline font-bold text-foreground">{name}</Text>
        <Text className="max-w-[300px] text-center text-body text-muted-foreground">
          {t`What should I do for you? Say it in your own words — I’ll set up the checks and the schedule.`}
        </Text>
      </View>
      <View className="mt-auto items-start gap-[8px] pb-[10px]">
        {starters.map((text, index) => (
          <Chip
            key={text}
            variant="suggestion"
            testID={`bot-starter-${String(index)}`}
            onPress={() => onSend(text)}
          >
            {text}
          </Chip>
        ))}
      </View>
    </Pressable>
  );
}
