// 群屏蔽词（SIGLA-2334，稿 `mobile-group-settings-words`）：admin+ 可改。入口：Moderation → Blocked words。
// 字面词与 * 通配，≤ 500 条，不收正则；添加 / 删除 / 计数；草稿校验走内核 `groupBlockedTermDraftIssueOf`
// （过长 / 只有 * 描红，重复提示，满 500 warning）。
import { useState } from "react";
import { View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { useGroupAdmin } from "@sigla/social";
import { GROUP_BLOCKED_TERM_LIMIT, groupBlockedTermDraftIssueOf } from "@sigla/social/shell";

import { notify } from "../../../../../platform/feedback/feedback";
import { Header } from "../../../../../ui";
import {
  GroupSettingsFrame,
  SettingsNote,
  SettingsScroll,
  type GroupSettingsContext,
} from "../groupSettingsFrame";
import { AddEntryRow, EntryRows, ListCaption } from "./moderationListParts";

export function GroupWordsScreen() {
  const { t } = useLingui();
  return (
    <GroupSettingsFrame testID="group-settings-words-screen" title={t`Blocked words`}>
      {(context) => <WordsBody context={context} />}
    </GroupSettingsFrame>
  );
}

function WordsBody({ context }: { readonly context: GroupSettingsContext }) {
  const { t, i18n } = useLingui();
  const { userId, group, ability } = context;
  const admin = useGroupAdmin(userId, group.groupId, true);
  const editable = ability.canEdit;
  const terms = admin.settings?.blockedTerms ?? [];
  const [draft, setDraft] = useState("");
  const [shown, setShown] = useState(false);
  const check = groupBlockedTermDraftIssueOf(terms, draft);
  const full = terms.length >= GROUP_BLOCKED_TERM_LIMIT;
  const issue = full ? "limit" : shown && draft.trim() !== "" ? check.issue : null;
  const term = check.term ?? draft.trim();
  const issueText =
    issue === "invalid"
      ? t`Words and phrases can be up to 200 characters.`
      : issue === "wildcard"
        ? t`Add at least one letter or number besides *.`
        : issue === "duplicate"
          ? i18n._(msg({ message: `“${ph({ term })}” is already on the list.` }))
          : issue === "limit"
            ? i18n._(
                msg({
                  message: `You’ve reached ${ph({ limit: GROUP_BLOCKED_TERM_LIMIT })} words. Remove some to add more.`,
                }),
              )
            : null;
  const save = (next: readonly string[], onSaved?: () => void) =>
    void admin.replaceBlockedTerms(next).then((error) => {
      if (error === null) onSaved?.();
      else notify(t`Couldn’t update blocked words. Try again.`, "error");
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
    <>
      <Header title={t`Blocked words`} border={false} />
      <SettingsScroll>
        {editable && (
          <View className="gap-[7px]">
            <AddEntryRow
              testID="group-settings-blocked-term"
              value={draft}
              placeholder={t`Add a word or phrase`}
              invalid={issue === "invalid" || issue === "wildcard"}
              disabled={full}
              addDisabled={full || draft.trim() === "" || issue === "duplicate"}
              onChangeText={(next) => {
                setDraft(next);
                setShown(false);
              }}
              onAdd={add}
            />
            {issueText === null ? (
              <SettingsNote>
                {t`Use * as a wildcard: pump* also blocks pumping and pumps. Case, accents and look-alike letters are ignored.`}
              </SettingsNote>
            ) : (
              <SettingsNote
                alert
                testID="group-settings-blocked-term-error"
                {...(issue === "duplicate"
                  ? {}
                  : { tone: issue === "limit" ? "warning" : "short" })}
              >
                {issueText}
              </SettingsNote>
            )}
          </View>
        )}
        <View className="gap-[7px]">
          <ListCaption>
            {i18n._(
              msg({
                message: `${ph({ count: i18n.number(terms.length) })} of ${ph({ limit: i18n.number(GROUP_BLOCKED_TERM_LIMIT) })}`,
              }),
            )}
          </ListCaption>
          <EntryRows
            testID="group-settings-blocked-terms"
            entries={terms}
            onRemove={editable ? (entry) => save(terms.filter((item) => item !== entry)) : null}
          />
          <SettingsNote>
            {t`Messages with these words aren’t sent. The sender is told a word isn’t allowed, but not which one. Sigla also blocks common scam phrases in every group.`}
          </SettingsNote>
        </View>
        {!editable && (
          <SettingsNote>
            {ability.managed
              ? t`Sigla sets the blocked words for this group.`
              : t`Only admins and the owner can change blocked words.`}
          </SettingsNote>
        )}
      </SettingsScroll>
    </>
  );
}
