// webhook Routine 的地址（SIGLA-2439，ADR-0305 §3）：Routine 建好时没有地址；在这里点「生成地址」才签发，弹窗只此一次展示完整 URL，
// 关掉后只剩「已生成」+ 掩码 + 生成时间 + 最近来件时间。找回 = 重新生成（旧地址立即失效）；撤销 = 只作废不签发（SIGLA-2442）。
// 两者都先过确认框。完整 URL 只活在弹窗的组件状态里，不进 query 缓存。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Check, Copy, History, Send, Webhook } from "lucide-react";

import type { BotOwnerSession } from "@sigla/bot";
import {
  useGenerateWebhookAddress,
  useRevokeWebhookAddress,
  useSendTestWebhookDelivery,
  type RoutineWebhookView,
  type WebhookInactiveReason,
  type WebhookTestOutcome,
} from "@sigla/routines";
import { routineFailureOf, TRADINGVIEW_MESSAGE_TEMPLATE } from "@sigla/routines/shell";
import { formatChartDate } from "@sigla/shared-kernel";
import { confirm } from "@sigla/uikit/ui/alert-dialog";
import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@sigla/uikit/ui/field";
import { Input } from "@sigla/uikit/ui/input";

import { useRoutineFailureMessage } from "./routineCopy";
import { WebhookDeliveriesDialog } from "./WebhookDeliveriesDialog";

/** 新建表单里选了 webhook：地址要在建好之后到设置里生成。 */
export function WebhookCreateNote() {
  const { t } = useLingui();
  return (
    <p data-testid="routine-webhook-create-note" className="text-muted-foreground text-label">
      {t`After you add this routine, open it again to generate its webhook address. Anything sent to that address wakes the routine; the content is treated as outside data, and orders wait for your confirmation.`}
    </p>
  );
}

/** 撤销成功后的地址状态：回到「尚未生成地址」。 */
const NO_ADDRESS: RoutineWebhookView = {
  hasAddress: false,
  keyVersion: null,
  last4: null,
  createdAt: null,
  lastDeliveryAt: null,
  todayNotices: [],
};

