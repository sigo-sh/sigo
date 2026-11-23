/**
 * 平台词表 / 白名单的三个弹窗（照 `web-ops-lists` 稿，SIGLA-2346）：加屏蔽词（三种类型；正则带样例、服务端现算逐条结果）、
 * 加域名（规范化 / 平台黑名单 / 重复当场提示，保存时服务端再判一次）、删除。都要必填备注。
 */
import { useState, type KeyboardEvent } from "react";

import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@sigla/uikit/ui/field";
import { Input } from "@sigla/uikit/ui/input";
import {
  SegmentedToggleGroup,
  SegmentedToggleGroupItem,
} from "@sigla/uikit/ui/segmented-toggle-group";

import type { OpsPlatformTermDraftWire, PlatformTermKindWire } from "../../platform/opsApi";
import { useBlockedTermCheck } from "../../platform/useAutoGroupConfig";
import { useRequiredNote } from "../../platform/useRequiredNote";
import { OpsIcon } from "../../shell/OpsIcon";
import { OpsNoteField } from "../../shell/OpsNoteField";
import { ListDialog } from "./PlatformListDialogParts";

const PATTERN_MAX = 200;

const TYPE_NOTE: Record<PlatformTermKindWire, string> = {
  regex:
    "Only for the platform list. Needs samples it should and shouldn’t match, and has to pass all of them.",
  wildcard: "* matches any run of characters, e.g. free * airdrop.",
  literal: "Matches the words anywhere in a message.",
};

function patternErrorOf(code: string | null, length: number): string | null {
  switch (code) {
    case "EMPTY_PATTERN":
      return null;
    case "PATTERN_TOO_LONG":
      return `Too long: ${String(length)} characters. The limit is ${String(PATTERN_MAX)}.`;
    case "INVALID_REGEX":
      return "This isn’t a valid pattern. Check its brackets and escapes.";
    case "NESTED_REPEAT":
      return "Nested repeats like (a+)+ can hang a group’s message check. Rewrite without them.";
    default:
      return null;
  }
}

function SampleColumn({
  title,
  placeholder,
  rows,
  onAdd,
  onRemove,
}: {
  readonly title: string;
  readonly placeholder: string;
  readonly rows: readonly {
    text: string;
    result: string | null;
    pass: boolean | null;
  }[];
  readonly onAdd: (text: string) => void;
  readonly onRemove: (index: number) => void;
}) {
  const [draft, setDraft] = useState("");
  const add = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    if (draft.trim() === "") return;
    onAdd(draft.trim());
    setDraft("");
  };
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
      <span className="text-label font-medium">{title}</span>
      <div className="rounded-container flex min-w-0 flex-col overflow-hidden shadow-[inset_0_0_0_1px_var(--color-hair)]">
        {rows.map((row, index) => (
          <div
            key={`${row.text}:${String(index)}`}
            className="text-label flex items-center gap-2 px-2.5 py-1.5 shadow-[inset_0_-1px_0_var(--color-hair)]"
          >
            <span className="min-w-0 flex-1 truncate">{row.text}</span>
            {row.result !== null && (
              <span
                className={cn(
                  "text-caption shrink-0 font-medium",
                  row.pass === false ? "text-destructive" : "text-success",
                )}
              >
                {row.result}
              </span>
            )}
            <Button
              type="button"
              variant="ghost"
              size="small"
              iconOnly
              aria-label={`Remove sample ${row.text}`}
              onClick={() => onRemove(index)}
            >
              <OpsIcon name="x" size={12} strokeWidth={2} />
            </Button>
          </div>
        ))}
        <div className="p-1.5">
          <Input
            variant="inside"
            size="sm"
            aria-label={placeholder}
            placeholder={placeholder}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={add}
          />
        </div>
      </div>
    </div>
  );
}

