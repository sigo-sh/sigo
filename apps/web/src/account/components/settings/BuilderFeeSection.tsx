/**
 * Builder Fee 授权 section。
 *
 * 依 `SessionState`（ADR-0055）：
 * - Ready                          → 当前授权 bps + Revoke 按钮（→ `revokeBuilderFee()`，签 "0%"）
 * - NeedsApproval 且只缺 builderFee → Approve 按钮（→ `approveBuilderFee()`，fee 值唯一源 = NetworkConfig）；
 *                                    授权额 0 < max < f 时另显「不足」提示
 * - 其他状态                        → 提示「请先完成钱包接入」+ 按钮 disabled
 *
 * 命令 pending/error 读 session 快照的 `builderFee`（去 React Query，ADR-0055）。
 */
import { Trans, useLingui } from "@lingui/react/macro";

import { useOrderBuilderFee, type SessionState } from "@sigla/account";
import { walletErrorKindOf } from "@sigla/account/shell";
import { SettingsGroup, SettingsRow, SettingsSection } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";

import { useHyperliquidAuth } from "@/platform/auth";
import { PresentationErrorMessage } from "@/platform/shell/PresentationErrorMessage";

import { walletErrorMessages } from "../../walletErrorMessages";

function readApprovedTenthsOfBp(state: SessionState): number | null {
  if (state.kind === "Ready") return state.builderFeeApprovedTenthsOfBp;
  // 缺 builderFee 时仍展示链上当前额度，授权不足（0 < max < f）才看得出差在哪。
  if (state.kind === "NeedsApproval" && state.missing.includes("builderFee")) {
    return state.builderFeeApprovedTenthsOfBp ?? null;
  }
  return null;
}

export function BuilderFeeSection() {
  const { i18n } = useLingui();
  const { state, builderFee, approveBuilderFee, revokeBuilderFee } = useHyperliquidAuth();
  const feeTenthsOfBp = useOrderBuilderFee().f;
  const builderFeeErrorKind = walletErrorKindOf(builderFee.error);
  const feeBpsDisplay = feeTenthsOfBp / 10;
  const approved = readApprovedTenthsOfBp(state);
  // 只缺 fee 时才给 Approve（缺 agent 走 Enable Trading 合并连签，不在设置页单点）。
  const canApprove =
    state.kind === "NeedsApproval" &&
    state.missing.includes("builderFee") &&
    !state.missing.includes("agent");

  // 已授权但低于下单实际 f：HL 会按授权上限拒单，需重新授权。
  const insufficient = canApprove && approved != null && approved > 0 && approved < feeTenthsOfBp;

  return (
    <SettingsSection
      title={<Trans>Builder Fee Authorization</Trans>}
      data-testid="settings-builder-fee-section"
    >
      <SettingsGroup>
        <div className="text-muted-foreground text-label p-panel-p">
          <Trans comment="Sigla is the Hyperliquid builder; the user is not the builder. The fee applies only to eligible fills.">
            Sigla is the builder for orders placed through this app. Hyperliquid may charge a
            builder fee of {feeBpsDisplay} bps on eligible fills. You must authorize Sigla&apos;s
            maximum builder-fee rate before placing these orders, and you can revoke it at any time.
          </Trans>
        </div>

        <SettingsRow label={<Trans>Current authorization</Trans>}>
          <span className="text-foreground" data-testid="settings-builder-fee-current">
            {approved == null ? "—" : `${approved / 10} bps`}
          </span>
        </SettingsRow>
        <SettingsRow label={<Trans>Default rate</Trans>}>
          <span className="text-foreground">
            <Trans>{feeBpsDisplay} bps</Trans>
          </span>
        </SettingsRow>
        {insufficient && (
          <p
            className="text-short text-label px-panel-p py-2.5"
            data-testid="settings-builder-fee-insufficient"
          >
            <Trans>
              Authorization is below the {feeBpsDisplay} bps Sigla charges. Authorize again to keep
              trading.
            </Trans>
          </p>
        )}

        <div className="p-panel-p flex flex-col gap-2">
          {state.kind === "Ready" && (
            <Button
              size="small"
              data-testid="settings-builder-fee-revoke"
              loading={builderFee.pending}
              onClick={() => void revokeBuilderFee()}
              className="bg-fill-2 text-foreground hover:bg-fill rounded-control h-8 w-full"
            >
              <Trans>Revoke Builder Fee authorization</Trans>
            </Button>
          )}

          {canApprove && (
            <Button
              size="small"
              data-testid="settings-builder-fee-approve"
              loading={builderFee.pending}
              onClick={() => void approveBuilderFee()}
              className="bg-foreground text-primary-foreground hover:bg-foreground/90 rounded-control h-8 w-full"
            >
              <Trans>Authorize {feeBpsDisplay} bps</Trans>
            </Button>
          )}

          {state.kind !== "Ready" && !canApprove && (
            <Button
              size="small"
              disabled
              data-testid="settings-builder-fee-disabled"
              className="bg-fill-2 text-muted-foreground rounded-control h-8 w-full cursor-not-allowed opacity-50"
            >
              <Trans>First connect your wallet from the top-right corner</Trans>
            </Button>
          )}

          {builderFee.error && builderFeeErrorKind !== null && (
            <p className="text-short text-label">
              <PresentationErrorMessage
                summary={i18n._(walletErrorMessages[builderFeeErrorKind])}
                cause={builderFee.error}
              />
            </p>
          )}
        </div>
      </SettingsGroup>
    </SettingsSection>
  );
}
