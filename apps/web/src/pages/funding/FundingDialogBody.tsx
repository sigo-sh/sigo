import type { ReactNode } from "react";

import { m, motionDuration, motionEasing } from "@sigla/uikit/motion";
import { AutoHeight } from "@sigla/uikit/ui/auto-height";

interface FundingDialogBodyProps {
  /** 换这个 key = 内容整块换成另一资产的表单 / 地址卡，触发淡入；同资产内切 route 不换 key、不重挂表单。 */
  readonly swapKey: string;
  readonly children: ReactNode;
}

/**
 * 充提弹窗主体：切资产时高度平滑过渡（AutoHeight）+ 新内容淡入，替代一帧硬切。
 * 旧内容不做退场动画——等它退场会让新表单晚出现，连续切换时反而拖沓。
 */
export function FundingDialogBody({ swapKey, children }: FundingDialogBodyProps) {
  return (
    <AutoHeight>
      <m.div
        key={swapKey}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: motionDuration.fast, ease: motionEasing.enter }}
      >
        {children}
      </m.div>
    </AutoHeight>
  );
}
