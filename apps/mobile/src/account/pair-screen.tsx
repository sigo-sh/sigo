import { AddDeviceRefused, type AddDeviceRefusal } from "@sigo/access/client";
import { readAddDeviceLink, type AddDeviceCode } from "@sigo/access/contract";
import { CameraView, useCameraPermissions } from "expo-camera";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { paletteFor } from "../platform/theme/palette.ts";
import { useThemeColors } from "../platform/theme/useThemeColors.ts";
import { Button, Callout, hitSlopFor, Icon, type IconName } from "../ui/index.ts";
import { isOfficial } from "./service-choice.ts";

// IOSPair 画板「扫码登录」：上半是相机取景（App 内扫码），扫到电脑「添加手机」的二维码后，
// 底部面板写明账号和电脑名，点「登录并连接」一步完成账号登录与设备信任。
// 系统相机扫码经 `sigo://add?…` 深链进来时直接带着二维码内容打开本页。

const PROVIDER_LABELS = { github: "GitHub", google: "Google", apple: "Apple" } as const;

const refusalMessages: Record<AddDeviceRefusal | "failed", string> = {
  login_rejected: "二维码已用过或已过期。请在电脑上重新打开「添加手机」，再扫一次。",
  invalid_ticket: "二维码已用过或已过期。请在电脑上重新打开「添加手机」，再扫一次。",
  not_in_account: "这台电脑不在登录的账号里，没有连接。",
  key_mismatch:
    "服务给出的电脑密钥和二维码对不上，已停止连接：可能有人在冒充这台电脑。请改用账号登录，或在电脑上重新生成二维码。",
  device_revoked: "这台手机曾在电脑上被撤销。在电脑上运行 sigo devices restore 解除后再扫。",
  failed: "连不上电脑或账号服务，请重试。",
};

/** 登录并连接；把结果收成可显示的失败原因（不在组件体里写 try/catch）。 */
async function connect(
  code: AddDeviceCode,
  onConfirm: (code: AddDeviceCode) => Promise<void>,
): Promise<AddDeviceRefusal | "failed" | undefined> {
  try {
    await onConfirm(code);
    return undefined;
  } catch (error) {
    return error instanceof AddDeviceRefused ? error.reason : "failed";
  }
}

function Viewfinder() {
  return (
    <View style={styles.frame} pointerEvents="none">
      <View style={[styles.corner, styles.topLeft]} />
      <View style={[styles.corner, styles.topRight]} />
      <View style={[styles.corner, styles.bottomLeft]} />
      <View style={[styles.corner, styles.bottomRight]} />
    </View>
  );
}

function ScannedSheet({
  code,
  onConfirm,
}: {
  code: AddDeviceCode;
  onConfirm: (code: AddDeviceCode) => Promise<void>;
}) {
  const colors = useThemeColors();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<AddDeviceRefusal | "failed">();
  const provider = code.provider ? `${PROVIDER_LABELS[code.provider]} 账号` : "账号";
  const service = new URL(code.service);
  const from = isOfficial(service) ? code.computer : `${code.computer} · ${service.host}`;

  function confirm() {
    setBusy(true);
    setProblem(undefined);
    void connect(code, onConfirm).then((result) => {
      setBusy(false);
      setProblem(result);
    });
  }

  return (
    <View
      accessibilityLabel="扫到的账号"
      style={[styles.sheet, { backgroundColor: colors.modal }]}
      testID="pair-sheet"
    >
      <View style={[styles.grabber, { backgroundColor: colors.mutedForeground }]} />
      <View style={styles.account}>
        <View style={[styles.avatar, { backgroundColor: colors.accentDim }]}>
          <Text className="text-title-lg font-bold text-accent">
            {code.account.slice(0, 1).toUpperCase()}
          </Text>
        </View>
        <View style={styles.accountText}>
          <Text className="text-title-lg font-bold text-foreground">{code.account}</Text>
          <Text className="text-body text-muted-foreground">
            {provider} · 来自 {from}
          </Text>
        </View>
      </View>
      <View style={[styles.card, { backgroundColor: colors.fill }]}>
        <Icon name="laptop-outline" size={20} color={colors.mutedForeground} />
        <Text className="flex-1 text-body text-foreground">
          {code.computers
            ? `登录后会看到账号里的 ${code.computers} 台电脑`
            : "登录后会看到账号里的电脑"}
        </Text>
      </View>
      {problem && (
        <Callout tone="destructive" alert testID="pair-refused">
          {refusalMessages[problem]}
        </Callout>
      )}
      <View style={styles.spacer} />
      <Button full size="large" loading={busy} onPress={confirm} testID="pair-confirm">
        登录并连接
      </Button>
      <Text className="text-center text-label text-muted-foreground">
        二维码只能用一次。不是你的电脑就关掉。
      </Text>
    </View>
  );
}

