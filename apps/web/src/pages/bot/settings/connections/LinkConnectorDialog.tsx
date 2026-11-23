// 账号绑定（ADR-0295 §7，SIGLA-2400）：Telegram。连接前说明（Sigla 的 Telegram bot 只会给你自己发消息；所有 bot 默认 Read，ADR-0335
// 去掉勾选）→「Open Telegram」要一次性链接 → 显示二维码与链接（手机扫或在本机 Telegram 里打开，点 Start）→ 等草稿结果（Waiting for
// Telegram… 带取消）→ 新 chat 点了 Start：显示那个 Telegram 账号，所有者确认是自己的才连上（SIGLA-2380 review 第 1 条：链接 / 二维码
// 外泄时别人的 chat 挂不上来）。成功后关对话框、跳到该连接的详情。web 与桌面同一份（桌面里点链接经 main 交给系统浏览器 / Telegram）。
// Telegram 在点「Open Telegram」之前写明绑定后能在 Telegram 里直接和 bot 对话，并列 ADR-0306 §11 三条披露（SIGLA-2475）。
// 设计稿之后照稿还原，这里先复用对话框渲染器。
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useNavigate, useParams } from "@tanstack/react-router";
import { QRCodeSVG } from "qrcode.react";

import type { BotOwnerSession, BotView } from "@sigla/bot";
import {
  useLinkConnection,
  type ConnectorCatalogEntryView,
  type LinkPhase,
} from "@sigla/connectors";
import { TELEGRAM_CONNECTOR_ID } from "@sigla/connectors/shell";
import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";
import { toast } from "@sigla/uikit/ui/sonner";
import { Spinner } from "@sigla/uikit/ui/spinner";

import { shellAdapter } from "@/platform/shell-adapter/shellAdapter";

const QR_SIZE = 168;

