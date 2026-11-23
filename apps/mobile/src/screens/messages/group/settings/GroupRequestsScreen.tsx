// 入群申请（SIGLA-2334，稿 `mobile-group-settings-requests`）：moderator+，私密群开了审批。批准即入群；拒绝不告知原因；
// 没开审批是空态，引导去 Profile 打开审批（admin+ 才给 Open Profile）。
import { useState } from "react";
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { useAgoLabel, useGroupInviteAdmin, type GroupJoinRequestView } from "@sigla/social";

import { notify } from "../../../../platform/feedback/feedback";
import { Button, Card, EmptyState, Header, LoadingPanel } from "../../../../ui";
import { UserAvatar } from "../../../users/UserAvatar";
import {
  GroupSettingsFrame,
  SettingsNote,
  SettingsScroll,
  type GroupSettingsContext,
} from "./groupSettingsFrame";
import { useGroupSettingsNav, usePeerHandle } from "./groupSettingsHooks";

type InviteAdmin = ReturnType<typeof useGroupInviteAdmin>;

export function GroupRequestsScreen() {
  const { t } = useLingui();
  return (
    <GroupSettingsFrame testID="group-settings-requests-screen" title={t`Join requests`}>
      {(context) => <RequestsBody context={context} />}
    </GroupSettingsFrame>
  );
}

function RequestsBody({ context }: { readonly context: GroupSettingsContext }) {
  const { t, i18n } = useLingui();
  const { group, ability } = context;
  const nav = useGroupSettingsNav(group.groupId);
  const invites = useGroupInviteAdmin(group.groupId, group.visibility === "private");
  const [nowMs] = useState(() => Date.now());
  const approvalOn = group.approvalRequired === true;
  const count = invites.requests.length;
  return (
    <>
      <Header title={t`Join requests`} border={false} />
      {!approvalOn ? (
        <EmptyState
          testID="group-settings-requests-off"
          icon="people-outline"
          title={t`Join approval is off`}
          text={t`People with an invite link join right away. Turn on approval in Profile to review them first.`}
          {...(ability.canEdit ? { action: { label: t`Open Profile`, onPress: nav.profile } } : {})}
        />
      ) : invites.isLoading ? (
        <LoadingPanel testID="group-settings-requests-loading" fill />
      ) : (
        <SettingsScroll>
          <View className="gap-[7px]">
            <Text className="px-gutter text-label font-semibold uppercase tracking-wide text-text-3">
              {i18n._(msg({ message: `${ph({ count: i18n.number(count) })} pending` }))}
            </Text>
            {count > 0 && (
              <Card pad="none" radius="grouped" className="overflow-hidden">
                {invites.requests.map((request, index) => (
                  <RequestRow
                    key={request.requestId}
                    request={request}
                    invites={invites}
                    nowMs={nowMs}
                    last={index === count - 1}
                  />
                ))}
              </Card>
            )}
            <SettingsNote>
              {t`People who used an invite link wait here until a moderator approves them. Rejected people aren’t told why.`}
            </SettingsNote>
          </View>
        </SettingsScroll>
      )}
    </>
  );
}

function RequestRow({
  request,
  invites,
  nowMs,
  last,
}: {
  readonly request: GroupJoinRequestView;
  readonly invites: InviteAdmin;
  readonly nowMs: number;
  readonly last: boolean;
}) {
  const { t, i18n } = useLingui();
  const peer = usePeerHandle(request.userId);
  const linkOwner = usePeerHandle(request.linkCreatedBy ?? "");
  const ago = useAgoLabel(nowMs);
  const [pending, setPending] = useState<"approve" | "reject" | null>(null);
  const username = request.applicant?.username ?? peer.username;
  // 有显示名：名字 + 灰色 @handle（稿 `Rin @rin_k`）；没有显示名只给 @handle，不重复。
  const displayName = request.applicant?.displayName ?? peer.user?.displayName ?? null;
  const name = displayName ?? (username ? `@${username}` : peer.name);
  const meta = [
    i18n._(msg({ message: `Requested ${ph({ when: ago(request.createdAt) })}` })),
    request.linkCreatedBy
      ? i18n._(msg({ message: `Link from ${ph({ who: linkOwner.handle })}` }))
      : null,
  ]
    .filter((part) => part !== null && part !== "")
    .join(" · ");
  const decide = (action: "approve" | "reject") => {
    setPending(action);
    void invites.decide(request.requestId, action).then((ok) => {
      setPending(null);
      if (!ok) notify(t`Couldn’t update this request.`, "error");
    });
  };
  return (
    <View className="pl-gutter" testID={`group-join-request-${request.requestId}`}>
      <View
        className={`min-h-[64px] flex-row items-center gap-3 py-2.5 pr-gutter ${last ? "" : "border-b border-hair"}`}
      >
        <UserAvatar avatar={peer.user?.avatar ?? { kind: "preset", id: "default" }} size={40} />
        <View className="min-w-0 flex-1 gap-0.5">
          <Text className="text-body font-semibold text-foreground" numberOfLines={1}>
            {name}
            {displayName !== null && username ? (
              <Text className="font-normal text-text-3">{` @${username}`}</Text>
            ) : null}
          </Text>
          <Text className="text-label text-text-3" numberOfLines={1}>
            {meta}
          </Text>
        </View>
        <Button
          testID={`group-join-request-reject-${request.requestId}`}
          variant="ghost"
          size="small"
          loading={pending === "reject"}
          disabled={pending !== null}
          onPress={() => decide("reject")}
        >
          {t`Reject`}
        </Button>
        <Button
          testID={`group-join-request-approve-${request.requestId}`}
          variant="primary"
          size="small"
          loading={pending === "approve"}
          disabled={pending !== null}
          onPress={() => decide("approve")}
        >
          {t`Approve`}
        </Button>
      </View>
    </View>
  );
}
