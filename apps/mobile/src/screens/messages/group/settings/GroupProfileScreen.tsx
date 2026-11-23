// 群资料（SIGLA-2334，稿 `mobile-group-settings-profile`）：Group settings → Profile（自建群 admin+ 可编辑）/
// About（成员、moderator、自动群与官方群只读）。群名命中保护词就地报原因；公开 ⇄ 私密（私密 → 公开先过系统确认：
// 待审申请自动批准、邀请链接全部作废）；私密可开入群审批。简介 ≤ 300 字。
import { useRef, useState } from "react";
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import {
  useGroupAdmin,
  useGroupInviteAdmin,
  type GroupActionError,
  type GroupVisibility,
} from "@sigla/social";
import { GROUP_DESCRIPTION_MAX_LENGTH, groupRuleLinesOf } from "@sigla/social/shell";

import { notify } from "../../../../platform/feedback/feedback";
import {
  Button,
  Card,
  Field,
  Header,
  SettingsGroup,
  SettingsRow,
  TextareaField,
  Toggle,
} from "../../../../ui";
import { useGroupAlert } from "./groupSettingsAlert";
import {
  GroupSettingsFrame,
  RadioRows,
  SettingsNote,
  SettingsScroll,
  type GroupSettingsContext,
} from "./groupSettingsFrame";
import { usePeerHandle } from "./groupSettingsHooks";
import { GroupHero } from "./GroupSettingsScreen";
import { pickGroupIcon } from "./pickGroupIcon";

export function GroupProfileScreen() {
  const { t } = useLingui();
  return (
    <GroupSettingsFrame testID="group-settings-profile-screen" title={t`Profile`}>
      {(context) =>
        context.ability.canEdit ? (
          <ProfileEditor key={context.group.groupId} context={context} />
        ) : (
          <ProfileAbout context={context} />
        )
      }
    </GroupSettingsFrame>
  );
}

function ProfileEditor({ context }: { readonly context: GroupSettingsContext }) {
  const { t, i18n } = useLingui();
  const { userId, group } = context;
  const admin = useGroupAdmin(userId, group.groupId, true);
  const invites = useGroupInviteAdmin(group.groupId, group.visibility === "private");
  const alert = useGroupAlert();
  const initialApproval = group.approvalRequired === true;
  const [name, setName] = useState(group.name);
  const [description, setDescription] = useState(group.description ?? "");
  const [visibility, setVisibility] = useState<GroupVisibility>(group.visibility);
  const [approval, setApproval] = useState(initialApproval);
  const [nameError, setNameError] = useState<"protected" | "invalid" | null>(null);
  // 防连点的进行中标记（不参与渲染，用 ref）。
  const saving = useRef(false);
  const [iconBusy, setIconBusy] = useState(false);

  const nameChanged = name.trim() !== group.name;
  const descriptionChanged = description.trim() !== (group.description ?? "");
  const visibilityChanged = visibility !== group.visibility;
  const approvalChanged = visibility === "private" && approval !== initialApproval;
  const dirty = nameChanged || descriptionChanged || visibilityChanged || approvalChanged;
  const visibilityNote =
    visibility === "public"
      ? visibilityChanged
        ? t`Switching to public lists the group in Discover and lets anyone read and join. Pending join requests are approved and all invite links stop working.`
        : t`Anyone can find, read and join this group.`
      : visibilityChanged
        ? t`Switching to private removes the group from Discover. Visitors can no longer read it; members stay.`
        : t`Only people with an invite link can join. The group isn’t listed in Discover.`;

  const failed = (error: GroupActionError | null): boolean => {
    if (error === null) return false;
    if (error === "PROTECTED_GROUP_NAME") setNameError("protected");
    else if (error === "INVALID_GROUP_NAME") setNameError("invalid");
    else if (error === "INVALID_DESCRIPTION")
      notify(t`Descriptions can be up to 300 characters.`, "error");
    else if (error === "FORBIDDEN") notify(t`Only admins can do that.`, "error");
    else notify(t`Couldn’t save the change. Try again.`, "error");
    return true;
  };
  /** 先改名（保护词就地报错），再一次性提交简介 / 可见性 / 审批；任一步失败即停。 */
  const persist = async (): Promise<boolean> => {
    if (nameChanged && failed(await admin.rename(name.trim()))) return false;
    if (!descriptionChanged && !visibilityChanged && !approvalChanged) return true;
    const error = await admin.updateProfile({
      ...(descriptionChanged ? { description: description.trim() || null } : {}),
      ...(visibilityChanged ? { visibility } : {}),
      ...(visibility === "private" && (approvalChanged || visibilityChanged)
        ? { approvalRequired: approval }
        : {}),
    });
    return !failed(error);
  };
  const save = async () => {
    if (!dirty || saving.current) return;
    saving.current = true;
    const saved = await persist();
    saving.current = false;
    if (saved) notify(t`Group profile updated.`);
  };
  const pickVisibility = (next: GroupVisibility) => {
    // 私密 → 公开先过系统确认（稿 alert）：待审申请自动批准、邀请链接全部作废。
    if (next === "public" && group.visibility === "private" && visibility === "private") {
      const pending = invites.requests.length;
      alert.confirm({
        title: i18n._(msg({ message: `Make ${ph({ name: group.name })} public?` })),
        body:
          pending === 0
            ? t`Anyone can find, read and join it. All invite links will stop working.`
            : pending === 1
              ? t`Anyone can find, read and join it. The pending join request will be approved, and all invite links will stop working.`
              : i18n._(
                  msg({
                    message: `Anyone can find, read and join it. The ${ph({ pending: i18n.number(pending) })} pending join requests will be approved, and all invite links will stop working.`,
                  }),
                ),
        confirmLabel: t`Make public`,
        onConfirm: () => setVisibility("public"),
      });
      return;
    }
    setVisibility(next);
  };
  const uploadIcon = async () => {
    setIconBusy(true);
    const picked = await pickGroupIcon();
    const error = picked.kind === "ready" ? await admin.uploadIcon(picked.icon) : null;
    setIconBusy(false);
    if (picked.kind === "too-small") notify(t`Use a square image at least 256 × 256.`, "error");
    else if (picked.kind === "failed")
      notify(t`That image couldn’t be used. Try another one.`, "error");
    else if (picked.kind === "ready")
      notify(
        error === null ? t`Group icon updated.` : t`Couldn’t upload the icon. Try again.`,
        error === null ? undefined : "error",
      );
  };

  return (
    <>
      <Header
        title={t`Profile`}
        border={false}
        rightLabel={t`Save`}
        onRightLabelPress={() => void save()}
      />
      <SettingsScroll>
        <View className="items-center gap-1">
          <GroupHero userId={userId} group={group} size={88} kind={false} />
          <Button
            testID="group-settings-icon-upload"
            variant="secondary"
            size="small"
            loading={iconBusy}
            className="mt-3"
            onPress={() => void uploadIcon()}
          >
            {t`Upload icon`}
          </Button>
          <Text className="mt-1.5 text-label text-text-3">{t`Square image, at least 256 × 256.`}</Text>
        </View>
        <View className="gap-[7px]">
          <Field
            testID="group-settings-name"
            label={t`Group name`}
            mono={false}
            value={name}
            onChangeText={(next) => {
              setName(next);
              setNameError(null);
            }}
          />
          {nameError === null ? (
            <SettingsNote>{t`1–40 visible characters.`}</SettingsNote>
          ) : (
            <SettingsNote tone="short" alert testID="group-settings-name-error">
              {nameError === "protected"
                ? t`This name isn’t available. Group names can’t include protected words such as “Sigla”, “official” or “admin”.`
                : t`Use 1–40 visible characters.`}
            </SettingsNote>
          )}
        </View>
        <TextareaField
          testID="group-settings-description"
          label={t`Description`}
          placeholder={t`What is this group about?`}
          value={description}
          maxLength={GROUP_DESCRIPTION_MAX_LENGTH}
          variant="box"
          footer={t`Shown at the top of the group and on invite pages.`}
          onChangeText={setDescription}
        />
        <SettingsGroup caption={t`Visibility`} footer={visibilityNote}>
          <RadioRows<GroupVisibility>
            testID="group-settings-visibility"
            value={visibility}
            options={[
              { value: "public", label: t`Public`, sub: t`Anyone can join` },
              { value: "private", label: t`Private`, sub: t`Invite link only` },
            ]}
            onChange={pickVisibility}
          />
        </SettingsGroup>
        {visibility === "private" && (
          <SettingsGroup>
            <SettingsRow
              testID="group-settings-approval"
              label={t`Require approval`}
              sub={t`People who use the link ask to join; a moderator approves.`}
              control={
                <Toggle
                  on={approval}
                  onChange={setApproval}
                  accessibilityLabel={t`Require approval`}
                  testID="group-settings-approval-control"
                />
              }
            />
          </SettingsGroup>
        )}
      </SettingsScroll>
    </>
  );
}

