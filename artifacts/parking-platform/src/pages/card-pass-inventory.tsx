import { useEffect, useMemo, useState } from "react";
import { Boxes, CreditCard, History, Link2, PackagePlus, RefreshCw, Search, Unlink, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { askText } from "@/components/prompt-dialog";
import { useAuthStore } from "@/store/auth-store";

const API = import.meta.env.BASE_URL.replace(/\/$/, "");

type Lot = { id: number; name: string; city: string | null };
type CardRow = {
  id: number; cardNumber: string; rfid: string | null; cardType: string; status: string;
  lotId: number | null; lotName: string | null; ticketId: number | null; batchCode: string | null; notes: string | null;
  updatedAt: string; assignedAt: string | null;
  pass: null | { id: number; ticketNumber: string; plateNumber: string; ownerName: string | null; expiresAt: string | null; membershipStatus: string | null };
};
type CardList = {
  items: CardRow[]; total: number; page: number; pageCount: number;
  summary: Record<string, number>; lots: Lot[]; canManage: boolean; canAllocate: boolean;
};
type AssignablePass = { id: number; ticketNumber: string; plateNumber: string; ownerName: string | null; cardNumber: string | null; expiresAt: string | null; membershipStatus: string | null };
type HistoryRow = { id: number; action: string; createdAt: string; actorName: string; details: Record<string, unknown> };

export const CARD_STATUS: Record<string, { label: string; tone: string }> = {
  in_stock: { label: "Trong kho", tone: "bg-slate-100 text-slate-700" },
  allocated: { label: "Đã phân bổ về bãi", tone: "bg-sky-100 text-sky-800" },
  assigned: { label: "Đang gán cho vé", tone: "bg-emerald-100 text-emerald-800" },
  locked: { label: "Tạm khóa", tone: "bg-amber-100 text-amber-800" },
  lost: { label: "Báo mất", tone: "bg-red-100 text-red-800" },
  damaged: { label: "Hỏng", tone: "bg-orange-100 text-orange-800" },
  retired: { label: "Đã thu hồi", tone: "bg-zinc-200 text-zinc-700" },
};
const ACTION_LABEL: Record<string, string> = {
  registered: "Đăng ký vào kho", allocated: "Phân bổ về bãi", returned_to_stock: "Trả về kho tổng",
  assigned: "Gán cho vé tháng", unassigned: "Gỡ khỏi vé tháng", status_lock: "Tạm khóa", status_unlock: "Mở khóa",
  status_lost: "Báo mất", status_damaged: "Báo hỏng", status_retire: "Thu hồi",
};
const CARD_TYPES = ["RFID", "NFC", "QR", "MAGNETIC", "PAPER"];
const dateVi = (value: string | null | undefined) => value ? value.slice(0, 10).split("-").reverse().join("/") : "—";

async function call<T>(token: string | null, path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API}/api${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token ?? ""}`, ...(init.headers ?? {}) },
    cache: "no-store",
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? "Thao tác không thành công.");
  return body as T;
}

export default function CardPassInventoryPage() {
  const token = useAuthStore((state) => state.token);
  const role = useAuthStore((state) => state.user?.role);
  const [data, setData] = useState<CardList | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busyId, setBusyId] = useState<number | null>(null);
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [lotFilter, setLotFilter] = useState("all");
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [assignFor, setAssignFor] = useState<CardRow | null>(null);
  const [historyFor, setHistoryFor] = useState<CardRow | null>(null);
  const [allocateFor, setAllocateFor] = useState<CardRow | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => { setPage(1); setQuery(q.trim()); }, 300);
    return () => window.clearTimeout(timer);
  }, [q]);

  useEffect(() => {
    let active = true;
    setLoading(true); setError("");
    const params = new URLSearchParams({ q: query, status, page: String(page) });
    if (lotFilter !== "all") params.set("lotId", lotFilter);
    call<CardList>(token, `/tickets/card-pass/cards?${params}`)
      .then((body) => { if (active) setData(body); })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "Không tải được kho thẻ."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token, query, status, lotFilter, page, reload]);

  const refresh = (message = "") => { setNotice(message); setReload((value) => value + 1); };
  const run = async (card: CardRow, action: () => Promise<unknown>, message: string) => {
    setBusyId(card.id); setError(""); setNotice("");
    try { await action(); refresh(message); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Thao tác không thành công."); }
    finally { setBusyId(null); }
  };
  const changeStatus = async (card: CardRow, action: "lock" | "unlock" | "lost" | "damaged" | "retire") => {
    const labels = { lock: "tạm khóa", unlock: "mở khóa", lost: "báo mất", damaged: "báo hỏng", retire: "thu hồi" } as const;
    let reason = "";
    if (action !== "unlock") {
      const answer = await askText(`Lý do ${labels[action]} thẻ ${card.cardNumber} (ít nhất 3 ký tự):`, "", { minLength: 3 });
      if (!answer) return;
      reason = answer;
    }
    await run(card, () => call(token, `/tickets/card-pass/cards/${card.id}/status`, { method: "POST", body: JSON.stringify({ action, reason }) }),
      `Đã ${labels[action]} thẻ ${card.cardNumber}.`);
  };

  const summary = data?.summary ?? {};
  const isSuperAdmin = role === "super_admin";
  const lots = data?.lots ?? [];

  return <div className="space-y-6">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[.15em] text-emerald-700">CARD & PASS · KHO THẺ</p>
        <h1 className="mt-1 flex items-center gap-2 text-2xl font-black"><Boxes className="h-6 w-6 text-primary" />{role === "lot_admin" ? "Kho thẻ của bãi" : "Kho thẻ & phân bổ"}</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
          Quy trình: đăng ký thẻ vào kho → {isSuperAdmin ? "phân bổ về bãi → " : ""}gán thẻ cho vé tháng của xe/khách → khi mất, hỏng thì khóa hoặc báo mất và gán thẻ thay thế. Thẻ bị khóa, mất, hỏng sẽ bị từ chối ở cổng.
        </p>
      </div>
      <button type="button" onClick={() => refresh()} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-semibold disabled:opacity-50">
        <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />Làm mới
      </button>
    </header>

    <section className="grid gap-3 sm:grid-cols-3 xl:grid-cols-6" data-testid="card-stock-summary">
      {[
        ["Tổng số thẻ", summary.total ?? 0, "all"],
        ["Trong kho tổng", summary.in_stock ?? 0, "in_stock"],
        ["Đã phân bổ, chưa gán", summary.allocated ?? 0, "allocated"],
        ["Đang gán cho vé", summary.assigned ?? 0, "assigned"],
        ["Khóa / mất / hỏng", (summary.locked ?? 0) + (summary.lost ?? 0) + (summary.damaged ?? 0), "blocked"],
        ["Đã thu hồi", summary.retired ?? 0, "retired"],
      ].map(([label, value, key]) => <button type="button" key={String(label)} onClick={() => { setStatus(String(key)); setPage(1); }}
        className={`rounded-xl border bg-card p-4 text-left transition hover:border-primary ${status === key ? "border-primary ring-1 ring-primary" : ""}`}>
        <p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-2xl font-bold">{loading && !data ? "…" : value}</p>
      </button>)}
    </section>

    {data?.canManage && <RegisterCards token={token} lots={lots} isSuperAdmin={isSuperAdmin} onDone={(message) => refresh(message)} />}

    {notice && <div role="status" className="rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">{notice}</div>}
    {error && <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">{error}</div>}

    <section className="rounded-2xl border bg-card p-5">
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-56 flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input aria-label="Tìm thẻ" value={q} onChange={(event) => setQ(event.target.value)} placeholder="Số thẻ, RFID, mã lô, biển số hoặc mã vé…" className="w-full rounded-lg border bg-background py-2 pl-9 pr-3 text-sm" />
        </label>
        <select aria-label="Lọc trạng thái thẻ" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }} className="rounded-lg border bg-background px-3 py-2 text-sm">
          <option value="all">Mọi trạng thái</option>
          <option value="blocked">Khóa / mất / hỏng</option>
          {Object.entries(CARD_STATUS).map(([key, item]) => <option key={key} value={key}>{item.label}</option>)}
        </select>
        {lots.length > 1 || isSuperAdmin ? <select aria-label="Lọc theo bãi" value={lotFilter} onChange={(event) => { setLotFilter(event.target.value); setPage(1); }} className="rounded-lg border bg-background px-3 py-2 text-sm">
          <option value="all">Mọi bãi</option>
          {isSuperAdmin && <option value="none">Chưa phân bổ (kho tổng)</option>}
          {lots.map((lot) => <option key={lot.id} value={lot.id}>{lot.name}</option>)}
        </select> : null}
      </div>

      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[980px] text-left text-sm">
          <thead><tr className="border-b text-xs text-muted-foreground">
            <th className="py-2 pr-3">Số thẻ / RFID</th><th className="pr-3">Loại</th><th className="pr-3">Trạng thái</th>
            <th className="pr-3">Bãi</th><th className="pr-3">Đang gán cho</th><th className="pr-3">Lô</th><th className="text-right">Thao tác</th>
          </tr></thead>
          <tbody>
            {(data?.items ?? []).map((card) => {
              const badge = CARD_STATUS[card.status] ?? { label: card.status, tone: "bg-muted" };
              const busy = busyId === card.id;
              const blocked = ["locked", "lost", "damaged"].includes(card.status);
              return <tr key={card.id} className="border-b align-top last:border-0" data-testid={`card-row-${card.cardNumber}`}>
                <td className="py-3 pr-3"><p className="font-mono font-semibold">{card.cardNumber}</p>{card.rfid && <p className="font-mono text-xs text-muted-foreground">RFID {card.rfid}</p>}</td>
                <td className="pr-3">{card.cardType}</td>
                <td className="pr-3"><span className={`whitespace-nowrap rounded-full px-2 py-1 text-xs font-semibold ${badge.tone}`}>{badge.label}</span></td>
                <td className="whitespace-nowrap pr-3">{card.lotName ?? <span className="text-muted-foreground">Kho tổng</span>}</td>
                <td className="pr-3">{card.pass ? <>
                  <p className="font-semibold">{card.pass.plateNumber}</p>
                  <p className="text-xs text-muted-foreground">{card.pass.ticketNumber}{card.pass.ownerName ? ` · ${card.pass.ownerName}` : ""} · HSD {dateVi(card.pass.expiresAt)}</p>
                </> : <span className="text-muted-foreground">—</span>}</td>
                <td className="whitespace-nowrap pr-3 text-xs text-muted-foreground">{card.batchCode ?? "—"}</td>
                <td className="py-2 text-right">
                  <div className="flex flex-nowrap items-center justify-end gap-1.5 whitespace-nowrap text-xs">
                    {data?.canManage && card.status !== "retired" && <>
                      {data.canAllocate && !card.ticketId && !blocked && <button type="button" disabled={busy} onClick={() => setAllocateFor(card)} className="rounded-md border px-2 py-1 font-semibold disabled:opacity-50">Phân bổ</button>}
                      {(card.status === "allocated" || (card.status === "in_stock" && isSuperAdmin)) && <button type="button" disabled={busy} onClick={() => setAssignFor(card)} className="inline-flex items-center gap-1 rounded-md bg-primary px-2 py-1 font-semibold text-primary-foreground disabled:opacity-50"><Link2 className="h-3 w-3" />Gán cho vé</button>}
                      {card.ticketId && <button type="button" disabled={busy} onClick={() => void run(card, () => call(token, `/tickets/card-pass/cards/${card.id}/unassign`, { method: "POST", body: "{}" }), `Đã gỡ thẻ ${card.cardNumber} khỏi vé.`)} className="inline-flex items-center gap-1 rounded-md border px-2 py-1 font-semibold disabled:opacity-50"><Unlink className="h-3 w-3" />Gỡ khỏi vé</button>}
                      <select aria-label={`Đổi trạng thái thẻ ${card.cardNumber}`} disabled={busy} value="" onChange={(event) => { const value = event.target.value as "lock" | "unlock" | "lost" | "damaged" | "retire"; if (value) void changeStatus(card, value); }}
                        className="rounded-md border bg-background px-2 py-1 font-semibold">
                        <option value="">Đổi trạng thái…</option>
                        {!blocked && <option value="lock">Tạm khóa</option>}
                        {blocked && <option value="unlock">Mở khóa</option>}
                        {card.status !== "lost" && <option value="lost">Báo mất</option>}
                        {card.status !== "damaged" && <option value="damaged">Báo hỏng</option>}
                        <option value="retire">Thu hồi (ngừng dùng)</option>
                      </select>
                    </>}
                    <button type="button" onClick={() => setHistoryFor(card)} className="inline-flex items-center gap-1 rounded-md border px-2 py-1 font-semibold"><History className="h-3 w-3" />Lịch sử</button>
                  </div>
                </td>
              </tr>;
            })}
            {!loading && data && data.items.length === 0 && <tr><td colSpan={7} className="py-10 text-center text-sm text-muted-foreground">
              {data.summary.total ? "Không có thẻ khớp bộ lọc." : data.canManage ? "Kho chưa có thẻ. Dùng mục Đăng ký thẻ ở trên để thêm thẻ đầu tiên." : "Chưa có thẻ nào được phân bổ cho các bãi của bạn."}
            </td></tr>}
            {loading && !data && <tr><td colSpan={7} className="py-10 text-center text-sm text-muted-foreground">Đang tải kho thẻ…</td></tr>}
          </tbody>
        </table>
      </div>
      {data && data.pageCount > 1 && <div className="mt-4 flex items-center justify-between text-sm">
        <span className="text-muted-foreground">Trang {data.page} / {data.pageCount} · {data.total} thẻ</span>
        <div className="flex gap-2">
          <button type="button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)} className="rounded-lg border px-3 py-1.5 disabled:opacity-40">Trước</button>
          <button type="button" disabled={page >= data.pageCount} onClick={() => setPage((value) => value + 1)} className="rounded-lg border px-3 py-1.5 disabled:opacity-40">Sau</button>
        </div>
      </div>}
    </section>

    {assignFor && <AssignDialog token={token} card={assignFor} lots={lots} onClose={() => setAssignFor(null)} onDone={(message) => { setAssignFor(null); refresh(message); }} />}
    {allocateFor && <AllocateDialog token={token} card={allocateFor} lots={lots} onClose={() => setAllocateFor(null)} onDone={(message) => { setAllocateFor(null); refresh(message); }} />}
    {historyFor && <HistoryDialog token={token} card={historyFor} onClose={() => setHistoryFor(null)} />}
  </div>;
}

function RegisterCards({ token, lots, isSuperAdmin, onDone }: { token: string | null; lots: Lot[]; isSuperAdmin: boolean; onDone: (message: string) => void }) {
  const [mode, setMode] = useState<"single" | "batch" | null>(null);
  const [single, setSingle] = useState({ cardNumber: "", rfid: "", cardType: "RFID", lotId: "", notes: "" });
  const [batch, setBatch] = useState({ prefix: "", startNumber: "1", count: "50", padLength: "6", cardType: "RFID", lotId: "", batchCode: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const preview = useMemo(() => {
    const start = Number(batch.startNumber); const count = Number(batch.count); const pad = Number(batch.padLength);
    if (!Number.isFinite(start) || !Number.isFinite(count) || count < 1) return "";
    const make = (value: number) => `${batch.prefix.toUpperCase()}${String(value).padStart(pad || 1, "0")}`;
    return count === 1 ? make(start) : `${make(start)} → ${make(start + count - 1)}`;
  }, [batch]);
  const lotSelect = (value: string, onChange: (value: string) => void) => isSuperAdmin
    ? <select aria-label="Bãi nhận thẻ" value={value} onChange={(event) => onChange(event.target.value)} className="rounded-lg border bg-background px-3 py-2 text-sm">
      <option value="">Kho tổng (chưa phân bổ)</option>
      {lots.map((lot) => <option key={lot.id} value={lot.id}>{lot.name}</option>)}
    </select>
    : <p className="self-center text-xs text-muted-foreground">Thẻ được đưa thẳng vào kho của bãi bạn.</p>;
  const submitSingle = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setError("");
    try {
      const card = await call<{ cardNumber: string }>(token, "/tickets/card-pass/cards", { method: "POST", body: JSON.stringify({
        cardNumber: single.cardNumber.trim(), rfid: single.rfid.trim() || null, cardType: single.cardType,
        lotId: single.lotId ? Number(single.lotId) : null, notes: single.notes.trim() || null,
      }) });
      setSingle({ cardNumber: "", rfid: "", cardType: single.cardType, lotId: single.lotId, notes: "" });
      onDone(`Đã đăng ký thẻ ${card.cardNumber} vào kho.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Không đăng ký được thẻ."); }
    finally { setBusy(false); }
  };
  const submitBatch = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setError("");
    try {
      const result = await call<{ batchCode: string; created: number; skipped: number }>(token, "/tickets/card-pass/cards/batch", { method: "POST", body: JSON.stringify({
        prefix: batch.prefix.trim(), startNumber: Number(batch.startNumber), count: Number(batch.count), padLength: Number(batch.padLength),
        cardType: batch.cardType, lotId: batch.lotId ? Number(batch.lotId) : null, batchCode: batch.batchCode.trim() || null,
      }) });
      onDone(`Đã nhập lô ${result.batchCode}: ${result.created} thẻ mới${result.skipped ? `, bỏ qua ${result.skipped} số đã có trong kho` : ""}.`);
      setMode(null);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Không nhập được lô thẻ."); }
    finally { setBusy(false); }
  };
  return <section className="rounded-2xl border bg-card p-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="flex items-center gap-2 font-bold"><PackagePlus className="h-4 w-4 text-primary" />Đăng ký thẻ vào kho</h2>
        <p className="mt-1 text-xs text-muted-foreground">Đăng ký từng thẻ (quẹt thẻ vào đầu đọc để điền RFID) hoặc nhập cả lô thẻ in sẵn số liên tiếp.</p></div>
      <div className="flex gap-2">
        <button type="button" onClick={() => setMode(mode === "single" ? null : "single")} className={`rounded-lg px-3 py-2 text-sm font-semibold ${mode === "single" ? "bg-primary text-primary-foreground" : "border"}`}>Đăng ký 1 thẻ</button>
        <button type="button" onClick={() => setMode(mode === "batch" ? null : "batch")} className={`rounded-lg px-3 py-2 text-sm font-semibold ${mode === "batch" ? "bg-primary text-primary-foreground" : "border"}`}>Nhập lô thẻ</button>
      </div>
    </div>
    {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
    {mode === "single" && <form onSubmit={submitSingle} className="mt-4 grid gap-3 md:grid-cols-3">
      <input required aria-label="Số thẻ" placeholder="Số in trên thẻ, ví dụ PK000123" value={single.cardNumber} onChange={(event) => setSingle({ ...single, cardNumber: event.target.value.toUpperCase() })} className="rounded-lg border bg-background px-3 py-2 font-mono text-sm" />
      <input aria-label="Mã RFID" placeholder="Mã RFID/UID (quẹt thẻ để điền)" value={single.rfid} onChange={(event) => setSingle({ ...single, rfid: event.target.value.toUpperCase() })} className="rounded-lg border bg-background px-3 py-2 font-mono text-sm" />
      <select aria-label="Loại thẻ" value={single.cardType} onChange={(event) => setSingle({ ...single, cardType: event.target.value })} className="rounded-lg border bg-background px-3 py-2 text-sm">{CARD_TYPES.map((type) => <option key={type}>{type}</option>)}</select>
      {lotSelect(single.lotId, (value) => setSingle({ ...single, lotId: value }))}
      <input aria-label="Ghi chú" placeholder="Ghi chú (không bắt buộc)" value={single.notes} onChange={(event) => setSingle({ ...single, notes: event.target.value })} className="rounded-lg border bg-background px-3 py-2 text-sm" />
      <button disabled={busy} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">{busy ? "Đang lưu…" : "Đăng ký thẻ"}</button>
    </form>}
    {mode === "batch" && <form onSubmit={submitBatch} className="mt-4 grid gap-3 md:grid-cols-4">
      <input aria-label="Tiền tố số thẻ" placeholder="Tiền tố, ví dụ PK" value={batch.prefix} onChange={(event) => setBatch({ ...batch, prefix: event.target.value.toUpperCase() })} className="rounded-lg border bg-background px-3 py-2 font-mono text-sm" />
      <input required type="number" min="0" aria-label="Số bắt đầu" placeholder="Số bắt đầu" value={batch.startNumber} onChange={(event) => setBatch({ ...batch, startNumber: event.target.value })} className="rounded-lg border bg-background px-3 py-2 text-sm" />
      <input required type="number" min="1" max="500" aria-label="Số lượng thẻ" placeholder="Số lượng (tối đa 500)" value={batch.count} onChange={(event) => setBatch({ ...batch, count: event.target.value })} className="rounded-lg border bg-background px-3 py-2 text-sm" />
      <input required type="number" min="1" max="12" aria-label="Số chữ số" placeholder="Số chữ số" value={batch.padLength} onChange={(event) => setBatch({ ...batch, padLength: event.target.value })} className="rounded-lg border bg-background px-3 py-2 text-sm" />
      <select aria-label="Loại thẻ của lô" value={batch.cardType} onChange={(event) => setBatch({ ...batch, cardType: event.target.value })} className="rounded-lg border bg-background px-3 py-2 text-sm">{CARD_TYPES.map((type) => <option key={type}>{type}</option>)}</select>
      {lotSelect(batch.lotId, (value) => setBatch({ ...batch, lotId: value }))}
      <input aria-label="Mã lô" placeholder="Mã lô (để trống sẽ tự tạo)" value={batch.batchCode} onChange={(event) => setBatch({ ...batch, batchCode: event.target.value })} className="rounded-lg border bg-background px-3 py-2 text-sm" />
      <button disabled={busy} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">{busy ? "Đang nhập…" : "Nhập lô thẻ"}</button>
      {preview && <p className="text-xs text-muted-foreground md:col-span-4">Sẽ tạo các số thẻ: <span className="font-mono font-semibold text-foreground">{preview}</span>. Số đã có trong kho sẽ được bỏ qua.</p>}
    </form>}
  </section>;
}

