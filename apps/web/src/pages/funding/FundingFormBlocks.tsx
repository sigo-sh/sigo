/**
 * FundingFormBlocks — Deposit / Withdraw 弹窗共用区块（09-14 稿 `pc/deposit-modal.jsx` /
 * `withdraw-modal.jsx`，SIGLA-711「只换壳」；2026-09-25 按 jojo 稿 Trade.dc.html:787 收排版）：
 * 资产卡选择器 · 锁定网络行 · 资产计价金额井（25% / 50% / Max 预设）· 精简 summary · 注记 · CTA。
 *
 * 轴一（块序 / 形态）照稿；轴二走 token：井 = `bg-fill-2` + `border-input-well-edge`、圆角
 * `rounded-container`（= `--radius`），抬档 = `bg-fill-2`；正文 12px、层级靠颜色与字重，数字
 * `tabular-nums` 不走等宽。稿的网络色点没有 token 对应物，刻意不画。资产仍只有 USDC（能力扩展另开票），
 * 下拉不做搜索。
 */
import type { ComponentProps, ReactNode } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { ArrowDownUp, Lock } from "lucide-react";

import type { FundingRoute, FundingRouteId } from "@sigla/funds";
import { cn } from "@sigla/uikit";
import { AssetAvatar } from "@sigla/uikit/ui/asset-avatar";
import { Button } from "@sigla/uikit/ui/button";
import { Field, FieldError, FieldLabel } from "@sigla/uikit/ui/field";
import { InputGroup, InputGroupInput } from "@sigla/uikit/ui/input-group";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
} from "@sigla/uikit/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@sigla/uikit/ui/toggle-group";

import { useAmountAdmissionGate } from "@/pages/numericAdmissionGate";

import { activeFundingAmountPreset, type FundingAmountPreset } from "./fundingAmountInput";
import type { FundingAssetOption } from "./FundingAssets";
import { fundingRouteNetworkLabel } from "./FundingRouteText";

const WELL_CLASS = "bg-fill-2 border-input-well-edge rounded-container border";

interface FundingAssetPickerProps {
  readonly asset: string;
  readonly assetOptions: readonly FundingAssetOption[];
  readonly onAssetChange: (symbol: string) => void;
  /** 流程进行中锁住资产切换（如 USDT 兑换已动过钱包）。 */
  readonly disabled?: boolean;
  /** 触发器副行（稿：Arbitrum → Perp account / USDC · Perp account）；不传则只显示符号。 */
  readonly caption?: string;
}

