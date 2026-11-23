// Vaults 列表的「Show vaults」多选 sheet（稿 explore-vaults.jsx `sheet === 'filter'`）：
// Leading / Deposited / Others / Closed 四项勾选 + Done。语义同 web 下拉的 CheckboxItem——每勾一下即刻生效，
// 列表内多选按 iOS 惯例用行尾对勾、不用复选框（SIGLA-1689 / ADR-0203 决策 2），对勾走强调色 `--info`；
// 次序规则归 `useVaultFilterPreference` 的勾选动作（摘要固定 Leading / Deposited / Others / Closed 顺序）。
//
// sheet 归 Vaults 列表持有（ADR-0233，SIGLA-1915），body 在列表的子树里、直接读父屏当下的勾选态，不再自持快照。
// 勾选即刻生效（同 web），所以 Done / 下拉 / 返回键都只是收起，不存在「取消回滚」。关闭归持有者（`onDone`）。
import { Pressable, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { VaultDiscoveryFilter } from "@sigla/vaults";
import { VAULT_DISCOVERY_OPTIONS } from "@sigla/vaults/shell";

import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import { Button, Icon, SheetHeader } from "../../../../ui";
import { useVaultFilterLabels } from "./vaultCopy";

export function VaultFilterSheet({
  filters,
  onToggle,
  onDone,
}: {
  readonly filters: readonly VaultDiscoveryFilter[];
  readonly onToggle: (filter: VaultDiscoveryFilter) => void;
  readonly onDone: () => void;
}) {
  const { t } = useLingui();
  const labels = useVaultFilterLabels();
  const colors = useThemeColors();
  const { filters: options } = VAULT_DISCOVERY_OPTIONS;
  const checkedFilters = new Set(filters);

  return (
    <View testID="vault-filter-sheet">
      <SheetHeader title={t`Show vaults`} />
      <View className="px-5">
        {options.map((filter, index) => {
          const checked = checkedFilters.has(filter);
          return (
            <Pressable
              key={filter}
              testID={`vault-filter-${filter}`}
              accessibilityRole="checkbox"
              accessibilityState={{ checked }}
              accessibilityLabel={labels[filter]}
              onPress={() => onToggle(filter)}
              className={`flex-row items-center gap-3 py-3.5 ${index === 0 ? "" : "border-t border-hair"}`}
            >
              <Text
                className={`flex-1 text-title ${checked ? "font-bold text-foreground" : "font-medium text-muted-foreground"}`}
              >
                {labels[filter]}
              </Text>
              {checked && <Icon name="checkmark" size={18} color={colors.primary} />}
            </Pressable>
          );
        })}
        <View className="mt-3">
          <Button testID="vault-filter-done" full onPress={onDone}>
            {t`Done`}
          </Button>
        </View>
      </View>
    </View>
  );
}
