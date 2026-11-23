// 扫码登录电脑（ADR-0208 §1 §5，设计稿 mobile-scan）：相机扫二维码 → 认出 Sigla 配对链接即直接走登录编排
// （`PairingRun`：金库原生确认窗一次点击，不再进 JS 确认页）。universal link `/pair/<id>` 落到同一屏同一流程。
// 扫到的码不可用时就地说明；不留常驻防钓鱼卡（提示在原生窗的位置 / 网络行），不做相册导入（截图转发是钓鱼主载体）。
// 相机取景恒暗底（同系统相机），故本屏除例外页外固定暗色主题。
// 同一个扫码入口也认电脑上的「添加审批手机」码（SIGLA-2252，规格 §4.4）：认出即转 `ApproverPairingRun`。
import { useState, type ReactNode } from "react";
import { Linking, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLingui } from "@lingui/react/macro";
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from "expo-camera";
import { useLocalSearchParams, useRouter } from "expo-router";

import type { DesktopApproverPairingCode } from "@sigla/execution-target";
import { decodeDesktopApproverPairingCode } from "@sigla/execution-target/shell";
import { parsePairingLink } from "@sigla/users/shell";

import { pairingSiteOrigins } from "../../../../platform/phone-signer/pairingSite";
import { ThemeScope } from "../../../../platform/theme/ThemeScope";
import { Button, Header, IconButton, Screen, type IconName } from "../../../../ui";
import { ApproverPairingRun } from "./ApproverPairingRun";
import type { PairingProblem } from "./pairingProblem";
import { PairingRun } from "./PairingRun";
import { ProblemCard } from "./ProblemCard";

type ScanPhase =
  | { readonly kind: "scanning" }
  | { readonly kind: "pairing"; readonly pairingId: string }
  | { readonly kind: "approver"; readonly code: DesktopApproverPairingCode }
  | { readonly kind: "problem"; readonly problem: PairingProblem };

const SCANNING: ScanPhase = { kind: "scanning" };

/** 扫到 / 点开的链接 → 下一步：认出 Sigla 配对链接即走登录编排，认出审批手机码即走钉住，否则就地说明。 */
function phaseOfLink(link: string): ScanPhase {
  const approver = decodeDesktopApproverPairingCode(link);
  if (approver !== null) return { kind: "approver", code: approver };
  const parsed = parsePairingLink(link, pairingSiteOrigins());
  return parsed.kind === "pairing"
    ? { kind: "pairing", pairingId: parsed.pairingId }
    : { kind: "problem", problem: "not-sigla" };
}

export function ScanScreen() {
  return <ScanFlow initial={SCANNING} />;
}

/** universal link `https://<站点>/pair/<id>`：跳过取景，直接走同一条登录编排。 */
export function PairingLinkScreen() {
  const params = useLocalSearchParams<{ pairingId?: string }>();
  return (
    <ScanFlow
      key={params.pairingId}
      initial={phaseOfLink(`sigla://pair/${params.pairingId ?? ""}`)}
    />
  );
}

function ScanFlow({ initial }: { readonly initial: ScanPhase }) {
  const { t } = useLingui();
  const [phase, setPhase] = useState<ScanPhase>(initial);
  const rescan = () => setPhase(SCANNING);
  if (phase.kind === "approver")
    return (
      <ApproverPairingRun
        // 每张码一次编排：换码即重来，不沿用上一张码的请求与轮询。
        key={phase.code.k}
        code={phase.code}
        backdrop={(content) => <ScanSurface title={t`Add approval phone`}>{content}</ScanSurface>}
        onRescan={rescan}
      />
    );
  if (phase.kind === "pairing")
    return (
      <PairingRun
        pairingId={phase.pairingId}
        backdrop={(content) => <ScanSurface>{content}</ScanSurface>}
        onProblem={(problem) => setPhase({ kind: "problem", problem })}
      />
    );
  return (
    <ScanSurface>
      {phase.kind === "scanning" ? (
        <Scanner onScanned={(data) => setPhase(phaseOfLink(data))} />
      ) : (
        <CodeProblem problem={phase.problem} onRetry={rescan} />
      )}
    </ScanSurface>
  );
}

/** 暗底整屏 + 透明头：相机 / 状态卡都铺在它上面。状态栏恒浅色由路由的 `statusBarStyle` 钉（见 RootLayout）。 */
function ScanSurface({
  children,
  title,
}: {
  readonly children: ReactNode;
  /** 默认「扫码登录」；认出审批手机码后换标题。 */
  readonly title?: string;
}) {
  const { t } = useLingui();
  return (
    <ThemeScope theme="dark" className="flex-1">
      <Screen surface="plain" underHeader>
        <Header title={title ?? t`Scan to log in`} border={false} />
        <View className="flex-1">{children}</View>
      </Screen>
    </ThemeScope>
  );
}

