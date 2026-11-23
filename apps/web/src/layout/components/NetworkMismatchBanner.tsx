/**
 * 网络不一致告警 banner。
 *
 * 背景：运行时网络由 NetworkConfig 读 localStorage(`sigla.network`)决定，会盖掉构建时
 * 的 `NETWORK` env（ADR 0002 §8：用户在 Settings 的显式切换持久化、优先于构建默认）。
 * 当本地残留的网络偏好与本次构建网络不一致时，账户数据 / 下单签名会静默指向「另一个
 * 网络」（testnet 构建却读主网真实账户），有资金风险且肉眼难以察觉。
 *
 * 本组件只做「暴露 + 一键对齐」：不覆盖用户选择（不碰 seedDefaultNetwork 语义），仅在
 * 不一致时挂条，点按钮走标准 switchTo(构建网络) → 清缓存 + reload。
 */
import { Trans } from "@lingui/react/macro";

import { Button } from "@sigla/uikit/ui/button";

import { useSwitchNetwork } from "@/pages/settings/useSwitchNetwork";
import { appNetwork } from "@/platform/shell/env";

export function NetworkMismatchBanner() {
  const { current, switchTo } = useSwitchNetwork();

  // 派生状态：运行时实际网络 vs 构建网络，一致则不渲染。
  // 非 DEV 构建网络被锁定，不可能不一致（SIGLA-1398 包 E）；告警条降级为 DEV 专用。
  if (!import.meta.env.DEV || current === appNetwork) return null;

  return (
    <div
      role="alert"
      data-testid="network-mismatch-banner"
      className="bg-warning/20 text-foreground text-label flex flex-wrap items-center justify-center gap-x-3 gap-y-1 px-4 py-2"
    >
      <span>
        <Trans>
          ⚠ Current data network is <b>{current}</b>, which does not match this build (
          <b>{appNetwork}</b>) — account data / orders may point to the wrong network.
        </Trans>
      </span>
      <Button
        size="small"
        variant="outline"
        data-testid="network-mismatch-switch"
        onClick={() => switchTo(appNetwork)}
      >
        <Trans>Switch to {appNetwork}</Trans>
      </Button>
    </div>
  );
}