/** 相机：请求权限后识别二维码，只接受「添加手机」的链接。 */
function Camera({
  torch,
  onScanned,
}: {
  torch: boolean;
  onScanned: (code: AddDeviceCode) => void;
}) {
  const [permission, requestPermission] = useCameraPermissions();
  if (!permission) return null;
  if (!permission.granted)
    return (
      <View style={styles.permission}>
        <Text style={styles.onViewfinder} className="text-body">
          扫码要用相机。
        </Text>
        <Button variant="secondary" onPress={() => void requestPermission()}>
          允许使用相机
        </Button>
      </View>
    );
  return (
    <CameraView
      style={StyleSheet.absoluteFill}
      facing="back"
      enableTorch={torch}
      barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
      onBarcodeScanned={({ data }) => {
        const code = readAddDeviceLink(data);
        if (code) onScanned(code);
      }}
    />
  );
}

/** 取景区上的圆形按钮：取景区固定深色，图标用深色档前景，不随 App 主题。 */
function ViewfinderButton({
  name,
  label,
  onPress,
}: {
  name: IconName;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={hitSlopFor(BUTTON)}
      style={[styles.button, { backgroundColor: viewfinder.fill }]}
    >
      <Icon name={name} size={18} color={viewfinder.foreground} />
    </Pressable>
  );
}

export function PairScreen({
  initialCode,
  onClose,
  onConfirm,
}: {
  /** 经系统相机扫码（深链）进来时已有二维码内容。 */
  initialCode: AddDeviceCode | undefined;
  onClose: () => void;
  /** 登录并连接：成功后由调用方离开本页；被拒时抛 AddDeviceRefused。 */
  onConfirm: (code: AddDeviceCode) => Promise<void>;
}) {
  const insets = useSafeAreaInsets();
  const [scanned, setScanned] = useState<AddDeviceCode>();
  const [torch, setTorch] = useState(false);
  const code = scanned ?? initialCode;
  return (
    <View style={styles.root} testID="pair-screen">
      <View style={styles.camera}>
        {/* 已有二维码内容时停掉相机，避免重复识别。 */}
        {!code && <Camera torch={torch} onScanned={setScanned} />}
        <Viewfinder />
        <Text style={styles.hint} className="text-center text-body">
          在电脑的 Sigo 里打开「添加手机」
        </Text>
      </View>
      <View style={[styles.bar, { top: insets.top + 8 }]}>
        <ViewfinderButton name="close" label="关闭" onPress={onClose} />
        <Text
          accessibilityRole="header"
          style={styles.onViewfinder}
          className="text-title font-semibold"
        >
          扫码登录
        </Text>
        {code ? (
          <View style={styles.button} />
        ) : (
          <ViewfinderButton
            name={torch ? "flashlight" : "flashlight-outline"}
            label={torch ? "关闭手电筒" : "打开手电筒"}
            onPress={() => setTorch((value) => !value)}
          />
        )}
      </View>
      {code && (
        <ScannedSheet
          key={`${code.environmentId}:${code.ticket}`}
          code={code}
          onConfirm={onConfirm}
        />
      )}
    </View>
  );
}

const CORNER = 44;
const BUTTON = 44;
/** 相机取景区始终用深色档（与系统相机一致），不随 App 主题；两端都取 iOS 深色（纯黑底，IOSPair 画板）。 */
const viewfinder = paletteFor("dark", "ios");
const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: viewfinder.background },
  camera: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 0,
    height: "62%",
    alignItems: "center",
    justifyContent: "center",
  },
  frame: { width: 220, height: 220 },
  corner: {
    position: "absolute",
    width: CORNER,
    height: CORNER,
    borderColor: viewfinder.foreground,
  },
  topLeft: { left: 0, top: 0, borderLeftWidth: 4, borderTopWidth: 4, borderTopLeftRadius: 18 },
  topRight: { right: 0, top: 0, borderRightWidth: 4, borderTopWidth: 4, borderTopRightRadius: 18 },
  bottomLeft: {
    left: 0,
    bottom: 0,
    borderLeftWidth: 4,
    borderBottomWidth: 4,
    borderBottomLeftRadius: 18,
  },
  bottomRight: {
    right: 0,
    bottom: 0,
    borderRightWidth: 4,
    borderBottomWidth: 4,
    borderBottomRightRadius: 18,
  },
  hint: {
    position: "absolute",
    bottom: 24,
    left: 24,
    right: 24,
    color: viewfinder.mutedForeground,
  },
  bar: {
    position: "absolute",
    left: 16,
    right: 16,
    height: 52,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  button: {
    width: BUTTON,
    height: BUTTON,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
  },
  onViewfinder: { color: viewfinder.foreground },
  permission: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12 },
  sheet: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    top: "59%",
    borderTopLeftRadius: 34,
    borderTopRightRadius: 34,
    paddingTop: 8,
    paddingHorizontal: 20,
    paddingBottom: 34,
    gap: 12,
  },
  grabber: { alignSelf: "center", width: 36, height: 5, borderRadius: 999, opacity: 0.4 },
  account: { flexDirection: "row", alignItems: "center", gap: 14, paddingTop: 6 },
  avatar: {
    width: 48,
    height: 48,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
  },
  accountText: { flex: 1 },
  card: {
    borderRadius: 18,
    paddingVertical: 12,
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  spacer: { flex: 1 },
});
