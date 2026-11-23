// 手抄备份流程（SIGLA-1483 抽出，SIGLA-1485 复用）：解锁（一次 user presence 开原生备份会话）→ 原生展示 → 随机 3 格抽查。
// 备份屏与删除钱包屏（删除前的备份检查）共用。秘密两种：助记词（一格一个词）/ 导入私钥（16 格 × 4 位十六进制），
// 展示与抽查都在原生 view 里凭会话 id 取格，本组件只决定抽哪几格、只收 `passed`。
// 会话随本组件卸载 / 换会话结束（原生清零）；抽查失败回到展示页重抄，同一会话内重来不再弹认证。
import { useState } from "react";
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import {
  mnemonicDisplayHeight,
  MnemonicDisplayView,
  mnemonicVerifyHeight,
  MnemonicVerifyView,
  type BackupSession,
} from "../../../modules/sigla-key-vault/src";
import { useThemeColors } from "../../platform/theme/useThemeColors";
import { BottomActionBar, Button, Callout, FieldError, FormScrollView, Icon } from "../../ui";
import { pickQuizPositions } from "./backupQuiz";
import { useBackupSession } from "./useBackupSession";

/** 被备份的秘密：助记词钱包抄助记词，导入私钥钱包抄私钥。 */
export type BackupSecretKind = "phrase" | "privateKey";

type Step =
  | { readonly kind: "intro"; readonly notice: "sessionExpired" | null }
  | { readonly kind: "display"; readonly mismatch: boolean; readonly saveFailed?: boolean }
  | { readonly kind: "verify"; readonly attempt: number; readonly positions: number[] };

export function ManualBackupFlow({
  secret,
  openSession,
  onVerified,
  introNotice,
}: {
  readonly secret: BackupSecretKind;
  /** 开原生备份会话（过一次 user presence）。 */
  readonly openSession: () => Promise<BackupSession>;
  /** 抽查通过：调用方记录备份状态；reject = 没记上（回展示页可再抽一次，不再弹认证）。 */
  readonly onVerified: () => Promise<void>;
  /** 解锁页顶部的额外说明（如删除前的备份检查）。 */
  readonly introNotice?: string;
}) {
  const [step, setStep] = useState<Step>({ kind: "intro", notice: null });
  const { session, unlocking, failed, unlock, release } = useBackupSession();

  const sessionLost = () => {
    release();
    setStep({ kind: "intro", notice: "sessionExpired" });
  };

  switch (step.kind) {
    case "intro":
      return (
        <BackupIntro
          secret={secret}
          notice={step.notice}
          extraNotice={introNotice}
          unlocking={unlocking}
          failed={failed}
          onUnlock={() => unlock(openSession, () => setStep({ kind: "display", mismatch: false }))}
        />
      );
    case "display":
      return session === null ? null : (
        <SecretDisplayStep
          secret={secret}
          session={session}
          mismatch={step.mismatch}
          saveFailed={step.saveFailed === true}
          onSessionError={sessionLost}
          onWrittenDown={() =>
            setStep({
              kind: "verify",
              attempt: Date.now(),
              positions: pickQuizPositions(session.wordCount),
            })
          }
        />
      );
    case "verify":
      return session === null ? null : (
        <VerifyStep
          key={step.attempt}
          secret={secret}
          session={session}
          positions={step.positions}
          onSessionError={sessionLost}
          onBack={() => setStep({ kind: "display", mismatch: false })}
          onResult={(passed) => {
            if (!passed) {
              setStep({ kind: "display", mismatch: true });
              return;
            }
            onVerified().then(
              release,
              // 没记上：状态不假绿，回到展示页可再校验一次（会话仍在，不再弹认证）。
              () => setStep({ kind: "display", mismatch: false, saveFailed: true }),
            );
          }}
        />
      );
  }
}

function BackupIntro({
  secret,
  notice,
  extraNotice,
  unlocking,
  failed,
  onUnlock,
}: {
  readonly secret: BackupSecretKind;
  readonly notice: "sessionExpired" | null;
  readonly extraNotice: string | undefined;
  readonly unlocking: boolean;
  readonly failed: boolean;
  readonly onUnlock: () => void;
}) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const phrase = secret === "phrase";

  return (
    <>
      <FormScrollView className="flex-1" contentContainerClassName="gap-4 p-gutter">
        <Text accessibilityRole="header" className="text-headline font-bold text-foreground">
          {phrase ? t`Write down your recovery phrase` : t`Write down your private key`}
        </Text>
        {extraNotice !== undefined && (
          <Callout testID="backup-intro-notice" tone="warning" size="md">
            {extraNotice}
          </Callout>
        )}
        <View className="gap-2">
          {[
            phrase
              ? t`Write the words on paper, in order. Keep it somewhere safe and offline.`
              : t`Write the characters on paper, group by group, in order. Keep it somewhere safe and offline.`,
            phrase
              ? t`Anyone with these words can take your funds. Never share them, and never type them into a website.`
              : t`Anyone with this key can take your funds. Never share it, and never type it into a website.`,
            phrase
              ? t`Screenshots and screen recordings are blocked while the words are shown.`
              : t`Screenshots and screen recordings are blocked while the key is shown.`,
          ].map((line) => (
            <View key={line} className="flex-row gap-2">
              <Icon name="shield-checkmark-outline" size={16} color={colors.mutedForeground} />
              <Text className="font-normal flex-1 text-body leading-5 text-muted-foreground">
                {line}
              </Text>
            </View>
          ))}
        </View>
        {notice === "sessionExpired" && (
          <Text testID="backup-session-expired" className="font-normal text-body text-warning">
            {phrase
              ? t`For your security, the recovery phrase was hidden again. Unlock it to continue.`
              : t`For your security, the private key was hidden again. Unlock it to continue.`}
          </Text>
        )}
        {failed && (
          <FieldError testID="backup-unlock-error" size="lg">
            {phrase
              ? t`Couldn’t unlock the recovery phrase. Try again.`
              : t`Couldn’t unlock the private key. Try again.`}
          </FieldError>
        )}
      </FormScrollView>
      <BottomActionBar variant="stack">
        <Button
          loading={unlocking}
          testID="backup-show-phrase"
          variant="primary"
          size="large"
          full
          onPress={onUnlock}
        >
          {phrase ? t`Show recovery phrase` : t`Show private key`}
        </Button>
      </BottomActionBar>
    </>
  );
}

