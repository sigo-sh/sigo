/**
 * 下单区页脚的「Max 滑点」值按钮 + 就地「Adjust Max Slippage」弹窗（对齐官方：点 Max 弹专用
 * 小模态，不跳设置抽屉）。perps / spot 两个页脚共用。
 *
 * 与抽屉内 `SlippageField` 读写同一个 store 值；区别是显式 Confirm 提交（模态里失焦即存会误存）：
 * 取消 / 关闭不写入，非法输入（空串 / 低于 kernel 下界）Confirm 禁用。解析与夹取全走 kernel。
 *
 * 按钮文字由调用方以 children 传入：调用点住在页脚 `<Trans>` 里，children 让 i18n 消息保持
 * `<1>{1}%</1>` 结构（两个页脚共用同一条消息）。
 */
import { useState, type JSX, type ReactNode } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import {
  maxSlippageBpsToPercent,
  normalizeMaxSlippagePercentInput,
  percentToMaxSlippageBps,
} from "@sigla/trading-kernel";
import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@sigla/uikit/ui/dialog";
import { Field } from "@sigla/uikit/ui/field";
import { FlatButton, FlatDialogContent, FlatInputGroup } from "@sigla/uikit/ui/flat";
import { InputGroupAddon, InputGroupInput, InputGroupText } from "@sigla/uikit/ui/input-group";

import { setMaxSlippageBps, useMaxSlippageBps } from "../store/tradeSettingsStore";
import { MaxSlippageScopeText } from "./MaxSlippageScopeText";

interface MaxSlippageTriggerProps {
  /** 按钮文字（当前 Max 值），由页脚格式化后传入。 */
  readonly children: ReactNode;
  readonly "data-testid"?: string;
}

export function MaxSlippageTrigger({
  children,
  "data-testid": testId,
}: MaxSlippageTriggerProps): JSX.Element {
  const [open, setOpen] = useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <FlatButton
          type="button"
          variant="link"
          size="small"
          className="h-auto p-0 text-inherit underline"
          data-testid={testId}
        >
          {children}
        </FlatButton>
      </DialogTrigger>
      <FlatDialogContent data-testid="max-slippage-dialog">
        <DialogHeader>
          <DialogTitle>
            <Trans>Adjust Max Slippage</Trans>
          </DialogTitle>
          <DialogDescription>
            <MaxSlippageScopeText />
          </DialogDescription>
        </DialogHeader>
        {/* 内容随弹窗挂载：每次打开草稿都从 store 当前值起步，无需复位 effect。 */}
        <MaxSlippageForm onDone={() => setOpen(false)} />
      </FlatDialogContent>
    </Dialog>
  );
}

function MaxSlippageForm({ onDone }: { readonly onDone: () => void }): JSX.Element {
  const { t } = useLingui();
  const maxSlippageBps = useMaxSlippageBps();
  const [draft, setDraft] = useState(() => maxSlippageBpsToPercent(maxSlippageBps));
  const draftBps = percentToMaxSlippageBps(draft);
  const invalid = draftBps === null;

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (draftBps === null) return;
        setMaxSlippageBps(draftBps);
        onDone();
      }}
    >
      <Field data-invalid={invalid}>
        <FlatInputGroup>
          <InputGroupInput
            inputMode="decimal"
            aria-label={t`Max slippage`}
            aria-invalid={invalid}
            data-testid="max-slippage-dialog-input"
            value={draft}
            onChange={(e) => {
              const normalized = normalizeMaxSlippagePercentInput(e.target.value);
              if (normalized !== null) setDraft(normalized);
            }}
          />
          <InputGroupAddon align="inline-end">
            <InputGroupText>%</InputGroupText>
          </InputGroupAddon>
        </FlatInputGroup>
      </Field>
      <DialogFooter>
        <Button type="submit" variant="primary" disabled={invalid}>
          <Trans>Confirm</Trans>
        </Button>
      </DialogFooter>
    </form>
  );
}
