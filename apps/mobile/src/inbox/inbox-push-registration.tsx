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
        setNotice(enabled ? `已为 ${targets.length} 台电脑登记加密提醒。` : "此设备未允许通知。");
    } catch {
      if (!controller.signal.aborted) setNotice("无法登记提醒，请检查设备通知设置和网络连接。");
    } finally {
      setRegistering(undefined);
    }
  }

  return (
    <Inset className="mt-6 gap-3">
      <SectionTitle>通知</SectionTitle>
      <Button
        size="regular"
        full
        loading={!!registering}
        disabled={!!registering || targets.length === 0}
        onPress={() => void register()}
      >
        登记加密提醒
      </Button>
      {notice !== "" && (
        <Callout tone="accent" testID="inbox-push-notice">
          {notice}
        </Callout>
      )}
    </Inset>
  );
}
