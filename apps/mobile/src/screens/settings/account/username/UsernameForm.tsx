// 设名 / 改名表单本体（SIGLA-1632）：字段、占用提示、提交结果与离开确认。
//
// 边界（本阶段刻意不做）：
// - 不写昵称 / 头像（SIGLA-1633），不碰 ProfileScreen / Settings；
// - 不按本机时钟判断能不能改名：只展示服务端记录的时间，最终由提交裁决；
// - 占用查询不是预约：可用性只作提示，提交冲突留在当前输入并提示；
// - 不挂路由：真实容器（SIGLA-1631）把 ports 与退出回调注入进来。
import { useEffect, useRef } from "react";
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { formatDateTime } from "@sigla/shared-kernel";
import { USER_PROFILE_LIMITS } from "@sigla/users/shell";

import {
  BottomActionBar,
  Button,
  Field,
  FieldError,
  FormScrollView,
  Header,
  Screen,
  Toggle,
} from "../../../../ui";
import { announce } from "./announce";
import type { UsernameFormPorts } from "./username.types";
import { UsernameDiscardDialog } from "./UsernameDiscardDialog";
import { UsernameSubmissionNotice } from "./UsernameSubmissionNotice";
import { UsernameSummary } from "./UsernameSummary";
import { useUsernameForm } from "./useUsernameForm";
import { useUsernameLeaveGuard } from "./useUsernameLeaveGuard";

/** 服务端时间按原文解析；解析不了就不猜（不退回本机时钟）。 */
function serverDateTime(value: string | null, locale: string): string | null {
  if (value === null) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? formatDateTime(ms, locale) : null;
}

export interface UsernameFormProps {
  /** `first` = 未设名用户的设名步骤；`rename` = 已设名用户的独立改名。 */
  readonly mode: "first" | "rename";
  readonly currentUsername: string | null;
  /** 服务端记录的「下次可改名时间」（`UserProfile.usernameChangeAvailableAt`）；只展示。 */
  readonly usernameChangeAvailableAt: string | null;
  readonly identityScope: string;
  /** 父级身份是否仍有效：false 时禁发起写 / 核对、丢弃在途结果，并在 effect 中强制 `onExit`。 */
  readonly identityCurrent: boolean;
  readonly ports: UsernameFormPorts;
  readonly onDone?: (username: string) => void;
  readonly onExit: () => void;
  readonly testID: string;
}

