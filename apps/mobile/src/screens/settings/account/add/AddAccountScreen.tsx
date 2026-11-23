// Add account 二级页（SIGLA-2077 / ADR-0182 决策 3 修订；稿 `mobile-wallet-add`）—— 全 App 唯一的添加入口落点：账户 sheet 底部「Add account」过闸后 push 到这里。
// 三条入口：Create account（有助记词默认派生进现有那粒，没有才新建一套）· Import wallet（进导入页再分段选助记词 / 私钥）·
// Restore from iCloud（只在云端有本机缺的已备份账户时出现，副标题带数量）。有助记词时页底小字链接「Use a separate recovery phrase」另起一套。
//
// 本页不过闸：账户 sheet 上的闸是「进门前」的体验闸，每个流程提交时命令自身的闸照旧，兜住本页停留期间的状态变化。
// 本页只从已有账户的 Accounts「Add account」进入。页面返回 = 放弃添加。
import { ScrollView, Text } from "react-native";
import { Plural, useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { useCloudOnlyWalletCount } from "../../../../platform/key-vault/cloudBackupQueries";
import { useLocalWallets } from "../../../../platform/key-vault/localWallets";
import { Header, Screen } from "../../../../ui";
import { addAccountEntries } from "./addAccountEntries";
import { AddAccountRow } from "./AddAccountRow";

export function AddAccountScreen() {
  const { i18n, t } = useLingui();
  const router = useRouter();
  const hasPhrase = (useLocalWallets() ?? []).some((wallet) => wallet.kind === "seed");
  const restorable = useCloudOnlyWalletCount();

  return (
    <Screen surface="grouped" underHeader>
      <Header title={t`Add account`} border={false} />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-2 px-gutter pb-8 pt-1"
      >
        {/* react-doctor-disable-next-line react-doctor/rn-no-scrollview-mapped-list -- 入口是 addAccountEntries 的固定清单（2 项 + 条件追加的 iCloud 恢复），不是数据列表，虚拟化无收益 */}
        {addAccountEntries(hasPhrase).map((entry) => (
          <AddAccountRow
            key={entry.id}
            testID={`add-account-${entry.id}`}
            icon={entry.icon}
            title={i18n._(entry.title)}
            subtitle={i18n._(entry.subtitle)}
            onPress={() => router.push(entry.href)}
          />
        ))}
        {restorable > 0 && (
          <AddAccountRow
            testID="add-account-restoreCloud"
            icon="cloud-outline"
            title={t`Restore from iCloud`}
            subtitle={
              <Plural
                value={restorable}
                one="# account not on this iPhone"
                other="# accounts not on this iPhone"
              />
            }
            onPress={() => router.push("/wallet/restore")}
          />
        )}
        {hasPhrase && (
          <Text className="font-normal px-1 pt-2 text-label leading-[18px] text-text-3">
            {t`New accounts share your existing recovery phrase, so one backup covers them all.`}{" "}
            <Text
              testID="add-account-separate-phrase"
              accessibilityRole="link"
              className="font-medium text-primary"
              onPress={() => router.push("/wallet/create")}
            >
              {t`Use a separate recovery phrase`}
            </Text>
          </Text>
        )}
      </ScrollView>
    </Screen>
  );
}