function Scanner({ onScanned }: { readonly onScanned: (data: string) => void }) {
  const { t } = useLingui();
  const insets = useSafeAreaInsets();
  const [permission, requestPermission] = useCameraPermissions();
  const [torch, setTorch] = useState(false);
  // 一次取景只认一个码：相机每帧都回调，认到即停。
  const [handled, setHandled] = useState(false);

  if (permission === null) return null;
  if (!permission.granted)
    return permission.canAskAgain ? (
      <ProblemCard
        testID="scan-problem-camera-request"
        icon="eye-outline"
        title={t`Use the camera to scan`}
        text={t`Sigla only uses the camera while this screen is open.`}
        action={{
          label: t`Allow camera`,
          testID: "scan-allow-camera",
          onPress: () => {
            void requestPermission();
          },
        }}
      />
    ) : (
      <ProblemCard
        testID="scan-problem-camera-denied"
        icon="eye-outline"
        title={t`Allow camera access`}
        text={t`Sigla needs the camera to scan the login code on your computer.`}
        action={{
          label: t`Open Settings`,
          onPress: () => {
            void Linking.openSettings();
          },
        }}
      />
    );

  const onBarcode = ({ data }: BarcodeScanningResult) => {
    if (handled) return;
    setHandled(true);
    onScanned(data);
  };

  return (
    <View testID="scan-camera" className="flex-1">
      <CameraView
        style={StyleSheet.absoluteFill}
        facing="back"
        enableTorch={torch}
        barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
        onBarcodeScanned={handled ? undefined : onBarcode}
      />
      <View className="flex-1 items-center justify-center px-6" pointerEvents="none">
        <Viewfinder />
        <Text className="mt-9 text-center text-body font-bold text-foreground">{t`Point at the code on Sigla Web or Desktop`}</Text>
        <Text className="mt-1.5 text-center text-label text-muted-foreground">{t`You’ll see which computer it is before you log in.`}</Text>
      </View>
      {/* 稿：手电筒底距 72 = home indicator 34 + 38 */}
      <View className="absolute inset-x-0 items-center" style={{ bottom: insets.bottom + 38 }}>
        <IconButton
          name={torch ? "flashlight" : "flashlight-outline"}
          size={56}
          tone="strong"
          active={torch}
          accessibilityLabel={torch ? t`Turn off flashlight` : t`Turn on flashlight`}
          testID="scan-torch"
          onPress={() => setTorch(!torch)}
        />
      </View>
    </View>
  );
}

/** 取景框四角（280 方框，稿 mobile-scan；稿角 18 取最近的 RAD 档 sheet）。 */
function Viewfinder() {
  const corner = "absolute h-11 w-11 border-foreground";
  return (
    <View className="h-[280px] w-[280px]">
      <View className={`${corner} left-0 top-0 rounded-tl-sheet border-l-4 border-t-4`} />
      <View className={`${corner} right-0 top-0 rounded-tr-sheet border-r-4 border-t-4`} />
      <View className={`${corner} bottom-0 left-0 rounded-bl-sheet border-b-4 border-l-4`} />
      <View className={`${corner} bottom-0 right-0 rounded-br-sheet border-b-4 border-r-4`} />
    </View>
  );
}

function CodeProblem({
  problem,
  onRetry,
}: {
  readonly problem: PairingProblem;
  readonly onRetry: () => void;
}) {
  const { t } = useLingui();
  const router = useRouter();
  const copy: Record<PairingProblem, { icon: IconName; title: string; text: string }> = {
    expired: {
      icon: "time-outline",
      title: t`This code has expired`,
      text: t`Codes last 2 minutes. The computer shows a fresh one on its own — scan that.`,
    },
    used: {
      icon: "alert-circle-outline",
      title: t`This code was already used`,
      text: t`Each code works once. If you didn’t just log in on that computer, check your devices.`,
    },
    "not-sigla": {
      icon: "information-circle-outline",
      title: t`Not a Sigla login code`,
      text: t`Scan the code shown on Sigla Web or Desktop when you click Log in.`,
    },
  };
  return (
    <ProblemCard
      testID={`scan-problem-${problem}`}
      icon={copy[problem].icon}
      title={copy[problem].title}
      text={copy[problem].text}
      action={{ label: t`Scan again`, testID: "scan-again", onPress: onRetry }}
      extra={
        problem === "used" ? (
          <Button variant="link" onPress={() => router.replace("/profile/devices")}>
            {t`Open Devices`}
          </Button>
        ) : null
      }
    />
  );
}
