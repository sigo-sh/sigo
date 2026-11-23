// 观察点库两屏共用的小件：被几条策略用。
import { Text } from "react-native";
import { Plural, useLingui } from "@lingui/react/macro";

export function UsedByCount({ count }: { readonly count: number }) {
  const { t } = useLingui();
  return (
    <Text className="text-caption text-text-3">
      {count === 0 ? (
        t`Not used yet`
      ) : (
        <Plural value={count} one="Used by # strategy" other="Used by # strategies" />
      )}
    </Text>
  );
}