function AssignDialog({ token, card, lots, onClose, onDone }: { token: string | null; card: CardRow; lots: Lot[]; onClose: () => void; onDone: (message: string) => void }) {
  const role = useAuthStore((state) => state.user?.role);
  const [lotId, setLotId] = useState(card.lotId ? String(card.lotId) : lots[0] ? String(lots[0].id) : "");
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<AssignablePass[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!lotId && role === "super_admin") { setRows([]); return; }
    let active = true;
    const timer = window.setTimeout(() => {
      setLoading(true); setError("");
      call<AssignablePass[]>(token, `/tickets/card-pass/cards/assignable-passes?${new URLSearchParams(role === "super_admin" ? { lotId, q } : { q })}`)
        .then((body) => { if (active) setRows(body); })
        .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "Không tải được vé tháng."); })
        .finally(() => { if (active) setLoading(false); });
    }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [token, lotId, q, role]);
  const assign = async (pass: AssignablePass) => {
    setBusy(true); setError("");
    try {
      await call(token, `/tickets/card-pass/cards/${card.id}/assign`, { method: "POST", body: JSON.stringify({ ticketId: pass.id }) });
      onDone(`Đã gán thẻ ${card.cardNumber} cho xe ${pass.plateNumber} (${pass.ticketNumber}).`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Không gán được thẻ."); }
    finally { setBusy(false); }
  };
  return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
    <DialogContent className="max-w-2xl">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2"><CreditCard className="h-5 w-5 text-primary" />Gán thẻ {card.cardNumber} cho vé tháng</DialogTitle>
        <DialogDescription>Chọn vé tháng của xe/khách. Số thẻ và RFID trên vé sẽ được thay bằng thẻ này; thẻ cũ (nếu có) được trả về kho của bãi.</DialogDescription>
      </DialogHeader>
      <div className="flex flex-wrap gap-2">
        {!card.lotId && role === "super_admin" && <select aria-label="Bãi của vé" value={lotId} onChange={(event) => setLotId(event.target.value)} className="rounded-lg border bg-background px-3 py-2 text-sm">
          <option value="">Chọn bãi</option>{lots.map((lot) => <option key={lot.id} value={lot.id}>{lot.name}</option>)}
        </select>}
        <input aria-label="Tìm vé tháng" autoFocus value={q} onChange={(event) => setQ(event.target.value)} placeholder="Biển số, mã vé hoặc tên chủ xe…" className="min-w-56 flex-1 rounded-lg border bg-background px-3 py-2 text-sm" />
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="max-h-80 overflow-y-auto divide-y rounded-lg border">
        {loading && <p className="p-4 text-sm text-muted-foreground">Đang tìm…</p>}
        {!loading && rows.map((pass) => <div key={pass.id} className="flex items-center justify-between gap-3 p-3 text-sm">
          <div><p className="font-semibold">{pass.plateNumber} · {pass.ticketNumber}</p>
            <p className="text-xs text-muted-foreground">{pass.ownerName ?? "—"} · HSD {dateVi(pass.expiresAt)} · {pass.membershipStatus === "suspended" ? "Đang tạm khóa" : "Đang hoạt động"} · {pass.cardNumber ? `Thẻ hiện tại ${pass.cardNumber}` : "Chưa có thẻ"}</p></div>
          <button type="button" disabled={busy} onClick={() => void assign(pass)} className="rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-50">Gán thẻ</button>
        </div>)}
        {!loading && !rows.length && <p className="p-4 text-sm text-muted-foreground">{lotId ? "Không có vé tháng phù hợp. Cấp vé tháng trước rồi quay lại gán thẻ." : "Chọn bãi để tìm vé tháng."}</p>}
      </div>
    </DialogContent>
  </Dialog>;
}

function AllocateDialog({ token, card, lots, onClose, onDone }: { token: string | null; card: CardRow; lots: Lot[]; onClose: () => void; onDone: (message: string) => void }) {
  const [lotId, setLotId] = useState(card.lotId ? String(card.lotId) : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async () => {
    setBusy(true); setError("");
    try {
      await call(token, `/tickets/card-pass/cards/${card.id}/allocate`, { method: "POST", body: JSON.stringify({ lotId: lotId ? Number(lotId) : null }) });
      onDone(lotId ? `Đã phân bổ thẻ ${card.cardNumber} về ${lots.find((lot) => String(lot.id) === lotId)?.name ?? "bãi"}.` : `Đã trả thẻ ${card.cardNumber} về kho tổng.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Không phân bổ được thẻ."); }
    finally { setBusy(false); }
  };
  return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
    <DialogContent>
      <DialogHeader><DialogTitle>Phân bổ thẻ {card.cardNumber}</DialogTitle><DialogDescription>Chọn bãi nhận thẻ. Quản trị bãi đó sẽ thấy thẻ trong kho của bãi và gán cho vé tháng.</DialogDescription></DialogHeader>
      <select aria-label="Bãi nhận thẻ" value={lotId} onChange={(event) => setLotId(event.target.value)} className="rounded-lg border bg-background px-3 py-2 text-sm">
        <option value="">Kho tổng (chưa phân bổ)</option>{lots.map((lot) => <option key={lot.id} value={lot.id}>{lot.name}{lot.city ? ` · ${lot.city}` : ""}</option>)}
      </select>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex justify-end gap-2"><button type="button" onClick={onClose} className="rounded-lg border px-3 py-2 text-sm">Đóng</button><button type="button" disabled={busy} onClick={() => void save()} className="rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">{busy ? "Đang lưu…" : "Lưu phân bổ"}</button></div>
    </DialogContent>
  </Dialog>;
}

function HistoryDialog({ token, card, onClose }: { token: string | null; card: CardRow; onClose: () => void }) {
  const [rows, setRows] = useState<HistoryRow[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    call<HistoryRow[]>(token, `/tickets/card-pass/cards/${card.id}/history`).then(setRows)
      .catch((cause) => setError(cause instanceof Error ? cause.message : "Không tải được lịch sử."));
  }, [token, card.id]);
  return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
    <DialogContent className="max-w-xl">
      <DialogHeader><DialogTitle className="flex items-center gap-2"><History className="h-5 w-5" />Lịch sử thẻ {card.cardNumber}</DialogTitle><DialogDescription>Mọi thao tác trên thẻ được ghi lại kèm người thực hiện.</DialogDescription></DialogHeader>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {!rows && !error && <p className="text-sm text-muted-foreground">Đang tải…</p>}
      <ol className="max-h-96 space-y-2 overflow-y-auto">
        {rows?.map((row) => <li key={row.id} className="rounded-lg border p-3 text-sm">
          <div className="flex justify-between gap-3"><span className="font-semibold">{ACTION_LABEL[row.action] ?? row.action}</span><span className="text-xs text-muted-foreground">{new Date(row.createdAt).toLocaleString("vi-VN")}</span></div>
          <p className="mt-1 text-xs text-muted-foreground">{row.actorName}
            {typeof row.details.plateNumber === "string" ? ` · xe ${row.details.plateNumber}` : ""}
            {typeof row.details.ticketNumber === "string" ? ` · vé ${row.details.ticketNumber}` : ""}
            {typeof row.details.reason === "string" ? ` · lý do: ${row.details.reason}` : ""}</p>
        </li>)}
        {rows && !rows.length && <li className="text-sm text-muted-foreground">Chưa có thao tác nào.</li>}
      </ol>
      <div className="flex justify-end"><button type="button" onClick={onClose} className="inline-flex items-center gap-1 rounded-lg border px-3 py-2 text-sm"><X className="h-4 w-4" />Đóng</button></div>
    </DialogContent>
  </Dialog>;
}
