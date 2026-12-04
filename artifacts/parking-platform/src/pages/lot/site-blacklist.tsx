import { useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Plus, RefreshCw, Search, ShieldAlert, Trash2 } from "lucide-react";
import { useAuthStore } from "@/store/auth-store";

type Entry = { id: number; plateNumber: string; reason: string; lotId: number | null; partnerId: number | null; createdAt: string };

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, cache: "no-store", headers: { ...(init?.body ? { "Content-Type": "application/json" } : {}), ...init?.headers } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : `Yêu cầu thất bại (${response.status}).`);
  return body as T;
}

/** Site Admin watch list: vehicles that must be stopped or checked at the gate. */
export default function SiteAdminBlacklist() {
  const user = useAuthStore((state) => state.user);
  const lotId = user?.parkingLotId ?? 0;
  const client = useQueryClient();
  const queryKey = ["site-blacklist", lotId];
  const listQuery = useQuery({ queryKey, queryFn: () => api<Entry[]>("/api/vehicles/blacklist"), enabled: lotId > 0 });
  const [plateNumber, setPlateNumber] = useState("");
  const [reason, setReason] = useState("");
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const add = useMutation({
    mutationFn: () => api<Entry>("/api/vehicles/blacklist", { method: "POST", body: JSON.stringify({ plateNumber: plateNumber.trim(), reason: reason.trim(), lotId }) }),
    onSuccess: async (entry) => {
      setNotice({ tone: "ok", text: `Đã thêm ${entry.plateNumber} vào danh sách cảnh báo. Xe sẽ bị chặn khi vào/ra.` });
      setPlateNumber(""); setReason("");
      await client.invalidateQueries({ queryKey });
    },
    onError: (error: Error) => setNotice({ tone: "error", text: error.message }),
  });
  const remove = useMutation({
    mutationFn: (id: number) => api(`/api/vehicles/blacklist/${id}`, { method: "DELETE" }),
    onSuccess: async () => { setNotice({ tone: "ok", text: "Đã gỡ cảnh báo." }); await client.invalidateQueries({ queryKey }); },
    onError: (error: Error) => setNotice({ tone: "error", text: error.message }),
  });

  const rows = useMemo(() => {
    const term = search.trim().toUpperCase();
    return (listQuery.data ?? []).filter((entry) => !term || entry.plateNumber.includes(term) || entry.reason.toUpperCase().includes(term));
  }, [listQuery.data, search]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setNotice(null);
    if (!/^[0-9A-Z.\- ]{5,15}$/i.test(plateNumber.trim())) { setNotice({ tone: "error", text: "Biển số không hợp lệ (5–15 ký tự chữ/số)." }); return; }
    if (reason.trim().length < 3) { setNotice({ tone: "error", text: "Nhập lý do tối thiểu 3 ký tự." }); return; }
    add.mutate();
  };

  return <main className="mx-auto w-full max-w-5xl space-y-5" data-testid="site-admin-blacklist">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div><p className="text-xs font-semibold uppercase tracking-wider text-primary">Khách hàng & phương tiện</p><h1 className="mt-1 text-2xl font-bold">Danh sách cảnh báo (Blacklist)</h1><p className="mt-1 text-sm text-muted-foreground">Xe trong danh sách sẽ được cảnh báo cho nhân viên làn khi vào/ra. Cảnh báo toàn mạng lưới do Super Admin tạo chỉ hiển thị để tham chiếu.</p></div>
      <button type="button" onClick={() => void listQuery.refetch()} className="inline-flex min-h-10 items-center gap-2 rounded-lg border px-3 text-sm font-semibold"><RefreshCw className={`h-4 w-4 ${listQuery.isFetching ? "animate-spin" : ""}`}/>Làm mới</button>
    </header>

    <form onSubmit={submit} className="grid gap-3 rounded-xl border bg-card p-4 md:grid-cols-[180px_1fr_auto] md:items-end" data-testid="form-blacklist">
      <label className="text-xs text-muted-foreground">Biển số<input required value={plateNumber} onChange={(e) => setPlateNumber(e.target.value.toUpperCase())} placeholder="51A-123.45" className="mt-1 block min-h-10 w-full rounded-md border bg-background px-2 text-sm uppercase"/></label>
      <label className="text-xs text-muted-foreground">Lý do cảnh báo<input required maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ví dụ: Nợ phí gửi xe, xe nghi vấn trộm cắp…" className="mt-1 block min-h-10 w-full rounded-md border bg-background px-2 text-sm"/></label>
      <button type="submit" disabled={add.isPending} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50" data-testid="button-add-blacklist">{add.isPending ? <RefreshCw className="h-4 w-4 animate-spin"/> : <Plus className="h-4 w-4"/>}Thêm cảnh báo</button>
    </form>

    {notice && <p role={notice.tone === "error" ? "alert" : "status"} className={`rounded-lg border p-3 text-sm ${notice.tone === "error" ? "border-red-300 bg-red-50 text-red-900" : "border-emerald-300 bg-emerald-50 text-emerald-900"}`}>{notice.text}</p>}

    <section className="overflow-x-auto rounded-xl border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
        <h2 className="flex items-center gap-2 font-semibold"><ShieldAlert className="h-4 w-4 text-destructive"/>Đang cảnh báo ({rows.length})</h2>
        <label className="relative"><Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground"/><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Tìm biển số hoặc lý do" className="min-h-9 rounded-md border bg-background pl-8 pr-2 text-sm"/></label>
      </div>
      {listQuery.isLoading ? <p role="status" className="p-5 text-sm">Đang tải…</p>
        : listQuery.isError ? <p role="alert" className="flex items-center gap-2 p-5 text-sm text-destructive"><AlertCircle className="h-4 w-4"/>{(listQuery.error as Error).message}</p>
        : <table className="w-full min-w-[640px] text-sm"><thead className="bg-muted/40 text-left text-xs uppercase text-muted-foreground"><tr><th className="px-4 py-2">Biển số</th><th className="px-4 py-2">Lý do</th><th className="px-4 py-2">Phạm vi</th><th className="px-4 py-2">Thêm lúc</th><th className="px-4 py-2 text-right">Thao tác</th></tr></thead>
          <tbody>{rows.length ? rows.map((entry) => <tr key={entry.id} className="border-t" data-testid={`blacklist-${entry.id}`}>
            <td className="px-4 py-3 font-mono font-semibold">{entry.plateNumber}</td>
            <td className="px-4 py-3">{entry.reason}</td>
            <td className="px-4 py-3">{entry.lotId === lotId ? "Bãi hiện tại" : "Toàn mạng lưới"}</td>
            <td className="px-4 py-3">{new Date(entry.createdAt).toLocaleString("vi-VN")}</td>
            <td className="px-4 py-3 text-right">{entry.lotId === lotId
              ? <button type="button" disabled={remove.isPending} onClick={() => { if (window.confirm(`Gỡ cảnh báo cho ${entry.plateNumber}?`)) remove.mutate(entry.id); }} className="inline-flex min-h-9 items-center gap-1 rounded-md border px-2 text-xs text-destructive disabled:opacity-50"><Trash2 className="h-3.5 w-3.5"/>Gỡ</button>
              : <span className="text-xs text-muted-foreground">Chỉ Super Admin</span>}</td>
          </tr>) : <tr><td colSpan={5} className="px-4 py-6 text-center text-muted-foreground">Không có xe nào trong danh sách cảnh báo.</td></tr>}</tbody></table>}
    </section>
  </main>;
}
