import { Outlet } from "@tanstack/react-router";
import { useTitle } from "ahooks";

import {
  CoreEvmTransferFlowHost,
  LoginDialogHost,
  PairedSessionNotices,
  PhoneApprovalDialogHost,
} from "@/account";
import { AppShell } from "@/layout/AppShell";
import { CommandPalette } from "@/layout/command/CommandPalette";
import { NetworkMismatchBanner } from "@/layout/components/NetworkMismatchBanner";
import {
  DepositDialogHost,
  FundingFlowToasts,
  InternalTransferDialogHost,
  WithdrawDialogHost,
} from "@/pages/funding";
import { BotInAppNotices } from "@/platform/bot/BotInAppNotices";
import { ConnectionBanner } from "@/platform/realtime/ConnectionIndicator";
import { DeeplinkDialog } from "@/platform/routing/DeeplinkDialog";
import { useDeeplink } from "@/platform/routing/useDeeplink";

import { useDevice } from "../platform/device/useDevice";

export function Layout() {
  const { isH5 } = useDevice();
  useDeeplink();
  useTitle("Sigla — Hyperliquid Builder front-end");

  return (
    <>
      <AppShell bare={isH5}>
        <NetworkMismatchBanner />
        <ConnectionBanner />
        <Outlet />
      </AppShell>
      {!isH5 && <CommandPalette />}
      <LoginDialogHost />
      <PhoneApprovalDialogHost />
      <PairedSessionNotices />
      <DeeplinkDialog />
      <DepositDialogHost />
      <InternalTransferDialogHost />
      <WithdrawDialogHost />
      <CoreEvmTransferFlowHost />
      <FundingFlowToasts />
      <BotInAppNotices />
    </>
  );
}
