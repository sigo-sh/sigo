// 群设置 · Profile 只读态（照 `web-group-settings` 稿 profile 成员视角 / `-official` 稿）：成员 / moderator，
// 以及全部自动群（Run by Sigla + 群规）。事实行：可见性、入群审批、owner、成员数。
import { useLingui } from "@lingui/react/macro";
import { ShieldCheck } from "lucide-react";

import type { GroupListAvatarView, GroupSettingsAbilities, GroupView } from "@sigla/social";
import { groupRuleLinesOf } from "@sigla/social/shell";
import { SettingsGroup, SettingsRow } from "@sigla/uikit";

import { SidebarGroupAvatar } from "@/layout/sidebar/SidebarGroupAvatar";
import { useDmPeer } from "@/platform/social/useDmPeer";

export function ProfileReadOnly({
  group,
  ability,
  avatar,
  ownerId,
}: {
  readonly group: GroupView;
  readonly ability: GroupSettingsAbilities;
  readonly avatar: GroupListAvatarView;
  readonly ownerId: string | null;
}) {
  const { t, i18n } = useLingui();
  const owner = useDmPeer(ability.managed ? "" : (ownerId ?? ""));
  const ownerLabel = ability.managed
    ? t`Sigla`
    : owner.user?.username
      ? `@${owner.user.username}`
      : owner.name;
  const rules = groupRuleLinesOf(group.rules);
  const facts: { label: string; value: string }[] = [
    {
      label: t`Visibility`,
      value:
        group.visibility === "public" ? t`Public · Anyone can join` : t`Private · Invite link only`,
    },
    ...(group.visibility === "private" && !ability.managed
      ? [
          {
            label: t`Join approval`,
            value:
              group.approvalRequired === true
                ? t`On`
                : t({ message: "Off", context: "toggle-state" }),
          },
        ]
      : []),
    { label: t`Owner`, value: ownerLabel },
    { label: t`Members`, value: i18n.number(group.memberCount) },
  ];
  return (
    <div className="flex flex-col gap-5" data-testid="group-settings-profile">
      {ability.managed && (
        <div role="note" className="bg-info/10 rounded-container flex gap-2.5 px-3.5 py-3">
          <ShieldCheck className="text-info mt-px size-4 shrink-0" aria-hidden="true" />
          <span className="flex flex-col gap-0.5">
            <span className="text-body font-medium">{t`Run by Sigla`}</span>
            <span className="text-label text-muted-foreground">
              {t`Sigla owns this group and sets its channels and rules. Moderators are community members appointed by Sigla.`}
            </span>
          </span>
        </div>
      )}
      <div className="flex items-center gap-3.5">
        <SidebarGroupAvatar view={avatar} size={56} />
        <span className="flex min-w-0 flex-col gap-1">
          <span className="text-title font-semibold">{group.name}</span>
          {group.description ? (
            <span className="text-body text-muted-foreground">{group.description}</span>
          ) : null}
        </span>
      </div>
      <SettingsGroup>
        {facts.map((fact) => (
          <SettingsRow key={fact.label} label={fact.label}>
            <span className="text-body text-muted-foreground">{fact.value}</span>
          </SettingsRow>
        ))}
      </SettingsGroup>
      {rules.length > 0 && (
        <div className="flex flex-col gap-2">
          <span className="text-label font-medium">{t`Group rules`}</span>
          <ol className="text-body bg-fill-2 rounded-container flex flex-col gap-1.5 px-3.5 py-3">
            {rules.map((rule, index) => (
              <li key={rule} className="flex gap-2">
                <span aria-hidden="true" className="text-muted-foreground min-w-4 tabular-nums">
                  {`${index + 1}.`}
                </span>
                <span>{rule}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
      {!ability.managed && (
        <span className="text-label text-muted-foreground">
          {t`Only admins and the owner can change the group profile.`}
        </span>
      )}
    </div>
  );
}
