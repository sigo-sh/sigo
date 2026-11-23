// 导出本地钱包秘密（ADR-0177，SIGLA-1485 · spec US 59）：`?vaultId=` 查看助记词 / `?address=` 查看单账户私钥。
// 解锁 = 一次 user presence 开原生展示会话；秘密只在原生 view 里渲染（截屏 / 录屏得空白、不可选中），
// JS 只拿会话 id 与格数。会话随本屏卸载结束（原生清零）。
// 私钥可复制（ADR-0213）：复制在原生侧完成、私钥不进 JS；助记词不可复制。版式照稿 mobile-wallet-export（SIGLA-1775）。
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useLocalSearchParams, useRouter } from "expo-router";

import {
  PRIVATE_KEY_DISPLAY_HEIGHT,
  PrivateKeyDisplayView,
  type BackupSession,
} from "../../../modules/sigla-key-vault/src";
import {
  beginBackupSession,
  beginKeyExportSession,
  copyExportedPrivateKey,
} from "../../platform/key-vault/localWallets";
import { useThemeColors } from "../../platform/theme/useThemeColors";
import {
  BottomActionBar,
  Button,
  Divider,
  FieldError,
  FormScrollView,
  Header,
  Icon,
  IconHero,
  Screen,
} from "../../ui";
import { SecretGrid } from "./ManualBackupFlow";
import { useBackupSession } from "./useBackupSession";

export function ExportSecretScreen() {
  const { t } = useLingui();
  const router = useRouter();
  const { vaultId, address } = useLocalSearchParams<{ vaultId?: string; address?: string }>();
  const phrase = vaultId !== undefined;
  const { session, unlocking, failed, unlock, release } = useBackupSession();
  const [expired, setExpired] = useState(false);

  const show = () => {
    const target = vaultId ?? address;
    if (target === undefined) return;
    setExpired(false);
    unlock(() => (phrase ? beginBackupSession(target) : beginKeyExportSession(target)));
  };

  const hide = () => {
    release();
    setExpired(true);
  };

  return (
    <Screen surface="plain" underHeader>
      <Header title={phrase ? t`Recovery phrase` : t`Private key`} />
      <FormScrollView
        contentInsetAdjustmentBehavior="automatic"
        className="flex-1"
        contentContainerClassName="gap-4 p-gutter"
      >
        {session === null ? (
          <LockedIntro phrase={phrase} />
        ) : phrase ? (
          <PhraseReveal session={session} onSessionError={hide} />
        ) : (
          <PrivateKeyReveal session={session} onSessionError={hide} />
        )}
      </FormScrollView>
      <BottomActionBar variant="stack">
        {session === null ? (
          <>
            {failed && (
              <FieldError testID="export-unlock-error" size="lg" centered>
                {t`Couldn’t unlock it. Try again.`}
              </FieldError>
            )}
            {expired && !failed && (
              <Text
                testID="export-session-expired"
                className="text-center text-body font-normal text-muted-foreground"
              >
                {t`It was hidden again for your security.`}
              </Text>
            )}
            <Button
              loading={unlocking}
              testID="export-unlock"
              variant="primary"
              size="large"
              leftIcon="eye-outline"
              full
              onPress={show}
            >
              {phrase ? t`Show recovery phrase` : t`Show private key`}
            </Button>
          </>
        ) : (
          <Button testID="export-done" variant="primary" size="large" full onPress={router.back}>
            {t`Done`}
          </Button>
        )}
      </BottomActionBar>
    </Screen>
  );
}

function LockedIntro({ phrase }: { readonly phrase: boolean }) {
  const { t } = useLingui();
  return (
    <IconHero
      testID="export-intro"
      icon={phrase ? "document-text-outline" : "key-outline"}
      tone="neutral"
      size="lg"
      className="px-2 pt-10"
      title={phrase ? t`Keep your recovery phrase secret` : t`Keep your private key secret`}
    >
      {phrase
        ? t`Anyone with it can take all funds in every account of this wallet. Never enter it on a website or in an app you don’t trust.`
        : t`Anyone with it can take all funds in this account. Never enter it on a website or in an app you don’t trust.`}
    </IconHero>
  );
}

function PhraseReveal({
  session,
  onSessionError,
}: {
  readonly session: BackupSession;
  readonly onSessionError: () => void;
}) {
  const { t } = useLingui();
  return (
    <View className="gap-2">
      <SecretGrid testID="export-secret" session={session} onSessionError={onSessionError} />
      <Text className="px-gutter text-label font-normal text-text-3">
        {t`Anyone with these words can take all funds in every account of this wallet. Write them down in order and keep them offline.`}
      </Text>
    </View>
  );
}

function PrivateKeyReveal({
  session,
  onSessionError,
}: {
  readonly session: BackupSession;
  readonly onSessionError: () => void;
}) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const [copied, setCopied] = useState(false);

  // 复制只会因会话失效而失败（过期 / 已结束）：按失效处理，退回锁定态重开。
  const copy = () => {
    copyExportedPrivateKey(session.sessionId).then(() => setCopied(true), onSessionError);
  };

  return (
    <View className="gap-2">
      <View className="overflow-hidden rounded-card bg-card">
        <View className="p-4">
          <PrivateKeyDisplayView
            testID="export-secret"
            sessionId={session.sessionId}
            textColor={colors.foreground}
            onSessionError={onSessionError}
            style={{ height: PRIVATE_KEY_DISPLAY_HEIGHT }}
          />
        </View>
        <Divider className="ml-4" />
        <Pressable
          testID="export-copy"
          accessibilityRole="button"
          accessibilityLabel={copied ? t`Copied` : t`Copy private key`}
          onPress={copy}
          className="h-11 flex-row items-center justify-center gap-1.5 active:opacity-60"
        >
          <Icon
            accessible={false}
            name={copied ? "checkmark" : "copy-outline"}
            size={16}
            color={colors.foreground}
          />
          <Text className="text-body font-semibold text-foreground">
            {copied ? t`Copied` : t`Copy`}
          </Text>
        </Pressable>
      </View>
      <Text className="px-gutter text-label font-normal text-text-3">
        {t`Anyone with this key can take all funds in this account. Copied keys clear from the clipboard after 60 seconds.`}
      </Text>
    </View>
  );
}
