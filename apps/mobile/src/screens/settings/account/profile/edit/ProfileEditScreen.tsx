// 昵称 + 头像的统一编辑页（SIGLA-1633，父票 SIGLA-1628 / ADR-0189）。
//
// 页面只注入真实业务回调（读取到的本人资料 + 保存用例），自身不读 session / 不发 HTTP；
// 产品导航接线在 `ProfileEditRoute`（SIGLA-1631 的会话层）。
//
// 行为契约：
//   · 一次显式保存：只提交本次主动变更的字段（未改省略；昵称清空 = `null`）；
//   · 头像上传 / 移除立即生效（SIGLA-1963），独立于昵称 Save：不进草稿、不改 Save 状态、不触发离开护栏；
//   · 保存只在 `onSave` resolve 后采用服务端返回的资料作为新基线——失败保留全部输入并提示，不伪装已保存；
//   · 保存期间昵称只读、头像按钮禁用（底层 setter 也拒绝），避免迟到的成功覆盖这段输入；
//   · 普通返回（页头 / iOS 右滑 / Android 返回键）仅在确有未保存改动时弹「放弃 / 继续编辑」，无改动直接返回；
//   · 预览与资料页同一展示规则：有昵称 = 昵称 + @用户名，无昵称 = 只显示用户名；
//   · 身份切换 / 失交由 `identityScope` + `isIdentityCurrent` 表达；scope 变化即重挂草稿（旧草稿不投新身份）。
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { ProfileUpdate } from "@sigla/users";
import { USER_PROFILE_LIMITS } from "@sigla/users/shell";

import {
  BottomActionBar,
  Button,
  Field,
  FieldError,
  FormScrollView,
  Header,
  Screen,
  SettingsGroup,
  SettingsRow,
  TextareaField,
  Toggle,
} from "../../../../../ui";
import type { ProfileAvatarActions, ProfileAvatarProblem } from "./profileAvatarRules";
import { ProfileDiscardDialog } from "./ProfileDiscardDialog";
import {
  displayNameValueOf,
  type ProfileEditIssue,
  type ProfileEditSaved,
  type ProfileEditSubject,
} from "./profileEditRules";
import { ProfileIdentityPreview } from "./ProfileIdentityPreview";
import { useProfileEditDraft } from "./useProfileEditDraft";
import { useProfileEditLeaveGuard } from "./useProfileEditLeaveGuard";

export interface ProfileEditScreenProps {
  /** 当前会话的本人资料（username 必填）。 */
  readonly profile: ProfileEditSubject;
  /**
   * 钱包 + 会话版本（**非 token**，不含任何凭据）。变化 = 新身份：本屏内部按它换 `key` 重挂草稿，
   * 旧输入 / 旧在途请求都不会投到新 subject。父级切换会话时应同时更新 `profile` 与本值。
   */
  readonly identityScope: string;
  /** 真实保存用例：仅服务端确认成功后 resolve，返回保存后的昵称 / 头像（成为新基线）。 */
  readonly onSave: (update: ProfileUpdate) => Promise<ProfileEditSaved>;
  /** 保存成功后回调；容器可据此返回资料页。 */
  readonly onSaved?: (saved: ProfileEditSaved) => void;
  /**
   * 当前身份仍有效（父级维护，默认 true）。切钱包、会话失效等强制离开场景：
   * **先把本信号置 false，等这次 render 提交后再导航**（例如在 effect 里 `router.replace`），
   * 不要和 `setState(false)` 写在同一个 handler 里直接导航——那样本屏还没收到 false，脏态仍会拦。
   * false 时：脏态不再弹「放弃 / 继续编辑」、返回直接放行；在途保存的旧成功 / 失败一律丢弃。
   */
  readonly isIdentityCurrent?: boolean;
  /** 头像上传 / 移除（立即生效，容器注入；屏本身不发请求）。 */
  readonly avatarActions: ProfileAvatarActions;
}

export function ProfileEditScreen(props: ProfileEditScreenProps) {
  // 身份 scope 是草稿生命周期的边界：换 scope = 换一个 editor 实例，旧草稿与在途结果都留在旧实例。
  return <ProfileEditEditor key={props.identityScope} {...props} />;
}

