/**
 * 平台词表与白名单（照 `web-ops-lists` 稿，SIGLA-2346；ADR-0282 §2 R7 / R10、ADR-0283 §5 §7）：
 * 两个页签各自带版本（每次增删 = 新版本），右栏版本历史 = 变更审计（谁、何时、改了什么、原因）。
 *  * 屏蔽词：字面 / 通配 / 正则；正则要应命中、不应命中的样例且全部通过，≤ 200 字符，拒绝嵌套重复（服务端现算预览）；
 *  * 链接白名单：含子域；短链 / 邀请链接黑名单随代码发布、这里只读，加域名撞上时拒绝。
 * 全部写动作 lead+，必填备注，记 ops_audit。
 */
import { useState } from "react";

import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { Skeleton } from "@sigla/uikit/ui/skeleton";
import { toast } from "@sigla/uikit/ui/sonner";

import { opsErrorCode, type OpsMeWire, type OpsPlatformTermEntryWire } from "../../platform/opsApi";
import { shortDate } from "../../platform/opsTime";
import {
  useAutoGroupConfig,
  useAutoGroupConfigMutations,
  useBlockedTermVersions,
  useLinkAllowlistVersions,
} from "../../platform/useAutoGroupConfig";
import { OpsEmpty } from "../../shell/OpsEmpty";
import { OpsIcon } from "../../shell/OpsIcon";
import { OpsPageFrame } from "../../shell/OpsPageFrame";
import { OpsTab, OpsTabs } from "../../shell/OpsTabs";
import { authorOf, domainAddedOf, historyItems, quote } from "./listsView";
import { AddDomainDialog, AddTermDialog, RemoveEntryDialog } from "./PlatformListDialogs";
import { VersionHistory } from "./VersionHistory";

type ListKey = "terms" | "domains";

const TYPE_PILL: Record<OpsPlatformTermEntryWire["kind"], [string, string]> = {
  regex: ["Regex", "bg-info/14 text-info"],
  literal: ["Literal", "bg-fill-2 text-muted-foreground"],
  wildcard: ["Wildcard", "bg-fill-2 text-muted-foreground"],
};

const TERM_COLS = "grid-cols-[minmax(0,1.6fr)_96px_minmax(0,1fr)_minmax(0,1fr)_88px]";
const DOMAIN_COLS = "grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1fr)_88px]";

