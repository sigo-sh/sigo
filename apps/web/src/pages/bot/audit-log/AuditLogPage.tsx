// 本机活动记录页（SIGLA-2264，规格 `docs/bot/desktop-node.md` §9，ADR-0271 §3 / §6）：只在桌面壳里有，入口 = 本机详情
// 「View log…」。只有 main 写、不存输出、保留 90 天、不上传；这里查看最近 20 条 / 导出 JSON Lines / 清空，页底是遥测披露。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import { ChevronLeft, FileText, Laptop } from "lucide-react";

import { desktopAuditDays } from "@sigla/execution-target/shell";
import { cn, SettingsGroup, SettingsSection } from "@sigla/uikit";
import { confirm } from "@sigla/uikit/ui/alert-dialog";
import { Button } from "@sigla/uikit/ui/button";
import { toast } from "@sigla/uikit/ui/sonner";

import { SettingsTemplate } from "@/layout/templates/SettingsTemplate";
import { useThisComputer } from "@/platform/bot/desktop-nodes/useThisComputer";

import {
  auditActionLabel,
  auditIcon,
  auditOutcomeTone,
  TELEMETRY_FIELDS,
  useAuditOutcomeLabel,
  useAuditTime,
  useDayLabel,
} from "./auditCopy";

const QUERY_KEY = ["desktop-node", "audit-log"] as const;
/** 查看页只列最近这么多条：全量走导出（主进程也只回最近 500 条）。 */
const VISIBLE_ROWS = 20;

