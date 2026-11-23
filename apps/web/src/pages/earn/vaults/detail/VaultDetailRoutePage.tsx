import { useParams } from "@tanstack/react-router";

import { useNavigate } from "@/platform/routing/useNavigate";

import { VaultDetailPage } from "./VaultDetailPage";

export function VaultDetailRoutePage(): React.ReactElement {
  const navigate = useNavigate();
  const { vaultAddress } = useParams({ from: "/$locale/vaults_/$vaultAddress" });

  return (
    <VaultDetailPage
      vaultId={decodeURIComponent(vaultAddress)}
      onBack={() => navigate("/earn?tab=vaults")}
    />
  );
}
