import { useEffect, useState } from "react";

import { registerPushAll } from "../push-notifications.ts";
import { Button, Callout, Inset, SectionTitle } from "../ui/index.ts";
import type { ComputerInbox } from "./account-inbox-feed.ts";

/** 为在线的电脑登记加密提醒（每台电脑各自保存这台手机的推送登记）。 */
export function InboxPushRegistration({
  service,
  inboxes,
}: {
  service: URL;
  inboxes: readonly ComputerInbox[];
}) {
  const [registering, setRegistering] = useState<AbortController>();
  const [notice, setNotice] = useState("");
  const targets = inboxes.filter(({ connected }) => connected).map(({ computer }) => computer.id);
  useEffect(() => () => registering?.abort(), [registering]);

  async function register() {
    if (registering) return;
    const controller = new AbortController();
    setRegistering(controller);
    setNotice("");
    try {
      const enabled = await registerPushAll(service, targets, controller.signal);
      if (!controller.signal.aborted)
        setNotice(
          enabled
            ? targets.length === 1
              ? "Encrypted notifications enabled for 1 computer."
              : `Encrypted notifications enabled for ${targets.length} computers.`
            : "Notifications are not enabled on this device.",
        );
    } catch {
      if (!controller.signal.aborted)
        setNotice(
          "Could not register notifications. Check device notification settings and your network.",
        );
    } finally {
      setRegistering(undefined);
    }
  }

  return (
    <Inset className="mt-6 gap-3">
      <SectionTitle>Notifications</SectionTitle>
      <Button
        size="regular"
        full
        loading={!!registering}
        disabled={!!registering || targets.length === 0}
        onPress={() => void register()}
      >
        Enable encrypted notifications
      </Button>
      {notice !== "" && (
        <Callout tone="accent" testID="inbox-push-notice">
          {notice}
        </Callout>
      )}
    </Inset>
  );
}
