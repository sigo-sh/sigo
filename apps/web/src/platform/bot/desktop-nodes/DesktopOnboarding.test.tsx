// @vitest-environment jsdom
// 桌面首次接入 3 步（SIGLA-2266，稿 web-desktop-onboarding / web-desktop-approver-qr）：步骤推进、扩展四态、
// 第 3 步与详情入口共用的二维码弹窗（含「已扫码」态）。
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { botRuntimeSlot } from "@sigla/bot";
import { createTestBotOwnerSession, createTestBotRuntime } from "@sigla/bot/testing";
import { executionTargetRuntimeSlot } from "@sigla/execution-target";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { fireEvent, render, screen, waitFor } from "@/platform/i18n/renderWithI18n.fixture";
import {
  configureShellAdapter,
  type DesktopNodeShell,
  type DesktopNodeShellStatus,
} from "@/platform/shell-adapter/shellAdapter";
import { webShellAdapter } from "@/platform/shell-adapter/webShellAdapter";

import { AddApprovalPhoneDialog } from "./ApprovalPhones";
import { CHROME_DOWNLOAD_URL, DesktopOnboardingDialog } from "./DesktopOnboarding";
import { ConnectThisComputer } from "./ThisComputer";
import { useDesktopOnboarding } from "./useDesktopOnboarding";

// 真 `useEnrollDesktopNode` 跑在假 apps/bot 上（ADR-0323 §5）：接入 = `POST /desktop-nodes/enroll`，回接入码；认领交给壳的 host。
const fake = createTestBotRuntime({
  routes: {
    "POST /desktop-nodes/enroll": () => ({
      code: "enroll-code",
      nodeId: "n1",
      name: "Leen’s MacBook",
      expiresAt: "2026-11-20T00:01:00.000Z",
    }),
  },
});
const enrollment = { code: "enroll-code", botOrigin: "https://bot.test" };
let restoreFetch: () => void = () => undefined;
vi.mock("@sigla/uikit/ui/submit-toast", () => ({
  submitToast: ({ run }: { run: () => Promise<unknown> }) => run(),
}));

const SESSION = createTestBotOwnerSession();

function status(over: Partial<DesktopNodeShellStatus> = {}): DesktopNodeShellStatus {
  return {
    name: null,
    computerName: "Leen’s MacBook",
    enabled: true,
    trusted: false,
    connection: "idle",
    approvers: [],
    chrome: "extension_missing",
    approverConfirming: null,
    ...over,
  };
}

let push: (next: DesktopNodeShellStatus) => void = () => undefined;
const host = {
  claim: vi.fn(),
  openExtensionInstall: vi.fn(),
  startApproverPairing: vi.fn(),
};

function configureHost(initial: DesktopNodeShellStatus) {
  host.claim.mockReset().mockResolvedValue({ ok: true });
  host.openExtensionInstall.mockReset();
  host.startApproverPairing
    .mockReset()
    .mockResolvedValue({ ok: true, code: "sigla-approver:k", expiresAt: Date.now() + 120_000 });
  // 每个用例一个新 host 对象：useThisComputer 的 store 按 host 缓存。
  const shell = {
    status: () => Promise.resolve(initial),
    onStatus: (listener: (next: DesktopNodeShellStatus) => void) => {
      push = listener;
      return () => undefined;
    },
    claim: host.claim,
    setEnabled: vi.fn(),
    requestTrust: vi.fn(),
    closeTrust: vi.fn(),
    startApproverPairing: host.startApproverPairing,
    removeApprover: vi.fn(),
    openExtensionInstall: host.openExtensionInstall,
    auditLog: { list: vi.fn(), exportJsonLines: vi.fn(), clear: vi.fn() },
  } as unknown as DesktopNodeShell;
  configureShellAdapter({ ...webShellAdapter, pairingClient: "desktop", desktopNode: shell });
}

function Harness() {
  const onboarding = useDesktopOnboarding();
  return (
    <>
      <ConnectThisComputer onConnect={onboarding.start} />
      <DesktopOnboardingDialog session={SESSION} onboarding={onboarding} />
    </>
  );
}

async function openIntro() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
          bindRuntime(botRuntimeSlot, fake.runtime),
          bindRuntime(executionTargetRuntimeSlot, fake.runtime),
        ]}
      >
        <Harness />
      </RuntimeRegistryProvider>
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByTestId("bot-settings-this-computer-connect"));
  return screen.getByTestId("desktop-onboarding");
}

beforeEach(() => {
  restoreFetch = fake.installFetch();
  configureHost(status());
});
afterEach(() => restoreFetch());

