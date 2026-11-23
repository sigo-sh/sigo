import { useLingui } from "@lingui/react";

import { unconfirmedWriteText } from "@sigla/account/shell";

export function UnconfirmedWriteNotice() {
  const { i18n } = useLingui();
  return (
    <p className="text-short text-label" role="alert" data-testid="unconfirmed-write-notice">
      {unconfirmedWriteText(i18n)}
    </p>
  );
}