function downloadJsonLines(text: string): void {
  const blob = new Blob([text], { type: "application/x-ndjson" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `sigla-audit-${new Date().toISOString().slice(0, 10)}.jsonl`;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  // 立刻回收：Chromium 已把下载接过去，延迟一点更稳。
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function AuditLogPage() {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const { host, status } = useThisComputer();
  const queryClient = useQueryClient();
  const log = host?.auditLog ?? null;
  const rows = useQuery({
    queryKey: [...QUERY_KEY, log],
    queryFn: () => log?.list() ?? Promise.resolve([]),
    enabled: log !== null,
  });
  const [now] = useState(() => new Date());
  const dayLabel = useDayLabel();
  const auditTime = useAuditTime();
  const outcomeLabel = useAuditOutcomeLabel();
  const computerName = status?.name ?? t`This computer`;
  const entries = (rows.data ?? []).slice(0, VISIBLE_ROWS);
  const days = desktopAuditDays(entries);

  const exportLog = async () => {
    if (log === null) return;
    const text = await log.exportJsonLines();
    if (text === "") {
      toast.error(t`There’s nothing to export yet.`);
      return;
    }
    downloadJsonLines(text);
  };

  const clear = async () => {
    if (log === null) return;
    const ok = await confirm({
      title: t`Clear this computer’s activity log?`,
      description: t`This can’t be undone. Bots keep working, and new activity is recorded from now on.`,
      confirmText: t`Clear`,
      confirmProps: { variant: "destructive" },
    });
    if (!ok) return;
    await log.clear();
    await queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    toast.success(t`Activity log cleared.`);
  };

  return (
    <SettingsTemplate
      title={t`Activity log`}
      leading={
        <Link
          to="/$locale/bot/settings"
          params={{ locale }}
          hash="execution"
          aria-label={t`Back`}
          title={t`Back`}
          className="text-muted-foreground hover:text-foreground rounded-control flex size-7 items-center justify-center"
        >
          <ChevronLeft className="size-4" aria-hidden="true" />
        </Link>
      }
      data-testid="bot-audit-log-page"
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="bg-fill-2 rounded-container text-muted-foreground flex size-10 shrink-0 items-center justify-center"
        >
          <Laptop className="size-5" strokeWidth={1.5} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-title text-foreground font-semibold">{computerName}</span>
          <span className="text-body-lg text-muted-foreground">
            {t`What bots did here, when you approved it and who changed trust. Kept for 90 days, never uploaded.`}
          </span>
        </span>
      </div>

      {log === null ? (
        <SettingsSection title={t`Activity log on this computer`}>
          <SettingsGroup>
            <p className="text-body text-muted-foreground px-3 py-6 text-center">
              {t`This log lives on your Mac. Open Sigla there to see it.`}
            </p>
          </SettingsGroup>
        </SettingsSection>
      ) : (
        <SettingsSection
          title={t`Activity log on this computer`}
          description={
            entries.length === 0
              ? t`Last 90 days`
              : i18n._(
                  msg({
                    message: `Last 90 days · ${ph({ count: entries.length })} entries`,
                    comment: "Activity log entry count",
                  }),
                )
          }
        >
          <div className="flex items-center gap-2">
            <span className="text-label text-muted-foreground flex-1">
              {t`Only this computer can see this log.`}
            </span>
            <Button
              type="button"
              variant="outline"
              size="small"
              disabled={entries.length === 0}
              data-testid="bot-audit-log-export"
              onClick={() => void exportLog()}
            >
              {t`Export`}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="small"
              disabled={entries.length === 0}
              data-testid="bot-audit-log-clear"
              onClick={() => void clear()}
            >
              {t`Clear…`}
            </Button>
          </div>
          {days.length === 0 ? (
            <SettingsGroup>
              <div
                className="flex flex-col items-center gap-1.5 px-3 py-8 text-center"
                data-testid="bot-audit-log-empty"
              >
                <FileText
                  className="text-muted-foreground size-5"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                <span className="text-body text-foreground font-medium">{t`Nothing recorded yet.`}</span>
                <span className="text-label text-muted-foreground">
                  {t`New activity on this computer shows up here.`}
                </span>
              </div>
            </SettingsGroup>
          ) : (
            <>
              {days.map((day) => (
                <div key={day.day} className="flex flex-col gap-1.5">
                  <span className="text-label text-muted-foreground font-medium">
                    {dayLabel(day, now)}
                  </span>
                  <SettingsGroup>
                    {day.entries.map((entry) => {
                      const Icon = auditIcon(entry.action);
                      const tone = auditOutcomeTone(entry.outcome);
                      return (
                        <div
                          key={`${entry.at}:${entry.action}:${entry.target ?? ""}`}
                          className="flex items-start gap-3 px-3 py-2.5"
                          data-testid="bot-audit-log-row"
                          data-action={entry.action}
                        >
                          <span className="text-label text-muted-foreground w-10 shrink-0 pt-px font-mono tabular-nums">
                            {auditTime(entry.at)}
                          </span>
                          <span
                            aria-hidden="true"
                            className={cn(
                              "rounded-control flex size-6 shrink-0 items-center justify-center",
                              tone === "warn"
                                ? "bg-warning/14 text-warning"
                                : "bg-fill-2 text-muted-foreground",
                            )}
                          >
                            <Icon className="size-3.5" strokeWidth={2} />
                          </span>
                          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <span className="text-body text-foreground">
                              {i18n._(auditActionLabel(entry.action))}
                            </span>
                            {entry.target !== null && (
                              <span
                                className="text-label text-muted-foreground truncate font-mono"
                                title={entry.target}
                              >
                                {entry.target}
                              </span>
                            )}
                          </span>
                          <span
                            className={cn(
                              "text-label max-w-[220px] shrink-0 text-right",
                              tone === "warn"
                                ? "text-warning"
                                : tone === "deny"
                                  ? "text-short"
                                  : "text-muted-foreground",
                            )}
                          >
                            {outcomeLabel(entry.outcome, computerName)}
                          </span>
                        </div>
                      );
                    })}
                  </SettingsGroup>
                </div>
              ))}
              <span className="text-label text-muted-foreground">
                {t`Showing the latest 20 entries. Export to get everything from the last 90 days as JSON Lines.`}
              </span>
            </>
          )}
        </SettingsSection>
      )}

      <SettingsSection
        title={t`What Sigla receives from this computer`}
        description={t`Security and usage signals from this computer carry no file paths, page addresses, commands or computer name. They can’t be turned off.`}
        id="telemetry"
      >
        <SettingsGroup>
          {TELEMETRY_FIELDS.map((field) => (
            <div key={field.label.id} className="flex items-start gap-3 px-3 py-2.5">
              <span className="text-body text-foreground w-[180px] shrink-0 font-medium">
                {i18n._(field.label)}
              </span>
              <span className="text-label text-muted-foreground flex-1">{i18n._(field.text)}</span>
            </div>
          ))}
        </SettingsGroup>
        <span className="text-label text-muted-foreground">
          {t`Sigla uses these to spot attacks and broken safeguards, and to see how often confirmations are approved. Nothing in the log above is sent.`}
        </span>
      </SettingsSection>
    </SettingsTemplate>
  );
}