export function WebhookAddressFields({
  session,
  botId,
  routineId,
  webhook: initial,
}: {
  readonly session: BotOwnerSession;
  readonly botId: string;
  readonly routineId: string;
  /** 视图里的掩码状态；旧版 Worker 没带 = null（按未生成处理）。 */
  readonly webhook: RoutineWebhookView | null;
}) {
  const { t, i18n } = useLingui();
  const failureMessage = useRoutineFailureMessage();
  const generate = useGenerateWebhookAddress(session, botId, routineId);
  const revoke = useRevokeWebhookAddress(session, botId, routineId);
  const [revealed, setRevealed] = useState<string | null>(null);
  // 弹层持有的是打开那一刻的 Routine 视图：刚生成 / 撤销过就以这次操作的结果为准（列表随后整组重拉，下次打开即是新值）。
  const [latest, setLatest] = useState<RoutineWebhookView | null>(null);
  const failure = routineFailureOf(generate.error) ?? routineFailureOf(revoke.error);
  const webhook = latest ?? initial;
  const hasAddress = webhook?.hasAddress === true;
  const busy = generate.isPending || revoke.isPending;

  const issue = () =>
    generate.mutate(undefined, {
      onSuccess: (address) => {
        setLatest(address.webhook);
        setRevealed(address.url);
      },
    });

  // 重新生成 = 轮换（ADR-0305 §3）：旧地址立即失效、无宽限期，确认框写明外部 alert 要逐个改
  const requestRegenerate = async () => {
    if (busy) return;
    const ok = await confirm({
      title: t`Regenerate webhook address?`,
      description: t`The current address stops working right away. Every alert already using it has to be updated with the new address, one by one.`,
      confirmText: t`Regenerate`,
      cancelText: t`Cancel`,
    });
    if (ok) issue();
  };

  // 撤销：只作废不签发，回到「尚未生成地址」
  const requestRevoke = async () => {
    if (busy) return;
    const ok = await confirm({
      title: t`Revoke webhook address?`,
      description: t`The address stops working right away and nothing outside can wake this routine until you generate a new one. Requests still sent to the old address show up in the delivery log for 30 days.`,
      confirmText: t`Revoke address`,
      cancelText: t`Cancel`,
      confirmProps: { variant: "destructive" },
    });
    if (ok) revoke.mutate(undefined, { onSuccess: () => setLatest(NO_ADDRESS) });
  };

  const formatAt = (iso: string | null | undefined) =>
    iso == null ? null : formatChartDate(Date.parse(iso), i18n.locale, { withTime: true });
  const generatedAt = formatAt(webhook?.createdAt);
  const lastDeliveryAt = formatAt(webhook?.lastDeliveryAt);

  return (
    <Field data-testid="routine-webhook">
      <FieldLabel>{t`Webhook address`}</FieldLabel>
      {hasAddress ? (
        <div className="flex items-start justify-between gap-3">
          <span className="flex min-w-0 flex-col gap-0.5">
            <span
              className="text-body flex items-center gap-1.5"
              data-testid="routine-webhook-status"
            >
              <Webhook className="size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
              {t`Address generated`}
            </span>
            <span
              className="text-muted-foreground text-label truncate font-mono"
              data-testid="routine-webhook-mask"
            >
              {/* 掩码（ADR-0305 §3）：主机名省略、版本段即 MAC key 版本，只露令牌末 4 位 */}
              {`hooks.…/v${String(webhook.keyVersion ?? 1)}/••••${webhook.last4 ?? ""}`}
            </span>
            <span className="text-muted-foreground text-label" data-testid="routine-webhook-times">
              {generatedAt !== null &&
                `${i18n._(msg({ message: `Generated ${ph({ generatedAt })}` }))} · `}
              {lastDeliveryAt === null
                ? t`No deliveries yet`
                : i18n._(msg({ message: `Last delivery ${ph({ lastDeliveryAt })}` }))}
            </span>
          </span>
          <span className="flex shrink-0 items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="small"
              data-testid="routine-webhook-revoke"
              loading={revoke.isPending}
              disabled={generate.isPending}
              onClick={() => void requestRevoke()}
            >
              {t`Revoke`}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="small"
              data-testid="routine-webhook-generate"
              loading={generate.isPending}
              disabled={revoke.isPending}
              onClick={() => void requestRegenerate()}
            >
              {t`Regenerate`}
            </Button>
          </span>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-3">
          <span className="text-muted-foreground text-body" data-testid="routine-webhook-status">
            {t`No address yet`}
          </span>
          <Button
            type="button"
            variant="secondary"
            size="small"
            data-testid="routine-webhook-generate"
            loading={generate.isPending}
            onClick={issue}
          >
            {t`Generate address`}
          </Button>
        </div>
      )}
      <FieldDescription>
        {hasAddress
          ? t`Regenerating or revoking stops the current address right away.`
          : t`The full address is shown only once. Paste it into TradingView or your script.`}
      </FieldDescription>
      {failure !== null && (
        <FieldError data-testid="routine-webhook-error">{failureMessage(failure)}</FieldError>
      )}
      <WebhookDeliveryTools session={session} botId={botId} routineId={routineId} />
      <WebhookAddressDialog url={revealed} onClose={() => setRevealed(null)} />
    </Field>
  );
}

function useInactiveReasonText() {
  const { t } = useLingui();
  return (reason: WebhookInactiveReason): string => {
    switch (reason) {
      case "paused":
        return t`The routine is paused, so the test didn’t run. Turn it on and try again.`;
      case "owner_inactive":
        return t`Your account is inactive, so the test didn’t run. Open the app to wake it up.`;
      case "allowance":
        return t`Today’s routine usage is used up, so the test didn’t run.`;
      case "credential":
        return t`The model key for this routine isn’t working, so the test didn’t run.`;
    }
  };
}

/**
 * 「发一条测试来件」+「投递记录」（SIGLA-2441，ADR-0305 §11）：测试来件走已登录会话的 API，不经公网入口；不需要先生成地址。结局写在按钮下
 *（不生效带原因），投递记录随之重拉。
 */
