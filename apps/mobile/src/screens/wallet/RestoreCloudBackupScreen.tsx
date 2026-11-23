// 从云备份恢复（ADR-0183 决策 6 · 稿 `backup.jsx` `RestoreAllScreen`）：首次使用 / 添加账户 → 从 iCloud 恢复 → 看一眼云端有什么
// （明文头里的条目数与更新时间，输入密码前就能读）→ 输一次备份密码 → 原生全部解密导入、重建派生账户 → 结果页。无勾选。
// - 密码只在原生密码输入 view 里，本屏只收「空 / 非空」；提交时换一个句柄交给账户切换命令，由命令释放。
// - 账户名、助记词名、隐藏状态原样回来；已在列表的跳过，列表满额 ⇒ 余下 skipped；伪造 / 篡改的条目被拒并计数。
// - 错误密码与文件被篡改是同一个失败、同一句提示（不给暴力破解者任何可区分信息）。
// - agent（交易授权 key）不在备份里：恢复出的账户在本机都没有 agent，要重新开启交易（builder fee 授权在链上，不用重签）。
// - 恢复成功即本机开着云备份（钉上那套备份密钥），之后的新增照样进同一套备份。
import { useRef, useState } from "react";
import { Text, View } from "react-native";
import { Plural, useLingui } from "@lingui/react/macro";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";

import type { RestoreFromCloudOutcome } from "@sigla/account";
import { AccountSwitchError, classifyWalletError } from "@sigla/account/shell";
import type { CloudBackupListing, CloudBackupUnavailableReason } from "@sigla/wallet";
import { cloudBackupSummary } from "@sigla/wallet/shell";

import {
  passwordInputHeight,
  PasswordInputView,
  type PasswordInputViewHandle,
} from "../../../modules/sigla-key-vault/src";
import { accountSwitcher } from "../../platform/auth/accountSwitch";
import {
  cloudBackupQueryKeys,
  useCloudBackupListing,
} from "../../platform/key-vault/cloudBackupQueries";
import { useThemeColors } from "../../platform/theme/useThemeColors";
import {
  BottomActionBar,
  Button,
  FieldError,
  FormScrollView,
  Header,
  IconHero,
  LoadingPanel,
  Row,
  Screen,
} from "../../ui";
import { useReportAccountSwitchRejection } from "../portfolio/useReportAccountSwitchRejection";
import { CloudUnavailableNotice } from "./CloudBackupFlow";
import { CLOUD_UNAVAILABLE_HINTS } from "./cloudUnavailableHints";
import { DeviceNotSecureNotice } from "./DeviceNotSecureNotice";

type Done = Extract<
  RestoreFromCloudOutcome,
  { outcome: "restored" | "existing" | "nothingToRestore" }
>;

export function RestoreCloudBackupScreen() {
  const { t } = useLingui();
  const router = useRouter();
  const listing = useCloudBackupListing();
  const [done, setDone] = useState<Done | null>(null);

  return (
    <Screen surface="plain">
      <Header title={t`Restore from cloud backup`} />
      {done !== null ? (
        <RestoreResults done={done} onContinue={router.back} />
      ) : listing.data === undefined && !listing.isError ? (
        <LoadingPanel fill />
      ) : listing.data === undefined || !listing.data.ok ? (
        // 非业务拒绝的失败（用户在 Drive 授权面取消、清单读取中途文件消失…）：可重试，不卡转圈
        listing.data?.ok === false && listing.data.reason === "cloudUnavailable" ? (
          <CloudUnavailableNotice
            reason={listing.data.unavailable}
            onRetry={() => void listing.refetch()}
          />
        ) : (
          <View testID="restore-unreachable" className="flex-1 gap-3 p-gutter">
            <Text className="font-normal text-body leading-5 text-muted-foreground">
              {t`Couldn’t reach the cloud. Check your connection and try again.`}
            </Text>
            <Button variant="ghost" size="large" full onPress={() => void listing.refetch()}>
              {t`Try again`}
            </Button>
          </View>
        )
      ) : !listing.data.listing.keyFile ? (
        <Text
          testID="restore-none"
          className="font-normal p-gutter text-body leading-5 text-muted-foreground"
        >
          {t`No Sigla backup found in this cloud account.`}
        </Text>
      ) : (
        <RestorePassword listing={listing.data.listing} onDone={setDone} />
      )}
    </Screen>
  );
}

