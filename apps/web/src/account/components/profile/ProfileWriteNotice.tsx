import { Trans } from "@lingui/react/macro";

import { Alert, AlertDescription } from "@sigla/uikit/ui/alert";
import { Button } from "@sigla/uikit/ui/button";

export function ProfileWriteNotice({
  uncertain,
  pending,
  error,
  onCheck,
  onRetry,
}: {
  readonly uncertain: boolean;
  readonly pending: boolean;
  readonly error: string | null;
  readonly onCheck: () => Promise<void>;
  readonly onRetry: () => Promise<void>;
}) {
  return (
    <>
      {error && (
        <Alert variant="destructive" data-testid="profile-write-error">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {uncertain && (
        <Alert data-testid="profile-write-unconfirmed">
          <AlertDescription className="flex flex-col gap-3">
            <Trans>Couldn’t confirm this change. Check the saved profile before retrying.</Trans>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="secondary"
                data-testid="profile-write-check"
                loading={pending}
                onClick={() => {
                  void onCheck();
                }}
              >
                <Trans>Check Saved Profile</Trans>
              </Button>
              <Button
                type="button"
                variant="outline"
                data-testid="profile-write-retry"
                disabled={pending}
                onClick={() => {
                  void onRetry();
                }}
              >
                <Trans>Retry Same Change</Trans>
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      )}
    </>
  );
}
