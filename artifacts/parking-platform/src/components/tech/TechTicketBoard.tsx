import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Plus, RefreshCw, Search, Send, X } from "lucide-react";

/**
 * Persisted technical work board (maintenance tickets, upgrade proposals) built on
 * the Support Ticket API. Technical admins create and follow requests; Super Admin
 * / Support assigns and closes them in the Support Incidents screen.
 */
export type SupportTicket = {
  id: number; ticketNumber: string; subject: string; description: string; category: string;
  priority: "low" | "normal" | "high" | "urgent"; status: string; requesterName: string | null;
  assignedToName: string | null; sourceLabel: string | null; slaDueAt: string | null; createdAt: string; updatedAt: string;
};
type DeviceOption = { id: number; deviceId: string; name: string; lotName?: string; status: string };

const PRIORITY: Record<SupportTicket["priority"], { label: string; tone: string }> = {
  urgent: { label: "Khẩn cấp", tone: "border-red-500/30 bg-red-500/10 text-red-500" },
  high: { label: "Cao", tone: "border-orange-500/30 bg-orange-500/10 text-orange-500" },
  normal: { label: "Bình thường", tone: "border-blue-500/30 bg-blue-500/10 text-blue-500" },
  low: { label: "Thấp", tone: "border-border bg-muted/40 text-muted-foreground" },
};
const STATUS_LABEL: Record<string, string> = { open: "Mới mở", in_progress: "Đang xử lý", waiting_customer: "Chờ phản hồi", resolved: "Đã xử lý", closed: "Đã đóng" };

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, cache: "no-store", headers: { ...(init?.body ? { "Content-Type": "application/json" } : {}), ...init?.headers } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : `Yêu cầu thất bại (${response.status}).`);
  return body as T;
}

