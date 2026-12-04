export type CsvCell = string | number | null | undefined;

const formulaPrefix = /^[\u0000-\u0020\s\uFEFF]*[=+\-@]/u;

function encodeCsvCell(value: CsvCell): string {
  const text = String(value ?? "");
  const safeText = typeof value === "string" && formulaPrefix.test(text) ? `'${text}` : text;
  return `"${safeText.replace(/"/g, '""')}"`;
}

export function serializeCsv(rows: CsvCell[][]): string {
  return `\uFEFF${rows.map((row) => row.map(encodeCsvCell).join(",")).join("\r\n")}`;
}