describe("接入引导", () => {
  it("第 1 步：能力、硬拦与遥测披露；Cancel 关闭且不接入", async () => {
    const dialog = await openIntro();
    expect(screen.getByTestId("desktop-onboarding-step").textContent).toBe("Step 1 of 3");
    expect(dialog.textContent).toContain("Let your bots use this computer");
    expect(dialog.textContent).toContain("Bots ask you before every action.");
    expect(dialog.textContent).toContain("Exchange and wallet websites stay view-only.");
    expect(dialog.textContent).toContain("They can’t be turned off.");
    fireEvent.click(screen.getByTestId("desktop-onboarding-cancel"));
    await waitFor(() => expect(screen.queryByTestId("desktop-onboarding")).toBeNull());
    expect(host.claim).not.toHaveBeenCalled();
  });

  it("Connect → 认领成功进第 2 步；Get the extension → 等待态 → 扩展连上 → Continue → 第 3 步二维码", async () => {
    await openIntro();
    fireEvent.click(screen.getByTestId("desktop-onboarding-connect"));
    await waitFor(() =>
      expect(screen.getByTestId("desktop-onboarding-step").textContent).toBe("Step 2 of 3"),
    );
    expect(host.claim).toHaveBeenCalledWith(enrollment);
    // 接入后 main 推来新名字（面板里 Connect 行随之消失）：引导状态不在那一行里，接着走。
    act(() => push(status({ name: "Leen’s MacBook", connection: "online" })));

    const card = screen.getByTestId("desktop-onboarding-extension");
    expect(card.dataset["state"]).toBe("missing");
    expect(card.textContent).toContain("Not added yet");
    fireEvent.click(screen.getByTestId("desktop-onboarding-extension-primary"));
    expect(host.openExtensionInstall).toHaveBeenCalledOnce();
    expect(card.dataset["state"]).toBe("waiting");
    expect(card.textContent).toContain("Click Add to Chrome on the page that opened.");
    expect(
      screen.getByTestId("desktop-onboarding-extension-primary").hasAttribute("disabled"),
    ).toBe(true);
    expect(screen.getByTestId("desktop-onboarding-skip-extension")).toBeTruthy();

    act(() =>
      push(status({ name: "Leen’s MacBook", connection: "online", chrome: "extension_connected" })),
    );
    expect(card.dataset["state"]).toBe("connected");
    expect(card.textContent).toContain("Connected to Chrome");
    expect(screen.queryByTestId("desktop-onboarding-skip-extension")).toBeNull();
    fireEvent.click(screen.getByTestId("desktop-onboarding-extension-primary"));

    await waitFor(() => expect(screen.getByTestId("add-approval-phone-qr")).toBeTruthy());
    expect(screen.getByTestId("desktop-onboarding-step").textContent).toBe("Step 3 of 3");
    expect(screen.getByTestId("desktop-onboarding").textContent).toContain("Add an approval phone");
    expect(screen.getByTestId("add-approval-phone-close").textContent).toBe("Skip for now");
    fireEvent.click(screen.getByTestId("add-approval-phone-close"));
    await waitFor(() => expect(screen.queryByTestId("desktop-onboarding")).toBeNull());
  });

  it("没装 Chrome：Get Chrome 是外链；Skip for now 直接去第 3 步", async () => {
    configureHost(status({ chrome: "unavailable" }));
    await openIntro();
    fireEvent.click(screen.getByTestId("desktop-onboarding-connect"));
    const card = await screen.findByTestId("desktop-onboarding-extension");
    expect(card.dataset["state"]).toBe("noChrome");
    expect(card.textContent).toContain("Google Chrome");
    const primary = screen.getByTestId("desktop-onboarding-extension-primary");
    expect(primary.textContent).toBe("Get Chrome");
    expect(primary.getAttribute("href")).toBe(CHROME_DOWNLOAD_URL);
    expect(primary.getAttribute("target")).toBe("_blank");

    fireEvent.click(screen.getByTestId("desktop-onboarding-skip-extension"));
    await waitFor(() =>
      expect(screen.getByTestId("desktop-onboarding-step").textContent).toBe("Step 3 of 3"),
    );
    expect(host.startApproverPairing).toHaveBeenCalledOnce();
  });
});

describe("添加审批手机弹窗", () => {
  const code = { kind: "code", code: "sigla-approver:k", expiresAt: Date.now() + 120_000 } as const;

  function renderDialog(props: {
    approverConfirming: string | null;
    approvers?: { approverId: string; deviceName: string }[];
  }) {
    return render(
      <AddApprovalPhoneDialog
        open
        pairing={code}
        baseline={[]}
        approvers={props.approvers ?? []}
        approverConfirming={props.approverConfirming}
        onboarding={false}
        onRefresh={() => undefined}
        onClose={() => undefined}
      />,
    );
  }

  it("码态：二维码 + 倒计时，没有 Step 标签，关闭写 Cancel", () => {
    renderDialog({ approverConfirming: null });
    expect(screen.getByTestId("add-approval-phone-qr")).toBeTruthy();
    expect(screen.queryByTestId("add-approval-phone-scanned")).toBeNull();
    expect(screen.queryByTestId("desktop-onboarding-step")).toBeNull();
    expect(screen.getByTestId("add-approval-phone-close").textContent).toBe("Cancel");
  });

  it("手机扫过码、本机确认窗在等 → 「Confirm on this computer」带手机名，不再显示二维码", () => {
    renderDialog({ approverConfirming: "iPhone 17 Pro" });
    const scanned = screen.getByTestId("add-approval-phone-scanned");
    expect(scanned.textContent).toContain("Confirm on this computer");
    expect(scanned.textContent).toContain(
      "iPhone 17 Pro scanned the code. Click Add in the window that opened on this computer to finish.",
    );
    expect(screen.queryByTestId("add-approval-phone-qr")).toBeNull();
    expect(screen.queryByTestId("add-approval-phone-refresh")).toBeNull();
  });

  it("码还没到（引导第 3 步刚进来）：已有的审批手机不算「刚加上」", () => {
    render(
      <AddApprovalPhoneDialog
        open
        pairing={null}
        baseline={[]}
        approvers={[{ approverId: "p0", deviceName: "Old iPhone" }]}
        approverConfirming={null}
        onboarding
        onRefresh={() => undefined}
        onClose={() => undefined}
      />,
    );
    expect(screen.queryByTestId("add-approval-phone-added")).toBeNull();
  });

  it("加上了 → 已添加态优先于已扫码态", () => {
    renderDialog({
      approverConfirming: "iPhone 17 Pro",
      approvers: [{ approverId: "p1", deviceName: "iPhone 17 Pro" }],
    });
    expect(screen.getByTestId("add-approval-phone-added")).toBeTruthy();
    expect(screen.queryByTestId("add-approval-phone-scanned")).toBeNull();
    expect(screen.getByTestId("add-approval-phone-close").textContent).toBe("Done");
  });
});