function ProfileEditEditor({
  profile,
  identityScope,
  onSave,
  onSaved,
  isIdentityCurrent = true,
  avatarActions,
}: ProfileEditScreenProps) {
  const { i18n, t } = useLingui();
  const { bioMaxLength } = USER_PROFILE_LIMITS;
  const editor = useProfileEditDraft(profile, {
    onSave,
    onSaved,
    identityScope,
    isIdentityCurrent,
  });
  // 身份失效 = 强制离开：不拦返回。仅当身份仍有效时才用脏态 / 保存中挡普通返回。
  const leaveGuard = useProfileEditLeaveGuard(
    isIdentityCurrent && (editor.isDirty || editor.saving),
  );
  const discardOpen = leaveGuard.discardPromptVisible && editor.isDirty;

  const issueText: Record<ProfileEditIssue, string> = {
    tooLong: t`Use 40 characters or fewer.`,
    surroundingWhitespace: t`Remove the spaces at the beginning or end.`,
    invalidCharacters: t`This name contains characters that aren’t allowed.`,
  };
  const avatarProblemText: Record<ProfileAvatarProblem, string> = {
    tooLarge: t`Image must be 2 MB or smaller.`,
    unsupportedType: t`Use a JPG, PNG or WebP image.`,
    rateLimited: t`Too many requests. Try again later.`,
    failed: t`Couldn’t update your photo. Try again.`,
  };
  const avatarLocked = avatarActions.busy || editor.saving;
  const saveProblemText =
    editor.saveProblem === null
      ? null
      : editor.saveProblem.kind === "unconfirmed"
        ? t`We couldn’t confirm whether your changes were saved. Your edits are still here — try again or check your profile.`
        : editor.saveProblem.kind === "rateLimited"
          ? editor.saveProblem.retryAfterSeconds === undefined
            ? t`Too many attempts. Try again later.`
            : i18n._(
                msg({
                  message: `Too many attempts. Try again in ${ph({ seconds: editor.saveProblem.retryAfterSeconds })} seconds.`,
                  comment:
                    "Profile editor: 429 RATE_LIMITED with the Retry-After seconds supplied by the adapter.",
                }),
              )
          : editor.saveProblem.kind === "sessionExpired"
            ? t`Your profile session has expired. Sign in again.`
            : t`We couldn’t save your changes. Check your connection and try again.`;

  return (
    <Screen surface="grouped" underHeader>
      {/* 确认层打开时把表单整棵移出 a11y 树（iOS / Android 两套开关），读屏只留在 modal 内。 */}
      <View
        testID="profile-edit-content"
        className="flex-1"
        accessibilityElementsHidden={discardOpen}
        importantForAccessibility={discardOpen ? "no-hide-descendants" : "auto"}
      >
        <Header title={t`Edit profile`} />
        <FormScrollView
          contentInsetAdjustmentBehavior="automatic"
          className="flex-1"
          contentContainerClassName="px-gutter pb-7"
        >
          <View className="pt-4">
            <ProfileIdentityPreview
              username={profile.username}
              displayName={displayNameValueOf(editor.draft.displayName)}
              avatar={profile.avatar}
              address={profile.walletAddress}
              avatarBusy={avatarActions.busy}
            />
            <View className="mt-4 flex-row items-center justify-center gap-2">
              <Button
                testID="profile-avatar-upload"
                variant="secondary"
                size="small"
                disabled={avatarLocked}
                onPress={avatarActions.upload}
              >
                {t`Upload photo`}
              </Button>
              {profile.avatar.kind === "upload" && (
                <Button
                  testID="profile-avatar-remove"
                  variant="ghost"
                  size="small"
                  disabled={avatarLocked}
                  onPress={avatarActions.remove}
                >
                  {t`Remove`}
                </Button>
              )}
            </View>
            <Text className="mt-2 text-center font-normal text-label text-text-3">
              {t`Your photo is cropped to a circle and visible to everyone.`}
            </Text>
            {avatarActions.problem !== null && (
              <FieldError testID="profile-avatar-error" centered className="mt-2">
                {avatarProblemText[avatarActions.problem]}
              </FieldError>
            )}
          </View>

          <View className="mt-6">
            <Field
              testID="profile-edit-display-name"
              label={t`Display name`}
              mono={false}
              value={editor.draft.displayName}
              onChangeText={editor.setDisplayName}
              editable={editor.editable}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="done"
              onSubmitEditing={() => void editor.save()}
            />
            {editor.issue === null ? (
              <Text className="mx-1 mt-2 font-normal text-label text-text-3">
                {t`1–40 characters. Leave it empty to show only your username.`}
              </Text>
            ) : (
              <FieldError testID="profile-edit-display-name-error" className="mx-1 mt-2">
                {issueText[editor.issue]}
              </FieldError>
            )}
          </View>

          <View className="mt-6">
            <TextareaField
              testID="profile-edit-bio"
              label={t`Bio`}
              value={editor.draft.bio}
              onChangeText={editor.setBio}
              maxLength={bioMaxLength * 2}
              placeholder={t`Tell people what you trade.`}
            />
            {editor.bioIssue !== null && (
              <FieldError testID="profile-edit-bio-error" className="mx-1 mt-2">
                {t`Use 160 characters or fewer.`}
              </FieldError>
            )}
          </View>

          <View className="mt-6">
            <SettingsGroup title={t({ message: "Privacy", context: "privacy-section" })}>
              <SettingsRow
                testID="profile-edit-discoverable"
                label={t`Let people find me`}
                sub={t`When off, you won’t appear in search or recommendations. Anyone with a link to your profile, or who follows you, can still see it.`}
                control={
                  <Toggle
                    testID="profile-edit-discoverable-toggle"
                    on={editor.draft.discoverable}
                    onChange={editor.setDiscoverable}
                    disabled={!editor.editable}
                    accessibilityLabel={t`Let people find me`}
                  />
                }
              />
              <SettingsRow
                testID="profile-edit-show-stats"
                label={t`Show trading stats on profile`}
                sub={t`Your wallet address is shown with them, so people can link this username to your wallet. Once seen, it can’t be taken back.`}
                control={
                  <Toggle
                    testID="profile-edit-show-stats-toggle"
                    on={editor.draft.showTradingStats}
                    onChange={editor.setShowTradingStats}
                    disabled={!editor.editable}
                    accessibilityLabel={t`Show trading stats on profile`}
                  />
                }
              />
            </SettingsGroup>
          </View>

          {saveProblemText !== null && (
            <FieldError testID="profile-edit-save-error" size="lg" centered className="mt-6">
              {saveProblemText}
            </FieldError>
          )}
        </FormScrollView>

        <BottomActionBar variant="stack">
          <Button
            testID="profile-edit-save"
            variant="primary"
            size="large"
            full
            loading={editor.saving}
            disabled={!editor.canSave}
            onPress={() => void editor.save()}
          >
            {editor.saving ? t`Saving…` : t`Save`}
          </Button>
        </BottomActionBar>
      </View>

      {discardOpen && (
        <ProfileDiscardDialog
          discardDisabled={editor.saving}
          onKeepEditing={leaveGuard.keepEditing}
          onDiscard={leaveGuard.discardChanges}
        />
      )}
    </Screen>
  );
}
