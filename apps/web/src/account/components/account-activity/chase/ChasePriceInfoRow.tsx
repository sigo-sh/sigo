import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";

interface ChasePriceInfoRowProps {
  readonly price: string;
  readonly testId: string;
}

export function ChasePriceInfoRow({ price, testId }: ChasePriceInfoRowProps): JSX.Element {
  return (
    <div className="text-muted-foreground text-label flex items-center justify-between">
      <span>
        <Trans>Chase Price</Trans>
      </span>
      <output aria-live="polite" data-testid={testId}>
        {price}
      </output>
    </div>
  );
}
