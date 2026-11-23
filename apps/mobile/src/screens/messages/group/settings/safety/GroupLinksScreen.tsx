// 链接白名单（SIGLA-2334，稿 `mobile-group-settings-links`）：admin+ 可改。入口：Moderation → Allowed links。
// 群只能在平台白名单之上追加域名（含子域，上限 100），本群追加项可删；平台项只读；短链 / 邀请链接永远不放行。
// 草稿校验走内核 `groupLinkHostDraftIssueOf`（invalid / blocked 描红，exists 提示，limit warning）。
import { useState } from "react";
import { View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { useGroupAdmin } from "@sigla/social";
import {
  GROUP_LINK_HOST_LIMIT,
  groupLinkHostDraftIssueOf,
  PLATFORM_LINK_HOSTS,
} from "@sigla/social/shell";

import { notify } from "../../../../../platform/feedback/feedback";
import { Header } from "../../../../../ui";
import {
  GroupSettingsFrame,
  SettingsNote,
  SettingsScroll,
  type GroupSettingsContext,
} from "../groupSettingsFrame";
import { AddEntryRow, EntryRows, ListCaption } from "./moderationListParts";

export function GroupLinksScreen() {
  const { t } = useLingui();
  return (
    <GroupSettingsFrame testID="group-settings-links-screen" title={t`Allowed links`}>
      {(context) => <LinksBody context={context} />}
    </GroupSettingsFrame>
  );
}

function LinksBody({ context }: { readonly context: GroupSettingsContext }) {
  const { t, i18n } = useLingui();
  const { userId, group, ability } = context;
  const admin = useGroupAdmin(userId, group.groupId, true);
  const editable = ability.canEdit;
  const hosts = admin.settings?.linkHosts ?? [];
  const [draft, setDraft] = useState("");
  const [shown, setShown] = useState(false);
  const check = groupLinkHostDraftIssueOf(hosts, draft);
  const full = hosts.length >= GROUP_LINK_HOST_LIMIT;
  const issue = full ? "limit" : shown && draft.trim() !== "" ? check.issue : null;
  const host = check.host ?? draft.trim();
  const issueText =
    issue === "invalid"
      ? t`Enter a domain like example.com, without https:// or a path.`
      : issue === "blocked"
        ? t`Short links and invite links can’t be allowed.`
        : issue === "exists"
          ? check.allowedBy === "sigla"
            ? i18n._(
                msg({
                  message: `${ph({ host })} is already allowed by Sigla, including its subdomains.`,
                }),
              )
            : i18n._(
                msg({
                  message: `${ph({ host })} is already on the list, including its subdomains.`,
                }),
              )
          : issue === "limit"
            ? i18n._(
                msg({
                  message: `You’ve added ${ph({ limit: GROUP_LINK_HOST_LIMIT })} sites. Remove one to add another.`,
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
      } else notify(t`Couldn’t add the site. Try again.`, "error");
    });
  };
  const count = i18n.number(hosts.length);
  const limit = i18n.number(GROUP_LINK_HOST_LIMIT);
  return (
    <>
      <Header title={t`Allowed links`} border={false} />
      <SettingsScroll>
        {editable && (
          <View className="gap-[7px]">
            <AddEntryRow
              testID="group-settings-link-host"
              value={draft}
              placeholder={t`example.com`}
              invalid={issue === "invalid" || issue === "blocked"}
              disabled={full}
              addDisabled={full || draft.trim() === "" || issue === "exists"}
              onChangeText={(next) => {
                setDraft(next);
                setShown(false);
              }}
              onAdd={add}
            />
            {issueText === null ? (
              <SettingsNote>
                {t`Subdomains are included: adding dune.com also allows docs.dune.com.`}
              </SettingsNote>
            ) : (
              <SettingsNote
                alert
                testID="group-settings-link-host-error"
                {...(issue === "exists" ? {} : { tone: issue === "limit" ? "warning" : "short" })}
              >
                {issueText}
              </SettingsNote>
            )}
          </View>
        )}
        <View className="gap-[7px]">
          <ListCaption>
            {ability.managed
              ? i18n._(
                  msg({
                    message: `Added by Sigla for this group · ${ph({ count })} of ${ph({ limit })}`,
                  }),
                )
              : i18n._(
                  msg({ message: `Added by this group · ${ph({ count })} of ${ph({ limit })}` }),
                )}
          </ListCaption>
          <EntryRows
            testID="group-settings-link-hosts"
            entries={hosts}
            mono
            onRemove={
              editable
                ? (entry) =>
                    void admin.removeLinkHost(entry).then((error) => {
                      if (error !== null) notify(t`Couldn’t remove the site. Try again.`, "error");
                    })
                : null
            }
          />
          <SettingsNote>
            {t`Members can post links to these sites and their subdomains. Admins can post any link. Short links and invite links are never allowed.`}
          </SettingsNote>
        </View>
        <View className="gap-[7px]">
          <ListCaption>{t`Allowed by Sigla in every group`}</ListCaption>
          <EntryRows
            testID="group-settings-platform-hosts"
            entries={PLATFORM_LINK_HOSTS}
            mono
            onRemove={null}
          />
        </View>
        {!editable && (
          <SettingsNote>
            {ability.managed
              ? t`Sigla sets the allowed links for this group.`
              : t`Only admins and the owner can change allowed links.`}
          </SettingsNote>
        )}
      </SettingsScroll>
    </>
  );
}
