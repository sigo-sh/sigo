/// <reference lib="dom" />
/// <reference lib="dom.iterable" />

export const PRIORITY_CAPABILITY_RISKS = [
  "failed",
  "flaky",
  "synthetic-only",
  "zero-test",
] as const;

interface EvidencePageWindow {
  setTimeout(handler: () => void, timeout: number): number;
}

export function initializeEvidencePage(
  pageDocument: Document,
  pageWindow: EvidencePageWindow,
  priorityRisks: readonly string[],
): void {
  const assetFilters = [
    ...pageDocument.querySelectorAll<HTMLSelectElement>(
      "[data-filter]:not([data-filter='capability-risk'])",
    ),
  ];
  const assetRows = [...pageDocument.querySelectorAll<HTMLElement>("[data-asset-row]")];
  const capabilityFilter = pageDocument.querySelector<HTMLSelectElement>(
    "[data-filter='capability-risk']",
  );
  const capabilityRows = [...pageDocument.querySelectorAll<HTMLElement>("[data-capability-row]")];
  const matrix = pageDocument.querySelector<HTMLDetailsElement>(
    "[data-section='capability-matrix']",
  );
  const openMatrixButton = pageDocument.querySelector<HTMLButtonElement>("[data-open-matrix]");
  if (!capabilityFilter || !matrix || !openMatrixButton) return;

  function applyAssetFilters(): void {
    for (const row of assetRows) {
      row.hidden = assetFilters.some(
        (filter) =>
          filter.value !== "all" && row.dataset[filter.dataset["filter"] ?? ""] !== filter.value,
      );
    }
  }

  function applyCapabilityFilter(): void {
    for (const row of capabilityRows) {
      row.hidden =
        capabilityFilter?.value === "largest-gaps" &&
        !priorityRisks.includes(row.dataset["risk"] ?? "");
    }
  }

  for (const filter of assetFilters) filter.addEventListener("change", applyAssetFilters);
  capabilityFilter.addEventListener("change", applyCapabilityFilter);
  applyCapabilityFilter();

  for (const button of pageDocument.querySelectorAll<HTMLButtonElement>("[data-open-capability]")) {
    button.addEventListener("click", () => {
      matrix.open = true;
      capabilityFilter.value = "all";
      applyCapabilityFilter();
      const capabilityId = button.dataset["openCapability"];
      const row = capabilityId ? pageDocument.getElementById(`capability-${capabilityId}`) : null;
      if (!row) return;
      row.scrollIntoView({ behavior: "smooth", block: "center" });
      row.classList.add("is-highlighted");
      pageWindow.setTimeout(() => row.classList.remove("is-highlighted"), 1600);
    });
  }

  openMatrixButton.addEventListener("click", () => {
    matrix.open = true;
    matrix.scrollIntoView({ behavior: "smooth", block: "start" });
  });
}
