import { serializeCsv } from "./safe-csv.ts";

export type TechLogCsvEntry = {
  id: string;
  time: string;
  user: string;
  role: string;
  type: string;
  action: string;
  target: string;
  lot: string;
  result: string;
  detail?: string;
};

const headers = ["ID", "Thời gian", "Người dùng", "Vai trò", "Loại", "Hành động", "Thiết bị", "Bãi xe", "Kết quả", "Chi tiết"];

export function buildTechLogsCsv(logs: TechLogCsvEntry[]): string {
  return serializeCsv([
    headers,
    ...logs.map((log) => [
      log.id, log.time, log.user, log.role, log.type, log.action, log.target, log.lot, log.result, log.detail ?? "",
    ]),
  ]);
}
