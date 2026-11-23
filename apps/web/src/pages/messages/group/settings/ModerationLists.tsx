// 群设置 · Moderation 下半（照 `web-group-settings-moderation-lists` 稿）：链接白名单（平台只读 + 本群追加可删，上限 100）
// 与屏蔽词（整词，`*` 部分匹配，上限 500）。admin+ 可改；草稿校验走内核 `groupLinkHostDraftIssueOf` / `groupBlockedTermDraftIssueOf`。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { X } from "lucide-react";

import type { GroupAdmin, GroupSettingsAbilities } from "@sigla/social";
import {
  GROUP_BLOCKED_TERM_LIMIT,
  GROUP_LINK_HOST_LIMIT,
  groupBlockedTermDraftIssueOf,
  groupLinkHostDraftIssueOf,
  PLATFORM_LINK_HOSTS,
} from "@sigla/social/shell";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { Input } from "@sigla/uikit/ui/input";
import { toast } from "@sigla/uikit/ui/sonner";

function Chip({
  label,
  mono = false,
  onRemove,
  removeLabel,
}: {
  readonly label: string;
  readonly mono?: boolean;
  readonly onRemove: (() => void) | null;
  readonly removeLabel: string;
}) {
  return (
    <span
      className={cn(
        "text-label bg-fill-2 inline-flex h-6.5 items-center gap-0.5 rounded-full pl-2.5",
        onRemove === null ? "pr-2.5" : "pr-1",
        mono && "font-mono",
      )}
    >
      {label}
      {onRemove !== null && (
        <Button
          type="button"
          size="small"
          iconOnly
          variant="ghost"
          radius="full"
          aria-label={removeLabel}
          className="text-muted-foreground size-5"
          onClick={onRemove}
        >
          <X className="size-3" />
        </Button>
      )}
    </span>
  );
}