export function AddTermDialog({
  nextLabel,
  liveLabel,
  pending,
  error,
  onCancel,
  onSave,
}: {
  readonly nextLabel: string;
  readonly liveLabel: string;
  readonly pending: boolean;
  readonly error: string | null;
  readonly onCancel: () => void;
  readonly onSave: (draft: OpsPlatformTermDraftWire, reason: string) => void;
}) {
  const [kind, setKind] = useState<PlatformTermKindWire>("regex");
  const [pattern, setPattern] = useState("");
  const [match, setMatch] = useState<string[]>([]);
  const [noMatch, setNoMatch] = useState<string[]>([]);
  const note = useRequiredNote();
  const isRegex = kind === "regex";
  const draft: OpsPlatformTermDraftWire = {
    kind,
    pattern,
    ...(isRegex ? { samples: { match, noMatch } } : {}),
  };
  // 现算预览（与保存同一套判据：长度 / 编译 / 嵌套重复 / 样例逐条结果）。
  const check = useBlockedTermCheck(draft);
  const result = pattern.trim() === "" ? null : (check.data ?? null);
  const code = result?.error ?? null;
  const length = [...pattern].length;
  const patternError = patternErrorOf(code, length);
  const failing = result?.samples.filter((sample) => !sample.pass).length ?? 0;
  const samplesError =
    !isRegex || code === null || patternError !== null
      ? null
      : code === "MISSING_SAMPLES"
        ? "Add at least one message it should match and one it shouldn’t."
        : code === "SAMPLE_FAILED"
          ? `${String(failing)} sample${failing === 1 ? " fails" : "s fail"}. Every sample has to pass before you can save.`
          : null;
  const rowsOf = (expected: "match" | "noMatch", texts: readonly string[]) =>
    texts.map((text) => {
      const sample = result?.samples.find(
        (entry) => entry.expected === expected && entry.text === text.trim(),
      );
      return {
        text,
        result:
          sample === undefined
            ? null
            : `${sample.matched ? "Matches" : "No match"}${sample.pass ? "" : " ✕"}`,
        pass: sample?.pass ?? null,
      };
    });
  const cantSave = pattern.trim() === "" || code !== null || check.isFetching;
  return (
    <ListDialog
      title="Add a blocked term"
      body="Messages that contain it are rejected in every group. The sender isn’t told which term matched."
      size="lg"
      foot={`Takes effect in every group as soon as you save. ${liveLabel} stays in history.`}
      confirm={`Save as ${nextLabel}`}
      disabled={cantSave}
      pending={pending}
      onCancel={onCancel}
      onConfirm={() => {
        const reason = note.take();
        if (reason !== null) onSave({ ...draft, pattern: pattern.trim() }, reason);
      }}
    >
      <Field>
        <FieldLabel id="ops-lists-type">Type</FieldLabel>
        <SegmentedToggleGroup
          type="single"
          value={kind}
          onValueChange={(value) => {
            if (value !== "") setKind(value as PlatformTermKindWire);
          }}
          aria-labelledby="ops-lists-type"
          className="w-fit"
        >
          <SegmentedToggleGroupItem value="literal">Literal</SegmentedToggleGroupItem>
          <SegmentedToggleGroupItem value="wildcard">Wildcard</SegmentedToggleGroupItem>
          <SegmentedToggleGroupItem value="regex">Regex</SegmentedToggleGroupItem>
        </SegmentedToggleGroup>
        <FieldDescription>{TYPE_NOTE[kind]}</FieldDescription>
      </Field>
      <Field data-invalid={patternError !== null}>
        <span className="flex items-center justify-between">
          <FieldLabel htmlFor="ops-lists-pattern">{isRegex ? "Pattern" : "Term"}</FieldLabel>
          {isRegex && (
            <span
              className={cn(
                "text-caption font-mono",
                length > PATTERN_MAX ? "text-destructive" : "text-muted-foreground",
              )}
            >
              {length} / {PATTERN_MAX}
            </span>
          )}
        </span>
        <Input
          id="ops-lists-pattern"
          variant="inside"
          className="font-mono"
          value={pattern}
          aria-invalid={patternError !== null || undefined}
          destructive={patternError !== null}
          onChange={(event) => setPattern(event.target.value)}
        />
        {patternError !== null && <FieldError>{patternError}</FieldError>}
      </Field>
      {isRegex && (
        <>
          <div className="flex min-w-0 gap-3">
            <SampleColumn
              title="Should match"
              placeholder="Add a message it should match"
              rows={rowsOf("match", match)}
              onAdd={(text) => setMatch([...match, text])}
              onRemove={(index) => setMatch(match.filter((_, position) => position !== index))}
            />
            <SampleColumn
              title="Shouldn’t match"
              placeholder="Add a message it shouldn’t match"
              rows={rowsOf("noMatch", noMatch)}
              onAdd={(text) => setNoMatch([...noMatch, text])}
              onRemove={(index) => setNoMatch(noMatch.filter((_, position) => position !== index))}
            />
          </div>
          {samplesError !== null && <FieldError>{samplesError}</FieldError>}
        </>
      )}
      <OpsNoteField
        id="ops-lists-note"
        note={note}
        placeholder="Why? Shown in version history and the ops audit."
        missingText="Add a note before you save."
        error={error}
      />
    </ListDialog>
  );
}

