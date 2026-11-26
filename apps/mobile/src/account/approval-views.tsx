import type { DeviceKind, PendingApproval } from "@sigo/access/contract";
import { Text, View } from "react-native";

import type { WaitingApproval } from "../environment/join.ts";
import { Button, Callout, Card, FormScrollView, IconHero, Spinner } from "../ui/index.ts";

// 「新设备需批准」的两端：新设备的等待批准页（IOSStateApproval 画板），
// 以及受信手机上「X 请求访问」的批准卡片（DeskDevices showRequest 分支的手机对应，没有专门画板）。

const KIND_LABELS: Record<DeviceKind, string> = {
  phone: "手机",
  tablet: "平板",
  computer: "电脑",
  browser: "浏览器",
};

function minutesLeft(expiresAt: number, now: number) {
  return Math.max(1, Math.ceil((expiresAt - now) / 60_000));
}

function Step({ index, children, last }: { index: number; children: string; last?: boolean }) {
  return (
    <View className="flex-row items-center gap-3.5 px-4">
      <View className="h-[26px] w-[26px] items-center justify-center rounded-full bg-fill-2">
        <Text className="text-label font-semibold text-foreground">{index}</Text>
      </View>
      <Text
        className={`flex-1 py-3.5 text-body text-foreground ${last ? "" : "border-b border-hair"}`}
      >
        {children}
      </Text>
    </View>
  );
}

/** 等待批准：显示本设备算出的核对码；批准后由轮询自动打开，过期自动换码。 */
export function WaitingForApproval({
  computerName,
  deviceName,
  waiting,
  now,
  cancelling,
  onCancel,
}: {
  computerName: string;
  deviceName: string;
  waiting: WaitingApproval;
  now: number;
  cancelling: boolean;
  onCancel: () => void;
}) {
  return (
    <View className="flex-1" testID="waiting-approval">
      <FormScrollView
        className="bg-grouped-background"
        contentContainerClassName="px-4 pt-6 pb-6 gap-5"
      >
        <IconHero
          icon="shield-checkmark-outline"
          tone="warning"
          size="lg"
          title={`等待 ${computerName} 批准`}
          className="px-3"
        >
          这台电脑开了「新设备需批准」。在电脑或任意已连接的设备上核对下面的码。
        </IconHero>
        <Card pad="xl" radius="grouped" className="items-center gap-2">
          <Text className="text-label text-text-3">核对码</Text>
          <Text
            accessibilityLabel={`核对码 ${waiting.code.split("").join(" ")}`}
            selectable
            testID="verification-code"
            className="text-display tracking-widest text-foreground font-mono-semibold"
          >
            {waiting.code}
          </Text>
          <Text className="text-label text-text-3">
            {minutesLeft(waiting.expiresAt, now)} 分钟后失效，过期会自动换一个
          </Text>
        </Card>
        <Card pad="none" radius="grouped" className="overflow-hidden">
          <Step index={1}>{`电脑上 Sigo 会弹出「${deviceName} 请求访问」`}</Step>
          <Step index={2} last>
            码一致就点「批准」，这里会自动打开
          </Step>
        </Card>
      </FormScrollView>
      <View className="gap-2.5 px-4 pb-4">
        <View
          accessibilityRole="text"
          accessibilityLiveRegion="polite"
          className="flex-row items-center justify-center gap-2"
        >
          <Spinner tone="neutral" />
          <Text className="text-body text-muted-foreground">等待批准…</Text>
        </View>
        <Button
          full
          size="large"
          variant="secondary"
          loading={cancelling}
          disabled={cancelling}
          onPress={onCancel}
        >
          取消
        </Button>
      </View>
    </View>
  );
}

/** 受信手机上的「X 请求访问」：核对新设备上显示的码，一致才批准。 */
export function ApprovalRequests({
  requests,
  now,
  pending,
  failed,
  onDecide,
}: {
  requests: readonly PendingApproval[];
  now: number;
  pending: boolean;
  failed: boolean;
  onDecide: (deviceId: string, decision: "approve" | "deny") => void;
}) {
  if (requests.length === 0 && !failed) return null;
  return (
    <View className="gap-2">
      {failed && (
        <Callout tone="destructive" alert>
          操作没有完成，请求可能已过期，请重试。
        </Callout>
      )}
      {requests.map((request) => {
        const name = request.name ?? "未命名设备";
        const kind = request.kind ? KIND_LABELS[request.kind] : "设备";
        return (
          <Card
            key={request.deviceId}
            pad="lg"
            radius="grouped"
            className="gap-3"
            testID="approval-request"
          >
            <View className="gap-1">
              <Text className="text-title font-semibold text-foreground">{name} 请求访问</Text>
              <Text className="text-label text-muted-foreground">
                核对{kind}上显示的码 · {minutesLeft(request.expiresAt, now)} 分钟后失效
              </Text>
            </View>
            <Text
              selectable
              accessibilityLabel={`核对码 ${request.code.split("").join(" ")}`}
              className="text-display-sm tracking-widest text-foreground font-mono-semibold"
            >
              {request.code}
            </Text>
            <View className="flex-row gap-2">
              <View className="flex-1">
                <Button
                  full
                  variant="outline"
                  disabled={pending}
                  onPress={() => onDecide(request.deviceId, "deny")}
                >
                  拒绝
                </Button>
              </View>
              <View className="flex-1">
                <Button
                  full
                  disabled={pending}
                  onPress={() => onDecide(request.deviceId, "approve")}
                >
                  批准
                </Button>
              </View>
            </View>
          </Card>
        );
      })}
    </View>
  );
}
