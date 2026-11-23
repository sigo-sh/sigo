// 桌面首次接入 3 步（SIGLA-2266，规格 §2「接入」/ §9 遥测披露 / §10.2，稿 web-desktop-onboarding）：只在桌面壳。
// 1 intro：能做什么 · 每步会问你 · 两条硬拦 · 遥测披露；Connect = 会话拿接入码 → main 转执行器认领。
// 2 extension：装 Sigla Chrome 扩展（可跳过，文件 / 命令不依赖它），状态读 main 推来的 `status.chrome`。
// 3 phone：「添加审批手机」二维码（onboarding 上下文）。三步同一个对话框，切换不跳宽。
// 状态住在列表面板里而不是「Connect」行里：接入成功后那一行就消失了，引导得接着走。
import { useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import {
  AlertTriangle,
  Check,
  File,
  Globe,
  Info,
  Lock,
  Puzzle,
  ShieldCheck,
  Terminal,
  type LucideIcon,
} from "lucide-react";

import type { BotOwnerSession } from "@sigla/bot";
import { useEnrollDesktopNode } from "@sigla/execution-target";
import { BotDesktopNodesError } from "@sigla/execution-target/shell";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { Dialog } from "@sigla/uikit/ui/dialog";
import { Separator } from "@sigla/uikit/ui/separator";
import { Spinner } from "@sigla/uikit/ui/spinner";
import { submitToast } from "@sigla/uikit/ui/submit-toast";

import { AddApprovalPhoneContent } from "./ApprovalPhones";
import {
  DesktopDialogContent,
  DesktopDialogFooter,
  DesktopDialogHeader,
} from "./desktopDialogFrame";
import type { useDesktopOnboarding } from "./useDesktopOnboarding";
import { useThisComputer } from "./useThisComputer";

/** 没装 Google Chrome 时「Get Chrome」的落地页；渲染层的新窗口由 main 交系统浏览器打开。 */
export const CHROME_DOWNLOAD_URL = "https://www.google.com/chrome/";

class ClaimFailed extends Error {}

export function DesktopOnboardingDialog({
  session,
  onboarding,
}: {
  readonly session: BotOwnerSession;
  readonly onboarding: ReturnType<typeof useDesktopOnboarding>;
}) {
  const { status } = useThisComputer();
  const { step, pairing } = onboarding;
  return (
    <Dialog open={step !== null} onOpenChange={(open) => !open && onboarding.close()}>
      <DesktopDialogContent testId="desktop-onboarding">
        {step === "intro" && (
          <IntroStep
            session={session}
            onCancel={onboarding.close}
            onConnected={onboarding.toExtension}
          />
        )}
        {step === "extension" && <ExtensionStep onNext={onboarding.toPhone} />}
        {step === "phone" && (
          <AddApprovalPhoneContent
            pairing={pairing.dialog?.pairing ?? null}
            baseline={pairing.dialog?.baseline ?? []}
            approvers={status?.approvers ?? []}
            approverConfirming={status?.approverConfirming ?? null}
            onboarding
            onRefresh={() => void pairing.start(true)}
            onClose={onboarding.close}
          />
        )}
      </DesktopDialogContent>
    </Dialog>
  );
}

function IntroStep({
  session,
  onCancel,
  onConnected,
}: {
  readonly session: BotOwnerSession;
  readonly onCancel: () => void;
  readonly onConnected: () => void;
}) {
  const { t } = useLingui();
  const { host, status } = useThisComputer();
  const enroll = useEnrollDesktopNode(session, async (enrollment) => {
    if (host === null) return;
    const result = await host.claim({ code: enrollment.code, botOrigin: enrollment.botOrigin });
    if (!result.ok) throw new ClaimFailed(String(result.status));
    onConnected();
  });
  const connect = () =>
    void submitToast({
      loading: t`Connecting this computer…`,
      run: () => enroll.mutateAsync(status?.computerName ?? ""),
      resolve: () => ({ tone: "success", message: t`This computer is connected.` }),
      resolveError: (error) =>
        error instanceof BotDesktopNodesError && error.failure === "node_limit"
          ? t`You’ve reached the limit of computers. Remove one first.`
          : t`Couldn’t connect this computer. Please try again.`,
    });
  const capabilities: readonly {
    readonly icon: LucideIcon;
    readonly title: string;
    readonly text: string;
  }[] = [
    { icon: Globe, title: t`Chrome`, text: t`Read pages and act in tabs where you’re signed in.` },
    { icon: File, title: t`Files`, text: t`Read and write files on this Mac.` },
    {
      icon: Terminal,
      title: t`Commands`,
      text: t`Run commands, including background jobs for up to 6 hours.`,
    },
  ];
  const blocks = [
    t`Exchange and wallet websites stay view-only.`,
    t`Bots can’t reach Sigla’s trading keys or data.`,
  ];
  return (
    <>
      <DesktopDialogHeader
        step={1}
        title={t`Let your bots use this computer`}
        description={t`When you ask in chat, from a Routine or from your phone, bots can work on this Mac for you.`}
      />
      <div className="flex flex-col gap-3">
        {capabilities.map(({ icon: Icon, title, text }) => (
          <div key={title} className="flex items-start gap-3">
            <span
              aria-hidden="true"
              className="bg-fill-2 rounded-control text-foreground flex size-8 shrink-0 items-center justify-center"
            >
              <Icon className="size-4" strokeWidth={1.75} />
            </span>
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="text-body text-foreground font-medium">{title}</span>
              <span className="text-label text-muted-foreground">{text}</span>
            </span>
          </div>
        ))}
      </div>
      <div className="bg-fill rounded-container flex flex-col gap-2.5 p-3">
        <span className="text-body flex items-start gap-2">
          <ShieldCheck
            aria-hidden="true"
            className="text-primary mt-px size-4 shrink-0"
            strokeWidth={1.75}
          />
          <span>
            <Trans>
              <span className="text-foreground font-medium">Bots ask you before every action.</span>{" "}
              <span className="text-muted-foreground">
                You approve here, or on your phone when you’re away. Later you can trust this
                computer to stop the questions.
              </span>
            </Trans>
          </span>
        </span>
        <Separator />
        <span className="text-caption text-muted-foreground font-medium">
          {t`Always, even on a trusted computer`}
        </span>
        {blocks.map((block) => (
          <span key={block} className="text-body text-foreground flex items-start gap-2">
            <Lock
              aria-hidden="true"
              className="text-muted-foreground mt-px size-4 shrink-0"
              strokeWidth={1.75}
            />
            <span>{block}</span>
          </span>
        ))}
      </div>
      <span className="text-caption text-muted-foreground">
        {t`Security and usage signals from this computer carry no file paths, page addresses, commands or computer name. They can’t be turned off.`}
      </span>
      <DesktopDialogFooter>
        <Button
          type="button"
          variant="ghost"
          onClick={onCancel}
          data-testid="desktop-onboarding-cancel"
        >
          {t`Cancel`}
        </Button>
        <Button
          type="button"
          loading={enroll.isPending}
          onClick={connect}
          data-testid="desktop-onboarding-connect"
        >
          {t`Connect`}
        </Button>
      </DesktopDialogFooter>
    </>
  );
}

type ExtensionView = "noChrome" | "missing" | "waiting" | "connected";

function ExtensionStep({ onNext }: { readonly onNext: () => void }) {
  const { t } = useLingui();
  const { host, status } = useThisComputer();
  // 点过「Get the extension」= 本地等待态，直到 main 推来 `extension_connected`。
  const [requested, setRequested] = useState(false);
  const chrome = status?.chrome ?? "extension_missing";
  const view: ExtensionView =
    chrome === "extension_connected"
      ? "connected"
      : chrome === "unavailable"
        ? "noChrome"
        : requested
          ? "waiting"
          : "missing";
  const statusText = {
    noChrome: t`Chrome isn’t available. Install Google Chrome on this Mac, then add the extension.`,
    missing: t`Not added yet`,
    waiting: t`Waiting for Chrome… Click Add to Chrome on the page that opened.`,
    connected: t`Connected to Chrome`,
  }[view];
  const getExtension = () => {
    host?.openExtensionInstall();
    setRequested(true);
  };
  return (
    <>
      <DesktopDialogHeader
        step={2}
        title={t`Add the Sigla extension to Chrome`}
        description={t`Bots use Google Chrome through the Sigla extension. Files and commands work without it.`}
      />
      <div
        className="rounded-container ring-border flex items-center gap-3 p-3 ring-1 ring-inset"
        data-testid="desktop-onboarding-extension"
        data-state={view}
      >
        <span
          aria-hidden="true"
          className="bg-fill-2 rounded-control text-foreground flex size-9 shrink-0 items-center justify-center"
        >
          <Puzzle className="size-4.5" strokeWidth={1.75} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-body text-foreground font-medium">
            {view === "noChrome" ? t`Google Chrome` : t`Sigla for Chrome`}
          </span>
          <span
            className={cn(
              "text-label flex items-start gap-1.5",
              view === "noChrome" && "text-warning",
              view === "connected" && "text-success",
              (view === "missing" || view === "waiting") && "text-muted-foreground",
            )}
          >
            {view === "noChrome" && (
              <AlertTriangle aria-hidden="true" className="mt-0.5 size-3 shrink-0" />
            )}
            {view === "waiting" && (
              <Spinner aria-hidden="true" className="mt-0.5 size-3 shrink-0" />
            )}
            {view === "connected" && (
              <Check aria-hidden="true" className="mt-0.5 size-3 shrink-0" />
            )}
            <span>{statusText}</span>
          </span>
        </span>
      </div>
      <span className="text-label text-muted-foreground flex items-start gap-2">
        <Info aria-hidden="true" className="mt-px size-3.5 shrink-0" strokeWidth={1.75} />
        <span>
          {t`While a bot works in a tab, Chrome shows a bar saying Sigla started debugging this browser. That’s expected. Clicking Cancel on that bar stops the bot in Chrome.`}
        </span>
      </span>
      <DesktopDialogFooter>
        {view !== "connected" && (
          <Button
            type="button"
            variant="ghost"
            onClick={onNext}
            data-testid="desktop-onboarding-skip-extension"
          >
            {t`Skip for now`}
          </Button>
        )}
        {view === "noChrome" ? (
          <Button asChild data-testid="desktop-onboarding-extension-primary">
            <a href={CHROME_DOWNLOAD_URL} target="_blank" rel="noopener noreferrer">
              {t`Get Chrome`}
            </a>
          </Button>
        ) : view === "missing" ? (
          <Button
            type="button"
            onClick={getExtension}
            data-testid="desktop-onboarding-extension-primary"
          >
            {t`Get the extension`}
          </Button>
        ) : (
          <Button
            type="button"
            disabled={view === "waiting"}
            onClick={onNext}
            data-testid="desktop-onboarding-extension-primary"
          >
            {t`Continue`}
          </Button>
        )}
      </DesktopDialogFooter>
    </>
  );
}