type Failure =
  | { readonly kind: "wrongPassword" | "unsupported" | "notFound" | "unreachable" | "failed" }
  | { readonly kind: "unavailable"; readonly reason: CloudBackupUnavailableReason }
  | { readonly kind: "limitReached" };

function RestorePassword({
  listing,
  onDone,
}: {
  readonly listing: CloudBackupListing;
  readonly onDone: (done: Done) => void;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const queryClient = useQueryClient();
  const reportGateRejection = useReportAccountSwitchRejection();
  const input = useRef<PasswordInputViewHandle | null>(null);
  const [filled, setFilled] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [deviceRejection, setDeviceRejection] = useState<
    "deviceNotSecure" | "securityLevelRefused" | null
  >(null);
  const summary = cloudBackupSummary(listing);

  const submit = async () => {
    const field = input.current;
    if (field === null) return;
    const handle = await field.stage();
    const outcome = await accountSwitcher.restoreFromCloud({ handle });
    await queryClient.invalidateQueries({ queryKey: cloudBackupQueryKeys.listing });
    switch (outcome.outcome) {
      case "restored":
      case "existing":
      case "nothingToRestore":
        onDone(outcome);
        return;
      case "limitReached":
        setFailure({ kind: "limitReached" });
        return;
      case "rejected":
        switch (outcome.reason) {
          case "deviceNotSecure":
          case "securityLevelRefused":
            setDeviceRejection(outcome.reason);
            return;
          case "cloudUnavailable":
            // 恢复时取消 Google Drive 授权等：按原因引导，留在本屏重输密码即可重试（SIGLA-1497）
            setFailure({ kind: "unavailable", reason: outcome.unavailable });
            return;
          case "decryptionFailed":
            setFailure({ kind: "wrongPassword" });
            return;
          case "backupUnsupported":
            setFailure({ kind: "unsupported" });
            return;
          case "backupNotFound":
            setFailure({ kind: "notFound" });
            return;
          case "cloudUnreachable":
            setFailure({ kind: "unreachable" });
            return;
        }
    }
  };

  const restore = () => {
    if (restoring || !filled) return;
    setRestoring(true);
    setFailure(null);
    submit()
      .catch((error: unknown) => {
        if (classifyWalletError(error) === "userRejected") return;
        if (error instanceof AccountSwitchError) reportGateRejection(error);
        else setFailure({ kind: "failed" });
      })
      .finally(() => setRestoring(false));
  };

  if (deviceRejection !== null) {
    return (
      <DeviceNotSecureNotice reason={deviceRejection} onRetry={() => setDeviceRejection(null)} />
    );
  }

  return (
    <>
      <FormScrollView className="flex-1" contentContainerClassName="gap-4 p-gutter">
        <Text className="font-normal text-body leading-5 text-muted-foreground">
          {t`We found a Sigla backup in your cloud account. Enter your backup password to restore everything in it.`}
        </Text>
        <View testID="restore-summary" className="rounded-card bg-fill-2 px-4 py-2">
          {summary.updatedAt !== undefined && (
            <Row
              mono={false}
              label={t`Last updated`}
              value={i18n.date(new Date(summary.updatedAt), { dateStyle: "medium" })}
            />
          )}
          <Row mono={false} label={t`Recovery phrases`} value={String(summary.phrases)} />
          {summary.keys > 0 && (
            <Row mono={false} label={t`Private keys`} value={String(summary.keys)} />
          )}
        </View>
        <PasswordInputView
          testID="restore-password"
          ref={input}
          mode="enter"
          placeholder={t`Backup password`}
          textColor={colors.foreground}
          placeholderColor={colors.text3}
          surfaceColor={colors.fill2}
          onPasswordState={(event) => setFilled(event.nativeEvent.valid)}
          style={{ height: passwordInputHeight("enter") }}
        />
        {failure !== null && (
          <FieldError testID="restore-error" size="lg">
            {failure.kind === "wrongPassword"
              ? t`Couldn’t unlock this backup. Check the password and try again.`
              : failure.kind === "unsupported"
                ? t`This backup was made by a newer version of Sigla. Update the app and try again.`
                : failure.kind === "notFound"
                  ? t`The backup is no longer in the cloud.`
                  : failure.kind === "limitReached"
                    ? t`Your account list is full. Remove an account, then try again.`
                    : failure.kind === "unreachable"
                      ? t`Couldn’t reach the cloud. Check your connection and try again.`
                      : failure.kind === "unavailable"
                        ? i18n._(CLOUD_UNAVAILABLE_HINTS[failure.reason])
                        : t`Couldn’t restore the backup. Try again.`}
          </FieldError>
        )}
        <Text className="font-normal text-label leading-[18px] text-text-3">
          {t`Account names and hidden accounts are restored as they were. Accounts already on this device won’t be duplicated.`}
        </Text>
      </FormScrollView>
      <BottomActionBar variant="stack">
        <Button
          loading={restoring}
          testID="restore-submit"
          variant="primary"
          size="large"
          full
          disabled={!filled}
          onPress={restore}
        >
          {t`Restore`}
        </Button>
      </BottomActionBar>
    </>
  );
}

function RestoreResults({
  done,
  onContinue,
}: {
  readonly done: Done;
  readonly onContinue: () => void;
}) {
  const { t } = useLingui();
  const restored = done.outcome === "restored" ? done.addresses.length : 0;
  const skipped = done.outcome === "restored" ? done.skipped : 0;
  return (
    <>
      <FormScrollView className="flex-1" contentContainerClassName="gap-4 p-gutter">
        <View testID="restore-done" className="items-center gap-3 pt-4">
          {/* 内嵌 Text 只为挂 testID，字号 / 颜色继承 IconHero 的标题与正文 */}
          <IconHero
            icon="checkmark"
            tone="long"
            size="lg"
            title={
              <Text testID="restore-done-title">
                {done.outcome === "restored" ? (
                  <Plural value={restored} one="# account restored" other="# accounts restored" />
                ) : done.outcome === "existing" ? (
                  t`Already on this device`
                ) : (
                  t`Nothing to restore`
                )}
              </Text>
            }
          >
            {done.outcome === "restored" ? (
              <Text testID="restore-enable-trading-hint">
                {t`Trading keys aren’t part of backups. Enable trading again on each account to place orders — your builder fee approval carries over.`}
              </Text>
            ) : undefined}
          </IconHero>
          {skipped > 0 && (
            <FieldError testID="restore-skipped" size="lg" centered>
              <Plural
                value={skipped}
                one="# more account didn’t fit in your account list. Remove an account, then restore again."
                other="# more accounts didn’t fit in your account list. Remove an account, then restore again."
              />
            </FieldError>
          )}
          {done.rejectedEntries > 0 && (
            <FieldError testID="restore-rejected" size="lg" centered>
              <Plural
                value={done.rejectedEntries}
                one="# item in the backup couldn’t be verified and was skipped. It may have been tampered with."
                other="# items in the backup couldn’t be verified and were skipped. They may have been tampered with."
              />
            </FieldError>
          )}
        </View>
      </FormScrollView>
      <BottomActionBar variant="stack">
        <Button testID="restore-continue" variant="primary" size="large" full onPress={onContinue}>
          {t`Continue`}
        </Button>
      </BottomActionBar>
    </>
  );
}
