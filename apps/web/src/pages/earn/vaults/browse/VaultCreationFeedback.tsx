import { Trans } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import { formatOfficialQuote, withThousands } from "@sigla/shared-kernel";
import type {
  VaultCreationFundingAssessment,
  VaultCreationTextAssessment,
  VaultCreationTextField,
} from "@sigla/vaults";
import { VAULT_CREATION_RULES } from "@sigla/vaults/shell";

/** 只读对账用镜像门；未知值保持空串，不伪造成 0。 */
function requiredBalanceDisplay(required: BigNumber | null | undefined): string {
  return required ? formatOfficialQuote(required) : "";
}

export function FundingIssueMessage({
  assessment,
}: {
  readonly assessment: VaultCreationFundingAssessment;
}): React.ReactNode {
  const { minimumDepositUsdc } = VAULT_CREATION_RULES;
  switch (assessment.issue) {
    case "required":
      return <Trans>Enter an initial deposit.</Trans>;
    case "invalidAmount":
      return <Trans>Enter a valid USDC amount.</Trans>;
    case "belowMinimumDeposit":
      return (
        <Trans>
          Initial deposit must be at least {withThousands(minimumDepositUsdc.toFixed())} USDC.
        </Trans>
      );
    case "balanceUnavailable":
      return <Trans>Available balance is unavailable.</Trans>;
    case "insufficientBalance":
      return (
        <Trans>
          You need {requiredBalanceDisplay(assessment.requiredBalanceUsdc)} USDC available to cover
          the deposit and creation fee.
        </Trans>
      );
    case null:
      return null;
  }
}

export function CreationTextIssueMessage({
  field,
  assessment,
}: {
  readonly field: VaultCreationTextField;
  readonly assessment: VaultCreationTextAssessment;
}): React.ReactNode {
  const { length, minimum, maximum, issue } = assessment;
  if (issue === null) return null;
  if (field === "name")
    return issue === "too-long" ? (
      <Trans>
        The name has {length} characters, which is greater than the limit of {maximum}.
      </Trans>
    ) : (
      <Trans>
        The name has {length} characters, which is less than the minimum of {minimum}.
      </Trans>
    );
  return issue === "too-long" ? (
    <Trans>
      The description is {length} characters, which is greater than the limit of {maximum}.
    </Trans>
  ) : (
    <Trans>
      The description has {length} characters, which is less than the minimum of {minimum}.
    </Trans>
  );
}
