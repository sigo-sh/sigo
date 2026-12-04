// IOSStateEmpty 欢迎页的两张示例摘要卡：只展示登录后这里会出现的条目，不读取账号数据、不可点。
// 画板把卡标成 aria-hidden 的装饰；这里整体对读屏隐藏，卡上方保留一行「示例」说明，
// 让人只把它当成登录后的样子，不会误认成真实待办。

import { Fragment } from "react";
import { Text, View } from "react-native";

import { Card, Divider, StatusDot, type Status } from "../ui/index.ts";

interface WelcomeSample {
  readonly status: Status;
  readonly title: string;
  readonly request: string;
  readonly computer: string;
}

/** 文案取 IOSStateEmpty 画板，顺序与画板一致。 */
const WELCOME_SAMPLES: readonly WelcomeSample[] = [
  {
    status: "attention",
    title: "claude · sigo",
    request: "Move to done?",
    computer: "MacBook Pro",
  },
  {
    status: "active",
    title: "codex · edgex-web",
    request: "running tests · 3 min",
    computer: "vps-tokyo",
  },
];

export function WelcomeSamplePreview() {
  return (
    <View className="gap-2">
      <Text className="px-1 text-label text-fg-subtle">
        Example · Your agents will appear here after signing in
      </Text>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Card pad="none" radius="grouped" testID="welcome-samples">
          {WELCOME_SAMPLES.map((sample, index) => (
            <Fragment key={sample.title}>
              {index > 0 && <Divider className="ml-9" />}
              <View className="flex-row items-center gap-3 px-4 py-2.5">
                <StatusDot status={sample.status} />
                <View className="flex-1">
                  <Text className="text-body font-semibold text-fg">{sample.title}</Text>
                  <Text className="text-label text-fg-muted">{sample.request}</Text>
                </View>
                <Text className="text-label text-fg-subtle">{sample.computer}</Text>
              </View>
            </Fragment>
          ))}
        </Card>
      </View>
    </View>
  );
}
