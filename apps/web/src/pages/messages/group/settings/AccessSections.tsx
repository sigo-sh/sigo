// 群设置 · Access（照 `web-group-settings-invites` / `-requests` 稿）：
//  * Invites：私密群邀请链接（admin+：过期档 / 次数档 / 复制 / 撤销，状态标签）、公开群群链接、邀请指定用户（全体成员）；
//  * Join requests 见 `RequestsSection`。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Copy, Search, Trash2 } from "lucide-react";

import type {
  GroupInvitationPrecheckReason,
  GroupInviteLinkView,
  GroupInviteTtl,
  GroupInviteUseLimit,
  GroupSettingsAbilities,
  GroupView,
  useGroupInviteAdmin,
} from "@sigla/social";
import { dayLabel, GROUP_INVITE_TTLS, groupInviteLinkStatusOf } from "@sigla/social/shell";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@sigla/uikit/ui/input-group";
import { toast } from "@sigla/uikit/ui/sonner";
import { useTraderSearch } from "@sigla/users";

import { useDmPeer } from "@/platform/social/useDmPeer";
import { publicUserSource } from "@/platform/users/publicUserSource";

import { PeerAvatar } from "./PeerAvatar";

type InviteAdmin = ReturnType<typeof useGroupInviteAdmin>;

function Pill({
  on,
  label,
  onClick,
}: {
  readonly on: boolean;
  readonly label: string;
  readonly onClick: () => void;
}) {
  return (
    <Button
      type="button"
      role="radio"
      aria-checked={on}
      size="small"
      variant={on ? "secondary" : "secondary"}
      className="px-2.5 font-medium"
      onClick={onClick}
    >
      {label}
    </Button>
  );
}

function SectionHead({ title, hint }: { readonly title: string; readonly hint: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-body font-semibold">{title}</span>
      <span className="text-label text-muted-foreground">{hint}</span>
    </div>
  );
}

