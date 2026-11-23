import { Trans } from "@lingui/react/macro";

export function ChaseLifecycleDescription() {
  return (
    <div className="text-body-lg flex flex-col gap-2">
      <p>
        <Trans>
          Chase runs in this browser tab. Closing or refreshing this tab, switching accounts, or
          losing trading access — including re-enabling trading for this wallet in another browser
          or device — stops chasing. Any remaining order stays in Open Orders and can still fill.
        </Trans>
      </p>
      <p>
        <Trans>Terminate stops chasing and cancels the remaining order.</Trans>
      </p>
    </div>
  );
}
