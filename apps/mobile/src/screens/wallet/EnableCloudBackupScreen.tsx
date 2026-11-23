// 打开 iCloud 备份开关的整屏（ADR-0183 · 稿 `backup.jsx` `CloudPasswordScreen` + `Bv2Done`）：Backup & recovery 中枢的
// 「Back up to iCloud」开关与状态卡「Turn on iCloud backup」进这里。流程本体见 `CloudBackupFlow`。
import { useState } from "react";
import { View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { useCloudProviderLabel } from "../../platform/key-vault/cloudBackupQueries";
import { BottomActionBar, Button, Header, IconHero, Screen } from "../../ui";
import { CloudBackupFlow } from "./CloudBackupFlow";

export function EnableCloudBackupScreen() {
  const { t } = useLingui();
  const router = useRouter();
  const [done, setDone] = useState(false);
  return (
    <Screen surface="plain">
      <Header title={t`Cloud backup`} />
      {done ? (
        <CloudBackupOn onContinue={router.back} />
      ) : (
        <CloudBackupFlow onDone={() => setDone(true)} />
      )}
    </Screen>
  );
}

export function CloudBackupOn({ onContinue }: { readonly onContinue: () => void }) {
  const { t } = useLingui();
  const provider = useCloudProviderLabel();
  return (
    <>
      <View testID="cloud-backup-on" className="flex-1 justify-center p-6">
        <IconHero
          icon="checkmark"
          tone="long"
          size="lg"
          title={t({ message: `${provider} backup is on` })}
        >
          {t({
            message: `Your accounts are backed up. To restore on a new phone, you’ll need your ${provider} account and this password.`,
          })}
        </IconHero>
      </View>
      <BottomActionBar variant="stack">
        <Button
          testID="cloud-backup-continue"
          variant="primary"
          size="large"
          full
          onPress={onContinue}
        >
          {t`Continue`}
        </Button>
      </BottomActionBar>
    </>
  );
}
