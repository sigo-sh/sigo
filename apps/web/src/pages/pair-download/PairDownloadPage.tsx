/**
 * PairDownloadPage —— `/$locale/pair`：Sigla App 下载页（ADR-0207 §3）。
 *
 * 两个入口落到这里：登录弹窗的「Get the Sigla App」，以及没装 App 的手机扫到登录二维码（`/pair/<pairingId>`，
 * 装了 App 的由 universal / app link 直接拉起，不会到网页）。Web / 桌面只能用 Sigla App 扫码登录，App 会替用户建钱包。
 */
import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";
import { Download, ScanLine } from "lucide-react";

import { Button } from "@sigla/uikit/ui/button";

const APP_STORE_URL = "https://apps.apple.com/app/id6785927648";
const GOOGLE_PLAY_URL = "https://play.google.com/store/apps/details?id=pro.sigla.mobile";

export function PairDownloadPage(): JSX.Element {
  return (
    <main
      data-testid="pair-download-page"
      className="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center gap-6 px-4 py-16 text-center"
    >
      <span className="bg-fill-2 text-foreground rounded-surface flex size-14 items-center justify-center">
        <Download className="size-6" aria-hidden="true" />
      </span>
      <div className="flex flex-col gap-2">
        <h1 className="text-headline font-semibold">
          <Trans>Get the Sigla App</Trans>
        </h1>
        <p className="text-muted-foreground text-body-lg">
          <Trans>
            Sigla on your computer logs in with the Sigla App. The app creates your wallet and
            approves withdrawals and transfers — your recovery phrase never leaves your phone.
          </Trans>
        </p>
      </div>
      <div className="flex w-full flex-col gap-2 sm:flex-row sm:justify-center">
        <Button asChild size="large">
          <a href={APP_STORE_URL} target="_blank" rel="noopener noreferrer">
            <Trans>Download on the App Store</Trans>
          </a>
        </Button>
        <Button asChild size="large" variant="outline">
          <a href={GOOGLE_PLAY_URL} target="_blank" rel="noopener noreferrer">
            <Trans>Get it on Google Play</Trans>
          </a>
        </Button>
      </div>
      <p className="text-muted-foreground text-label flex items-center gap-2">
        <ScanLine className="size-3.5 shrink-0" aria-hidden="true" />
        <Trans>
          Already have the app? Open it, tap the scan icon on Account, and scan the code on your
          computer.
        </Trans>
      </p>
    </main>
  );
}
