import type { AccountProvider } from "@herdbeat/accounts/contract";
import { create as createQrCode } from "qrcode";
import { useEffect, useState } from "react";

import type { DesktopAccountState } from "./desktop-workbench.ts";
import { officialService } from "./service-choice.ts";
import {
  Alert,
  AlertDescription,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
  Spinner,
} from "./ui/index.ts";
import { stopAddPhone, useAddPhoneCode, useAddPhoneStatus } from "./use-desktop.ts";

// 桌面「添加手机」：DeskAddPhone 画板。二维码由主进程拼好（环境本机签的 AddDeviceTicket + 一次性登录交接），
// 这里只负责画出来、倒计时、过期换新码，以及在手机兑换后显示「已连接」。关掉对话框即作废还没用上的码。

type SignedIn = Extract<DesktopAccountState, { kind: "signed_in" }>;

const PROVIDER_NAMES: Record<AccountProvider, string> = {
  github: "GitHub",
  google: "Google",
  apple: "Apple",
};

function remaining(expiresAt: number, now: number) {
  const seconds = Math.max(0, Math.ceil((expiresAt - now) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** 二维码：每个深色模块一个方块，白底留白，深浅色主题下都保持扫码需要的对比度。 */
function QrCode({ link }: { link: string }) {
  const { modules } = createQrCode(link, { errorCorrectionLevel: "M" });
  const cells: { x: number; y: number }[] = [];
  for (let y = 0; y < modules.size; y++)
    for (let x = 0; x < modules.size; x++) if (modules.get(y, x)) cells.push({ x, y });
  return (
    <div className="box-border size-[212px] rounded-[12px] bg-white p-3.5">
      <svg
        role="img"
        aria-label="添加手机用的二维码"
        viewBox={`0 0 ${modules.size} ${modules.size}`}
        shapeRendering="crispEdges"
        className="size-full fill-black"
      >
        {cells.map(({ x, y }) => (
          <rect key={`${x}:${y}`} x={x} y={y} width={1} height={1} />
        ))}
      </svg>
    </div>
  );
}

function PhoneDoneIcon() {
  return (
    <svg
      width="44"
      height="44"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      aria-hidden="true"
    >
      <rect x="4.5" y="1.5" width="7" height="13" rx="1.6" />
      <path
        d="M6.2 8.2l1.3 1.3 2.4-2.8"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function Step({ index, title, children }: { index: number; title: string; children: string }) {
  return (
    <li className="flex gap-3">
      <span className="grid size-[22px] flex-none place-items-center rounded-full bg-fill text-[12px] font-semibold">
        {index}
      </span>
      <span className="flex flex-col gap-0.5">
        <span className="font-semibold">{title}</span>
        <span className="leading-[19px] text-muted-foreground">{children}</span>
      </span>
    </li>
  );
}

/** 每秒走一次的时钟，只在对话框打开期间运行。 */
function useClock() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function AddPhoneBody({ account, onDone }: { account: SignedIn; onDone: () => void }) {
  const [attempt, setAttempt] = useState(0);
  const now = useClock();
  const code = useAddPhoneCode(attempt);
  const active = code.data && "link" in code.data ? code.data : undefined;
  const status = useAddPhoneStatus(attempt, Boolean(active));
  const redeemed = status.data?.state === "redeemed" ? status.data.device : undefined;
  const expiresAt = redeemed ? undefined : active?.expiresAt;

  // 码到期就换一张新的（主进程先作废旧的），用户不用自己点刷新。
  useEffect(() => {
    if (expiresAt === undefined) return;
    const timer = setTimeout(
      () => setAttempt((value) => value + 1),
      Math.max(0, expiresAt - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [expiresAt]);

  const provider = account.provider && PROVIDER_NAMES[account.provider];
  const server = officialService?.host === account.server ? "官方服务器" : account.server;
  return (
    <>
      <div className="flex flex-wrap gap-7 px-6 pt-[18px] pb-6">
        <div className="flex w-[212px] flex-none flex-col items-center gap-2.5">
          {redeemed ? (
            <div
              role="status"
              className="flex size-[212px] flex-col items-center justify-center gap-3 rounded-[12px] bg-success/10 text-success"
            >
              <PhoneDoneIcon />
              <span className="text-[14px] font-semibold">{redeemed.name ?? "手机"} 已连接</span>
            </div>
          ) : active ? (
            <>
              <QrCode link={active.link} />
              <span className="text-[12px] text-muted-foreground">
                {remaining(active.expiresAt, now)} 后刷新 · 只能用一次
              </span>
            </>
          ) : (
            <div className="grid size-[212px] place-items-center rounded-[12px] bg-fill">
              {code.isPending && <Spinner />}
            </div>
          )}
        </div>

        <div className="flex min-w-[260px] flex-1 flex-col gap-[18px]">
          <ol className="m-0 flex list-none flex-col gap-3.5 p-0">
            <Step index={1} title="用手机相机扫码">
              没装 Herdbeat 会先打开 App Store 或 Google Play，装好后自动继续。
            </Step>
            <Step index={2} title="手机自动登录你的账号">
              不用在手机上输密码。这台电脑和账号里的其他电脑都会出现。
            </Step>
          </ol>

          <div className="flex items-center gap-2.5 rounded-lg border border-border bg-sidebar px-3 py-2.5">
            <span
              aria-hidden="true"
              className="grid size-6 flex-none place-items-center rounded-full bg-primary/10 text-[11px] font-semibold text-primary"
            >
              {account.account.name.slice(0, 1).toUpperCase()}
            </span>
            <span className="flex flex-1 flex-col">
              <span className="font-medium">{account.account.name}</span>
              <span className="text-[12px] text-muted-foreground">
                {provider ? `${provider} 账号` : account.account.email} · {server}
              </span>
            </span>
          </div>

          {code.isError && (
            <div className="flex flex-col items-start gap-2">
              <Alert variant="destructive">
                <AlertDescription>
                  生成二维码失败：连不上账号服务或 Herdbeat 的后台服务。
                </AlertDescription>
              </Alert>
              <Button type="button" variant="secondary" onClick={() => setAttempt((v) => v + 1)}>
                重试
              </Button>
            </div>
          )}
          {code.data && "unavailable" in code.data && (
            <Alert variant="destructive">
              <AlertDescription>先登录账号，并让这台电脑挂到账号上，再添加手机。</AlertDescription>
            </Alert>
          )}
          {redeemed ? (
            <div className="flex gap-2">
              <Button type="button" onClick={onDone}>
                完成
              </Button>
              <Button type="button" variant="outline" onClick={() => setAttempt((v) => v + 1)}>
                再添加一台
              </Button>
            </div>
          ) : (
            active && (
              <span className="flex items-center gap-2 text-muted-foreground">
                <Spinner />
                等待手机扫码…
              </span>
            )
          )}
        </div>
      </div>
      <footer className="border-t border-border px-6 py-3 text-[12px] leading-[18px] text-muted-foreground">
        不方便扫码？在手机上打开 Herdbeat，用同一个{provider ? ` ${provider} ` : ""}账号登录也行。
      </footer>
    </>
  );
}

/** 设备一节标题行右侧的「添加手机」按钮与对话框；只在已登录且这台电脑已挂到账号时出现。 */
export function AddPhoneButton({ account }: { account: SignedIn }) {
  const [open, setOpen] = useState(false);
  function change(next: boolean) {
    setOpen(next);
    if (!next) stopAddPhone();
  }
  if (account.link !== "linked") return null;
  return (
    <Dialog open={open} onOpenChange={change}>
      <Button type="button" size="small" onClick={() => change(true)}>
        <svg
          width="12"
          height="12"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="M8 3v10M3 8h10" />
        </svg>
        添加手机
      </Button>
      <DialogContent
        size="xl"
        showCloseButton={false}
        aria-describedby={undefined}
        className="gap-0 p-0"
      >
        <header className="flex items-center gap-3 pt-4 pr-[18px] pl-6">
          <DialogTitle className="flex-1 text-[16px] leading-[22px] font-semibold">
            添加手机
          </DialogTitle>
          <DialogClose asChild>
            <Button type="button" variant="ghost" size="small" aria-label="关闭">
              <svg
                width="14"
                height="14"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M4 4l8 8M12 4l-8 8" />
              </svg>
            </Button>
          </DialogClose>
        </header>
        <AddPhoneBody account={account} onDone={() => change(false)} />
      </DialogContent>
    </Dialog>
  );
}
