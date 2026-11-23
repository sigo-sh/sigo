// 市场的自动群链接（ADR-0280 §4，SIGLA-2298）：`/groups/market/<market>`。已落地（活着 / 归档）的直接换到群页；
// 虚群（还没人加入）只显示群名与「成为第一个加入的人」，加入即落地并进群页。未登录点加入走登录门。
// 虚群面板照 `web-group-first` 稿 virtual（SIGLA-2335）：48px 币种图标 + 一句说明 + 主按钮。
import { useEffect } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useNavigate, useParams } from "@tanstack/react-router";

import { useDmSession, useMarketGroup } from "@sigla/social";
import { marketGroupAvatarOf } from "@sigla/social/shell";
import { Button } from "@sigla/uikit/ui/button";
import { toast } from "@sigla/uikit/ui/sonner";

import { SidebarGroupAvatar } from "@/layout/sidebar/SidebarGroupAvatar";
import { ConversationTemplate } from "@/layout/templates/ConversationTemplate";
import { useOpenLoginDialog } from "@/platform/auth/loginDialogStore";
import { ThreadSkeleton } from "@/platform/chat/ThreadSkeleton";

import { GroupGatePanel } from "./GroupGatePanel";

export function MarketGroupPage() {
  const { t, i18n } = useLingui();
  const { locale, market } = useParams({ from: "/$locale/groups_/market/$market" });
  const navigate = useNavigate();
  const session = useDmSession();
  const openLogin = useOpenLoginDialog();
  const entry = useMarketGroup(market);
  const group = entry.group;
  const groupId = group?.groupId ?? null;
  const virtualName = group?.name ?? "";

  // 已落地的群：换成群页（替换历史，返回不会再落回这个中转页）。外部系统 = 路由。
  useEffect(() => {
    if (groupId !== null)
      void navigate({
        to: "/$locale/groups/$groupId",
        params: { locale, groupId },
        replace: true,
      });
  }, [groupId, locale, navigate]);

  const join = () => {
    if (session === null) {
      openLogin();
      return;
    }
    void entry.join().then((result) => {
      if ("groupId" in result) {
        void navigate({
          to: "/$locale/groups/$groupId",
          params: { locale, groupId: result.groupId },
          replace: true,
        });
        return;
      }
      if (result.error === "USERNAME_REQUIRED")
        toast.error(t`Set a username before joining groups.`);
      else if (result.error === "BANNED") toast.error(t`You’re banned from this group.`);
      else toast.error(t`Couldn’t join this group. Try again.`);
    });
  };

  return (
    <ConversationTemplate
      data-testid="market-group-page"
      title={<span data-testid="group-title">{group?.name ?? t`Group`}</span>}
    >
      {entry.status === "loading" || groupId !== null ? (
        <>
          <ThreadSkeleton column="mx-auto w-full max-w-[720px]" compact={false} />
          <div className="flex-1" />
        </>
      ) : entry.status === "error" ? (
        <GroupGatePanel
          testId="group-error"
          message={t`Couldn’t open this group. Check your connection and try again.`}
        >
          <Button type="button" size="small" variant="outline" onClick={entry.reload}>
            {t`Try again`}
          </Button>
        </GroupGatePanel>
      ) : group === null || group.state === "none" ? (
        <GroupGatePanel testId="group-not-found" message={t`This market doesn’t have a group.`} />
      ) : (
        <GroupGatePanel
          testId="market-group-virtual"
          leading={<SidebarGroupAvatar view={marketGroupAvatarOf(market, virtualName)} size={48} />}
          message={i18n._(
            msg({
              message: `No one has joined the ${ph({ virtualName })} group yet. Be the first to join.`,
            }),
          )}
        >
          <Button
            type="button"
            size="small"
            variant="primary"
            data-testid="market-group-join"
            loading={entry.joining}
            onClick={join}
          >
            {session === null ? t`Log in to join` : t`Join group`}
          </Button>
        </GroupGatePanel>
      )}
    </ConversationTemplate>
  );
}
