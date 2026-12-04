import { useMemo, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { AlertCircle, Download, RefreshCw, ScrollText, Search } from "lucide-react";

/** Operational log for assigned Local Core installations (heartbeat, version, sync events). */
type Installation = { id: number; lotId: number; name: string; lotName: string; status: string; softwareVersion: string | null; lastHeartbeatAt: string | null };
type InstallationEvent = { id: string; eventType: string; severity: string; message: string; status: string; occurredAt: string };
type Row = InstallationEvent & { installation: Installation };

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { cache: "no-store" });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : `Không tải được dữ liệu (${response.status}).`);
  return body as T;
}

const SEVERITY: Record<string, string> = {
  critical: "border-red-500/30 bg-red-500/10 text-red-500",
  high: "border-orange-500/30 bg-orange-500/10 text-orange-500",
  medium: "border-amber-500/30 bg-amber-500/10 text-amber-500",
  low: "border-border bg-muted/40 text-muted-foreground",
};

export default function TechLogs() {
  const [search, setSearch] = useState("");
  const [severity, setSeverity] = useState("all");
  const installationsQuery = useQuery({ queryKey: ["tech-logs", "installations"], queryFn: () => getJson<Installation[]>("/api/local-core/installations") });
  const eventQueries = useQueries({
    queries: (installationsQuery.data ?? []).map((installation) => ({
      queryKey: ["tech-logs", "events", installation.id],
      queryFn: () => getJson<{ items: InstallationEvent[] }>(`/api/local-core/installations/${installation.id}/events`),
      refetchInterval: 60_000,
    })),
  });
  const rows = useMemo<Row[]>(() => (installationsQuery.data ?? []).flatMap((installation, index) =>
    (eventQueries[index]?.data?.items ?? []).map((event) => ({ ...event, installation })))
    .filter((row) => severity === "all" || row.severity === severity)
    .filter((row) => !search.trim() || `${row.eventType} ${row.message} ${row.installation.lotName}`.toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)), [installationsQuery.data, eventQueries, severity, search]);
  const loading = installationsQuery.isLoading || eventQueries.some((query) => query.isLoading);
  const failed = installationsQuery.error ?? eventQueries.find((query) => query.error)?.error;

  const exportCsv = () => {
    const quote = (value: string) => `"${value.replace(/"/g, '""')}"`;
    const lines = [["Thời điểm", "Bãi", "Installation", "Loại sự kiện", "Mức độ", "Trạng thái", "Nội dung"].join(","),
      ...rows.map((row) => [row.occurredAt, row.installation.lotName, row.installation.name, row.eventType, row.severity, row.status, row.message].map((value) => quote(String(value ?? ""))).join(","))];
    const url = URL.createObjectURL(new Blob(["﻿" + lines.join("\n")], { type: "text/csv;charset=utf-8" }));
    const link = Object.assign(document.createElement("a"), { href: url, download: `parkos-tech-logs-${new Date().toISOString().slice(0, 10)}.csv` });
    link.click(); URL.revokeObjectURL(url);
  };

  return <main className="mx-auto w-full max-w-7xl space-y-5" data-testid="tech-logs">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div><p className="text-xs font-semibold uppercase tracking-wider text-primary">Diagnostics & Logs</p><h1 className="mt-1 text-2xl font-bold">Nhật ký kỹ thuật</h1><p className="mt-1 text-sm text-muted-foreground">Sự kiện heartbeat, phiên bản và đồng bộ của các Local Core được phân công.</p></div>
      <div className="flex gap-2">
        <button type="button" onClick={() => { void installationsQuery.refetch(); eventQueries.forEach((query) => void query.refetch()); }} className="inline-flex min-h-10 items-center gap-2 rounded-lg border px-3 text-sm font-semibold"><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`}/>Làm mới</button>
        <button type="button" onClick={exportCsv} disabled={!rows.length} className="inline-flex min-h-10 items-center gap-2 rounded-lg border px-3 text-sm font-semibold disabled:opacity-50"><Download className="h-4 w-4"/>Xuất CSV</button>
      </div>
    </header>
    <section className="flex flex-wrap gap-3">
      <label className="relative flex-1"><Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground"/><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Tìm loại sự kiện, nội dung, bãi" className="min-h-10 w-full rounded-md border bg-background pl-8 pr-2 text-sm"/></label>
      <select value={severity} onChange={(e) => setSeverity(e.target.value)} className="min-h-10 rounded-md border bg-background px-2 text-sm" aria-label="Mức độ"><option value="all">Mọi mức độ</option>{Object.keys(SEVERITY).map((key) => <option key={key} value={key}>{key}</option>)}</select>
    </section>
    {failed && <p role="alert" className="flex items-center gap-2 rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-900"><AlertCircle className="h-4 w-4"/>{(failed as Error).message}</p>}
    <section className="overflow-x-auto rounded-xl border bg-card">
      <div className="flex items-center gap-2 border-b px-4 py-3"><ScrollText className="h-4 w-4 text-primary"/><h2 className="font-semibold">Sự kiện ({rows.length})</h2></div>
      {loading ? <p role="status" className="p-5 text-sm">Đang tải nhật ký…</p> : <table className="w-full min-w-[860px] text-sm">
        <thead className="bg-muted/40 text-left text-xs uppercase text-muted-foreground"><tr><th className="px-4 py-2">Thời điểm</th><th className="px-4 py-2">Bãi · installation</th><th className="px-4 py-2">Loại</th><th className="px-4 py-2">Mức độ</th><th className="px-4 py-2">Nội dung</th><th className="px-4 py-2">Trạng thái</th></tr></thead>
        <tbody>{rows.length ? rows.map((row) => <tr key={`${row.installation.id}-${row.id}`} className="border-t">
          <td className="whitespace-nowrap px-4 py-3">{new Date(row.occurredAt).toLocaleString("vi-VN")}</td>
          <td className="px-4 py-3">{row.installation.lotName}<p className="text-xs text-muted-foreground">{row.installation.name}</p></td>
          <td className="px-4 py-3 font-mono text-xs">{row.eventType}</td>
          <td className="px-4 py-3"><span className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${SEVERITY[row.severity] ?? ""}`}>{row.severity}</span></td>
          <td className="px-4 py-3">{row.message}</td>
          <td className="px-4 py-3 text-xs">{row.status}</td>
        </tr>) : <tr><td colSpan={6} className="px-4 py-6 text-center text-muted-foreground">Chưa có sự kiện nào trong phạm vi được phân công.</td></tr>}</tbody>
      </table>}
    </section>
  </main>;
}
