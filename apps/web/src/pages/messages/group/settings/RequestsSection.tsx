// 群设置 · Join requests（moderator+，私密群；照 `web-group-settings-requests` 稿）：申请人资料 + 用了谁的链接，
// 批准 / 拒绝；没开审批是空态（admin+ 给 Open Profile）。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type {
  GroupJoinRequestView,
  GroupSettingsAbilities,
  GroupView,
  useGroupInviteAdmin,
} from "@sigla/social";
import { dayLabel } from "@sigla/social/shell";
import { Button } from "@sigla/uikit/ui/button";
import { toast } from "@sigla/uikit/ui/sonner";

import { useDmPeer } from "@/platform/social/useDmPeer";

import { PeerAvatar } from "./PeerAvatar";

type InviteAdmin = ReturnType<typeof useGroupInviteAdmin>;

export function RequestsSection({
  group,
  ability,
  invites,
  onOpenProfile,
}: {
  readonly group: GroupView;
  readonly ability: GroupSettingsAbilities;
  readonly invites: InviteAdmin;
  readonly onOpenProfile: () => void;
}) {
  const { t } = useLingui();
  if (group.approvalRequired !== true)
    return (
      <div
        className="bg-fill-3 rounded-container flex flex-col items-center gap-2.5 px-6 py-12 text-center"
        data-testid="group-settings-requests-off"
      >
        <span className="text-body font-medium">{t`Join approval is off`}</span>
        <span className="text-label text-muted-foreground max-w-[360px]">
          {t`People with an invite link join right away. Turn on approval in Profile to review them first.`}
        </span>
        {ability.canEdit && (
          <Button type="button" size="small" variant="outline" onClick={onOpenProfile}>
            {t`Open Profile`}
          </Button>
        )}
      </div>
    );
  return (
    <div className="flex flex-col gap-3" data-testid="group-settings-requests">
      <span className="text-body text-muted-foreground">
        {t`People who used an invite link wait here until a moderator approves them. Rejected people aren’t told why.`}
      </span>
      {invites.requests.length === 0 ? (
        <span className="text-label text-muted-foreground">{t`No pending requests.`}</span>
      ) : (
        <ul
          className="border-hair rounded-container divide-hair flex flex-col divide-y border"
          data-testid="group-join-requests"
        >
          {invites.requests.map((request) => (
            <RequestRow key={request.requestId} request={request} invites={invites} />
          ))}
        </ul>
      )}
    </div>
  );
}

function RequestRow({
  request,
  invites,
}: {
  readonly request: GroupJoinRequestView;
  readonly invites: InviteAdmin;
}) {
  const { t, i18n } = useLingui();
  const peer = useDmPeer(request.userId);
  const linkOwner = useDmPeer(request.linkCreatedBy ?? "");
  const [pending, setPending] = useState<"approve" | "reject" | null>(null);
  const username = request.applicant?.username ?? peer.user?.username ?? null;
  const name = request.applicant?.displayName ?? peer.name ?? username ?? "";
  const requested = dayLabel(i18n, request.createdAt);
  const linkFrom = linkOwner.user?.username ? `@${linkOwner.user.username}` : linkOwner.name;
  const meta = [
    requested === null ? null : i18n._(msg({ message: `Requested ${ph({ requested })}` })),
    request.linkCreatedBy ? i18n._(msg({ message: `Link from ${ph({ linkFrom })}` })) : null,
  ]
    .filter((part) => part !== null && part !== "")
    .join(" · ");
  const decide = (action: "approve" | "reject") => {
    setPending(action);
    void invites.decide(request.requestId, action).then((ok) => {
      setPending(null);
      if (!ok) toast.error(t`Couldn’t update this request.`);
    });
  };
  return (
    <li
      className="flex items-center gap-2.5 py-2.5 pr-2.5 pl-3"
      data-testid={`group-join-request-${request.requestId}`}
    >
      <PeerAvatar avatar={peer.user?.avatar} className="size-8" />
      <span className="flex min-w-0 flex-1 flex-col gap-px">
        <span className="text-body truncate">
          <span className="font-medium">{name}</span>{" "}
          {username !== null && <span className="text-muted-foreground">{`@${username}`}</span>}
        </span>
        <span className="text-label text-muted-foreground">{meta}</span>
      </span>
      <Button
        type="button"
        size="small"
        variant="ghost"
        loading={pending === "reject"}
        disabled={pending !== null}
        onClick={() => decide("reject")}
      >
        {t`Reject`}
      </Button>
      <Button
        type="button"
        size="small"
        variant="primary"
        loading={pending === "approve"}
        disabled={pending !== null}
        data-testid={`group-join-request-approve-${request.requestId}`}
        onClick={() => decide("approve")}
      >
        {t`Approve`}
      </Button>
    </li>
  );
}
