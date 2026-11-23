// 个人页 Message（ADR-0252 §10 / §19，SIGLA-2135）：availability 说能发（direct）才出现；denied 不说明原因、
// 直接不出（屏蔽与「对方不收私信」看起来一样）。
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { useDmEntry, useDmSession } from "@sigla/social";

import { Button } from "../../ui";

export function MessageUserButton({ userId }: { readonly userId: string }) {
  const { t } = useLingui();
  const router = useRouter();
  const entry = useDmEntry(useDmSession(), userId);
  if (!entry.canMessage) return null;
  return (
    <Button
      testID="public-user-message"
      variant="secondary"
      size="small"
      onPress={() => router.push({ pathname: "/messages/[userId]", params: { userId } })}
    >
      {t({ message: "Message", context: "chat-action" })}
    </Button>
  );
}
