import { initializeEvidencePage, PRIORITY_CAPABILITY_RISKS } from "./evidence-page-interactions";
import {
  CELL_REASON_LABELS,
  CELL_STATUS_LABELS,
  EVIDENCE_KIND_LABELS_ZH,
  formatCellDescription,
  formatDependencySummary,
  getCapabilityRisk,
  getFirstRequiredGap,
  getSuiteLabel,
  getSuiteStatusLabel,
  MAPPING_LABELS,
  RISK_LABELS,
  type CapabilityRisk,
} from "./evidence-page-presenter";
import { renderHtmlDocument } from "./html-template";
import {
  EVIDENCE_KINDS,
  type EvaluatedCapability,
  type EvidenceKind,
  type EvidenceMap,
  type EvidenceSnapshot,
} from "./model.types";
import { escapeHtml } from "./renderer-formatters";
import { summarizeEvidenceSnapshot } from "./snapshot-summary";

const PRIORITY_RISKS: CapabilityRisk[] = [...PRIORITY_CAPABILITY_RISKS];

function renderScenarioList(scenarios: string[]): string {
  const visibleScenarios = scenarios.slice(0, 3);
  const remainingCount = scenarios.length - visibleScenarios.length;
  return `<div class="scenario-list">${visibleScenarios
    .map((scenario) => `<code>${escapeHtml(scenario)}</code>`)
    .join("")}${remainingCount > 0 ? `<span>另有 ${remainingCount} 项</span>` : ""}</div>`;
}

function renderPriorityCard(capability: EvaluatedCapability, snapshot: EvidenceSnapshot): string {
  const risk = getCapabilityRisk(capability, snapshot);
  const gap = getFirstRequiredGap(capability);
  if (!gap) return "";
  return `<article class="risk-card" data-priority-risk="${risk}">
    <div class="risk-card__head">
      <span class="risk-label" data-risk="${risk}">${RISK_LABELS[risk]}</span>
      <code>${escapeHtml(capability.id)}</code>
    </div>
    <h3>${escapeHtml(capability.title)}</h3>
    <p class="gap-lead">优先补 <strong>${EVIDENCE_KIND_LABELS_ZH[gap.evidenceKind]}</strong></p>
    <p class="muted">${CELL_REASON_LABELS[gap.reason]}</p>
    ${renderScenarioList(gap.scenarios)}
    <button type="button" class="text-action" data-open-capability="${escapeHtml(capability.id)}">查看六类证据</button>
  </article>`;
}

function renderRunScope(snapshot: EvidenceSnapshot): string {
  return snapshot.suites
    .map(
      (suite) => `<li data-suite-status="${suite.status}">
        <span>${escapeHtml(getSuiteLabel(suite))}</span>
        <strong>${getSuiteStatusLabel(suite)}</strong>
        ${suite.detail ? `<small>${escapeHtml(suite.detail)}</small>` : ""}
      </li>`,
    )
    .join("");
}

function renderCapabilityCell(capability: EvaluatedCapability, evidenceKind: EvidenceKind): string {
  const cell = capability.cells[evidenceKind];
  const detailLinks = cell.details
    ?.map(
      (detail) =>
        `<a class="detail-link" href="${escapeHtml(detail.path)}" target="_blank" rel="noreferrer">查看诊断详情</a>`,
    )
    .join("");
  return `<td data-status="${cell.status}">
    <span class="cell">${CELL_STATUS_LABELS[cell.status]}</span>
    <span class="reason">${CELL_REASON_LABELS[cell.reason]}</span>
    <span class="scenario">${escapeHtml(formatCellDescription(capability, evidenceKind))}</span>
    ${detailLinks ?? ""}
  </td>`;
}

function renderCapabilityRows(map: EvidenceMap, snapshot: EvidenceSnapshot): string {
  return map.capabilities
    .map((capability) => {
      const risk = getCapabilityRisk(capability, snapshot);
      const cells = EVIDENCE_KINDS.map((kind) => renderCapabilityCell(capability, kind)).join("");
      return `<tr id="capability-${escapeHtml(capability.id)}" data-capability-row data-risk="${risk}">
        <td class="capability">
          <span class="risk-label" data-risk="${risk}">${RISK_LABELS[risk]}</span>
          <strong>${escapeHtml(capability.title)}</strong>
          <code>${escapeHtml(capability.id)}</code>
          <details class="dependency-details">
            <summary>查看上游依赖</summary>
            <p>${escapeHtml(formatDependencySummary(capability))}</p>
          </details>
        </td>${cells}
      </tr>`;
    })
    .join("");
}