function SecretDisplayStep({
  secret,
  session,
  mismatch,
  saveFailed,
  onSessionError,
  onWrittenDown,
}: {
  readonly secret: BackupSecretKind;
  readonly session: BackupSession;
  readonly mismatch: boolean;
  readonly saveFailed: boolean;
  readonly onSessionError: () => void;
  readonly onWrittenDown: () => void;
}) {
  const { t } = useLingui();
  const phrase = secret === "phrase";
  return (
    <>
      <FormScrollView className="flex-1" contentContainerClassName="gap-4 p-gutter">
        <Text accessibilityRole="header" className="text-headline font-bold text-foreground">
          {phrase ? t`Your recovery phrase` : t`Your private key`}
        </Text>
        {mismatch && (
          <Callout testID="backup-verify-mismatch" tone="warning" size="md" alert>
            {phrase
              ? t`That didn’t match. Check the words you wrote down against this list, then try again.`
              : t`That didn’t match. Check the groups you wrote down against this list, then try again.`}
          </Callout>
        )}
        {saveFailed && (
          <FieldError testID="backup-save-error" size="lg">
            {t`Couldn’t save your backup status. Check the words once more to try again.`}
          </FieldError>
        )}
        <SecretGrid session={session} onSessionError={onSessionError} testID="backup-phrase" />
      </FormScrollView>
      <BottomActionBar variant="stack">
        <Button
          testID="backup-written-down"
          variant="primary"
          size="large"
          full
          onPress={onWrittenDown}
        >
          {t`I’ve written it down`}
        </Button>
      </BottomActionBar>
    </>
  );
}

/** 原生秘密格（只读展示）：备份展示页与导出页共用。 */
export function SecretGrid({
  session,
  onSessionError,
  testID,
}: {
  readonly session: BackupSession;
  readonly onSessionError: () => void;
  readonly testID: string;
}) {
  const colors = useThemeColors();
  return (
    <MnemonicDisplayView
      testID={testID}
      sessionId={session.sessionId}
      textColor={colors.foreground}
      mutedColor={colors.text3}
      surfaceColor={colors.card}
      onSessionError={onSessionError}
      style={{ height: mnemonicDisplayHeight(session.wordCount) }}
    />
  );
}

function VerifyStep({
  secret,
  session,
  positions,
  onSessionError,
  onBack,
  onResult,
}: {
  readonly secret: BackupSecretKind;
  readonly session: BackupSession;
  readonly positions: number[];
  readonly onSessionError: () => void;
  readonly onBack: () => void;
  readonly onResult: (passed: boolean) => void;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const phrase = secret === "phrase";
  const prompts = positions.map((position) =>
    phrase
      ? i18n._(
          msg({
            message: `Word #${ph({ number: position + 1 })}`,
            comment: "Recovery phrase check: asks the user to pick the word at this position.",
          }),
        )
      : i18n._(
          msg({
            message: `Group #${ph({ number: position + 1 })}`,
            comment:
              "Private key check: asks the user to pick the 4-character group at this position.",
          }),
        ),
  );
  return (
    <>
      <FormScrollView className="flex-1" contentContainerClassName="gap-4 p-gutter">
        <Text accessibilityRole="header" className="text-headline font-bold text-foreground">
          {phrase ? t`Confirm your recovery phrase` : t`Confirm your private key`}
        </Text>
        <Text className="font-normal text-body leading-5 text-muted-foreground">
          {phrase
            ? t`Select the right word for each position, using the copy you wrote down.`
            : t`Select the right group for each position, using the copy you wrote down.`}
        </Text>
        <MnemonicVerifyView
          testID="backup-verify"
          sessionId={session.sessionId}
          positions={positions}
          prompts={prompts}
          textColor={colors.foreground}
          mutedColor={colors.mutedForeground}
          surfaceColor={colors.fill2}
          accentColor={colors.primary}
          accentTextColor={colors.primaryForeground}
          onResult={(event) => onResult(event.nativeEvent.passed)}
          onSessionError={onSessionError}
          style={{ height: mnemonicVerifyHeight(positions.length) }}
        />
      </FormScrollView>
      <BottomActionBar variant="stack">
        <Button testID="backup-verify-back" variant="ghost" size="large" full onPress={onBack}>
          {phrase ? t`Show recovery phrase again` : t`Show private key again`}
        </Button>
      </BottomActionBar>
    </>
  );
}
