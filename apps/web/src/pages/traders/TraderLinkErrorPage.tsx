import { Trans } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";

// 非法地址的交易员链接（`/traders/0x1234` 等）给明确错误页，不静默回落到交易页。
export function TraderLinkErrorPage() {
  return (
    <main className="mx-auto flex w-full max-w-[640px] flex-col items-start gap-4 p-4">
      <h1 className="text-headline font-medium">
        <Trans>Trader</Trans>
      </h1>
      <p role="alert" data-testid="trader-link-error">
        <Trans>This trader link is invalid or unavailable in this environment.</Trans>
      </p>
      <Link to="/" data-testid="trader-link-back" className="underline">
        <Trans>Back</Trans>
      </Link>
    </main>
  );
}
