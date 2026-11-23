import type { ReactNode } from "react";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import { MinusIcon, PlusIcon } from "lucide-react";

import { Button } from "@sigla/uikit/ui/button";
import { DialogFooter } from "@sigla/uikit/ui/dialog";
import { Field, FieldGroup } from "@sigla/uikit/ui/field";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
  InputGroupText,
} from "@sigla/uikit/ui/input-group";

import { LeverageSlider } from "./LeverageSlider";

interface LeverageEditorState {
  draft: string;
  sliderValue: number;
  maxLeverage: number;
  isDraftValid: boolean;
  isPending: boolean;
  canConfirm: boolean;
}

interface LeverageEditorActions {
  onDraftChange: (value: string) => void;
  onStep: (delta: -1 | 1) => void;
  onBlur: () => void;
  onCancel: () => void;
  onConfirm: () => void;
}

interface LeverageEditorProps {
  state: LeverageEditorState;
  actions: LeverageEditorActions;
  /** 滑杆与按钮之间的摘要块（稿：Max position size / Max leverage 信息井 + 高杠杆提示） */
  summary?: ReactNode;
}

export function LeverageEditor({ state, actions, summary }: LeverageEditorProps) {
  const { i18n } = useLingui();

  return (
    // 稿:721：各块间距 12
    <div className="flex flex-col gap-3" data-testid="leverage-editor">
      <FieldGroup>
        <Field data-invalid={!state.isDraftValid} data-disabled={state.isPending || undefined}>
          {/* 稿:763：井走 InputGroup 默认几何（h-9）；数值是弹窗主读数，14 / 500 不走 flat 压字 */}
          <InputGroup data-disabled={state.isPending || undefined}>
            <InputGroupAddon>
              <InputGroupButton
                size="icon-sm"
                aria-label={i18n._(msg`Decrease leverage`)}
                disabled={state.isPending || state.sliderValue <= 1}
                onClick={() => actions.onStep(-1)}
              >
                <MinusIcon aria-hidden="true" />
              </InputGroupButton>
            </InputGroupAddon>
            {/* 稿:767：数值与单位紧贴居中（`20x`），输入框按字符数收宽；整段是 label，点空白处也聚焦输入 */}
            <label className="flex min-w-0 flex-1 cursor-text items-center justify-center gap-px self-stretch">
              <InputGroupInput
                value={state.draft}
                aria-label={i18n._(msg`Adjust Leverage`)}
                aria-invalid={!state.isDraftValid}
                disabled={state.isPending}
                inputMode="numeric"
                pattern="[0-9]*"
                className="text-body-lg flex-none px-0 text-right leading-5 font-medium tabular-nums"
                style={{ width: `${Math.max(1, state.draft.length)}ch` }}
                onChange={(event) => actions.onDraftChange(event.target.value)}
                onBlur={actions.onBlur}
              />
              <InputGroupText className="leading-5 font-medium">{"x"}</InputGroupText>
            </label>
            <InputGroupAddon align="inline-end">
              <InputGroupButton
                size="icon-sm"
                aria-label={i18n._(msg`Increase leverage`)}
                disabled={state.isPending || state.sliderValue >= state.maxLeverage}
                onClick={() => actions.onStep(1)}
              >
                <PlusIcon aria-hidden="true" />
              </InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
        </Field>
      </FieldGroup>

      {/* 滑杆 root 是 24px 命中带（h-6，见 LeverageSlider）；上下内距按稿（:775 `padding:10px 0 32px`）补出拇指气泡与刻度标签行的空间 */}
      <div className="pt-2.5 pb-8">
        <LeverageSlider
          value={state.sliderValue}
          maxLeverage={state.maxLeverage}
          isDisabled={state.isPending}
          onChange={(value) => actions.onDraftChange(String(value))}
        />
      </div>

      {summary}

      <DialogFooter>
        <Button
          type="button"
          variant="secondary"
          disabled={state.isPending}
          onClick={actions.onCancel}
        >
          <Trans>Cancel</Trans>
        </Button>
        <Button
          type="button"
          variant="primary"
          disabled={!state.canConfirm}
          loading={state.isPending}
          onClick={actions.onConfirm}
        >
          <Trans>Confirm</Trans>
        </Button>
      </DialogFooter>
    </div>
  );
}
