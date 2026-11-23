// 模板示例对话（SIGLA-1953，同 web SIGLA-1952，ADR-0239 §9）：静态示例线程，不调模型、不连线程；卡片与真线程同一套渲染器。
// 是 sheet body：底部「Use template」交出确认值，宿主在原生关闭完成后接下一步（未登录时先走登录门）。
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { TemplateExampleMessage } from "@sigla/bot";
import { BOT_TEMPLATES, TEMPLATE_EXAMPLE_THREADS, templateExampleCards } from "@sigla/bot/shell";
import { parseChatMarkdown } from "@sigla/chat-kernel";

import { Bubble, Button, RichText, SheetHeader, SheetScrollView, Tag } from "../../ui";
import { BotAvatar } from "./BotAvatar";
import { BotThreadCard } from "./chat/cards/BotThreadCard";
import { THREAD_CARDS, threadCardKey } from "./chat/threadCards";
import { TEMPLATE_COPY, type AvailableTemplateKey } from "./templateCopy";
import { TEMPLATE_EXAMPLE_REPLY_COPY } from "./templateExampleCopy";

export function TemplateExampleSheet({
  templateKey,
  onUse,
}: {
  templateKey: AvailableTemplateKey;
  onUse: () => void;
}) {
  const { t, i18n } = useLingui();
  const copy = TEMPLATE_COPY[templateKey];
  const avatar = BOT_TEMPLATES.find((item) => item.key === templateKey)?.avatar;
  const { messages } = TEMPLATE_EXAMPLE_THREADS[templateKey];
  const textOf = (message: TemplateExampleMessage) => {
    if (message.from === "routine") return i18n._(copy.task);
    const reply = TEMPLATE_EXAMPLE_REPLY_COPY[message.id];
    return reply === undefined ? message.text : i18n._(reply);
  };
  return (
    <View testID={`bot-template-example-${templateKey}`} className="flex-1">
      <SheetHeader title={i18n._(copy.name)} />
      <SheetScrollView contentContainerClassName="gap-[16px] px-gutter pb-[16px] pt-[4px]">
        <View className="flex-row items-center gap-[12px]">
          {avatar !== undefined && <BotAvatar avatar={avatar} size={36} />}
          <View className="flex-1 gap-[4px]">
            <Tag tone="neutral">{t({ message: "Example", context: "bot-template-example" })}</Tag>
            <Text className="text-label text-muted-foreground">{i18n._(copy.summary)}</Text>
          </View>
        </View>
        {messages.map((message) => (
          <ExampleMessage key={message.id} message={message} text={textOf(message)} />
        ))}
        <Text className="text-caption text-text-3">
          {t`Sample numbers for illustration. Your bot works with your own account.`}
        </Text>
        <Button testID={`bot-template-example-use-${templateKey}`} full onPress={onUse}>
          {t`Use template`}
        </Button>
      </SheetScrollView>
    </View>
  );
}

function ExampleMessage({ message, text }: { message: TemplateExampleMessage; text: string }) {
  const { t } = useLingui();
  if (message.from === "routine")
    return (
      <View
        // radius-exempt: 与 chat 套件气泡同圆角 22（同线程里 routine 输入消息）
        className="max-w-[88%] gap-[6px] self-start rounded-[22px] bg-card px-gutter py-[12px]"
      >
        <Tag tone="accent">{t({ message: "Routine", context: "bot-run-source" })}</Tag>
        <Text className="text-body text-muted-foreground">{text}</Text>
      </View>
    );
  const cards = templateExampleCards(message, THREAD_CARDS);
  return (
    <View className="gap-[6px] self-stretch">
      <Bubble mine={false}>
        <RichText text={parseChatMarkdown(text)} tone="theirs" />
      </Bubble>
      {cards.map((card) => (
        <BotThreadCard key={threadCardKey(card)} card={card} />
      ))}
    </View>
  );
}
