import { useRef, useState, type FormEvent } from "react";
import { useLingui } from "@lingui/react/macro";

import { useAccountMode, useMasterAddress } from "@sigla/account";
import { usesUnifiedBalance } from "@sigla/account/shell";
import { useAccountSummary } from "@sigla/perps";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { submitToast } from "@sigla/uikit/ui/submit-toast";
import { useCreateVault, useRefreshVaultReads } from "@sigla/vaults";
import { assessVaultCreation } from "@sigla/vaults/shell";

import { useNavigate } from "@/platform/routing/useNavigate";

export function useVaultCreationForm(onCreated: () => void) {
  const { t } = useLingui();
  const navigate = useNavigate();
  const masterAddress = useMasterAddress();
  const accountSummary = useAccountSummary(masterAddress, ACTIVE_MARKET_DATA_DEMAND);
  const accountMode = useAccountMode(masterAddress, ACTIVE_MARKET_DATA_DEMAND);
  const unifiedBalance = usesUnifiedBalance(accountMode.data);
  const creation = useCreateVault();
  const refreshVaultReads = useRefreshVaultReads();
  const submitting = useRef(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [initialDeposit, setInitialDeposit] = useState("");
  const {
    availableBalanceUsdc,
    funding: fundingAssessment,
    name: nameAssessment,
    description: descriptionAssessment,
    canSubmit,
  } = assessVaultCreation({
    name,
    description,
    initialDeposit,
    availableBalanceUsdc:
      accountMode.data === undefined
        ? null
        : (accountSummary.data?.maxTransferableToVaultForMode(unifiedBalance) ?? null),
  });

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit || submitting.current) return;
    // mutation pending 要到下次 render 才可见；同一轮重复 submit 先由事件锁挡住。
    submitting.current = true;
    try {
      const address = await submitToast({
        loading: t`Creating vault…`,
        run: () =>
          creation.mutateAsync({
            name: nameAssessment.value,
            description: descriptionAssessment.value,
            initialDeposit: initialDeposit.trim(),
          }),
        resolve: () => ({ tone: "success", message: t`Vault created` }),
      });
      if (address) {
        // L1 已创建成功，回读另起，不把回读失败误报成创建失败或重扣 fee。
        onCreated();
        void refreshVaultReads();
        navigate(`/vaults/${address}`);
      }
    } finally {
      submitting.current = false;
    }
  }

  return {
    name,
    setName,
    nameAssessment,
    description,
    setDescription,
    descriptionAssessment,
    initialDeposit,
    setInitialDeposit,
    availableBalanceUsdc,
    fundingAssessment,
    canSubmit,
    isPending: creation.isPending,
    handleSubmit,
  };
}
