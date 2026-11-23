/**
 * 警告设置——一键恢复本网络下被永久隐藏的 warning（「设置」tab）。
 *
 * 做成按钮而非 checkbox：官方 `Show All Warnings` 是 checkbox，得靠 `placeholder…` 哨兵才
 * 能点成未勾选，那是它的实现妥协，我方不复制。行内说明（None hidden / N hidden）与按钮
 * enabled 态都从隐藏集合的条数派生（SIGLA-404）。
 */
import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";

import { useCurrentNetwork } from "@sigla/runtime-registry";
import { Button } from "@sigla/uikit/ui/button";

import {
  restoreAllHiddenWarnings,
  useHiddenWarningCount,
} from "../hidden-warnings/useHiddenWarnings";
import {
  SETTINGS_ROW_CLASS,
  SettingsList,
  SettingsRowText,
  SettingsSection,
} from "./SettingsSection";

export function HiddenWarningsField(): JSX.Element {
  const hiddenCount = useHiddenWarningCount();
  const network = useCurrentNetwork();

  return (
    <SettingsSection title={<Trans>Warnings</Trans>}>
      <SettingsList>
        <div className={SETTINGS_ROW_CLASS}>
          <SettingsRowText
            label={<Trans>Hidden warnings</Trans>}
            description={
              hiddenCount === 0 ? <Trans>None hidden</Trans> : <Trans>{hiddenCount} hidden</Trans>
            }
          />
          <Button
            variant="secondary"
            size="small"
            className="shrink-0"
            disabled={hiddenCount === 0}
            data-testid="restore-hidden-warnings"
            onClick={() => restoreAllHiddenWarnings(network)}
          >
            <Trans>Restore</Trans>
          </Button>
        </div>
      </SettingsList>
    </SettingsSection>
  );
}
