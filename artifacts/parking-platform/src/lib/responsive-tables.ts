// Phone-friendly tables without touching every page: each data table gets its column names copied onto its cells
// (data-label), and the CSS in index.css draws every row as a card with "label: value" lines on narrow screens.
// On tablets and laptops the tables are unchanged. A table opts out with data-table-cards="off".

const CARD_CLASS = "rt-cards";

function headerLabels(table: HTMLTableElement): string[] {
  const head = table.tHead;
  const row = head?.rows[head.rows.length - 1];
  if (!row) return [];
  const labels: string[] = [];
  for (const cell of Array.from(row.cells)) {
    const text = (cell.getAttribute("aria-label") || cell.textContent || "").replace(/\s+/g, " ").trim();
    for (let span = 0; span < Math.max(1, cell.colSpan); span += 1) labels.push(text);
  }
  return labels;
}

function labelTable(table: HTMLTableElement) {
  if (table.dataset.tableCards === "off") { table.classList.remove(CARD_CLASS); return; }
  const labels = headerLabels(table);
  if (labels.length < 2) { table.classList.remove(CARD_CLASS); return; }
  table.classList.add(CARD_CLASS);
  const bodies = [...Array.from(table.tBodies), ...(table.tFoot ? [table.tFoot] : [])];
  for (const body of bodies) {
    for (const row of Array.from(body.rows)) {
      // A single cell spanning the table (empty state, loading, a detail row) is shown full width.
      if (row.cells.length === 1 && row.cells[0].colSpan > 1) { row.dataset.rtFull = ""; continue; }
      delete row.dataset.rtFull;
      let column = 0;
      for (const cell of Array.from(row.cells)) {
        const label = labels[column] ?? "";
        if (cell.dataset.label !== label) cell.dataset.label = label;
        column += Math.max(1, cell.colSpan);
      }
    }
  }
}

/** Keeps every table under `root` labelled as pages render, filter and page through data. Returns a stop function. */
export function installResponsiveTables(root: HTMLElement = document.body) {
  let frame = 0;
  const run = () => {
    frame = 0;
    root.querySelectorAll("table").forEach((table) => labelTable(table as HTMLTableElement));
  };
  const schedule = () => { if (!frame) frame = window.requestAnimationFrame(run); };
  // Only added/removed nodes are watched: our own data-label writes are attribute changes, so this never loops.
  const observer = new MutationObserver(schedule);
  observer.observe(root, { childList: true, subtree: true });
  schedule();
  return () => { observer.disconnect(); if (frame) window.cancelAnimationFrame(frame); };
}
