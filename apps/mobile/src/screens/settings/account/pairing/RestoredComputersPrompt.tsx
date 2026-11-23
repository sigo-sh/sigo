// 换机恢复 / 导入钱包后，名下有活跃电脑 ⇒ 提示全部登出（ADR-0207 §6，设计稿 mobile-devices `restored`）。
// 只在本机从没核对过这个地址时查一次（`computerReview.ts`）；提示给过即记，不反复打扰。
import { useEffect } from "react";
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useMutation, useQuery } from "@tanstack/react-query";

import { walletErrorKindOf } from "@sigla/account/shell";
import { useUserSession, type ComputerDevice } from "@sigla/users";

import { useIsAppActive } from "../../../../platform/navigation/appForeground";
import {
  logOutComputers,
  readComputerDevices,
} from "../../../../platform/phone-signer/computerLogout";
import {
  computersReviewed,
  markComputersReviewed,
} from "../../../../platform/phone-signer/computerReview";
import {
  userSessionMetadataOf,
  type UserSessionMetadata,
} from "../../../../platform/users/userSessionAccess";
import { Button, Callout, Sheet, SheetHeader, useSheet } from "../../../../ui";

export function RestoredComputersPrompt() {
  const metadata = userSessionMetadataOf(useUserSession());
  const active = useIsAppActive();
  return active && metadata !== null ? (
    <RestoredComputersCheck
      key={JSON.stringify([metadata.apiOrigin, metadata.walletAddress])}
      metadata={metadata}
    />
  ) : null;
}

/**
 * 一个（API 环境 × 地址）只查一次：本机标记 → 名下电脑；查到即记，结果交给提示 sheet。
 * sheet 归本组件（ADR-0233）：组件按（API 环境 × 地址）重挂，切账户即卸载并按取消收起，不会对着新账户提示旧电脑。
 */
function RestoredComputersCheck({ metadata }: { readonly metadata: UserSessionMetadata }) {
  const check = useQuery({
    queryKey: ["restored-computers", metadata],
    queryFn: async (): Promise<readonly ComputerDevice[]> => {
      if (await computersReviewed(metadata.apiOrigin, metadata.walletAddress)) return [];
      const computers = await readComputerDevices(metadata);
      await markComputersReviewed(metadata.apiOrigin, metadata.walletAddress);
      return computers;
    },
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const computers = check.data;
  const sheet = useSheet();
  const found = computers !== undefined && computers.length > 0;
  // 外部系统同步（原生 sheet 呈现）：查到陌生电脑 ⇒ 把提示 sheet 盖上来（只这一次；重复请求被 declined）。
  useEffect(() => {
    if (found) void sheet.present();
  }, [found, sheet]);
  return found ? (
    <Sheet controller={sheet} testID="restored-computers">
      <RestoredComputersBody metadata={metadata} computers={computers} onClose={sheet.cancel} />
    </Sheet>
  ) : null;
}

function RestoredComputersBody({
  metadata,
  computers,
  onClose,
}: {
  readonly metadata: UserSessionMetadata;
  readonly computers: readonly ComputerDevice[];
  readonly onClose: () => void;
}) {
  const { t, i18n } = useLingui();
  const logout = useMutation({ mutationFn: () => logOutComputers(metadata, computers) });
  const logoutErrorKind = walletErrorKindOf(logout.error);
  const cancelled = logout.isError && logoutErrorKind === "userRejected";
  return (
    <>
      <SheetHeader
        title={logout.isSuccess ? t`All computers logged out` : t`Log out all computers?`}
      />
      <View testID="restored-computers-sheet" className="gap-4 px-5 pb-6">
        {logout.isSuccess ? (
          <Callout tone="info">{t`Every computer’s trading key is revoked. Hyperliquid removes them one by one within a few minutes.`}</Callout>
        ) : (
          <>
            <Text className="text-body text-foreground">
              {i18n._(
                msg({
                  message: `This wallet is logged in on ${ph({ count: computers.length })} computer(s) that this phone didn’t log in. If that wasn’t you, log them all out.`,
                }),
              )}
            </Text>
            {computers.map(({ session }) => (
              <Text key={session.sessionId} className="text-label text-text-3">
                {session.deviceLabel ?? t`Computer`}
                {session.ipGeo === null ? "" : ` · ${session.ipGeo}`}
              </Text>
            ))}
            {logout.isError && !cancelled && (
              <Callout tone="short" alert>{t`Couldn’t log the computers out. Try again.`}</Callout>
            )}
          </>
        )}
        {logout.isSuccess ? (
          <Button variant="secondary" full onPress={onClose}>
            {t({ message: "Close", context: "dialog-action" })}
          </Button>
        ) : (
          <>
            <Button
              variant="destructive"
              size="large"
              full
              testID="restored-computers-logout"
              loading={logout.isPending}
              onPress={() => logout.mutate()}
            >{t`Log out all with Face ID`}</Button>
            <Button variant="ghost" full disabled={logout.isPending} onPress={onClose}>
              {t`Not now`}
            </Button>
          </>
        )}
      </View>
    </>
  );
}
