// 个人页 Message（ADR-0252 §10，SIGLA-2134）：availability 说能发（direct / request）才出现；denied 不说明原因、直接不出。
import { Trans } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";

import { useDmEntry, useDmSession } from "@sigla/social";
import { Button } from "@sigla/uikit/ui/button";

export function MessageUserButton({ userId }: { userId: string }) {
  const { locale } = useParams({ from: "/$locale" });
  const entry = useDmEntry(useDmSession(), userId);
  if (!entry.canMessage) return null;
  return (
    <Button asChild variant="secondary" data-testid="public-user-message">
      <Link to="/$locale/messages/$userId" params={{ locale, userId }}>
        <Trans context="chat-action">Message</Trans>
      </Link>
    </Button>
  );
}