export function TechTicketBoard({ category, eyebrow, title, subtitle, newLabel, extraFields, withDevice }: {
  category: string; eyebrow: string; title: string; subtitle: string; newLabel: string;
  extraFields?: { key: string; label: string; placeholder?: string }[];
  withDevice?: boolean;
}) {
  const client = useQueryClient();
  const ticketsQuery = useQuery({ queryKey: ["support-tickets", category], queryFn: () => api<SupportTicket[]>("/api/support-tickets") });
  const devicesQuery = useQuery({ queryKey: ["tech-ticket-devices"], queryFn: () => api<DeviceOption[]>("/api/devices"), enabled: withDevice === true });
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("active");
  const [selected, setSelected] = useState<number | null>(null);
  const [form, setForm] = useState<Record<string, string>>({ subject: "", description: "", priority: "high", deviceId: "" });
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const tickets = useMemo(() => (ticketsQuery.data ?? [])
    .filter((ticket) => ticket.category === category)
    .filter((ticket) => statusFilter === "all" || (statusFilter === "active" ? !["resolved", "closed"].includes(ticket.status) : ticket.status === statusFilter))
    .filter((ticket) => !search.trim() || `${ticket.ticketNumber} ${ticket.subject} ${ticket.description}`.toLowerCase().includes(search.trim().toLowerCase())),
  [ticketsQuery.data, category, statusFilter, search]);
  const current = tickets.find((ticket) => ticket.id === selected) ?? null;
  const allOfCategory = (ticketsQuery.data ?? []).filter((ticket) => ticket.category === category);

  const create = useMutation({
    mutationFn: () => {
      const device = (devicesQuery.data ?? []).find((item) => String(item.id) === form.deviceId);
      const extra = (extraFields ?? []).map((field) => form[field.key]?.trim() ? `${field.label}: ${form[field.key].trim()}` : "").filter(Boolean);
      const description = [form.description.trim(), device ? `Thiết bị: ${device.name} (${device.deviceId}) · ${device.lotName ?? ""} · trạng thái ${device.status}` : "", ...extra].filter(Boolean).join("\n");
      return api<SupportTicket>("/api/support-tickets", { method: "POST", body: JSON.stringify({
        subject: (device ? `[${device.deviceId}] ` : "") + form.subject.trim(), description, category, priority: form.priority,
      }) });
    },
    onSuccess: async (ticket) => {
      setNotice({ tone: "ok", text: `Đã tạo ${ticket.ticketNumber}. Super Admin / Support sẽ phân công và cập nhật trạng thái.` });
      setOpen(false); setForm({ subject: "", description: "", priority: "high", deviceId: "" }); setSelected(ticket.id);
      await client.invalidateQueries({ queryKey: ["support-tickets"] });
    },
    onError: (error: Error) => setNotice({ tone: "error", text: error.message }),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (form.subject.trim().length < 5 || form.description.trim().length < 5) { setNotice({ tone: "error", text: "Nhập tiêu đề và mô tả (tối thiểu 5 ký tự)." }); return; }
    setNotice(null); create.mutate();
  };
  const field = (key: string, label: string, node: ReactNode) => <label key={key} className="text-xs text-muted-foreground">{label}{node}</label>;
  const input = "mt-1 block min-h-10 w-full rounded-md border bg-background px-2 text-sm";

  return <main className="mx-auto w-full max-w-7xl space-y-5" data-testid={`tech-board-${category}`}>
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div><p className="text-xs font-semibold uppercase tracking-wider text-primary">{eyebrow}</p><h1 className="mt-1 text-2xl font-bold">{title}</h1><p className="mt-1 max-w-3xl text-sm text-muted-foreground">{subtitle}</p></div>
      <div className="flex gap-2">
        <button type="button" onClick={() => void ticketsQuery.refetch()} className="inline-flex min-h-10 items-center gap-2 rounded-lg border px-3 text-sm font-semibold"><RefreshCw className={`h-4 w-4 ${ticketsQuery.isFetching ? "animate-spin" : ""}`}/>Làm mới</button>
        <button type="button" onClick={() => { setOpen(true); setNotice(null); }} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-primary px-3 text-sm font-semibold text-primary-foreground" data-testid="button-new-tech-ticket"><Plus className="h-4 w-4"/>{newLabel}</button>
      </div>
    </header>

    <section className="grid gap-3 sm:grid-cols-4">
      {[["Tổng", allOfCategory.length], ["Đang mở", allOfCategory.filter((t) => t.status === "open").length], ["Đang xử lý", allOfCategory.filter((t) => t.status === "in_progress" || t.status === "waiting_customer").length], ["Đã xử lý / đóng", allOfCategory.filter((t) => t.status === "resolved" || t.status === "closed").length]].map(([label, value]) =>
        <div key={String(label)} className="rounded-xl border bg-card p-4"><p className="text-sm text-muted-foreground">{label}</p><p className="mt-1 text-2xl font-bold tabular-nums">{value}</p></div>)}
    </section>

    {notice && <p role={notice.tone === "error" ? "alert" : "status"} className={`rounded-lg border p-3 text-sm ${notice.tone === "error" ? "border-red-300 bg-red-50 text-red-900" : "border-emerald-300 bg-emerald-50 text-emerald-900"}`}>{notice.text}</p>}

    {open && <form onSubmit={submit} className="space-y-3 rounded-xl border bg-card p-4" data-testid="form-tech-ticket">
      <div className="flex items-center justify-between"><h2 className="font-semibold">{newLabel}</h2><button type="button" aria-label="Đóng" onClick={() => setOpen(false)} className="rounded-md p-1 hover:bg-muted"><X className="h-4 w-4"/></button></div>
      <div className="grid gap-3 md:grid-cols-3">
        {field("subject", "Tiêu đề", <input required maxLength={150} value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} className={input}/>)}
        {field("priority", "Mức ưu tiên", <select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })} className={input}>{Object.entries(PRIORITY).map(([key, value]) => <option key={key} value={key}>{value.label}</option>)}</select>)}
        {withDevice && field("deviceId", "Thiết bị liên quan", <select value={form.deviceId} onChange={(e) => setForm({ ...form, deviceId: e.target.value })} className={input}><option value="">— Không chọn —</option>{(devicesQuery.data ?? []).map((device) => <option key={device.id} value={device.id}>{device.name} · {device.deviceId} ({device.status})</option>)}</select>)}
        {(extraFields ?? []).map((extra) => field(extra.key, extra.label, <input value={form[extra.key] ?? ""} placeholder={extra.placeholder} onChange={(e) => setForm({ ...form, [extra.key]: e.target.value })} className={input}/>))}
      </div>
      {field("description", "Mô tả chi tiết", <textarea required rows={4} maxLength={4000} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="mt-1 block w-full rounded-md border bg-background p-2 text-sm"/>)}
      <div className="flex justify-end gap-2"><button type="button" onClick={() => setOpen(false)} className="min-h-10 rounded-lg border px-4 text-sm">Hủy</button><button type="submit" disabled={create.isPending} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50">{create.isPending ? <RefreshCw className="h-4 w-4 animate-spin"/> : <Send className="h-4 w-4"/>}Gửi yêu cầu</button></div>
    </form>}

    <section className="grid gap-4 lg:grid-cols-[1fr_380px]">
      <div className="overflow-hidden rounded-xl border bg-card">
        <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
          <label className="relative flex-1"><Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground"/><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Tìm mã, tiêu đề, thiết bị" className="min-h-9 w-full rounded-md border bg-background pl-8 pr-2 text-sm"/></label>
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="min-h-9 rounded-md border bg-background px-2 text-sm" aria-label="Lọc trạng thái"><option value="active">Đang mở / xử lý</option><option value="all">Tất cả</option>{Object.entries(STATUS_LABEL).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
        </div>
        {ticketsQuery.isLoading ? <p role="status" className="p-5 text-sm">Đang tải…</p>
          : ticketsQuery.isError ? <p role="alert" className="flex items-center gap-2 p-5 text-sm text-destructive"><AlertCircle className="h-4 w-4"/>{(ticketsQuery.error as Error).message}</p>
          : tickets.length === 0 ? <p className="p-6 text-center text-sm text-muted-foreground">Chưa có yêu cầu nào phù hợp.</p>
          : <ul className="divide-y">{tickets.map((ticket) => <li key={ticket.id}><button type="button" onClick={() => setSelected(ticket.id)} className={`w-full px-4 py-3 text-left hover:bg-muted/30 ${selected === ticket.id ? "bg-primary/5" : ""}`}>
            <div className="flex flex-wrap items-center gap-2"><span className="font-mono text-xs text-muted-foreground">{ticket.ticketNumber}</span><span className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${PRIORITY[ticket.priority]?.tone ?? ""}`}>{PRIORITY[ticket.priority]?.label ?? ticket.priority}</span><span className="text-xs">{STATUS_LABEL[ticket.status] ?? ticket.status}</span></div>
            <p className="mt-1 font-medium">{ticket.subject}</p>
            <p className="text-xs text-muted-foreground">Tạo {new Date(ticket.createdAt).toLocaleString("vi-VN")} · {ticket.assignedToName ? `Phụ trách: ${ticket.assignedToName}` : "Chưa phân công"}</p>
          </button></li>)}</ul>}
      </div>
      <aside className="rounded-xl border bg-card p-4">
        {current ? <div className="space-y-3 text-sm">
          <p className="font-mono text-xs text-muted-foreground">{current.ticketNumber}</p>
          <h2 className="text-lg font-semibold">{current.subject}</h2>
          <p className="whitespace-pre-line text-muted-foreground">{current.description}</p>
          <dl className="grid grid-cols-2 gap-2 text-xs">
            <dt className="text-muted-foreground">Trạng thái</dt><dd>{STATUS_LABEL[current.status] ?? current.status}</dd>
            <dt className="text-muted-foreground">Người tạo</dt><dd>{current.requesterName ?? "—"}</dd>
            <dt className="text-muted-foreground">Phụ trách</dt><dd>{current.assignedToName ?? "Chưa phân công"}</dd>
            <dt className="text-muted-foreground">Hạn SLA</dt><dd>{current.slaDueAt ? new Date(current.slaDueAt).toLocaleString("vi-VN") : "—"}</dd>
            <dt className="text-muted-foreground">Cập nhật</dt><dd>{new Date(current.updatedAt).toLocaleString("vi-VN")}</dd>
          </dl>
        </div> : <p className="text-sm text-muted-foreground">Chọn một yêu cầu để xem chi tiết.</p>}
      </aside>
    </section>
  </main>;
}