// 本票只把 self 的类型从 OperatorWire 换成 OpsMeWire（登录身份改走 auth/me），组件体积是存量；
// 拆分另开票，不混进 SIG-258 的鉴权改造。
// react-doctor-disable-next-line react-doctor/no-giant-component -- 存量 361 行组件，本票仅换 prop 类型
export function PlatformListsPage({ self }: { readonly self: OpsMeWire }) {
  const [list, setList] = useState<ListKey>("terms");
  const [dialog, setDialog] = useState<
    | { readonly kind: "add_term" }
    | { readonly kind: "add_domain" }
    | { readonly kind: "remove"; readonly target: string }
    | null
  >(null);
  const config = useAutoGroupConfig();
  const termVersions = useBlockedTermVersions();
  const linkVersions = useLinkAllowlistVersions();
  const mutations = useAutoGroupConfigMutations();

  if (config.isPending || config.data === undefined)
    return (
      <OpsPageFrame operator={self} title="Platform lists">
        {config.isError ? (
          <OpsEmpty
            icon={<OpsIcon name="info" size={20} />}
            title="Couldn’t load platform lists"
            body={opsErrorCode(config.error)}
          />
        ) : (
          <div className="px-page-x flex flex-col gap-2 py-4">
            {[0, 1, 2, 3].map((index) => (
              <Skeleton key={index} className="h-10 w-full" />
            ))}
          </div>
        )}
      </OpsPageFrame>
    );

  const { blockedTerms, linkAllowlist, blockedLinkHosts, names } = config.data;
  const isTerms = list === "terms";
  const liveVersion = isTerms ? blockedTerms.version : linkAllowlist.version;
  const liveLabel = `v${String(Math.max(liveVersion, 1))}`;
  const nextLabel = `v${String(liveVersion + 1)}`;
  const termOperators = {
    ...names.operators,
    ...(termVersions.data?.names.operators ?? {}),
  };
  const linkOperators = linkVersions.data?.names.operators ?? {};

  const history = isTerms
    ? historyItems(
        termVersions.data?.versions,
        termOperators,
        (row) => row.entries.map((entry) => entry.pattern),
        "term",
      )
    : historyItems(linkVersions.data?.versions, linkOperators, (row) => row.hosts, "domain");

  const saveTerms = (
    entries: Parameters<typeof mutations.saveTerms.mutate>[0]["entries"],
    reason: string,
    change: string,
    done: string,
  ) =>
    mutations.saveTerms.mutate(
      { entries, reason, change },
      {
        onSuccess: (result) => {
          setDialog(null);
          toast.success(`${done} Blocked terms v${String(result.blockedTerms.version)} is live.`);
        },
      },
    );
  const saveLinks = (hosts: string[], reason: string, change: string, done: string) =>
    mutations.saveLinks.mutate(
      { hosts, reason, change },
      {
        onSuccess: (result) => {
          setDialog(null);
          toast.success(`${done} Link domains v${String(result.linkAllowlist.version)} is live.`);
        },
      },
    );
  const pending = mutations.saveTerms.isPending || mutations.saveLinks.isPending;
  const saveError = mutations.saveTerms.error ?? mutations.saveLinks.error;

  return (
    <OpsPageFrame operator={self} title="Platform lists">
      <div className="px-page-x flex shrink-0 items-center gap-3 pt-1 pb-3">
        <OpsTabs label="List" value={isTerms ? "terms" : "domains"} onValueChange={setList}>
          <OpsTab value="terms">
            Blocked terms
            <span className="text-caption text-muted-foreground font-mono">
              v{String(Math.max(blockedTerms.version, 1))}
            </span>
          </OpsTab>
          <OpsTab value="domains">
            Allowed link domains
            <span className="text-caption text-muted-foreground font-mono">
              v{String(Math.max(linkAllowlist.version, 1))}
            </span>
          </OpsTab>
        </OpsTabs>
        <span className="text-label text-muted-foreground min-w-0 flex-1 truncate">
          {isTerms
            ? `${String(blockedTerms.entries.length)} terms · live ${liveLabel}`
            : `${String(linkAllowlist.hosts.length)} domains · live ${liveLabel}`}
        </span>
        <Button
          type="button"
          variant="primary"
          size="small"
          onClick={() => setDialog({ kind: isTerms ? "add_term" : "add_domain" })}
        >
          {isTerms ? "Add term…" : "Add domain…"}
        </Button>
      </div>
      <div className="border-hair flex min-h-0 flex-1 border-t">
        <div data-thin-scroll className="px-page-x min-w-0 flex-1 overflow-y-auto pt-4 pb-8">
          <div
            role="note"
            className="text-caption bg-fill-3 rounded-container text-muted-foreground mb-4 flex gap-2 px-3 py-2"
          >
            <OpsIcon name="info" size={14} strokeWidth={2} className="mt-px shrink-0" />
            <span>
              {isTerms
                ? "Checked against every group message, on top of each group’s own list. Text is normalized first: lowercase, NFKC, zero-width characters removed, look-alike letters folded. Operator accounts aren’t exempt."
                : "Members can post links only to these domains and their subdomains, plus what a template or group adds. Admins and operator accounts can post any link except the never-allowed ones."}
            </span>
          </div>
          {isTerms ? (
            <div role="table" aria-label="Blocked terms">
              <div
                role="row"
                className={cn(
                  "text-caption text-muted-foreground grid min-h-(--row-dense) items-center gap-x-4 shadow-[inset_0_-1px_0_var(--color-hair)]",
                  TERM_COLS,
                )}
              >
                <span role="columnheader">Entry</span>
                <span role="columnheader">Type</span>
                <span role="columnheader">Samples</span>
                <span role="columnheader">Added</span>
                <span role="columnheader" className="text-right">
                  <span className="sr-only">Actions</span>
                </span>
              </div>
              {blockedTerms.entries.map((entry) => {
                const regex = entry.kind === "regex";
                const [type, typeClass] = TYPE_PILL[entry.kind];
                const samples = regex
                  ? `${String(entry.samples.match.length)} match · ${String(entry.samples.noMatch.length)} don’t`
                  : "Not needed";
                return (
                  <div
                    key={`${entry.kind}:${entry.pattern}`}
                    role="row"
                    className={cn(
                      "grid min-h-11 items-center gap-x-4 py-1.5 shadow-[inset_0_-1px_0_var(--color-hair)]",
                      TERM_COLS,
                    )}
                  >
                    <span
                      role="cell"
                      className="text-label truncate font-mono"
                      title={entry.pattern}
                    >
                      {entry.pattern}
                    </span>
                    <span role="cell">
                      <span
                        className={cn(
                          "text-caption rounded-full px-2 py-px font-medium",
                          typeClass,
                        )}
                      >
                        {type}
                      </span>
                    </span>
                    <span
                      role="cell"
                      className={cn(
                        "text-label flex items-center gap-1.5",
                        !regex && "text-muted-foreground",
                      )}
                    >
                      {regex && (
                        <OpsIcon
                          name="check"
                          size={14}
                          strokeWidth={2}
                          className="text-success shrink-0"
                        />
                      )}
                      <span
                        className="truncate"
                        title={
                          regex
                            ? `${quote(entry.samples.match)} should match, ${quote(entry.samples.noMatch)} shouldn’t.`
                            : "No samples needed"
                        }
                      >
                        {samples}
                      </span>
                    </span>
                    <span role="cell" className="text-label text-muted-foreground truncate">
                      {entry.addedBy === "system"
                        ? "Built in · v1"
                        : `${authorOf(entry.addedBy, termOperators)} · ${shortDate(entry.addedAt)}`}
                    </span>
                    <span role="cell" className="text-right">
                      <Button
                        type="button"
                        variant="ghost"
                        size="small"
                        aria-label={`Remove ${entry.pattern}`}
                        onClick={() => setDialog({ kind: "remove", target: entry.pattern })}
                      >
                        Remove
                      </Button>
                    </span>
                  </div>
                );
              })}
            </div>
          ) : (
            <>
              <div role="table" aria-label="Allowed link domains">
                <div
                  role="row"
                  className={cn(
                    "text-caption text-muted-foreground grid min-h-(--row-dense) items-center gap-x-4 shadow-[inset_0_-1px_0_var(--color-hair)]",
                    DOMAIN_COLS,
                  )}
                >
                  <span role="columnheader">Domain</span>
                  <span role="columnheader">Covers</span>
                  <span role="columnheader">Added</span>
                  <span role="columnheader" className="text-right">
                    <span className="sr-only">Actions</span>
                  </span>
                </div>
                {linkAllowlist.hosts.map((host) => (
                  <div
                    key={host}
                    role="row"
                    className={cn(
                      "grid min-h-11 items-center gap-x-4 py-1.5 shadow-[inset_0_-1px_0_var(--color-hair)]",
                      DOMAIN_COLS,
                    )}
                  >
                    <span role="cell" className="text-label truncate font-mono">
                      {host}
                    </span>
                    <span role="cell" className="text-label text-muted-foreground truncate">
                      {host} and all subdomains
                    </span>
                    <span role="cell" className="text-label text-muted-foreground truncate">
                      {domainAddedOf(host, linkVersions.data?.versions, linkOperators)}
                    </span>
                    <span role="cell" className="text-right">
                      <Button
                        type="button"
                        variant="ghost"
                        size="small"
                        aria-label={`Remove ${host}`}
                        onClick={() => setDialog({ kind: "remove", target: host })}
                      >
                        Remove
                      </Button>
                    </span>
                  </div>
                ))}
              </div>
              <section
                aria-label="Never allowed"
                className="rounded-container mt-6 flex flex-col gap-3 px-4 py-3 shadow-[inset_0_0_0_1px_var(--color-hair)]"
              >
                <span className="flex flex-col gap-0.5">
                  <span className="text-label font-semibold">
                    Never allowed · short links and invite links
                  </span>
                  <span className="text-caption text-muted-foreground">
                    Blocked everywhere, subdomains included. No platform, template or group list can
                    allow them. This list ships with the app and isn’t edited here.
                  </span>
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {blockedLinkHosts.map((host) => (
                    <span
                      key={host}
                      className="text-caption bg-fill-2 text-muted-foreground rounded-full px-2 py-0.5 font-mono"
                    >
                      {host}
                    </span>
                  ))}
                </div>
              </section>
            </>
          )}
        </div>
        <VersionHistory
          items={history}
          foot="Every add or remove publishes a new version right away."
        />
      </div>

      {dialog?.kind === "add_term" && (
        <AddTermDialog
          nextLabel={nextLabel}
          liveLabel={liveLabel}
          pending={pending}
          error={saveError === null ? null : opsErrorCode(saveError)}
          onCancel={() => setDialog(null)}
          onSave={(draft, reason) =>
            saveTerms(
              [...blockedTerms.entries, draft],
              reason,
              `Added “${draft.pattern}”`,
              "Term added.",
            )
          }
        />
      )}
      {dialog?.kind === "add_domain" && (
        <AddDomainDialog
          nextLabel={nextLabel}
          liveLabel={liveLabel}
          hosts={linkAllowlist.hosts}
          blockedHosts={blockedLinkHosts}
          pending={pending}
          error={saveError === null ? null : opsErrorCode(saveError)}
          onCancel={() => setDialog(null)}
          onSave={(host, reason) =>
            saveLinks([...linkAllowlist.hosts, host], reason, `Added “${host}”`, `${host} allowed.`)
          }
        />
      )}
      {dialog?.kind === "remove" && (
        <RemoveEntryDialog
          isTerm={isTerms}
          target={dialog.target}
          nextLabel={nextLabel}
          liveLabel={liveLabel}
          pending={pending}
          error={saveError === null ? null : opsErrorCode(saveError)}
          onCancel={() => setDialog(null)}
          onConfirm={(reason) =>
            isTerms
              ? saveTerms(
                  blockedTerms.entries.filter((entry) => entry.pattern !== dialog.target),
                  reason,
                  `Removed “${dialog.target}”`,
                  "Removed.",
                )
              : saveLinks(
                  linkAllowlist.hosts.filter((host) => host !== dialog.target),
                  reason,
                  `Removed “${dialog.target}”`,
                  "Removed.",
                )
          }
        />
      )}
    </OpsPageFrame>
  );
}
