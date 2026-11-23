import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";

import { Alert, AlertDescription } from "@sigla/uikit/ui/alert";

import { useInfoTransportHealth } from "@/platform/shell/useInfoTransportHealth";

export function InfoRateLimitBanner(): JSX.Element | null {
  const health = useInfoTransportHealth();
  if (health.kind === "healthy") return null;

  return (
    <Alert variant="banner">
      <AlertDescription>
        <Trans>Hyperliquid is rate limiting data requests. Retrying automatically…</Trans>
      </AlertDescription>
    </Alert>
  );
}
