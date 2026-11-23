// 状态族 · 列表骨架（SIGLA-1595）—— 「进度条语义外壳 + 统一脉冲 + N 个槽位」的唯一一份。
// 槽位要么是同形色块（`itemClassName`），要么是调用方照就绪行逐块排的行骨架（`renderItem`）。
//
// 🔒 骨架承诺一个版式：行骨架必须对着就绪行排（见 `Skeleton` 文件头），版式不确定就留转圈。
// 槽位 key 取自 `skeletonSlotKeys`（槽的身份是位置不是数据），调用方不再自己 `Array.from`。
import { Fragment, type ReactNode } from "react";
import { View } from "react-native";

import { Skeleton, SkeletonBlocks } from "../../primitives/skeleton/Skeleton";
import { skeletonSlotKeys } from "../../primitives/skeleton/skeletonSlotKeys";

/** 槽位 key 按条数缓存成常量表：槽的身份是位置，不随每次渲染重建。 */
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
  /** 首行（无顶部分隔线等首行差异时用）。 */
  readonly first: boolean;
}

interface SkeletonListBaseProps {
  /** 槽位数——照首屏能露出的就绪行数取。 */
  readonly count: number;
  /** 读屏的进度条名（骨架本身对读屏隐形，加载态只读这一句）。 */
  readonly accessibilityLabel: string;
  readonly testID?: string;
  /** 槽位容器的布局类（行距 `gap-*` / 内边距），不覆盖颜色。 */
  readonly className?: string;
  /** 列表前的非重复骨架块（搜索框 / 筛选位等），与槽位共用同一条脉冲。 */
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
        /** 行骨架：照就绪行逐块排（内部只放 `Skeleton` 与布局 View）。 */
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
      <SkeletonBlocks className={className}>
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
