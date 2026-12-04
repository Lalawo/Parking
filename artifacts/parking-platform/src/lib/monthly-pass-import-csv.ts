import { serializeCsv } from "./safe-csv.ts";

export type RejectedMonthlyPassImportRow = {
  rowNumber: number;
  plateNumber: string;
  errors: string[];
};

const headers = ["rowNumber", "plateNumber", "status", "rejectionReason"];

export function buildRejectedMonthlyPassImportCsv(rows: RejectedMonthlyPassImportRow[]): string {
  const outputRows = [
    headers,
    ...rows.map((row) => [row.rowNumber, row.plateNumber, "rejected", row.errors.join(" ")]),
  ];
  return serializeCsv(outputRows);
}
