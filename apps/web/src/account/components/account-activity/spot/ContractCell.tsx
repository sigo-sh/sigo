import CopyToClipboard from "react-copy-to-clipboard";
import { useLingui } from "@lingui/react/macro";

import { Button } from "@sigla/uikit/ui/button";
import { Icon } from "@sigla/uikit/ui/icon";
import { useToast } from "@sigla/uikit/ui/sonner";

import copyIcon from "@/assets/icons/copy.svg";
import externalLinkIcon from "@/assets/icons/external-link.svg";
import { platformRuntime } from "@/boot/platformRuntime";

interface ContractCellProps {
  readonly contract: string;
}

/** Contract 缩写：`0x7317...e7ab`（对齐 HL 官方 Contract 列）。 */
function shortenContractId(contract: string): string {
  return `${contract.slice(0, 6)}...${contract.slice(-4)}`;
}

export function ContractCell({ contract }: ContractCellProps) {
  const { t } = useLingui();
  const { toast } = useToast();

  return (
    <span className="inline-flex items-center gap-1">
      <a
        href={platformRuntime.network.getExplorerTokenUrl(contract)}
        target="_blank"
        rel="noopener noreferrer"
        className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1"
        aria-label={t`View on explorer`}
      >
        <span className="text-label font-mono" title={contract}>
          {shortenContractId(contract)}
        </span>
        <Icon icon={externalLinkIcon} className="size-3" aria-hidden />
      </a>
      <CopyToClipboard text={contract} onCopy={() => toast.show(t`Copied`)}>
        <Button
          type="button"
          variant="ghost"
          size="small"
          iconOnly
          leftIcon={<Icon icon={copyIcon} className="size-3" aria-hidden />}
          aria-label={t`Copy contract`}
        />
      </CopyToClipboard>
    </span>
  );
}
