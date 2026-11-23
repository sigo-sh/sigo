// 策略列表里观察点库的入口（SIG-213）：一行进 `/strategy-observations`；有策略能更新到新版观察点时副标题带「Update available」并加点。
// 2026-11-23 策略稿裁决 #4：库为空（还没有自定义观察点）时不出入口，没加载到也不出（免得闪一下）。行版式对齐同事设置行
//（SettingsGroup + SettingsRow：leading 图标、副标题、警示点、17pt 箭头）。
import { Text } from "react-native";
import { Plural, useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import type { MarketDataDemand } from "@sigla/shared-kernel";
import { useCustomObservations, type StrategyOwnerSession } from "@sigla/strategy";
import { observationLibraryHasUpdate } from "@sigla/strategy/shell";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Icon, SettingsGroup, SettingsRow } from "../../../ui";

export function ObservationsEntry({
  session,
  demand,
}: {
  readonly session: StrategyOwnerSession;
  readonly demand: MarketDataDemand;
}) {
  const { t } = useLingui();
  const router = useRouter();
  const colors = useThemeColors();
  const observations = useCustomObservations(session, demand);
  const items = observations.data ?? [];
  if (items.length === 0) return null;
  const hasUpdate = observationLibraryHasUpdate(items);
  return (
    <SettingsGroup title={t`Observations`}>
      <SettingsRow
        leading={<Icon name="eye-outline" size={20} color={colors.mutedForeground} />}
        label={t`Your observations`}
        sub={
          // 非字符串的 sub 由调用方自带 Text（同 SettingsRow 的 RowSub 样式）
          <Text className="mt-0.5 text-label text-text-3">
            <Plural value={items.length} one="# custom signal" other="# custom signals" />
            {hasUpdate ? ` · ${t`Update available`}` : null}
          </Text>
        }
        dot={hasUpdate}
        chevron
        onPress={() => router.push("/strategy-observations")}
        testID="strategies-observations"
      />
    </SettingsGroup>
  );
}
