// 列表骨架：进度条语义外壳 + 统一脉冲 + N 个槽位。
// 槽位要么是同形色块，要么是调用方照就绪行逐块排的行骨架。
import { Fragment, type ReactNode } from "react";
import { View } from "react-native";

import { Skeleton, SkeletonBlocks } from "../../primitives/skeleton/Skeleton.tsx";
import { skeletonSlotKeys } from "../../primitives/skeleton/skeletonSlotKeys.ts";

const SLOT_KEYS_BY_COUNT = new Map<number, readonly string[]>();

function slotKeysFor(count: number): readonly string[] {
  const cached = SLOT_KEYS_BY_COUNT.get(count);
  if (cached !== undefined) return cached;
  const keys = skeletonSlotKeys("skeleton-list", count);
  SLOT_KEYS_BY_COUNT.set(count, keys);
  return keys;
}

export interface SkeletonSlot {
  readonly index: number;
  readonly first: boolean;
}

interface SkeletonListBaseProps {
  readonly count: number;
  readonly accessibilityLabel: string;
  readonly testID?: string;
  readonly className?: string;
  readonly header?: ReactNode;
}

type SkeletonListProps = SkeletonListBaseProps &
  (
    | {
        /** 同形色块的尺寸与圆角（`h-[58px] w-full rounded-card`）。 */
        readonly itemClassName: string;
        readonly renderItem?: never;
      }
    | {
        readonly renderItem: (slot: SkeletonSlot) => ReactNode;
        readonly itemClassName?: never;
      }
  );

export function SkeletonList({
  count,
  accessibilityLabel,
  testID,
  className,
  header,
  ...item
}: SkeletonListProps) {
  return (
    <View
      testID={testID}
      accessibilityRole="progressbar"
      accessibilityLabel={accessibilityLabel}
      accessibilityLiveRegion="polite"
    >
      <SkeletonBlocks className={className ?? ""}>
        {header}
        {slotKeysFor(count).map((slotKey, index) => (
          <Fragment key={slotKey}>
            {item.renderItem === undefined ? (
              <Skeleton className={item.itemClassName} />
            ) : (
              item.renderItem({ index, first: index === 0 })
            )}
          </Fragment>
        ))}
      </SkeletonBlocks>
    </View>
  );
}
