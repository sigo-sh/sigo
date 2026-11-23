// 设名 / 改名屏的提交结果区（SIGLA-1632）：把 `UsernameSubmissionState` 翻译成文案与动作。
//
// 判据：
// - 409 `USERNAME_UNAVAILABLE` 含保留名，文案只说「不可用」，不声称被别人抢走；
// - 429 只用适配器给的 Retry-After 秒数，缺值就说「稍后重试」，不猜配额；
// - 未确认（响应丢失）保留原候选与「可能已保存」提示：可再核对 /me，也可显式重试**同名**；
//   不提供自动重发，也不允许把编辑后的另一个候选名当成重试目标。
import { useEffect, useRef } from "react";
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { Plural, Trans, useLingui } from "@lingui/react/macro";

import { USER_PROFILE_LIMITS } from "@sigla/users/shell";

import { Button, Callout, FieldError } from "../../../../ui";
import { announce } from "./announce";
import type { UsernameSubmissionState } from "./useUsernameForm";

interface UsernameSubmissionNoticeProps {
  readonly submission: UsernameSubmissionState;
  /** 冷却 retryAt 已按 locale 格式化（完整日期 + 时间）；null = 解析不了。 */
  readonly cooldownAt: string | null;
  readonly onCheckAgain: () => void;
  readonly onRetrySameName: () => void;
}

export function UsernameSubmissionNotice({
  submission,
  cooldownAt,
  onCheckAgain,
  onRetrySameName,
}: UsernameSubmissionNoticeProps) {
  const { i18n, t } = useLingui();
  const { usernameMinLength, usernameMaxLength } = USER_PROFILE_LIMITS;
  const unconfirmedCandidate = submission.kind === "unconfirmed" ? submission.candidate : null;
  const unconfirmedBody =
    unconfirmedCandidate === null
      ? ""
      : i18n._(
          msg({
            message: `@${ph({ username: unconfirmedCandidate })} may still have been saved. Check your profile again, or retry the same username.`,
            comment:
              "Username form: a lost write response. The original candidate may still have been committed.",
          }),
        );
  const retrySameNameLabel =
    unconfirmedCandidate === null
      ? ""
      : i18n._(
          msg({
            message: `Retry @${ph({ username: unconfirmedCandidate })}`,
            comment: "Username form: explicit same-target retry after an unconfirmed save.",
          }),
        );

  // 异步核对结果变化时播报（iOS VoiceOver 不读 Android-only 的 liveRegion）。
  // 去重 key 带候选名 / 状态：同一候选再次核对也要能播，A→B 更必须各播一次。
  const announcementKey =
    submission.kind === "verifying" || submission.kind === "unconfirmed"
      ? `${submission.kind}:${submission.candidate}`
      : submission.kind === "rejected" && submission.reason === "sessionExpired"
        ? "sessionExpired"
        : null;
  const announcement =
    submission.kind === "verifying"
      ? t`Checking your profile to confirm the change…`
      : submission.kind === "unconfirmed"
        ? t`We couldn’t confirm the save.`
        : submission.kind === "rejected" && submission.reason === "sessionExpired"
          ? t`Your profile session has expired.`
          : null;
  const announced = useRef<string | null>(null);
  useEffect(() => {
    if (announcementKey === null || announcement === null) return;
    if (announced.current === announcementKey) return;
    announced.current = announcementKey;
    announce(announcement);
  }, [announcementKey, announcement]);

  if (submission.kind === "idle" || submission.kind === "saving" || submission.kind === "saved")
    return null;

  if (submission.kind === "verifying") {
    return (
      <Text testID="username-submission" className="font-normal text-label text-text-3">
        {t`Checking your profile to confirm the change…`}
      </Text>
    );
  }

  if (submission.kind === "unconfirmed") {
    return (
      <Callout
        testID="username-submission"
        tone="warning"
        size="md"
        icon
        alert
        title={t`We couldn’t confirm the save.`}
        footer={
          <View className="flex-row gap-2">
            <Button
              variant="secondary"
              size="regular"
              testID="username-check-status"
              onPress={onCheckAgain}
            >
              {t`Check again`}
            </Button>
            <Button
              variant="secondary"
              size="regular"
              testID="username-retry-same"
              onPress={onRetrySameName}
            >
              {retrySameNameLabel}
            </Button>
          </View>
        }
      >
        {unconfirmedBody}
      </Callout>
    );
  }

  if (submission.kind === "rejected" && submission.reason === "unavailable") {
    return (
      <FieldError testID="username-submission" size="lg">
        {t`That username is unavailable. Choose another one.`}
      </FieldError>
    );
  }

  if (submission.kind === "rejected" && submission.reason === "validation") {
    return (
      <FieldError testID="username-submission" size="lg">
        {i18n._(
          msg({
            message: `The server didn’t accept this username. Use ${ph({ min: usernameMinLength })}–${ph({ max: usernameMaxLength })} letters or numbers.`,
            comment: "Username form: server-side VALIDATION_ERROR for the submitted username.",
          }),
        )}
      </FieldError>
    );
  }

  if (submission.kind === "rejected" && submission.reason === "sessionExpired") {
    return (
      <Callout
        testID="username-submission"
        tone="warning"
        size="md"
        icon
        alert
        title={t`Your profile session has expired.`}
      >
        {t`Sign in again from Settings to change your username.`}
      </Callout>
    );
  }

  if (submission.kind === "rateLimited") {
    return (
      <FieldError testID="username-submission" size="lg">
        {submission.retryAfterSeconds === null ? (
          t`Too many attempts. Try again later.`
        ) : (
          <Trans>
            Too many attempts. Try again in{" "}
            <Plural value={submission.retryAfterSeconds} one="# second" other="# seconds" />.
          </Trans>
        )}
      </FieldError>
    );
  }

  // cooldown
  return (
    <FieldError testID="username-submission" size="lg">
      {cooldownAt === null
        ? t`Your username is still in its 14-day change cooldown.`
        : i18n._(
            msg({
              message: `Your username is still in its 14-day change cooldown. Server-recorded next change time: ${ph({ dateTime: cooldownAt })}.`,
              comment: "Username form: server-side USERNAME_COOLDOWN rejection with retryAt.",
            }),
          )}
    </FieldError>
  );
}