export function AllowedLinks({
  ability,
  admin,
  editable,
}: {
  readonly ability: GroupSettingsAbilities;
  readonly admin: GroupAdmin;
  readonly editable: boolean;
}) {
  const { t, i18n } = useLingui();
  const hosts = admin.settings?.linkHosts ?? [];
  const [draft, setDraft] = useState("");
  const [shown, setShown] = useState(false);
  const check = groupLinkHostDraftIssueOf(hosts, draft);
  const full = hosts.length >= GROUP_LINK_HOST_LIMIT;
  const issue = full ? "limit" : shown && draft.trim() !== "" ? check.issue : null;
  const issueText =
    issue === "invalid"
      ? t`Enter a domain like example.com, without https:// or a path.`
      : issue === "blocked"
        ? t`Short links and invite links can’t be allowed.`
        : issue === "exists"
          ? check.allowedBy === "sigla"
            ? i18n._(
                msg({
                  message: `${ph({ host: check.host ?? draft })} is already allowed by Sigla, including its subdomains.`,
                }),
              )
            : i18n._(
                msg({
                  message: `${ph({ host: check.host ?? draft })} is already on the list, including its subdomains.`,
                }),
              )
          : issue === "limit"
            ? i18n._(
                msg({
                  message: `You’ve added ${ph({ GROUP_LINK_HOST_LIMIT })} sites. Remove one to add another.`,
                }),
              )
            : null;
  const add = () => {
    setShown(true);
    if (check.issue !== null || check.host === null) return;
    void admin.addLinkHost(check.host).then((error) => {
      if (error === null) {
        setDraft("");
        setShown(false);
      } else toast.error(t`Couldn’t add the site. Try again.`);
    });
  };
  return (
    <div className="flex flex-col gap-3" data-testid="group-settings-allowed-links">
      <div className="flex flex-col gap-0.5">
        <span className="text-body font-semibold">{t`Allowed links`}</span>
        <span className="text-label text-muted-foreground">
          {t`Members can post links to these sites and their subdomains. Admins can post any link. Short links and invite links are never allowed.`}
        </span>
      </div>
      {editable && (
        <div className="flex flex-col gap-1.5">
          <div className="flex gap-2">
            <Input
              value={draft}
              placeholder={t`example.com`}
              aria-label={t`Add a site`}
              aria-invalid={issue === "invalid" || issue === "blocked"}
              disabled={full}
              data-testid="group-settings-link-host"
              onChange={(event) => {
                setDraft(event.target.value);
                setShown(false);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") add();
              }}
            />
            <Button
              type="button"
              variant="outline"
              disabled={full || draft.trim() === ""}
              data-testid="group-settings-link-host-add"
              onClick={add}
            >
              {t`Add`}
            </Button>
          </div>
          {issueText !== null && (
            <span
              role="alert"
              className={cn(
                "text-caption",
                issue === "exists"
                  ? "text-muted-foreground"
                  : issue === "limit"
                    ? "text-warning"
                    : "text-destructive",
              )}
            >
              {issueText}
            </span>
          )}
        </div>
      )}
      <div className="flex flex-col gap-1.5">
        <span className="text-caption text-muted-foreground flex justify-between gap-3">
          <span>{ability.managed ? t`Added by Sigla for this group` : t`Added by this group`}</span>
          <span className={cn("tabular-nums", full && "text-warning")}>
            {i18n.number(hosts.length)} / {i18n.number(GROUP_LINK_HOST_LIMIT)}
          </span>
        </span>
        <div className="flex flex-wrap gap-1.5">
          {hosts.map((host) => (
            <Chip
              key={host}
              label={host}
              mono
              removeLabel={i18n._(msg({ message: `Remove ${ph({ host })}` }))}
              onRemove={
                editable
                  ? () =>
                      void admin.removeLinkHost(host).then((error) => {
                        if (error !== null) toast.error(t`Couldn’t remove the site. Try again.`);
                      })
                  : null
              }
            />
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="text-caption text-muted-foreground">
          {t`Allowed by Sigla in every group`}
        </span>
        <div className="flex flex-wrap gap-1.5">
          {PLATFORM_LINK_HOSTS.map((host) => (
            <span
              key={host}
              className="text-label border-hair text-muted-foreground inline-flex h-6.5 items-center rounded-full border px-2.5 font-mono"
            >
              {host}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

export function BlockedWords({
  admin,
  editable,
}: {
  readonly admin: GroupAdmin;
  readonly editable: boolean;
}) {
  const { t, i18n } = useLingui();
  const terms = admin.settings?.blockedTerms ?? [];
  const [draft, setDraft] = useState("");
  const [shown, setShown] = useState(false);
  const check = groupBlockedTermDraftIssueOf(terms, draft);
  const full = terms.length >= GROUP_BLOCKED_TERM_LIMIT;
  const issue = full ? "limit" : shown && draft.trim() !== "" ? check.issue : null;
  const issueText =
    issue === "invalid"
      ? t`Words and phrases can be up to 200 characters.`
      : issue === "wildcard"
        ? t`Add at least one letter or number besides *.`
        : issue === "duplicate"
          ? i18n._(
              msg({ message: `“${ph({ term: check.term ?? draft })}” is already on the list.` }),
            )
          : issue === "limit"
            ? i18n._(
                msg({
                  message: `You’ve reached ${ph({ GROUP_BLOCKED_TERM_LIMIT })} words. Remove some to add more.`,
                }),
              )
            : null;
  const save = (next: readonly string[], onSaved?: () => void) =>
    void admin.replaceBlockedTerms(next).then((error) => {
      if (error === null) onSaved?.();
      else toast.error(t`Couldn’t update blocked words. Try again.`);
    });
  const add = () => {
    setShown(true);
    if (check.issue !== null || check.term === null) return;
    save([...terms, check.term], () => {
      setDraft("");
      setShown(false);
    });
  };
  return (
    <div className="flex flex-col gap-3" data-testid="group-settings-blocked-words">
      <div className="flex items-end gap-3">
        <span className="flex flex-1 flex-col gap-0.5">
          <span className="text-body font-semibold">{t`Blocked words`}</span>
          <span className="text-label text-muted-foreground">
            {t`Messages with these words aren’t sent. The sender is told a word isn’t allowed, but not which one.`}
          </span>
        </span>
        <span
          className={cn(
            "text-label shrink-0 tabular-nums",
            full ? "text-warning" : "text-muted-foreground",
          )}
        >
          {i18n.number(terms.length)} / {i18n.number(GROUP_BLOCKED_TERM_LIMIT)}
        </span>
      </div>
      {editable && (
        <div className="flex flex-col gap-1.5">
          <div className="flex gap-2">
            <Input
              value={draft}
              placeholder={t`Add a word or phrase`}
              aria-label={t`Add a blocked word`}
              aria-invalid={issue === "invalid" || issue === "wildcard"}
              disabled={full}
              data-testid="group-settings-blocked-term"
              onChange={(event) => {
                setDraft(event.target.value);
                setShown(false);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") add();
              }}
            />
            <Button
              type="button"
              variant="outline"
              disabled={full || draft.trim() === ""}
              data-testid="group-settings-blocked-term-add"
              onClick={add}
            >
              {t`Add`}
            </Button>
          </div>
          {issueText === null ? (
            <span className="text-caption text-muted-foreground">
              {t`Use * as a wildcard: pump* also blocks pumping and pumps. Case, accents and look-alike letters are ignored.`}
            </span>
          ) : (
            <span
              role="alert"
              className={cn(
                "text-caption",
                issue === "duplicate"
                  ? "text-muted-foreground"
                  : issue === "limit"
                    ? "text-warning"
                    : "text-destructive",
              )}
            >
              {issueText}
            </span>
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-1.5">
        {terms.map((term) => (
          <Chip
            key={term}
            label={term}
            removeLabel={i18n._(msg({ message: `Remove ${ph({ term })}` }))}
            onRemove={editable ? () => save(terms.filter((entry) => entry !== term)) : null}
          />
        ))}
      </div>
      <span className="text-caption text-muted-foreground">
        {t`Sigla also blocks common scam phrases, like requests for recovery phrases, in every group.`}
      </span>
    </div>
  );
}
