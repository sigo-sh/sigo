// 自建原语 · 列表底「Load more · 剩余 N 条」—— 对照 screen-leaderboard.jsx / explore-vaults.jsx：
// 整行 surface 钮，剩余条数写在文案里，由用户决定是否继续加载（取代触底自动加载）。
import { View } from "react-native";
import { Trans } from "@lingui/react/macro";

import { Button } from "../../primitives/button/Button";

interface LoadMoreButtonProps {
  /** 剩余未展示条数；≤ 0 时不渲染。 */
  readonly remaining: number;
  readonly onPress: () => void;
  readonly testID?: string;
}

export function LoadMoreButton({ remaining, onPress, testID }: LoadMoreButtonProps) {
  if (remaining <= 0) return null;
  return (
    <View className="mt-2.5">
      <Button full size="regular" variant="secondary" testID={testID} onPress={onPress}>
        <Trans>Load more · {remaining} remaining</Trans>
      </Button>
    </View>
  );
}
