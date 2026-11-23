// 新建 / 编辑频道（SIGLA-2334，稿 `mobile-group-settings-channel`）：admin+。频道名命中保护词就地报错（`nameError`，
// 复用群名那句、换成 Channel names）；受众 = 全体成员 / staff，发言权 = 所有人 / staff（公告）；
// 默认频道受众锁定、不可删；删除先过系统确认。新建默认公告形态（受众全体、仅 staff 发言，同 web 表单）。
import { useRef, useState } from "react";
import { View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import {
  useGroupAdmin,
  type ChannelAudience,
  type ChannelPostPolicy,
  type GroupActionError,
  type GroupChannelView,
} from "@sigla/social";

import { notify } from "../../../../platform/feedback/feedback";
import { Field, Header, SettingsGroup, SettingsRow } from "../../../../ui";
import { useGroupAlert } from "./groupSettingsAlert";
import {
  GroupSettingsFrame,
  RadioRows,
  SettingsNote,
  SettingsScroll,
  type GroupSettingsContext,
} from "./groupSettingsFrame";
import { useGroupSettingsNav, useRouteParam } from "./groupSettingsHooks";

export function GroupChannelScreen() {
  const { t } = useLingui();
  const channelId = useRouteParam("channelId");
  return (
    <GroupSettingsFrame
      testID="group-settings-channel-screen"
      title={channelId === null ? t`New channel` : t`Channel`}
    >
      {(context) => {
        const channel =
          channelId === null
            ? null
            : (context.group.channels.find((item) => item.channelId === channelId) ?? null);
        // 编辑中的频道被删（别人删 / 刚删完）：回列表。
        if (channelId !== null && channel === null) return <ChannelGone />;
        return <ChannelForm key={channelId ?? "new"} context={context} channel={channel} />;
      }}
    </GroupSettingsFrame>
  );
}

function ChannelGone() {
  const { t } = useLingui();
  return (
    <>
      <Header title={t`Channel`} border={false} />
      <SettingsScroll>
        <SettingsNote>{t`This channel no longer exists.`}</SettingsNote>
      </SettingsScroll>
    </>
  );
}

function ChannelForm({
  context,
  channel,
}: {
  readonly context: GroupSettingsContext;
  readonly channel: GroupChannelView | null;
}) {
  const { t, i18n } = useLingui();
  const { userId, group } = context;
  const admin = useGroupAdmin(userId, group.groupId, true);
  const nav = useGroupSettingsNav(group.groupId);
  const alert = useGroupAlert();
  const [name, setName] = useState(channel?.name ?? "");
  const [audience, setAudience] = useState<ChannelAudience>(channel?.audience ?? "members");
  const [postPolicy, setPostPolicy] = useState<ChannelPostPolicy>(
    channel?.postPolicy ?? (channel === null ? "staff" : "everyone"),
  );
  const [error, setError] = useState<string | null>(null);
  // 防连点的进行中标记（不参与渲染，用 ref）。
  const saving = useRef(false);
  const lockAudience = channel?.isDefault === true;
  const errorText = (code: GroupActionError): string =>
    code === "PROTECTED_GROUP_NAME"
      ? t`This name isn’t available. Channel names can’t include protected words such as “Sigla”, “official” or “admin”.`
      : code === "CHANNEL_NAME_TAKEN"
        ? t`Names must be different from other channels in this group.`
        : code === "CHANNEL_LIMIT"
          ? t`This group already has the maximum channels.`
          : code === "INVALID_CHANNEL_NAME"
            ? t`Use up to 40 characters.`
            : t`Couldn’t save the channel. Try again.`;
  const submit = async () => {
    if (saving.current || name.trim() === "") return;
    saving.current = true;
    const result =
      channel === null
        ? await admin.createChannel({ name: name.trim(), audience, postPolicy })
        : await admin.updateChannel(channel.channelId, {
            ...(name.trim() === channel.name ? {} : { name: name.trim() }),
            ...(lockAudience || audience === channel.audience ? {} : { audience }),
            ...(postPolicy === channel.postPolicy ? {} : { postPolicy }),
          });
    saving.current = false;
    if (result !== null) {
      setError(errorText(result));
      return;
    }
    notify(channel === null ? t`Channel created.` : t`Channel updated.`);
    nav.back();
  };
  const remove = () => {
    if (channel === null) return;
    alert.confirm({
      title: i18n._(msg({ message: `Delete #${ph({ name: channel.name })}?` })),
      body: t`Everyone loses access to this channel and its messages. This can’t be undone.`,
      confirmLabel: t`Delete`,
      destructive: true,
      onConfirm: () => {
        void admin.deleteChannel(channel.channelId).then((code) => {
          if (code !== null) {
            notify(t`Couldn’t delete the channel. Try again.`, "error");
            return;
          }
          notify(t`Channel deleted.`);
          nav.back();
        });
      },
    });
  };

  return (
    <>
      <Header
        title={
          channel === null
            ? t`New channel`
            : i18n._(msg({ message: `#${ph({ name: channel.name })}` }))
        }
        border={false}
        rightLabel={channel === null ? t`Create` : t`Save`}
        onRightLabelPress={() => void submit()}
      />
      <SettingsScroll>
        <View className="gap-[7px]">
          <Field
            testID="group-settings-channel-name"
            label={t`Channel name`}
            mono={false}
            value={name}
            onChangeText={(next) => {
              setName(next);
              setError(null);
            }}
          />
          {error === null ? (
            <SettingsNote>
              {t`Up to 40 characters. Names must be different from other channels in this group.`}
            </SettingsNote>
          ) : (
            <SettingsNote tone="short" alert testID="group-settings-channel-error">
              {error}
            </SettingsNote>
          )}
        </View>
        <SettingsGroup
          caption={t`Who can see it`}
          {...(lockAudience
            ? { footer: t`The default channel is always visible to all members.` }
            : {})}
        >
          <RadioRows<ChannelAudience>
            testID="group-settings-channel-audience"
            value={audience}
            disabled={lockAudience}
            options={[
              {
                value: "members",
                label: t`All members`,
                sub:
                  group.visibility === "private"
                    ? t`Everyone in the group`
                    : t`Everyone in the group, and visitors in a public group`,
              },
              { value: "staff", label: t`Staff only`, sub: t`Moderators, admins and the owner` },
            ]}
            onChange={setAudience}
          />
        </SettingsGroup>
        <SettingsGroup caption={t`Who can post`}>
          <RadioRows<ChannelPostPolicy>
            testID="group-settings-channel-post"
            value={postPolicy}
            options={[
              { value: "everyone", label: t`Everyone`, sub: t`Anyone who can see it can post` },
              {
                value: "staff",
                label: t`Staff only`,
                sub: t`Members can read but not post. Use it for announcements.`,
              },
            ]}
            onChange={setPostPolicy}
          />
        </SettingsGroup>
        {channel !== null && !channel.isDefault && (
          <SettingsGroup>
            <SettingsRow
              testID="group-settings-channel-delete"
              label={t`Delete channel`}
              destructive
              onPress={remove}
            />
          </SettingsGroup>
        )}
      </SettingsScroll>
    </>
  );
}
