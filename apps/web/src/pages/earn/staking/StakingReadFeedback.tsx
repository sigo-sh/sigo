import { Trans } from "@lingui/react/macro";

import { Button } from "@sigla/uikit/ui/button";

export interface StakingReadState {
  readonly isLoading: boolean;
  readonly isError: boolean;
  readonly onRetry: () => void;
}

interface StakingReadFeedbackProps {
  readonly state: StakingReadState;
  readonly loadingMessage: string;
  readonly errorMessage: string;
}

export function StakingReadFeedback({
  state,
  loadingMessage,
  errorMessage,
}: StakingReadFeedbackProps): React.ReactElement | null {
  if (state.isError) {
    return (
      <div role="alert" className="text-muted-foreground text-body py-4 text-center">
        {errorMessage}{" "}
        <Button type="button" variant="link" size="small" onClick={state.onRetry}>
          <Trans>Retry</Trans>
        </Button>
      </div>
    );
  }
  if (state.isLoading) {
    return (
      <div role="status" className="text-muted-foreground text-body py-4 text-center">
        {loadingMessage}
      </div>
    );
  }
  return null;
}