export function InvitesSection({
  group,
  ability,
  invites,
}: {
  readonly group: GroupView;
  readonly ability: GroupSettingsAbilities;
  readonly invites: InviteAdmin;
}) {
  const { t, i18n } = useLingui();
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const groupLink = `${origin}/${i18n.locale}/groups/${group.groupId}`;
  const copy = (url: string) => {
    void navigator.clipboard?.writeText(url).then(
      () => toast.success(t`Link copied.`),
      () => toast.error(t`Couldn’t copy the link.`),
    );
  };
  return (
    <div className="flex flex-col gap-6" data-testid="group-settings-invites">
      {group.visibility === "private" && ability.canEdit && (
        <InviteLinks invites={invites} onCopy={copy} />
      )}
      {group.visibility === "public" && (
        <div className="flex flex-col gap-2">
          <SectionHead
            title={t`Group link`}
            hint={t`Anyone with this link can read and join this public group.`}
          />
          <div className="bg-fill-2 rounded-container flex items-center gap-2 py-2 pr-2 pl-3.5">
            <span className="text-label min-w-0 flex-1 truncate font-mono">
              {groupLink.replace(/^https?:\/\//, "")}
            </span>
            <Button type="button" size="small" variant="outline" onClick={() => copy(groupLink)}>
              {t`Copy link`}
            </Button>
          </div>
        </div>
      )}
      <InviteSomeone invites={invites} />
    </div>
  );
}

function InviteLinks({
  invites,
  onCopy,
}: {
  readonly invites: InviteAdmin;
  readonly onCopy: (url: string) => void;
}) {
  const { t, i18n } = useLingui();
  const [ttl, setTtl] = useState<GroupInviteTtl>("7d");
  const [maxUses, setMaxUses] = useState<GroupInviteUseLimit | null>(10);
  const [creating, setCreating] = useState(false);
  const [nowMs] = useState(() => Date.now());
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const urlOf = (token: string) =>
    `${origin}/${i18n.locale}/groups/invite/${encodeURIComponent(token)}`;
  const ttlLabel = (value: GroupInviteTtl) =>
    value === "1d"
      ? t`1 day`
      : value === "7d"
        ? t`7 days`
        : value === "30d"
          ? t`30 days`
          : t`No expiry`;
  const uses: readonly { value: GroupInviteUseLimit | null; label: string }[] = [
    { value: 1, label: t`1 use` },
    { value: 10, label: t`10 uses` },
    { value: 50, label: t`50 uses` },
    { value: null, label: t`Unlimited` },
  ];
  const create = async () => {
    setCreating(true);
    const ok = await invites.createLink({ ttl, maxUses });
    setCreating(false);
    if (!ok) toast.error(t`Couldn’t create an invite link.`);
  };
  const statusLabel = (link: GroupInviteLinkView) => {
    const status = groupInviteLinkStatusOf(link, nowMs);
    return status === "active"
      ? t`Active`
      : status === "revoked"
        ? t`Revoked`
        : status === "used-up"
          ? t`Used up`
          : t`Expired`;
  };
  const metaOf = (link: GroupInviteLinkView, creator: string) => {
    const status = groupInviteLinkStatusOf(link, nowMs);
    const expiry =
      status === "revoked"
        ? i18n._(
            msg({ message: `Revoked ${ph({ revokedAt: dayLabel(i18n, link.revokedAt) ?? "" })}` }),
          )
        : link.expiresAt === null
          ? t`Never expires`
          : status === "expired"
            ? i18n._(
                msg({
                  message: `Expired ${ph({ expiresAt: dayLabel(i18n, link.expiresAt) ?? "" })}`,
                }),
              )
            : i18n._(
                msg({
                  message: `Expires ${ph({ expiresAt: dayLabel(i18n, link.expiresAt) ?? "" })}`,
                }),
              );
    const used =
      link.maxUses === null
        ? link.uses === 1
          ? t`1 use`
          : i18n._(msg({ message: `${ph({ uses: i18n.number(link.uses) })} uses` }))
        : `${i18n.number(link.uses)} / ${i18n.number(link.maxUses)}`;
    return i18n._(
      msg({ message: `Created by ${ph({ creator })} · ${ph({ expiry })} · ${ph({ used })}` }),
    );
  };
  return (
    <div className="flex flex-col gap-3">
      <SectionHead
        title={t`Invite links`}
        hint={t`Only people with a link can join. Approval decides whether they join right away or ask first.`}
      />
      <div className="bg-fill-3 border-hair rounded-container flex flex-wrap items-end gap-3 border px-3.5 py-3">
        <div className="flex flex-col gap-1.5">
          <span className="text-label font-medium">{t`Expires after`}</span>
          <div role="radiogroup" aria-label={t`Expires after`} className="flex gap-1">
            {GROUP_INVITE_TTLS.map((value) => (
              <Pill
                key={value}
                on={ttl === value}
                label={ttlLabel(value)}
                onClick={() => setTtl(value)}
              />
            ))}
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-label font-medium">{t`Max uses`}</span>
          <div role="radiogroup" aria-label={t`Max uses`} className="flex gap-1">
            {uses.map((option) => (
              <Pill
                key={String(option.value)}
                on={maxUses === option.value}
                label={option.label}
                onClick={() => setMaxUses(option.value)}
              />
            ))}
          </div>
        </div>
        <div className="flex-1" />
        <Button
          type="button"
          size="small"
          variant="primary"
          loading={creating}
          data-testid="group-invite-link-create"
          onClick={() => void create()}
        >
          {t`Create link`}
        </Button>
      </div>
      {invites.links.length > 0 && (
        <ul
          className="border-hair rounded-container divide-hair flex flex-col divide-y border"
          data-testid="group-invite-links"
        >
          {invites.links.map((link) => (
            <InviteLinkRow
              key={link.token}
              link={link}
              url={urlOf(link.token)}
              status={statusLabel(link)}
              active={groupInviteLinkStatusOf(link, nowMs) === "active"}
              metaOf={metaOf}
              onCopy={onCopy}
              onRevoke={() =>
                void invites.revokeLink(link.token).then((ok) => {
                  if (!ok) toast.error(t`Couldn’t revoke the link.`);
                })
              }
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function InviteLinkRow({
  link,
  url,
  status,
  active,
  metaOf,
  onCopy,
  onRevoke,
}: {
  readonly link: GroupInviteLinkView;
  readonly url: string;
  readonly status: string;
  readonly active: boolean;
  readonly metaOf: (link: GroupInviteLinkView, creator: string) => string;
  readonly onCopy: (url: string) => void;
  readonly onRevoke: () => void;
}) {
  const { t } = useLingui();
  const creator = useDmPeer(link.createdBy);
  const creatorLabel = creator.user?.username ? `@${creator.user.username}` : creator.name;
  return (
    <li className={cn("flex items-center gap-3 py-2.5 pr-2.5 pl-3.5", !active && "opacity-70")}>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-label truncate font-mono">{url.replace(/^https?:\/\//, "")}</span>
        <span className="text-caption text-muted-foreground">{metaOf(link, creatorLabel)}</span>
      </span>
      <span
        className={cn(
          "text-caption shrink-0 rounded-full px-2 py-px font-medium",
          active ? "bg-long/15 text-long" : "bg-fill-2 text-muted-foreground",
        )}
      >
        {status}
      </span>
      {active ? (
        <>
          <Button
            type="button"
            size="small"
            iconOnly
            variant="ghost"
            aria-label={t`Copy invite link`}
            className="text-muted-foreground"
            onClick={() => onCopy(url)}
          >
            <Copy className="size-3.5" />
          </Button>
          <Button
            type="button"
            size="small"
            iconOnly
            variant="ghost"
            aria-label={t`Revoke invite link`}
            className="text-muted-foreground hover:text-destructive"
            onClick={onRevoke}
          >
            <Trash2 className="size-3.5" />
          </Button>
        </>
      ) : (
        <span className="w-14" />
      )}
    </li>
  );
}

function InviteSomeone({ invites }: { readonly invites: InviteAdmin }) {
  const { t } = useLingui();
  const [query, setQuery] = useState("");
  const [states, setStates] = useState<Record<string, string>>({});
  const trimmed = query.trim();
  const search = useTraderSearch(publicUserSource(), trimmed, trimmed.length >= 2);
  const reasonText = (reason: GroupInvitationPrecheckReason | null): string =>
    reason === "ALREADY_MEMBER"
      ? t`Member`
      : reason === "INVITATION_PENDING"
        ? t`Invited`
        : reason === "INVITE_POLICY"
          ? t`Doesn’t accept group invites`
          : reason === "BANNED"
            ? t`Banned`
            : t`Can’t be invited`;
  const invite = async (userId: string) => {
    const precheck = await invites.precheckInvite(userId);
    if (precheck !== null && !precheck.allowed) {
      setStates((current) => ({ ...current, [userId]: reasonText(precheck.reason) }));
      return;
    }
    const result = await invites.invite(userId);
    if (result === null) {
      toast.error(t`Couldn’t send the invite. Try again.`);
      return;
    }
    setStates((current) => ({ ...current, [userId]: t`Invited` }));
    toast.success(t`Invite sent.`);
  };
  return (
    <div className="flex flex-col gap-3">
      <SectionHead
        title={t`Invite someone`}
        hint={t`They’ll find the invite in Requests and join only if they accept.`}
      />
      <InputGroup>
        <InputGroupAddon>
          <Search className="text-muted-foreground size-3.5" aria-hidden="true" />
        </InputGroupAddon>
        <InputGroupInput
          value={query}
          placeholder={t`Search people`}
          aria-label={t`Search people`}
          data-testid="group-invite-search"
          onChange={(event) => setQuery(event.target.value)}
        />
      </InputGroup>
      {trimmed.length >= 2 && search.rows.length > 0 && (
        <ul className="border-hair rounded-container divide-hair flex flex-col divide-y border">
          {search.rows.map((row) =>
            row.user === null ? null : (
              <li key={row.user.userId} className="flex items-center gap-2.5 py-2 pr-2.5 pl-3">
                <PeerAvatar avatar={row.user.avatar} className="size-7" />
                <span className="flex min-w-0 flex-1 flex-col gap-px">
                  <span className="text-body truncate font-medium">
                    {row.user.displayName ?? `@${row.user.username}`}
                  </span>
                  <span className="text-label text-muted-foreground">{`@${row.user.username}`}</span>
                </span>
                {states[row.user.userId] === undefined ? (
                  <Button
                    type="button"
                    size="small"
                    variant="outline"
                    data-testid={`group-invite-${row.user.userId}`}
                    onClick={() => void invite(row.user!.userId)}
                  >
                    {t`Invite`}
                  </Button>
                ) : (
                  <span className="text-label text-muted-foreground">
                    {states[row.user.userId]}
                  </span>
                )}
              </li>
            ),
          )}
        </ul>
      )}
    </div>
  );
}