function renderAssetInventory(snapshot: EvidenceSnapshot): string {
  const summary = summarizeEvidenceSnapshot(snapshot);
  const failedAssetKeys = new Set(
    summary.globalFailures.map(
      (failure) => `${failure.runner}:${failure.workspace}:${failure.sourceFile}`,
    ),
  );
  const assetRows = snapshot.assets
    .map((asset) => {
      const hasFailure = failedAssetKeys.has(
        `${asset.runner}:${asset.workspace}:${asset.sourceFile}`,
      );
      const inference = asset.inference ? ` · ${asset.inference.explanation}` : "";
      return `<tr data-asset-row data-failure="${hasFailure}" data-mapping="${asset.mappingSource}" data-suite="${escapeHtml(asset.suiteId)}" data-workspace="${escapeHtml(asset.workspace)}"><td>${MAPPING_LABELS[asset.mappingSource]}</td><td>${escapeHtml(asset.runner)}</td><td>${escapeHtml(asset.workspace)}</td><td>${escapeHtml(asset.suiteId)}</td><td><code>${escapeHtml(asset.sourceFile)}</code>${escapeHtml(inference)}</td></tr>`;
    })
    .join("");
  const suiteOptions = [...new Set(snapshot.assets.map((asset) => asset.suiteId))].sort();
  const workspaceOptions = summary.workspaces;
  return `<details class="secondary-section" data-section="asset-inventory">
    <summary>
      <span>测试资产盘点</span>
      <small>共 ${summary.totalAssets} 个文件 · ${summary.mappingCounts.explicit} 个明确关联 · ${summary.mappingCounts.unmapped} 个尚未归类</small>
    </summary>
    <div class="secondary-section__body">
      <p class="section-note">用于追查测试文件归类，不影响首屏风险判断。只有“明确关联”的真实结果可以证明关键能力。</p>
      <div class="filters">
        <label>执行结果<select data-filter="failure"><option value="all">全部</option><option value="true">有失败</option><option value="false">无失败</option></select></label>
        <label>关联方式<select data-filter="mapping"><option value="all">全部</option><option value="explicit">明确关联</option><option value="inferred">路径推断</option><option value="unmapped">尚未归类</option></select></label>
        <label>测试范围<select data-filter="suite"><option value="all">全部</option>${suiteOptions.map((value) => `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`).join("")}</select></label>
        <label>工作区<select data-filter="workspace"><option value="all">全部</option>${workspaceOptions.map((value) => `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`).join("")}</select></label>
      </div>
      <div class="table-wrap inventory"><table><thead><tr><th>关联方式</th><th>Runner</th><th>工作区</th><th>测试范围</th><th>源文件</th></tr></thead><tbody>${assetRows}</tbody></table></div>
    </div>
  </details>`;
}

function renderFailures(snapshot: EvidenceSnapshot): string {
  const failures = summarizeEvidenceSnapshot(snapshot).globalFailures;
  if (failures.length === 0) return "";
  const rows = failures
    .map(
      (failure) =>
        `<li><strong>${escapeHtml(failure.name)}</strong><code>${escapeHtml(failure.workspace)} · ${escapeHtml(failure.sourceFile)}</code></li>`,
    )
    .join("");
  return `<section class="failure-panel"><h2>本次失败记录</h2><ul class="failures">${rows}</ul></section>`;
}

function renderPageScript(): string {
  return `<script>const __name = (value) => value; (${initializeEvidencePage.toString()})(document, window, ${JSON.stringify(PRIORITY_RISKS)});</script>`;
}

