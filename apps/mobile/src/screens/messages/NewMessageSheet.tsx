// 「新建私信」用户选择器（ADR-0252 §10，SIGLA-2140）：复用人搜索；空查询先给最近联系与我关注的人。
// 选中即开聊（私信页进入时 open 幂等 get-or-create）。sheet 由 Chats 列表屏持有（ADR-0233）。
// 顶部「New group」切到建群表单（SIGLA-2289），建成即交出群 ID。
// SIGLA-2355：步骤由持有者控制——「+」菜单的 New group 直接以建群表单态打开本 sheet，不留第二块板。
import { useState } from "react";
import { Pressable, Text, useWindowDimensions, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { usePublicUserFollows, useTraderSearch, type PublicUser } from "@sigla/users";

import { useDmPeer } from "../../platform/social/useDmPeer";
import { publicUserSource } from "../../platform/users/publicUserSource";
import {
  SearchField,
  sheetBodyListMaxHeight,
  SheetHeader,
  SheetScrollView,
  Skeleton,
} from "../../ui";
import { UserAvatar } from "../users/UserAvatar";
import { NewGroupForm } from "./group/NewGroupForm";

export type NewMessageStep = "people" | "group";

export function NewMessageSheet({
  selfId,
  recentPeerIds,
  step,
  onStepChange,
  onSelect,
  onGroupCreated,
}: {
  readonly selfId: string;
  /** 最近联系（收件箱顺序，已去重）；空查询时排在关注的人之后。 */
  readonly recentPeerIds: readonly string[];
  /** 当前步骤；由持有者在每次呈现前定（New message = people，New group = group）。 */
  readonly step: NewMessageStep;
  readonly onStepChange: (step: NewMessageStep) => void;
  readonly onSelect: (userId: string) => void;
  readonly onGroupCreated: (groupId: string) => void;
}) {
  const { t } = useLingui();
  const { height } = useWindowDimensions();
  const [query, setQuery] = useState("");
  const source = publicUserSource();
  const trimmed = query.trim();
  const searching = trimmed.length >= 2;
  const search = useTraderSearch(source, trimmed, searching);
  const following = usePublicUserFollows(source, selfId, "following", !searching);

  if (step === "group") return <NewGroupForm onCreated={onGroupCreated} />;

  return (
    <>
      <SheetHeader title={t`New message`} />
      <View className="px-gutter pb-[8px]">
        <SearchField value={query} onChangeText={setQuery} placeholder={t`Search people`} />
      </View>
      <SheetScrollView
        style={{ maxHeight: sheetBodyListMaxHeight(height) }}
        contentContainerClassName="pb-[24px]"
      >
        {!searching && (
          <Pressable
            testID="new-message-new-group"
            accessibilityRole="button"
            onPress={() => onStepChange("group")}
            className="px-gutter py-[12px] active:opacity-60"
          >
            <Text className="text-body font-medium text-info">{t`New group`}</Text>
          </Pressable>
        )}
        {searching ? (
          search.rows.length === 0 ? (
            <Text className="text-body text-muted-foreground px-gutter py-[16px]">
              {search.isFetching ? t`Searching…` : t`No results`}
            </Text>
          ) : (
            search.rows.map((row) => {
              const user = row.user;
              return user === null ? null : (
                <UserRow
                  key={user.userId}
                  userId={user.userId}
                  title={user.displayName ?? `@${user.username}`}
                  subtitle={`@${user.username}`}
                  avatar={user.avatar}
                  note={null}
                  onPress={() => onSelect(user.userId)}
                />
              );
            })
          )
        ) : (
          <>
            {recentPeerIds.length > 0 ? (
              <>
                <SectionLabel>{t({ message: "Recent", context: "recent-chats" })}</SectionLabel>
                {recentPeerIds.map((peerId) => (
                  <RecentPeerRow key={peerId} peerId={peerId} onPress={() => onSelect(peerId)} />
                ))}
              </>
            ) : null}
            <SectionLabel>{t`Following`}</SectionLabel>
            {following.isPending ? (
              <View className="px-gutter py-[12px]">
                <Skeleton className="h-[52px] w-full rounded-card" />
              </View>
            ) : (following.data?.items ?? []).length === 0 ? (
              <Text className="text-body text-muted-foreground px-gutter py-[16px]">
                {t`You’re not following anyone yet. Search for a trader to message.`}
              </Text>
            ) : (
              (following.data?.items ?? []).map((item) => (
                <FollowingRow
                  key={item.user.userId}
                  user={item.user}
                  onPress={() => onSelect(item.user.userId)}
                />
              ))
            )}
          </>
        )}
      </SheetScrollView>
    </>
  );
}

function SectionLabel({ children }: { readonly children: string }) {
  return (
    <Text className="text-label text-muted-foreground px-gutter pt-[14px] pb-[6px]">
      {children}
    </Text>
  );
}

function FollowingRow({
  user,
  onPress,
}: {
  readonly user: PublicUser;
  readonly onPress: () => void;
}) {
  return (
    <UserRow
      userId={user.userId}
      title={user.displayName ?? `@${user.username}`}
      subtitle={`@${user.username}`}
      avatar={user.avatar}
      note={null}
      onPress={onPress}
    />
  );
}

function RecentPeerRow({
  peerId,
  onPress,
}: {
  readonly peerId: string;
  readonly onPress: () => void;
}) {
  const peer = useDmPeer(peerId);
  if (peer.user === undefined) return null;
  return (
    <UserRow
      userId={peerId}
      title={peer.user.displayName ?? `@${peer.user.username}`}
      subtitle={`@${peer.user.username}`}
      avatar={peer.user.avatar}
      note={null}
      onPress={onPress}
    />
  );
}

function UserRow({
  userId,
  title,
  subtitle,
  avatar,
  note,
  onPress,
}: {
  readonly userId: string;
  readonly title: string;
  readonly subtitle: string;
  readonly avatar: PublicUser["avatar"];
  readonly note: string | null;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      testID={`new-message-row-${userId}`}
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      className="flex-row items-center gap-[12px] px-gutter py-[10px] active:bg-fill-2"
    >
      <UserAvatar avatar={avatar} size={44} />
      <View className="min-w-0 flex-1">
        <Text numberOfLines={1} className="text-body font-semibold text-foreground">
          {title}
        </Text>
        {title !== subtitle && (
          <Text numberOfLines={1} className="text-label text-muted-foreground">
            {note === null ? subtitle : `${subtitle} · ${note}`}
          </Text>
        )}
      </View>
    </Pressable>
  );
}
