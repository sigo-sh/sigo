import { Trans } from "@lingui/react/macro";

import { isTestnet } from "@/platform/shell/env";

interface FaucetNavLinkProps {
  readonly className?: string;
  readonly "data-testid"?: string;
}

export function FaucetNavLink({ className, "data-testid": testId }: FaucetNavLinkProps) {
  if (!isTestnet) return null;

  return (
    <a
      href="https://app.hyperliquid-testnet.xyz/drip"
      target="_blank"
      rel="noopener noreferrer"
      className={className}
      data-testid={testId}
    >
      <Trans>Faucet</Trans>
    </a>
  );
}