export function UsernameForm({
  mode,
  currentUsername,
  usernameChangeAvailableAt,
  identityScope,
  identityCurrent,
  ports,
  onDone,
  onExit,
  testID,
}: UsernameFormProps) {
  const { i18n, t } = useLingui();
  const { usernameMinLength, usernameMaxLength } = USER_PROFILE_LIMITS;
  const form = useUsernameForm({
    currentUsername,
    identityScope,
    identityCurrent,
    ports,
    onDone,
  });
  const leaveGuard = useUsernameLeaveGuard({
    blocked: form.dirty && identityCurrent,
    forceExit: !identityCurrent,
    onExit,
  });
  const discardOpen = leaveGuard.discardPromptVisible;

  const nextChange = serverDateTime(usernameChangeAvailableAt, i18n.locale);
  const cooldownAt =
    form.submission.kind === "cooldown"
      ? serverDateTime(form.submission.retryAt, i18n.locale)
      : null;
  const showValidation = form.draft.length > 0 && form.validationIssue !== null;
  const showsNormalized = form.normalized !== null && form.normalized !== form.draft;

  const validationText = i18n._(
    msg({
      message: `Use ${ph({ min: usernameMinLength })}–${ph({ max: usernameMaxLength })} letters or numbers.`,
      comment: "Username form: format hint for the unique public username.",
    }),
  );
  const availabilityText =
    form.availability.kind === "checking"
      ? t`Checking availability…`
      : form.availability.kind === "available"
        ? t`Available right now.`
        : form.availability.kind === "unavailable"
          ? t`That username is unavailable.`
          : form.availability.kind === "checkFailed"
            ? t`Couldn’t check availability.`
            : null;
  const nextChangeText =
    nextChange === null
      ? null
      : i18n._(
          msg({
            message: `Server-recorded next username change time: ${ph({ dateTime: nextChange })}.`,
            comment:
              "Username form: the server-recorded next change time (may already be in the past; never recomputed locally).",
          }),
        );

  // 异步占用结果变化时播报（iOS VoiceOver 不读 Android-only 的 liveRegion）。
  // 去重 key 带候选名：先查 A 不可用、再查 B 也不可用时，第二次同样要播。
  const availabilityResult =
    form.availability.kind === "available" ||
    form.availability.kind === "unavailable" ||
    form.availability.kind === "checkFailed"
      ? form.availability
      : null;
  const availabilityAnnouncementKey =
    availabilityResult === null
      ? null
      : `${availabilityResult.kind}:${availabilityResult.candidate}`;
  const announcedAvailability = useRef<string | null>(null);
  useEffect(() => {
    if (availabilityAnnouncementKey === null || availabilityText === null) return;
    if (announcedAvailability.current === availabilityAnnouncementKey) return;
    announcedAvailability.current = availabilityAnnouncementKey;
    announce(availabilityText);
  }, [availabilityAnnouncementKey, availabilityText]);

  return (
    <Screen surface="grouped" underHeader testID={testID}>
      {/* 确认层打开时把表单整棵移出 a11y 树（iOS / Android 两套开关），读屏只留在 modal 内。 */}
      <View
        testID="username-content"
        className="flex-1"
        accessibilityElementsHidden={discardOpen}
        importantForAccessibility={discardOpen ? "no-hide-descendants" : "auto"}
      >
        <Header
          title={mode === "first" ? t`Choose a username` : t`Change username`}
          border={false}
        />
        <FormScrollView
          contentInsetAdjustmentBehavior="automatic"
          className="flex-1"
          contentContainerClassName="gap-4 px-gutter pb-6 pt-1"
        >
          <UsernameSummary
            mode={mode}
            currentUsername={currentUsername}
            nextChangeText={nextChangeText}
          />

          <View>
            <Field
              testID="username-input"
              label={t`Username`}
              value={form.draft}
              onChangeText={form.setDraft}
              onClear={() => form.setDraft("")}
              clearTestID="username-clear"
              onBlur={form.checkAvailability}
              onSubmitEditing={form.submit}
              editable={!form.pending && identityCurrent}
              autoCapitalize="none"
              autoCorrect={false}
              maxLength={usernameMaxLength}
              returnKeyType="done"
              mono={false}
              size="auth"
            />
            {showValidation && (
              <FieldError testID="username-validation" className="mt-2" size="lg">
                {validationText}
              </FieldError>
            )}
            {form.unchanged && (
              <Text testID="username-unchanged" className="mt-2 font-normal text-label text-text-3">
                {t`This is already your username.`}
              </Text>
            )}
            {form.availability.kind === "unavailable" ? (
              <FieldError testID="username-availability" className="mt-2" size="lg">
                {availabilityText}
              </FieldError>
            ) : (
              availabilityText !== null && (
                <Text
                  testID="username-availability"
                  className="mt-2 font-normal text-label text-text-3"
                >
                  {availabilityText}
                </Text>
              )
            )}
            {showsNormalized && (
              <Text
                testID="username-normalized"
                className="mt-2 font-normal text-label text-text-3"
              >
                {i18n._(
                  msg({
                    message: `Will be saved as @${ph({ username: form.normalized })}.`,
                    comment:
                      "Username form: preview of the server-side lowercase normalization of the typed handle.",
                  }),
                )}
              </Text>
            )}
            <Text className="mt-2 font-normal text-label text-text-3">
              {i18n._(
                msg({
                  message: `Use ${ph({ min: usernameMinLength })}–${ph({ max: usernameMaxLength })} letters or numbers, saved in lowercase. Checking availability doesn’t reserve the name; saving decides it.`,
                  comment:
                    "Username form: format rule plus the reminder that an availability check is not a reservation.",
                }),
              )}
            </Text>
          </View>

          {mode === "first" && (
            <View
              testID="username-show-stats"
              className="flex-row items-center gap-3 rounded-card bg-card px-4 py-3"
            >
              <View className="min-w-0 flex-1">
                <Text className="text-body font-bold text-foreground">
                  {t`Show trading stats on profile`}
                </Text>
                <Text className="mt-0.5 font-normal text-label text-text-3">
                  {t`Your wallet address is shown with them, so people can link this username to your wallet. Once seen, it can’t be taken back. You can change this later in Edit profile.`}
                </Text>
              </View>
              <Toggle
                testID="username-show-stats-toggle"
                on={form.showTradingStats}
                onChange={form.setShowTradingStats}
                disabled={form.pending || !identityCurrent}
                accessibilityLabel={t`Show trading stats on profile`}
              />
            </View>
          )}

          {mode === "rename" && (
            <Text className="font-normal text-label text-text-3">
              {t`After a change, your previous username stays reserved for 30 days.`}
            </Text>
          )}

          <UsernameSubmissionNotice
            submission={form.submission}
            cooldownAt={cooldownAt}
            onCheckAgain={form.retryVerification}
            onRetrySameName={form.retrySubmission}
          />

          {mode === "first" && (
            <>
              <Text className="font-normal text-label text-text-3">
                {t`You can leave this step and finish it later. Your wallet keeps working.`}
              </Text>
              <Button
                variant="link"
                size="regular"
                testID="username-exit"
                onPress={leaveGuard.requestExit}
                className="self-start"
              >
                {t`Set up later`}
              </Button>
            </>
          )}
        </FormScrollView>
        <BottomActionBar variant="stack">
          <Button
            testID="username-submit"
            size="large"
            full
            loading={form.pending}
            disabled={!form.canSubmit}
            onPress={form.submit}
          >
            {mode === "first" ? t`Set username` : t`Save username`}
          </Button>
        </BottomActionBar>
      </View>

      {discardOpen && (
        <UsernameDiscardDialog
          discardDisabled={form.pending}
          onKeepEditing={leaveGuard.keepEditing}
          onDiscard={leaveGuard.discardChanges}
        />
      )}
    </Screen>
  );
}
