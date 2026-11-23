// 首次使用私信的社区规则同意（App Store 1.2，SIGLA-2147）。服务端 open 回 DM_TERMS_REQUIRED 时显示；
// 同意后重试 open，进入正常会话。规则正文只在两壳各写一份，措辞保持可执行、不引用外部链接。
// 群（SIGLA-2335 照 `web-group-gates` 稿 terms）：只换掉输入区（`layout="composer"`），消息照常可读。
import { useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import { Button } from "@sigla/uikit/ui/button";

export function DmTermsGate({
  onAccept,
  layout = "page",
}: {
  readonly onAccept: () => Promise<boolean>;
  /** `page` = 私信整页；`composer` = 群页输入区位置的卡片。 */
  readonly layout?: "page" | "composer";
}) {
  const { t } = useLingui();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const inline = layout === "composer";
  return (
    <div
      role={inline ? "region" : undefined}
      aria-label={inline ? t`Community rules` : undefined}
      data-testid="dm-terms-gate"
      className={
        inline
          ? "bg-fill-2 rounded-surface ring-input-well-edge flex flex-col gap-2.5 p-4 ring-1"
          : "mx-auto flex w-full max-w-[560px] flex-col gap-4 px-6 py-10"
      }
    >
      <div className="flex flex-col gap-2">
        <h1
          className={
            inline
              ? "text-body-lg text-foreground font-semibold"
              : "text-title text-foreground font-semibold"
          }
        >
          <Trans>Before you start messaging</Trans>
        </h1>
        <p
          className={
            inline ? "text-body text-muted-foreground" : "text-body-lg text-muted-foreground"
          }
        >
          <Trans>
            Sigla is for trading conversations. To keep people safe, please agree to these rules.
          </Trans>
        </p>
      </div>
      <ul
        className={
          inline
            ? "text-body text-foreground list-disc space-y-1 pl-5"
            : "text-body-lg text-foreground list-disc space-y-2 pl-5"
        }
      >
        <li>
          <Trans>No harassment, threats, hate speech or illegal content.</Trans>
        </li>
        <li>
          <Trans>No scams, fake support, or “guaranteed profit” offers.</Trans>
        </li>
        <li>
          <Trans>Never ask for or share recovery phrases, private keys or signatures.</Trans>
        </li>
        <li>
          <Trans>Images and messages can be reported and kept as evidence for review.</Trans>
        </li>
      </ul>
      {failed && (
        <p
          role="alert"
          data-testid="dm-terms-error"
          className={inline ? "text-label text-destructive" : "text-caption text-destructive"}
        >
          {t`Couldn’t save your agreement. Try again.`}
        </p>
      )}
      <Button
        type="button"
        variant="primary"
        size={inline ? "small" : "regular"}
        className={inline ? "self-start" : undefined}
        data-testid="dm-terms-accept"
        disabled={pending}
        onClick={() => {
          setPending(true);
          setFailed(false);
          void onAccept().then((ok) => {
            setPending(false);
            if (!ok) setFailed(true);
          });
        }}
      >
        {t`Agree and continue`}
      </Button>
    </div>
  );
}
