// 分享卡片的会话选择器（SIGLA-2145，mobile overlay `/share-dm`）：只列已接受会话；
// 选中即入队并 `replace` 进私信页，私信页就绪后发出（避免返回时再次看到选择器）。
import { useEffect } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import {
  useDmCardShareState,
  useDmInbox,
  useDmSession,
  type GroupInboxEntryView,
  type InboxEntryView,
} from "@sigla/social";
import { closeDmCardShare, queueDmCardForGroup, queueDmCardForPeer } from "@sigla/social/shell";

import { ScreenDemandBoundary } from "../../platform/navigation/ScreenDemandBoundary";
import { useScreenDemand } from "../../platform/navigation/screenDemandContext";
import { ScreenErrorBoundary } from "../../platform/navigation/ScreenErrorBoundary";
import { useDmPeer } from "../../platform/social/useDmPeer";
import { Header, Screen } from "../../ui";
import { UserAvatar } from "../users/UserAvatar";

export function DmShareScreen() {
  return (
    <ScreenErrorBoundary scope="dm">
      <ScreenDemandBoundary>
        <DmShareScreenBody />
      </ScreenDemandBoundary>
    </ScreenErrorBoundary>
  );
}

function DmShareScreenBody() {
  const { t } = useLingui();
  const router = useRouter();
  const demand = useScreenDemand();
  const session = useDmSession();
  const inbox = useDmInbox(session, demand);
  const { selecting } = useDmCardShareState();
  const conversations = inbox.entries.filter(
    (entry) => entry.folder === "primary" && entry.peerId !== null,
  );
  // 返回键 / 侧滑退出选择器：清掉这次分享意图，别让下次进屏还挂着一张旧卡。
  useEffect(() => () => closeDmCardShare(), []);

  const choose = (entry: InboxEntryView) => {
    if (selecting === null || entry.peerId === null) return;
    queueDmCardForPeer(entry.peerId, selecting);
    router.replace({ pathname: "/messages/[userId]", params: { userId: entry.peerId } });
  };
  const chooseGroup = (entry: GroupInboxEntryView) => {
    if (selecting === null) return;
    queueDmCardForGroup(entry.groupId, selecting);
    router.replace({ pathname: "/groups/[groupId]", params: { groupId: entry.groupId } });
  };

  return (
    <Screen surface="grouped" testID="dm-share-screen">
      <Header title={t`Send in a message`} />
      <ScrollView contentContainerClassName="px-gutter pt-2 pb-8">
        <Text className="text-caption text-text-3 pb-3">
          {t`Pick a conversation. The card is a snapshot of what you shared.`}
        </Text>
        {conversations.length === 0 ? (
          <View className="items-center py-10">
            <Text className="text-body text-text-3 text-center">
              {inbox.available && !inbox.synced
                ? t`Loading conversations…`
                : t`Start a conversation first, then share.`}
            </Text>
          </View>
        ) : (
          <View className="rounded-card bg-card overflow-hidden">
            {conversations.map((entry) => (
              <ShareRow key={entry.conversationId} entry={entry} onSelect={() => choose(entry)} />
            ))}
          </View>
        )}
        {inbox.groups.length > 0 && (
          <>
            <Text className="text-label text-text-3 px-gutter pt-5 pb-2">{t`Groups`}</Text>
            <View testID="dm-share-groups" className="rounded-card bg-card overflow-hidden">
              {inbox.groups.map((entry) => (
                <ShareGroupRow
                  key={entry.groupId}
                  entry={entry}
                  onSelect={() => chooseGroup(entry)}
                />
              ))}
            </View>
          </>
        )}
      </ScrollView>
    </Screen>
  );
}

function ShareGroupRow({
  entry,
  onSelect,
}: {
  readonly entry: GroupInboxEntryView;
  readonly onSelect: () => void;
}) {
  return (
    <Pressable
      testID={`dm-share-group-${entry.groupId}`}
      accessibilityRole="button"
      accessibilityLabel={entry.name}
      onPress={onSelect}
      className="flex-row items-center gap-3 px-gutter py-2.5 active:bg-fill-2"
    >
      <View className="bg-fill-2 rounded-full size-10 items-center justify-center">
        <Text className="text-body text-text-3">#</Text>
      </View>
      <Text numberOfLines={1} className="text-body min-w-0 flex-1 font-semibold text-foreground">
        {entry.name}
      </Text>
    </Pressable>
  );
}

function ShareRow({
  entry,
  onSelect,
}: {
  readonly entry: InboxEntryView;
  readonly onSelect: () => void;
}) {
  const peer = useDmPeer(entry.peerId ?? "");
  return (
    <Pressable
      testID={`dm-share-row-${entry.conversationId}`}
      accessibilityRole="button"
      accessibilityLabel={peer.name}
      onPress={onSelect}
      className="flex-row items-center gap-3 px-gutter py-2.5 active:bg-fill-2"
    >
      {peer.user === undefined ? (
        <View className="bg-fill-2 size-10 rounded-full" />
      ) : (
        <UserAvatar avatar={peer.user.avatar} size={40} />
      )}
      <View className="min-w-0 flex-1">
        <Text numberOfLines={1} className="text-body font-semibold text-foreground">
          {peer.name}
        </Text>
        {peer.user !== undefined && (
          <Text numberOfLines={1} className="text-label text-text-3">
            {`@${peer.user.username}`}
          </Text>
        )}
      </View>
    </Pressable>
  );
}
