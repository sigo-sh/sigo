// 首次使用私信的社区规则同意（App Store 1.2，SIGLA-2147）。服务端 open 回 DM_TERMS_REQUIRED 时显示；
// 同意后重试 open，进入正常会话。
// 群（SIGLA-2335 照 `mobile-group-gates` 稿 terms）：只换掉输入栏（`layout="composer"`，card 底卡片），消息照常可读。
import { useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { Button } from "../../ui";

export function DmTermsGate({
  onAccept,
  layout = "page",
  bottomInset = 0,
}: {
  readonly onAccept: () => Promise<boolean>;
  /** `page` = 私信整页；`composer` = 群页输入栏位置的卡片。 */
  readonly layout?: "page" | "composer";
  /** `composer` 时卡片下方让出的安全区。 */
  readonly bottomInset?: number;
}) {
  const { t } = useLingui();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const inline = layout === "composer";
  const content = (
    <>
      <View className="gap-2">
        <Text testID="dm-terms-gate" className="text-title font-bold text-foreground">
          {t`Before you start messaging`}
        </Text>
        <Text className="text-body text-muted-foreground">
          {t`Sigla is for trading conversations. To keep people safe, please agree to these rules.`}
        </Text>
      </View>
      <View className={inline ? "gap-1" : "gap-3"}>
        <Text className="text-body text-foreground">
          {t`• No harassment, threats, hate speech or illegal content.`}
        </Text>
        <Text className="text-body text-foreground">
          {t`• No scams, fake support, or “guaranteed profit” offers.`}
        </Text>
        <Text className="text-body text-foreground">
          {t`• Never ask for or share recovery phrases, private keys or signatures.`}
        </Text>
        <Text className="text-body text-foreground">
          {t`• Images and messages can be reported and kept as evidence for review.`}
        </Text>
      </View>
      {failed && (
        <Text testID="dm-terms-error" accessibilityRole="alert" className="text-caption text-short">
          {t`Couldn’t save your agreement. Try again.`}
        </Text>
      )}
      <Button
        testID="dm-terms-accept"
        variant="primary"
        size={inline ? "large" : undefined}
        full={inline}
        loading={pending}
        onPress={() => {
          setPending(true);
          setFailed(false);
          void onAccept().then((ok) => {
            setPending(false);
            if (!ok) setFailed(true);
          });
        }}
      >
        {t`Agree and continue`}
      </Button>
    </>
  );
  if (inline)
    return (
      <View
        accessibilityLabel={t`Community rules`}
        style={{ marginBottom: bottomInset }}
        className="mx-gutter mt-2 gap-2.5 rounded-card bg-card p-4"
      >
        {content}
      </View>
    );
  return <ScrollView contentContainerClassName="grow gap-4 px-gutter py-8">{content}</ScrollView>;
}
