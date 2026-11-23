// 外链中转页（ADR-0252 §7，SIGLA-2146）：先看清真实域名，再从显式按钮离开 Sigla。
// 域名显示用 URL.host（punycode 原样），不做「看起来更友好」的解码，避免同形字骗过一眼。
import { Trans, useLingui } from "@lingui/react/macro";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { ArrowLeft, ExternalLink, ShieldAlert } from "lucide-react";

import { dmLinkHostOf } from "@sigla/social/shell";
import { Button } from "@sigla/uikit/ui/button";

export function ExternalLinkPage() {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const { url } = useSearch({ from: "/$locale/link" });
  const navigate = useNavigate();
  const host = dmLinkHostOf(url);
  const back = () => {
    if (window.history.length > 1) window.history.back();
    else void navigate({ to: "/$locale/bot", params: { locale } });
  };
  return (
    <div
      data-testid="external-link-page"
      className="mx-auto flex w-full max-w-[520px] flex-1 flex-col justify-center gap-4 px-6 py-10"
    >
      <div className="border-hair bg-fill-2 rounded-container flex flex-col gap-3 border p-5">
        <div className="flex items-center gap-2">
          <ShieldAlert aria-hidden="true" className="text-warning size-5 shrink-0" />
          <h1 className="text-body-lg font-semibold">
            <Trans>You’re leaving Sigla</Trans>
          </h1>
        </div>
        {host === null ? (
          <p data-testid="external-link-invalid" className="text-body text-destructive">
            {t`This link couldn’t be opened.`}
          </p>
        ) : (
          <>
            <p className="text-body text-muted-foreground">
              <Trans>This link opens</Trans>
            </p>
            <p data-testid="external-link-host" className="text-title font-semibold break-all">
              {host}
            </p>
            <p
              data-testid="external-link-url"
              className="text-caption text-muted-foreground break-all"
            >
              {url}
            </p>
            <p className="text-caption text-warning">
              <Trans>
                Never enter your recovery phrase or private key on a site you reached from a
                message.
              </Trans>
            </p>
          </>
        )}
        <div className="mt-1 flex flex-wrap gap-2">
          {host !== null && (
            <Button asChild variant="primary" size="small">
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer nofollow"
                data-testid="external-link-open"
              >
                <ExternalLink />
                {t`Open link`}
              </a>
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="small"
            data-testid="external-link-back"
            onClick={back}
          >
            <ArrowLeft />
            {t`Go back`}
          </Button>
        </div>
      </div>
    </div>
  );
}
