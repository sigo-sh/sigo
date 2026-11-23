// Explore 历史列表的「Export as CSV」入口（SIGLA-1057）—— 稿 explore-earn.jsx `MeLogBar` 右侧的强调色文字链。
// Earn Interest / Earn Action History / Staking Reward History / Staking Action History 四处共用；
// 内容与文件名由调用方从 context 包根取（同 web），落盘 + 系统分享归 `useCsvExport`。
import { useLingui } from "@lingui/react/macro";

import { useCsvExport, type CsvExportRequest } from "../../platform/csv-export/useCsvExport";
import { Button, IconButton } from "../../ui";

export function CsvExportButton({
  testID,
  disabled = false,
  request,
  variant = "link",
}: {
  readonly testID: string;
  /** 无数据时置灰（同 web `rows.length === 0`）。 */
  readonly disabled?: boolean;
  readonly request: CsvExportRequest;
  /** `link` = Earn 稿的强调色文字链；`icon` = Staking 控制条右侧 IconButton（SIGLA-1423）。 */
  readonly variant?: "link" | "icon";
}) {
  const { t } = useLingui();
  const csvExport = useCsvExport();
  const inactive = disabled || csvExport.isBusy;
  if (variant === "icon") {
    return (
      <IconButton
        testID={testID}
        name="download-outline"
        size={32}
        disabled={inactive}
        accessibilityLabel={t`Export as CSV`}
        onPress={() => csvExport.exportCsv(request)}
      />
    );
  }
  return (
    <Button
      testID={testID}
      variant="link"
      size="regular"
      leftIcon="download-outline"
      disabled={disabled}
      loading={csvExport.isBusy}
      onPress={() => csvExport.exportCsv(request)}
    >
      {t`Export as CSV`}
    </Button>
  );
}
