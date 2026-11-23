// 手机待签请求收件箱（ADR-0207 §2）：推送没到 / 被划掉时的兜底入口，也是推送点开的落点。
// 点一条直接弹金库原生签名窗（ADR-0250 §5）；顶部给「扫码登录电脑」入口。
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Redirect, useRouter } from "expo-router";

import { useUserSession } from "@sigla/users";

import { useLeaveOnWalletSwitch } from "../../../../platform/users/useLeaveOnWalletSwitch";
import {
  userSessionMetadataOf,
  type UserSessionMetadata,
} from "../../../../platform/users/userSessionAccess";
import {
  Button,
  Card,
  EmptyState,
  FlashList,
  Header,
  LoadingPanel,
  Screen,
  StatePanel,
} from "../../../../ui";
import { useDecideSignRequest } from "./useDecideSignRequest";
import { usePendingSignRequests } from "./useSignRequests";

export function SignRequestsScreen() {
  const router = useRouter();
  const switched = useLeaveOnWalletSwitch(router.back);
  const metadata = userSessionMetadataOf(useUserSession());
  if (switched || metadata === null) return <Redirect href="/profile" />;
  return (
    <SignRequests
      key={JSON.stringify([metadata.apiOrigin, metadata.userId, metadata.revision])}
      metadata={metadata}
    />
  );
}

function SignRequests({ metadata }: { readonly metadata: UserSessionMetadata }) {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const pending = usePendingSignRequests(metadata);
  const items = (pending.data ?? []).filter((item) => item.status === "pending");
  const { decide } = useDecideSignRequest(metadata);
  return (
    <Screen surface="grouped">
      <Header title={t`Computer requests`} />
      <FlashList
        contentContainerClassName="px-gutter pb-8 pt-3"
        data={items}
        keyExtractor={(item) => item.requestId}
        ListHeaderComponent={
          <View className="gap-3 pb-3">
            <Button
              variant="secondary"
              full
              leftIcon="qr-code-outline"
              testID="sign-requests-scan"
              onPress={() => router.push("/scan")}
            >{t`Scan to log in a computer`}</Button>
            {pending.isPending && <LoadingPanel label={t`Loading requests…`} />}
            {pending.isError && (
              <StatePanel
                testID="sign-requests-error"
                message={t`Could not load requests.`}
                onRetry={() => {
                  void pending.refetch();
                }}
                retryLabel={t`Try again`}
              />
            )}
            {pending.isSuccess && items.length === 0 && (
              <EmptyState
                icon="file-tray-outline"
                text={t`Withdrawals, transfers and trading keys requested on your computers show up here for you to approve.`}
              />
            )}
          </View>
        }
        renderItem={({ item }) => (
          <Card
            pad="lg"
            className="mb-3 gap-1"
            testID={`sign-request-${item.requestId}`}
            onPress={() => void decide(item)}
          >
            <Text className="text-body font-semibold text-foreground">
              {item.initiator.deviceLabel ?? t`A computer`}
            </Text>
            <Text className="text-label text-text-3">
              {i18n._(
                msg({
                  message: `Expires at ${ph({
                    expires: new Date(item.expiresAt).toLocaleTimeString(i18n.locale, {
                      hour: "2-digit",
                      minute: "2-digit",
                    }),
                  })}`,
                }),
              )}
            </Text>
          </Card>
        )}
      />
    </Screen>
  );
}