function WebhookDeliveryTools({
  session,
  botId,
  routineId,
}: {
  readonly session: BotOwnerSession;
  readonly botId: string;
  readonly routineId: string;
}) {
  const { t } = useLingui();
  const failureMessage = useRoutineFailureMessage();
  const inactiveText = useInactiveReasonText();
  const sendTest = useSendTestWebhookDelivery(session, botId, routineId);
  const [logOpen, setLogOpen] = useState(false);
  const failure = routineFailureOf(sendTest.error);
  const result: WebhookTestOutcome | undefined = sendTest.data;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="secondary"
          size="small"
          data-testid="routine-webhook-send-test"
          leftIcon={<Send />}
          loading={sendTest.isPending}
          onClick={() => sendTest.mutate()}
        >
          {t`Send a test delivery`}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="small"
          data-testid="routine-webhook-open-log"
          leftIcon={<History />}
          onClick={() => setLogOpen(true)}
        >
          {t`Delivery log`}
        </Button>
      </div>
      {result !== undefined && (
        <p
          data-testid="routine-webhook-test-result"
          className={
            result.kind === "inactive"
              ? "text-warning text-label"
              : "text-muted-foreground text-label"
          }
        >
          {result.kind === "inactive"
            ? inactiveText(result.reason)
            : t`Test delivery sent. The routine is running now — you’ll see it in the chat, marked as a test.`}
        </p>
      )}
      {failure !== null && (
        <FieldError data-testid="routine-webhook-test-error">{failureMessage(failure)}</FieldError>
      )}
      <WebhookDeliveriesDialog
        session={session}
        botId={botId}
        routineId={routineId}
        open={logOpen}
        onOpenChange={setLogOpen}
      />
    </div>
  );
}

/** 完整地址只此一次：关掉即丢，组件状态里也不留。 */
function WebhookAddressDialog({
  url,
  onClose,
}: {
  readonly url: string | null;
  readonly onClose: () => void;
}) {
  const { t } = useLingui();
  // 复制了哪一样：地址 / TradingView 消息模板（只含信号字段、不含令牌，ADR-0305 §3）
  const [copied, setCopied] = useState<"address" | "template" | null>(null);
  const copy = (what: "address" | "template", text: string) => {
    void navigator.clipboard?.writeText(text).then(
      () => setCopied(what),
      (error: unknown) => console.warn("[Routine webhook] Copy failed", error),
    );
  };
  return (
    <Dialog
      open={url !== null}
      onOpenChange={(open) => {
        if (open) return;
        setCopied(null);
        onClose();
      }}
    >
      <DialogContent data-testid="routine-webhook-dialog">
        <DialogHeader>
          <DialogTitle>{t`Your webhook address`}</DialogTitle>
          <DialogDescription>
            {t`Copy it now. For your safety it won’t be shown again — if you lose it, generate a new one. Anyone with this address can wake this routine.`}
          </DialogDescription>
        </DialogHeader>
        <Input
          readOnly
          data-testid="routine-webhook-url"
          value={url ?? ""}
          className="font-mono"
          onFocus={(event) => event.currentTarget.select()}
        />
        <p className="text-muted-foreground text-label">
          {t`In TradingView, paste the address as the alert’s webhook URL and the message template as its message. The template sends only signal fields (ticker, action, price), so the bot can trust them; for an indicator alert, replace the action placeholder with buy or sell.`}
        </p>
        <DialogFooter>
          <Button
            type="button"
            variant="secondary"
            data-testid="routine-webhook-copy-template"
            leftIcon={copied === "template" ? <Check /> : <Copy />}
            onClick={() => copy("template", TRADINGVIEW_MESSAGE_TEMPLATE)}
          >
            {copied === "template" ? t`Copied` : t`Copy TradingView message template`}
          </Button>
          <Button
            type="button"
            variant="primary"
            data-testid="routine-webhook-copy"
            leftIcon={copied === "address" ? <Check /> : <Copy />}
            onClick={() => url !== null && copy("address", url)}
          >
            {copied === "address" ? t`Copied` : t`Copy address`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
