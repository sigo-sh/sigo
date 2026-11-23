import { Trans, useLingui } from "@lingui/react/macro";

import { Button } from "@sigla/uikit/ui/button";
import type { UserApiErrorKind } from "@sigla/users";
import { userApiErrorKindOf } from "@sigla/users/shell";

export function PublicUserFailure({
  error,
  kind: knownKind,
  onRetry,
}: {
  readonly error?: unknown;
  /** 调用方已知失败种类（无错误对象可传）时直接给，覆盖按 `error` 归类的结果。 */
  readonly kind?: UserApiErrorKind;
  readonly onRetry: () => void;
}) {
  const { t } = useLingui();
  const errorKind = userApiErrorKindOf(error);
  const kind = knownKind ?? errorKind;
  const message =
    kind === "not-found"
      ? t`User not found.`
      : kind === "rate-limited"
        ? t`Too many requests. Try again later.`
        : kind === "network"
          ? t`Couldn’t connect. Check your connection and try again.`
          : t`Couldn’t load this user. Try again.`;
  return (
    <div
      role="alert"
      data-testid={`public-user-error-${kind}`}
      className="flex flex-col items-start gap-3"
    >
      <p>{message}</p>
      <Button onClick={onRetry}>
        <Trans>Retry</Trans>
      </Button>
    </div>
  );
}