export function LinkConnectorDialog({
  session,
  connector,
  bots,
  relink = false,
  onClose,
}: {
  readonly session: BotOwnerSession;
  readonly connector: ConnectorCatalogEntryView;
  readonly bots: readonly BotView[];
  /** 重新绑定已有连接（详情页的需处理横幅）：同一个 chat 写回原连接、授予不变，不显示 bot 勾选。 */
  readonly relink?: boolean;
  readonly onClose: () => void;
}) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const navigate = useNavigate();
  const { title } = connector;
  const client = shellAdapter().connectAuth.client;
  const flow = useLinkConnection(session, client, {
    onConnected: ({ connectionId, reconnected }) => {
      toast.success(
        reconnected
          ? i18n._(msg({ message: `${title} reconnected` }))
          : i18n._(msg({ message: `${title} connected` })),
      );
      onClose();
      void navigate({
        to: "/$locale/bot/connections/$connectionId",
        params: { locale, connectionId },
      });
    },
  });
  const { phase } = flow;
  const close = () => {
    if (phase.kind === "starting" || phase.kind === "waiting" || phase.kind === "confirm") {
      flow.cancel();
    }
    onClose();
  };
  const picked = bots.map((bot) => bot.botId);

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent size="default" data-testid="bot-link-dialog">
        <DialogHeader>
          <DialogTitle>{i18n._(msg({ message: `Connect ${title}` }))}</DialogTitle>
          <DialogDescription>
            {i18n._(
              msg({
                message: `Sigla’s ${title} bot will only ever message you. Bots need Write on this connection before they can send you anything.`,
              }),
            )}
          </DialogDescription>
        </DialogHeader>
        {connector.connectorId === TELEGRAM_CONNECTOR_ID &&
          (phase.kind === "idle" || phase.kind === "failed") && <TelegramChatNotice />}
        {phase.kind === "waiting" ? (
          <WaitingBody phase={phase} title={title} />
        ) : phase.kind === "confirm" ? (
          <ConfirmBody phase={phase} title={title} />
        ) : phase.kind === "starting" ? (
          <div className="text-body text-muted-foreground flex items-center gap-2">
            <Spinner className="size-4" />
            {t`Preparing the link…`}
          </div>
        ) : relink ? (
          <div className="flex flex-col gap-2">
            <span className="text-body text-muted-foreground">
              {i18n._(
                msg({
                  message: `Open the link in the same ${title} account you connected before. The name and bot access stay the same.`,
                }),
              )}
            </span>
            {phase.kind === "failed" && (
              <p className="text-destructive text-label" role="alert" data-testid="bot-link-error">
                <LinkFailureText phase={phase} />
              </p>
            )}
          </div>
        ) : (
          phase.kind === "failed" && (
            <p className="text-destructive text-label" role="alert" data-testid="bot-link-error">
              <LinkFailureText phase={phase} />
            </p>
          )
        )}
        <DialogFooter>
          <Button variant="secondary" onClick={close}>
            {t`Cancel`}
          </Button>
          {(phase.kind === "idle" || phase.kind === "failed") && (
            <Button
              data-testid="bot-link-continue"
              onClick={() => flow.link(connector.connectorId, picked)}
            >
              {i18n._(msg({ message: `Open ${title}` }))}
            </Button>
          )}
          {phase.kind === "confirm" && (
            <Button
              data-testid="bot-link-confirm"
              loading={phase.submitting}
              onClick={flow.confirm}
            >
              {t`Connect`}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function WaitingBody({
  phase,
  title,
}: {
  readonly phase: Extract<LinkPhase, { kind: "waiting" }>;
  readonly title: string;
}) {
  const { t, i18n } = useLingui();
  return (
    <div className="flex flex-col items-center gap-3" data-testid="bot-link-waiting">
      <div className="rounded-control bg-white p-2">
        <QRCodeSVG value={phase.linkUrl} size={QR_SIZE} level="M" data-testid="bot-link-qr" />
      </div>
      <span className="text-body text-muted-foreground text-center">
        {i18n._(
          msg({
            message: `Scan with your phone, or open the link in ${title}, then tap Start.`,
          }),
        )}
      </span>
      <a
        href={phase.linkUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="text-body text-foreground break-all underline"
        data-testid="bot-link-url"
      >
        {phase.linkUrl}
      </a>
      <span className="text-label text-muted-foreground flex items-center gap-2">
        <Spinner className="size-3.5" />
        {i18n._(msg({ message: `Waiting for ${title}…` }))}
      </span>
      <span className="text-label text-muted-foreground">{t`The link works once, for 10 minutes.`}</span>
    </div>
  );
}

/** 有人点了 Start：认出是自己的账号才点 Connect，不是就 Cancel（草稿删除，什么都不落）。 */
function ConfirmBody({
  phase,
  title,
}: {
  readonly phase: Extract<LinkPhase, { kind: "confirm" }>;
  readonly title: string;
}) {
  const { t, i18n } = useLingui();
  return (
    <div className="flex flex-col gap-3" data-testid="bot-link-confirm-body">
      <div className="flex flex-col gap-0.5">
        <span className="text-label text-muted-foreground">
          {i18n._(msg({ message: `${title} account` }))}
        </span>
        <span className="text-body font-medium" data-testid="bot-link-account">
          {phase.externalAccount}
        </span>
      </div>
      <span className="text-body text-muted-foreground">
        {t`Only connect if this is your account. If you don’t recognize it, cancel — someone else opened your link.`}
      </span>
    </div>
  );
}

/** 绑定前的对话说明与 ADR-0306 §11 三条披露（SIGLA-2475）：Telegram 存对话且非端到端加密、解绑删不掉 Telegram 历史、建议开两步验证。 */
function TelegramChatNotice() {
  const { t } = useLingui();
  return (
    <div className="flex flex-col gap-2" data-testid="bot-link-telegram-notice">
      <span className="text-body">
        {t`Once connected, you can chat with your bots right in Telegram. Each bot gets its own topic.`}
      </span>
      <ul className="text-label text-muted-foreground flex list-disc flex-col gap-1 pl-4">
        <li>{t`Telegram keeps your chats on its servers. Chats with bots aren’t end-to-end encrypted.`}</li>
        <li>{t`If you disconnect, Sigla can’t delete the chat history in Telegram.`}</li>
        <li>
          {t`Anyone who gets into your Telegram account can talk to your bots. Turn on two-step verification in Telegram.`}
        </li>
      </ul>
    </div>
  );
}

function LinkFailureText({ phase }: { readonly phase: Extract<LinkPhase, { kind: "failed" }> }) {
  const { t } = useLingui();
  switch (phase.reason) {
    case "expired":
      return t`The link expired. Please try again.`;
    case "account_taken":
      return t`This Telegram account is already connected to another Sigla account. Disconnect it there first, then try again.`;
    case "limit":
    case "connection_limit":
      return t`You’ve reached the limit for this service. Disconnect an account to add another.`;
    default:
      return t`Couldn’t connect. Please try again.`;
  }
}