/** 资产卡选择器：头像 + 符号 + 副行，整卡即 Select trigger（稿 `fd.caption`）；下拉行带头像与符号。 */
export function FundingAssetPicker({
  asset,
  assetOptions,
  onAssetChange,
  disabled = false,
  caption,
}: FundingAssetPickerProps) {
  const { t } = useLingui();
  return (
    <Select value={asset} onValueChange={onAssetChange} disabled={disabled}>
      <SelectTrigger
        aria-label={t`Asset`}
        className={cn(
          WELL_CLASS,
          "hover:bg-fill-2 data-[state=open]:bg-fill-2 h-auto w-full gap-3 py-0 pr-3.5 pl-0 text-left whitespace-normal shadow-none",
        )}
      >
        <span className="flex min-w-0 flex-1 items-center gap-3 py-[11px] pl-3.5">
          <AssetAvatar symbol={asset} size={34} />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="text-foreground text-label leading-5 font-bold">{asset}</span>
            {caption !== undefined && (
              <span className="text-muted-foreground text-label leading-4">{caption}</span>
            )}
          </span>
        </span>
      </SelectTrigger>
      {/* 资产数随 capability 增长：封顶约 10 行，超出在下拉内滚动，不铺出弹窗；视口更矮时仍让位可用高度。 */}
      <SelectContent
        align="start"
        className="max-h-[min(22.5rem,var(--radix-select-content-available-height))] w-(--radix-select-trigger-width)"
        disableMobileSheet
      >
        <SelectGroup>
          {assetOptions.map((option) => (
            <SelectItem key={option.value} value={option.value} className="h-auto py-2">
              <span className="flex items-center gap-2">
                <AssetAvatar symbol={option.value} size={26} />
                <span className="text-foreground text-label leading-[18px] font-bold">
                  {option.label}
                </span>
              </span>
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}

interface FundingNetworkRowProps {
  readonly label: string;
  readonly route: FundingRoute;
  readonly routes: readonly FundingRoute[];
  readonly onRouteChange: (routeId: FundingRouteId) => void;
  readonly testId: string;
}

/**
 * 网络行：稿是「随资产锁定、不可选」。同一网络下仍可能有两条 USDC route（CCTP / Legacy），
 * 多条时行内出下拉让用户选 route；只有一条时按稿锁定并标「Only network supported」。
 */
export function FundingNetworkRow({
  label,
  route,
  routes,
  onRouteChange,
  testId,
}: FundingNetworkRowProps) {
  const { i18n } = useLingui();
  const current = fundingRouteNetworkLabel(i18n, route);
  return (
    <Field className="gap-1.5">
      <FieldLabel className="text-muted-foreground text-label leading-4 font-normal">
        {label}
      </FieldLabel>
      {routes.length > 1 ? (
        <Select
          value={route.id}
          onValueChange={(value) => {
            const selected = routes.find((candidate) => candidate.id === value);
            if (selected) onRouteChange(selected.id);
          }}
        >
          <SelectTrigger
            aria-label={label}
            data-testid={testId}
            className={cn(
              WELL_CLASS,
              "text-foreground hover:bg-fill-2 text-label h-9 w-full justify-between gap-2 px-3.5 py-0 leading-4 font-bold",
            )}
          >
            {current}
          </SelectTrigger>
          <SelectContent
            align="start"
            className="w-(--radix-select-trigger-width)"
            disableMobileSheet
          >
            <SelectGroup>
              {routes.map((candidate) => (
                <SelectItem
                  key={candidate.id}
                  value={candidate.id}
                  className="text-foreground text-label h-9 leading-4 font-bold"
                >
                  {fundingRouteNetworkLabel(i18n, candidate)}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      ) : (
        <LockedNetworkWell value={current} testId={testId} />
      )}
    </Field>
  );
}

function LockedNetworkWell({ value, testId }: { readonly value: string; readonly testId: string }) {
  const { t } = useLingui();
  return (
    <div className={cn(WELL_CLASS, "flex h-9 items-center gap-2 px-3.5")} data-testid={testId}>
      <span className="text-foreground text-label leading-4 font-bold">{value}</span>
      <span className="text-muted-foreground text-label ml-auto flex items-center gap-1.5 leading-4 font-normal">
        <Lock className="size-3.5" aria-hidden="true" />
        {t`Only network supported`}
      </span>
    </div>
  );
}

/** 不绑 USDC route 的锁定网络行（USDT 兑换充值等 vendor 形态，只有一条执行路径）。 */
export function FundingLockedNetworkRow({
  label,
  value,
  testId,
}: {
  readonly label: string;
  readonly value: string;
  readonly testId: string;
}) {
  return (
    <Field className="gap-1.5">
      <FieldLabel className="text-muted-foreground text-label leading-4 font-normal">
        {label}
      </FieldLabel>
      <LockedNetworkWell value={value} testId={testId} />
    </Field>
  );
}

/** 金额预设 chips（25% / 50% / Max）：当前值恰等于某档时该档点亮。 */
export function FundingPresetChips({
  presets,
  value,
  onChange,
}: {
  readonly presets: readonly FundingAmountPreset[];
  readonly value: string;
  readonly onChange: (next: string) => void;
}) {
  const { t } = useLingui();
  const active = activeFundingAmountPreset(value, presets);
  return (
    <ToggleGroup
      type="single"
      size="sm"
      spacing={1.5}
      value={active?.label ?? ""}
      onValueChange={(label) => {
        const preset = presets.find((candidate) => candidate.label === label);
        if (preset) onChange(preset.amount);
      }}
      aria-label={t`Amount presets`}
    >
      {presets.map((preset) => (
        <ToggleGroupItem
          key={preset.label}
          value={preset.label}
          className="border-border text-muted-foreground hover:bg-fill-2 hover:text-foreground data-[state=on]:bg-fill-2 data-[state=on]:text-foreground rounded-control text-label h-6 min-w-11 border px-2.5 leading-4 font-normal data-[state=on]:border-transparent"
        >
          {preset.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

interface FundingAmountWellProps {
  readonly value: string;
  readonly onChange: (next: string) => void;
  readonly symbol: string;
  /** 预设 chips；null = 余额未知，不出预设行。 */
  readonly presets: readonly FundingAmountPreset[] | null;
  /** 稿右侧「x USDC available」的数（已格式化）；null 不显示。 */
  readonly available: string | null;
  /** 井内红字（稿：Minimum deposit is … / Exceeds wallet balance）。 */
  readonly error: string | null;
  /** 该资产在本路径的真实精度上限；超位的整次编辑被静默否决（ADR-0140 决策 3/6，SIGLA-1291）。 */
  readonly decimals: number;
  readonly testId: string;
}

/** 资产计价金额井：大号输入（等宽数字）+ 单位 + 预设 chips + 可用额 + 行内错误。 */
export function FundingAmountWell({
  value,
  onChange,
  symbol,
  presets,
  available,
  error,
  decimals,
  testId,
}: FundingAmountWellProps) {
  const { t } = useLingui();
  const { guardChange, announcement } = useAmountAdmissionGate(decimals, t`Invalid value`);
  return (
    <Field data-invalid={error !== null || undefined} className="gap-0">
      <InputGroup
        className={cn(WELL_CLASS, "h-auto flex-col items-stretch gap-0 px-[15px] py-[13px]")}
      >
        <span className="text-muted-foreground text-label">{t`Amount`}</span>
        <div className="mt-0.5 flex items-baseline gap-2">
          <InputGroupInput
            type="text"
            inputMode="decimal"
            placeholder="0.00"
            value={value}
            onChange={(event) => guardChange(value, event.target.value, onChange)}
            aria-invalid={error !== null || undefined}
            aria-label={t`Amount`}
            data-testid={testId}
            className="text-display-sm px-0 leading-8 font-bold tabular-nums"
          />
          <span className="text-muted-foreground text-label leading-4">{symbol}</span>
        </div>
        {presets !== null && (
          <div className="mt-2.5 flex items-center gap-1.5">
            <FundingPresetChips presets={presets} value={value} onChange={onChange} />
            {available !== null && (
              <span className="text-muted-foreground text-label ml-auto leading-4 whitespace-nowrap tabular-nums">
                <Trans>
                  {available} {symbol} available
                </Trans>
              </span>
            )}
          </div>
        )}
        {error !== null && <FieldError className="text-label mt-2 leading-4">{error}</FieldError>}
        <span role="status" aria-live="polite" className="sr-only">
          {announcement}
        </span>
      </InputGroup>
    </Field>
  );
}

export interface FundingTransferEndpoint {
  /** 账户名（稿：Perps / Spot / HyperCore / HyperEVM）。 */
  readonly label: string;
  /** 副行（稿：Trading account / Spot balance / 缩写地址）。 */
  readonly caption: string;
  /** 右侧余额（已格式化，带单位）。 */
  readonly balance: string;
}

/** 划转路线卡：From / To 两口井 + 居中的换向圆钮（稿 Transfer USDC / Transfer EVM · Core）。 */
export function FundingTransferRoute({
  from,
  to,
  onFlip,
  testId,
}: {
  readonly from: FundingTransferEndpoint;
  readonly to: FundingTransferEndpoint;
  readonly onFlip: () => void;
  readonly testId: string;
}) {
  const { t } = useLingui();
  const endpoints = [
    { key: "from", title: t({ message: "From", context: "transfer-route" }), endpoint: from },
    { key: "to", title: t({ message: "To", context: "transfer-route" }), endpoint: to },
  ] as const;
  return (
    <div className="relative flex flex-col gap-1" data-testid={testId}>
      {endpoints.map(({ key, title, endpoint }) => (
        <div
          key={key}
          className={cn(WELL_CLASS, "flex items-center gap-3 px-3.5 py-[11px]")}
          data-testid={`${testId}-${key}`}
        >
          <span className="text-muted-foreground text-label w-8 leading-4">{title}</span>
          <span className="flex min-w-0 flex-col">
            <span className="text-foreground text-label leading-4.5 font-bold">
              {endpoint.label}
            </span>
            <span className="text-muted-foreground text-label truncate leading-4">
              {endpoint.caption}
            </span>
          </span>
          <span className="text-muted-foreground text-label ml-auto leading-4 whitespace-nowrap tabular-nums">
            {endpoint.balance}
          </span>
        </div>
      ))}
      <Button
        type="button"
        variant="secondary"
        size="small"
        iconOnly
        aria-label={t`Switch direction`}
        title={t`Switch direction`}
        data-testid={`${testId}-flip`}
        className="border-modal hover:bg-fill absolute top-1/2 left-1/2 size-7 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px]"
        onClick={onFlip}
      >
        <ArrowDownUp className="size-3.5" />
      </Button>
    </div>
  );
}

export interface FundingSummaryRow {
  readonly label: string;
  readonly value: string;
  /** 结果行加粗（稿：You'll receive）。 */
  readonly strong?: boolean;
  readonly testId?: string;
}

/** 精简 summary（稿：Network fee / Network / You'll receive / Est. arrival），顶部发丝分隔。 */
export function FundingSummary({ rows }: { readonly rows: readonly FundingSummaryRow[] }) {
  return (
    <dl className="border-border text-label flex flex-col gap-2 border-t px-0.5 pt-3 leading-4">
      {rows.map((row) => (
        <div key={row.label} className="flex items-center justify-between gap-2.5">
          <dt className="text-muted-foreground font-normal">{row.label}</dt>
          <dd
            className={cn(
              // 长值（如完整目的地址）超宽时折行，不撑破弹窗
              "text-foreground min-w-0 text-right break-all tabular-nums",
              row.strong ? "font-bold" : "font-normal",
            )}
            data-testid={row.testId}
          >
            {row.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** 注记（稿：summary 下方的 secondary 底提示块）。 */
export function FundingNote({ children }: { readonly children: ReactNode }) {
  return (
    <p className="bg-fill-2 text-muted-foreground rounded-container text-label px-2.5 py-2 leading-4.5 text-pretty">
      {children}
    </p>
  );
}

/** CTA：Button `lg` 档原样（与弹窗 host 层的 Log In / Done 同档），只铺满。稿的 48 / 700 不追（2026-09-19 裁决）。 */
export function FundingCta(props: ComponentProps<typeof Button>) {
  return (
    <Button
      variant="primary"
      size="large"
      {...props}
      className={cn("mt-1 w-full", props.className)}
    />
  );
}
