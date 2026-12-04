// 列表底「加载更多 · 剩余 N 条」：由用户点按触发，不靠触底自动加载。
import { View } from "react-native";

import { Button } from "../../primitives/button/Button.tsx";

interface LoadMoreButtonProps {
  /** 剩余未展示条数；≤ 0 时不渲染。 */
  readonly remaining: number;
  readonly onPress: () => void;
  readonly testID?: string | undefined;
}

export function LoadMoreButton({ remaining, onPress, testID }: LoadMoreButtonProps) {
  if (remaining <= 0) return null;
  return (
    <View className="mt-2.5">
      <Button full size="regular" variant="secondary" testID={testID} onPress={onPress}>
        {`Load more · ${remaining} remaining`}
      </Button>
    </View>
  );
}