export function renderEvidenceHtml(map: EvidenceMap, snapshot: EvidenceSnapshot): string {
  const summary = summarizeEvidenceSnapshot(snapshot);
  const capabilityRisks = map.capabilities.map((capability) => ({
    capability,
    risk: getCapabilityRisk(capability, snapshot),
  }));
  const priorityCapabilities = capabilityRisks.filter(({ risk }) => PRIORITY_RISKS.includes(risk));
  const passedEvidenceCount = snapshot.evidence.filter(
    (record) => record.status === "passed",
  ).length;
  const selectedSuiteCount = snapshot.suites.filter((suite) => suite.status !== "omitted").length;
  const platforms = [...new Set(snapshot.evidence.map((record) => record.platform))].sort();
  const environments = [...new Set(snapshot.evidence.map((record) => record.environment))].sort();
  const headers = EVIDENCE_KINDS.map((kind) => `<th>${EVIDENCE_KIND_LABELS_ZH[kind]}</th>`).join(
    "",
  );
  const generatedAt = new Date(snapshot.generatedAt).toLocaleString("zh-CN", { hour12: false });
  const verdict =
    summary.globalFailures.length === 0
      ? `<span class="verdict__flag" data-tone="safe">本次执行没有失败</span><h1>仍有 ${priorityCapabilities.length} 个关键能力需要优先补证据</h1>`
      : `<span class="verdict__flag" data-tone="danger">发现 ${summary.globalFailures.length} 条失败记录</span><h1>先处理本次失败，再判断能力缺口</h1>`;

  return renderHtmlDocument(`
    <header class="page-header">
      <p class="eyebrow">SIGLA · 本地测试证据</p>
      <div class="verdict">${verdict}</div>
      <p class="subtitle">这不是通过率报告。它回答：本次跑了什么、哪些能力已经被证明、下一步最该补哪条证据。</p>
      <dl class="run-meta">
        <div><dt>版本</dt><dd><code>${escapeHtml(snapshot.git.sha.slice(0, 8))}</code> · ${snapshot.git.dirty ? "有未提交改动" : "工作区干净"}</dd></div>
        <div><dt>生成时间</dt><dd>${escapeHtml(generatedAt)}</dd></div>
        <div><dt>平台</dt><dd>${escapeHtml(platforms.join("、") || "—")}</dd></div>
        <div><dt>环境</dt><dd>${escapeHtml(environments.join("、") || "—")}</dd></div>
      </dl>
    </header>

    <section class="summary-grid" aria-label="本次运行摘要">
      <article><span>本次选择</span><strong>${selectedSuiteCount}</strong><small>个测试范围</small></article>
      <article><span>真实通过</span><strong>${passedEvidenceCount}</strong><small>条执行证据</small></article>
      <article><span>执行失败</span><strong>${summary.globalFailures.length}</strong><small>条失败记录</small></article>
      <article data-tone="attention"><span>重点缺口</span><strong>${priorityCapabilities.length}</strong><small>个关键能力</small></article>
    </section>

    <section class="scope-section">
      <div class="section-heading"><div><p class="eyebrow">本次范围</p><h2>哪些测试真的运行了</h2></div></div>
      <ul class="scope-list">${renderRunScope(snapshot)}</ul>
    </section>

    ${renderFailures(snapshot)}

    <section class="priority-section">
      <div class="section-heading">
        <div><p class="eyebrow">下一步</p><h2>优先处理的证据缺口</h2><p>先展示影响最大的 6 项；场景 ID 保留英文，方便直接定位测试。</p></div>
        <button type="button" class="secondary-action" data-open-matrix>查看全部 ${map.capabilities.length} 项</button>
      </div>
      <div class="risk-grid">${priorityCapabilities
        .slice(0, 6)
        .map(({ capability }) => renderPriorityCard(capability, snapshot))
        .join("")}</div>
    </section>

    <details class="secondary-section" data-section="capability-matrix">
      <summary><span>完整能力证据</span><small>${map.capabilities.length} 个关键能力 × 6 类证据</small></summary>
      <div class="secondary-section__body">
        <p class="section-note">“缺少证据”不等于测试失败；它可能表示本次没运行、只跑了一部分，或 required scenario 尚未覆盖齐。</p>
        <div class="filters"><label>显示范围<select data-filter="capability-risk"><option value="largest-gaps" selected>重点风险</option><option value="all">全部能力</option></select></label></div>
        <div class="table-wrap capability-matrix"><table><thead><tr><th>产品能力</th>${headers}</tr></thead><tbody>${renderCapabilityRows(map, snapshot)}</tbody></table></div>
      </div>
    </details>

    ${renderAssetInventory(snapshot)}
    ${renderPageScript()}`);
}
