/**
 * Turnstile widget（SIG-262）：显式渲染，token 过期 / 出错时通知父组件清空。
 * 重发验证码时由父组件换 `key` 重挂一个，拿新 token（Turnstile token 单次有效）。
 */
import { useEffect, useRef, useState } from "react";

import { Alert, AlertDescription } from "@sigla/uikit/ui/alert";

import { loadTurnstile } from "./turnstile";

export function TurnstileWidget({
  siteKey,
  onToken,
  onError,
}: {
  readonly siteKey: string;
  readonly onToken: (token: string | null) => void;
  readonly onError: () => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const onTokenRef = useRef(onToken);
  const onErrorRef = useRef(onError);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    onTokenRef.current = onToken;
    onErrorRef.current = onError;
  });

  useEffect(() => {
    let cancelled = false;
    let widgetId: string | null = null;
    loadTurnstile()
      .then((api) => {
        if (cancelled || container.current === null) return;
        widgetId = api.render(container.current, {
          sitekey: siteKey,
          theme: "dark",
          size: "flexible",
          callback: (token) => onTokenRef.current(token),
          "expired-callback": () => onTokenRef.current(null),
          "error-callback": () => onErrorRef.current(),
        });
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      if (widgetId !== null) window.turnstile?.remove(widgetId);
    };
  }, [siteKey]);

  if (failed)
    return (
      <Alert variant="destructive" className="px-3 py-2.5">
        <AlertDescription className="text-caption">
          The verification check could not load. Reload the page and try again.
        </AlertDescription>
      </Alert>
    );
  return <div ref={container} className="min-h-[65px]" />;
}
