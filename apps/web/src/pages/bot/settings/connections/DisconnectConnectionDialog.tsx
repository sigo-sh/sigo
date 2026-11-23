// 断开确认（ADR-0295 §8，SIGLA-2393）：页内确认框，写明会删除保存的凭据、请求对方撤销、哪几个 bot 会失去访问（列名字）、这个连接
// 上挂着的确认卡会在批准时失败。不要求输入确认文字。撤销失败不提示所有者（只记审计）。成功后回到连接页。
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useNavigate, useParams } from "@tanstack/react-router";

import type { BotOwnerSession, BotView } from "@sigla/bot";
import { useDisconnectConnection, type ConnectionView } from "@sigla/connectors";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@sigla/uikit/ui/alert-dialog";
import { toast } from "@sigla/uikit/ui/sonner";

export function DisconnectConnectionDialog({
  session,
  connection,
  bots,
  open,
  onOpenChange,
}: {
  readonly session: BotOwnerSession;
  readonly connection: ConnectionView;
  readonly bots: readonly BotView[];
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const navigate = useNavigate();
  const disconnect = useDisconnectConnection(session);
  const granted = new Set(
    connection.grants.flatMap((grant) => (grant.level === "off" ? [] : [grant.botId])),
  );
  const affected = bots.filter((bot) => granted.has(bot.botId));
  const label = `${connection.title} · ${connection.alias}`;
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent
        size="sm"
        draggable={false}
        data-testid="bot-connection-disconnect-dialog"
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{i18n._(msg({ message: `Disconnect ${label}?` }))}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="flex flex-col gap-2">
              <span>
                {t`Sigla deletes the saved sign-in and asks the service to revoke Sigla’s access. Pending confirmations that use this account will fail when approved.`}
              </span>
              <span data-testid="bot-connection-disconnect-content-note">
                {t`What this account brought into your chats is removed from them. Replies your bots already wrote stay.`}
              </span>
              {affected.length === 0 ? (
                <span>{t`No bots use this account.`}</span>
              ) : (
                <span className="flex flex-col gap-1">
                  <span>{t`These bots lose access:`}</span>
                  <ul className="list-disc pl-5" data-testid="bot-connection-disconnect-bots">
                    {affected.map((bot) => (
                      <li key={bot.botId}>{bot.name}</li>
                    ))}
                  </ul>
                </span>
              )}
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel size="small" disabled={disconnect.isPending}>
            {t`Cancel`}
          </AlertDialogCancel>
          <AlertDialogAction
            size="small"
            variant="destructive"
            disabled={disconnect.isPending}
            data-testid="bot-connection-disconnect-confirm"
            onClick={(event) => {
              event.preventDefault();
              // mutateAsync：成功后连接被移出列表、本对话框随详情卸载，逐次 mutate 回调就不再触发——后续动作挂在 Promise 上。
              void disconnect.mutateAsync(connection.connectionId).then(
                () => {
                  onOpenChange(false);
                  toast.success(i18n._(msg({ message: `Disconnected ${label}` })));
                  void navigate({ to: "/$locale/bot/connections", params: { locale } });
                },
                () => toast.error(t`Couldn’t disconnect. Please try again.`),
              );
            }}
          >
            {t`Disconnect`}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