/** 域名的当场判定（与服务端 normalizeGroupLinkHost / 平台黑名单同口径；保存时服务端再判一次）。 */
function domainCheckOf(
  raw: string,
  hosts: readonly string[],
  blocked: readonly string[],
): { host: string | null; error: string | null } {
  const value = raw.trim().toLowerCase().replace(/^\*\./, "");
  if (value === "") return { host: null, error: null };
  if (
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(value)
  )
    return {
      host: null,
      error: "Enter a domain like example.com, without https:// or a path.",
    };
  if (blocked.some((host) => value === host || value.endsWith(`.${host}`)))
    return {
      host: null,
      error: `${value} is a short link or invite link domain. Platform rules never allow them.`,
    };
  if (hosts.includes(value)) return { host: null, error: `${value} is already allowed.` };
  return { host: value, error: null };
}

export function AddDomainDialog({
  nextLabel,
  liveLabel,
  hosts,
  blockedHosts,
  pending,
  error,
  onCancel,
  onSave,
}: {
  readonly nextLabel: string;
  readonly liveLabel: string;
  readonly hosts: readonly string[];
  readonly blockedHosts: readonly string[];
  readonly pending: boolean;
  readonly error: string | null;
  readonly onCancel: () => void;
  readonly onSave: (host: string, reason: string) => void;
}) {
  const [domain, setDomain] = useState("");
  const note = useRequiredNote();
  const check = domainCheckOf(domain, hosts, blockedHosts);
  return (
    <ListDialog
      title="Allow a link domain"
      body="Members can post links to it in every group. New members still can’t post links."
      size="default"
      foot={`Takes effect in every group as soon as you save. ${liveLabel} stays in history.`}
      confirm={`Save as ${nextLabel}`}
      disabled={check.host === null}
      pending={pending}
      onCancel={onCancel}
      onConfirm={() => {
        const reason = note.take();
        if (reason !== null && check.host !== null) onSave(check.host, reason);
      }}
    >
      <Field data-invalid={check.error !== null}>
        <FieldLabel htmlFor="ops-lists-domain">Domain</FieldLabel>
        <Input
          id="ops-lists-domain"
          variant="inside"
          className="font-mono"
          value={domain}
          placeholder="example.com"
          aria-invalid={check.error !== null || undefined}
          destructive={check.error !== null}
          onChange={(event) => setDomain(event.target.value)}
        />
        {check.error !== null && <FieldError>{check.error}</FieldError>}
        {check.host !== null && (
          <FieldDescription>Also allows its subdomains, like www.{check.host}.</FieldDescription>
        )}
      </Field>
      <OpsNoteField
        id="ops-lists-note"
        note={note}
        placeholder="Why? Shown in version history and the ops audit."
        missingText="Add a note before you save."
        error={error}
      />
    </ListDialog>
  );
}

export function RemoveEntryDialog({
  isTerm,
  target,
  nextLabel,
  liveLabel,
  pending,
  error,
  onCancel,
  onConfirm,
}: {
  readonly isTerm: boolean;
  readonly target: string;
  readonly nextLabel: string;
  readonly liveLabel: string;
  readonly pending: boolean;
  readonly error: string | null;
  readonly onCancel: () => void;
  readonly onConfirm: (reason: string) => void;
}) {
  const note = useRequiredNote();
  return (
    <ListDialog
      title={isTerm ? "Remove this blocked term?" : "Remove this domain?"}
      body={
        isTerm
          ? "Messages that contain it are no longer rejected, unless a group blocks it too."
          : "Links to it are rejected again, unless a template or group allows it."
      }
      size="default"
      foot={`Takes effect in every group right away. ${liveLabel} stays in history.`}
      confirm={`Remove · ${nextLabel}`}
      destructive
      disabled={false}
      pending={pending}
      onCancel={onCancel}
      onConfirm={() => {
        const reason = note.take();
        if (reason !== null) onConfirm(reason);
      }}
    >
      <div className="text-label bg-fill-3 rounded-control flex flex-col gap-0.5 px-3 py-2">
        <span className="text-muted-foreground">{isTerm ? "Term" : "Domain"}</span>
        <span className="text-body truncate font-mono">{target}</span>
      </div>
      <OpsNoteField
        id="ops-lists-note"
        note={note}
        placeholder="Why? Shown in version history and the ops audit."
        missingText="Add a note before you save."
        error={error}
      />
    </ListDialog>
  );
}
