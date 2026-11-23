import { useState, type ReactElement } from "react";
import { Shield } from "lucide-react";

/**
 * 队标（28，照官方紧凑档）：缺失 / 加载失败 → 中性占位盘，排版不错位。照同区块 `PredThumb` 的做法。
 *
 * ⚠️ **刻意不用 uikit `Avatar`**（它自带 image→fallback 的回退，看着更该用）：Radix 的 `AvatarImage`
 * 要等图真 resolve 才渲 `<img>`，而 jsdom 不加载图 ⇒ 组件测里**有图与无图渲出来的 DOM 完全一样**，
 * 「缺队标出占位」那条闸会退化成恒绿空断言。这里的判据是「闸还能不能红」，不是少写几行 state。
 */
export function TeamLogo({ logoUrl }: { readonly logoUrl: string | null }): ReactElement {
  const [broken, setBroken] = useState(false);
  if (!logoUrl || broken) {
    return (
      <span
        className="bg-fill text-muted-foreground flex size-7 shrink-0 items-center justify-center rounded-full"
        data-testid="team-logo-placeholder"
      >
        <Shield className="size-3.5" />
      </span>
    );
  }
  return (
    <img
      src={logoUrl}
      alt=""
      className="size-7 shrink-0 rounded-full object-contain"
      onError={() => setBroken(true)}
    />
  );
}
