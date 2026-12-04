import type { InboxTarget } from "@sigo/notifications/contract";
import type { InboxRequest, TerminalReference } from "@sigo/terminals/contract";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { refusalMessages } from "../account/computer-screen.tsx";
import { EnvironmentError, openInboxItem } from "../environment-api.ts";
import { AccessRefused } from "../environment/join.ts";
import { relayConnectionFor } from "../environment/relay.ts";

// Inbox 的请求核对（SIGO-204 起）：点按推送或 blocked 条目时先向那台电脑确认请求仍有效，
// 仍有效才打开终端。核对可能比用户下一步操作慢；离开时取消，迟到的结果不能再把用户从
// 刚打开的终端切走（SIGO-202 A5）。

const messages = {
  handled: "This request has already been handled.",
  superseded: "This request was superseded by a newer request.",
  unverifiable: "Could not verify the original request. Open the terminal from Inbox to check.",
  terminal_unavailable: "The original terminal has ended or is no longer available.",
  core_unavailable: "Could not reach this core right now. Please try again.",
};

/**
 * 要核对的请求：点按推送带来的，或点开的 blocked 条目。带 `reply` 时不进终端，而是打开这项请求的
 * 快速回复页（锁屏动作过期或结果未知、Android 12 以下进 App 确认按键）。
 */
export interface InboxVerification {
  environmentId: string;
  target: InboxTarget;
  reply?: InboxRequest;
}

export function verificationFailure(error: unknown) {
  if (error instanceof AccessRefused) return refusalMessages[error.reason];
  if (error instanceof EnvironmentError && error.status === 404)
    return "This notification is no longer valid.";
  return "Could not verify this request right now. Please try again.";
}

/** 核对请求：仍有效就打开终端，否则说明原因。离开页面或主动导航时调用 `cancel`。 */
export function useVerification(
  service: URL,
  initial: InboxVerification | undefined,
  openTerminal: (reference: TerminalReference) => void,
) {
  const [verifying, setVerifying] = useState(initial);
  const [notice, setNotice] = useState<{ text: string; failed: boolean }>();
  const active = useRef<AbortController | undefined>(undefined);
  const navigate = useEffectEvent(openTerminal);
  useEffect(() => {
    if (!verifying) return;
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    openInboxItem(relayConnectionFor(service, verifying.environmentId), verifying.target, signal)
      .then(
        (result) => {
          if (signal.aborted) return;
          if (result.status === "current") navigate(result.reference);
          else setNotice({ text: messages[result.status], failed: false });
        },
        (error: unknown) => {
          if (!signal.aborted) setNotice({ text: verificationFailure(error), failed: true });
        },
      )
      .finally(() => {
        if (active.current === controller) active.current = undefined;
        // 期间又发起了新的核对时不要清掉它。
        if (!signal.aborted)
          setVerifying((current) => (current === verifying ? undefined : current));
      });
    return () => controller.abort();
  }, [service, verifying]);
  return {
    verifying: verifying !== undefined,
    notice,
    verify(next: InboxVerification) {
      setNotice(undefined);
      setVerifying(next);
    },
    /** 用户已经打开别的终端 / 快速回复：取消在途核对，迟到的结果不再导航。 */
    cancel() {
      active.current?.abort();
      active.current = undefined;
      setVerifying(undefined);
    },
  };
}