function ProfileAbout({ context }: { readonly context: GroupSettingsContext }) {
  const { t, i18n } = useLingui();
  const { userId, group, ability } = context;
  const admin = useGroupAdmin(userId, group.groupId, !ability.managed);
  const ownerId = admin.members.find((member) => member.role === "owner")?.userId ?? "";
  const owner = usePeerHandle(ownerId);
  const rules = groupRuleLinesOf(group.rules);
  return (
    <>
      <Header title={t`About`} border={false} />
      <SettingsScroll>
        <GroupHero userId={userId} group={group} size={88} kind={false} />
        <SettingsGroup
          footer={
            ability.managed
              ? t`Sigla runs this group and sets its channels and rules.`
              : t`Only admins and the owner can change the group profile.`
          }
        >
          <SettingsRow
            label={t`Visibility`}
            value={group.visibility === "public" ? t`Public` : t`Private`}
          />
          {group.visibility === "private" && !ability.managed && (
            <SettingsRow
              label={t`Join approval`}
              value={
                group.approvalRequired === true
                  ? t`On`
                  : t({ message: "Off", context: "toggle-value" })
              }
            />
          )}
          <SettingsRow label={t`Owner`} value={ability.managed ? t`Sigla` : owner.handle} />
          <SettingsRow label={t`Members`} value={i18n.number(group.memberCount)} />
        </SettingsGroup>
        {rules.length > 0 && (
          <View className="gap-[7px]">
            <Text className="px-gutter text-label font-semibold uppercase tracking-wide text-text-3">
              {t`Group rules`}
            </Text>
            <Card pad="none" radius="grouped">
              <View className="gap-2 px-gutter py-3">
                {rules.map((rule, index) => (
                  <View key={rule} className="flex-row gap-2">
                    <Text className="text-body text-text-3">{`${index + 1}.`}</Text>
                    <Text className="min-w-0 flex-1 text-body text-foreground">{rule}</Text>
                  </View>
                ))}
              </View>
            </Card>
          </View>
        )}
      </SettingsScroll>
    </>
  );
}
