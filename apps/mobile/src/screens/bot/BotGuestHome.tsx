// 未登录的 Bot tab（SIGLA-1953，同 web SIGLA-1952，ADR-0239 §9 懒登录）：照常给输入框、建议问题与三个模板的示例对话，
// 不发任何 bot 请求。点发送 / 启用模板时才开登录门：点下即记意图（`@sigla/bot` 的 pendingBotIntent）；关掉登录门就作废，
// 草稿留在输入框；去建 / 导入钱包页继续则保留，会话就绪后由 Bot tab 补执行（草稿自动发出）。
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { useGuestDraft, type PendingBotIntent } from "@sigla/bot";
import {
  BOT_TEMPLATES,
  clearPendingBotIntent,
  setGuestDraft,
  setPendingBotIntent,
} from "@sigla/bot/shell";

import { useAccountGate } from "../../platform/trading-write-intent/accountGate";
import { Button, Card, ChatComposer, Chip, Sheet, useSheetWith } from "../../ui";
import { BotAvatar } from "./BotAvatar";
import { AVAILABLE_TEMPLATES, TEMPLATE_COPY, type AvailableTemplateKey } from "./templateCopy";
import { TemplateExampleSheet } from "./TemplateExampleSheet";

export function BotGuestHome() {
  const { t, i18n } = useLingui();
  const { requestLogin } = useAccountGate();
  const text = useGuestDraft();
  const example = useSheetWith<AvailableTemplateKey, "use">();
  const suggestions = [
    t`How are my positions doing?`,
    t`What moved overnight?`,
    t`Warn me when margin gets tight`,
  ];

  const loginThen = (intent: PendingBotIntent) => {
    setPendingBotIntent(intent);
    void requestLogin().then((outcome) => {
      // 关掉 / 呈现失败 / 已有门在场 ⇒ 没去登录：意图作废（草稿还在框里）。completed / navigate（去建钱包页）都保留。
      if (outcome.status !== "confirmed") clearPendingBotIntent();
    });
  };
  const send = () => {
    const draft = text.trim();
    if (draft !== "") loginThen({ kind: "send", text: draft });
  };
  const preview = (key: AvailableTemplateKey) =>
    void example.present(key).then((outcome) => {
      if (outcome.status === "confirmed") loginThen({ kind: "template", templateKey: key });
    });

  return (
    <View testID="bot-guest" className="gap-[24px] px-gutter pb-10 pt-[12px]">
      <View className="items-center gap-[8px]">
        <Text className="text-center text-headline font-bold text-foreground">
          {t`What should your bots look into?`}
        </Text>
        <Text className="max-w-[320px] text-center text-body text-muted-foreground">
          {t`A teammate that watches markets, checks your risk and reports back. Ask anything — you’ll log in when you send.`}
        </Text>
      </View>

      <View className="gap-[12px]">
        <ChatComposer
          testID="bot-guest-composer"
          placement="inline"
          placeholder={t`Ask a bot…`}
          sendLabel={t({ message: "Send", context: "chat-send" })}
          stopLabel={t`Stop`}
          value={text}
          onChangeText={setGuestDraft}
          busy={false}
          ready
          onSend={send}
          onStop={() => undefined}
        />
        <View className="flex-row flex-wrap gap-[8px]">
          {suggestions.map((suggestion, index) => (
            <Chip
              key={suggestion}
              variant="suggestion"
              testID={`bot-guest-suggestion-${String(index)}`}
              onPress={() => setGuestDraft(suggestion)}
            >
              {suggestion}
            </Chip>
          ))}
        </View>
      </View>

      <View testID="bot-guest-templates" className="gap-[10px]">
        <Text className="text-label font-semibold uppercase tracking-wide text-text-3">
          {t`See what a bot can do`}
        </Text>
        {AVAILABLE_TEMPLATES.map((key) => {
          const avatar = BOT_TEMPLATES.find((item) => item.key === key)?.avatar;
          const copy = TEMPLATE_COPY[key];
          return (
            <Card key={key} testID={`bot-guest-template-${key}`} className="gap-[12px]">
              <View className="flex-row items-center gap-[12px]">
                {avatar !== undefined && <BotAvatar avatar={avatar} size={36} />}
                <Text className="flex-1 text-body font-semibold text-foreground">
                  {i18n._(copy.name)}
                </Text>
              </View>
              <Text numberOfLines={3} className="text-label text-muted-foreground">
                {i18n._(copy.summary)}
              </Text>
              <View className="flex-row gap-[8px]">
                <Button
                  testID={`bot-guest-template-${key}-example`}
                  variant="secondary"
                  className="flex-1"
                  onPress={() => preview(key)}
                >
                  {t`See example`}
                </Button>
                <Button
                  testID={`bot-guest-template-${key}-use`}
                  className="flex-1"
                  onPress={() => loginThen({ kind: "template", templateKey: key })}
                >
                  {t`Use template`}
                </Button>
              </View>
            </Card>
          );
        })}
      </View>

      <Sheet controller={example.controller} size="large" testID="bot-template-example-sheet">
        {example.subject !== null && (
          <TemplateExampleSheet
            templateKey={example.subject}
            onUse={() => example.controller.confirm("use")}
          />
        )}
      </Sheet>
    </View>
  );
}
