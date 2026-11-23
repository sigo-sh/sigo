import { Trans } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";

export function PublicUserLinkErrorPage() {
  return (
    <main className="mx-auto flex w-full max-w-[640px] flex-col items-start gap-4 p-4">
      <h1 className="text-headline font-medium">
        <Trans>Public Profile</Trans>
      </h1>
      <p role="alert" data-testid="public-user-link-error">
        <Trans>This profile link is invalid or unavailable in this environment.</Trans>
      </p>
      <Link to="/" data-testid="public-user-link-back" className="underline">
        <Trans>Back</Trans>
      </Link>
    </main>
  );
}
