import { useEffect, useState } from "react";
import { RefreshCw, Tag } from "lucide-react";
import { useAuthStore } from "@/store/auth-store";

type Promotion = {
  id: number;
  code: string;
  name: string;
  lotId: number | null;
  vehicleType: string;
  discountType: "percent" | "fixed" | "free";
  discountValue: string;
  startsAt: string;
  endsAt: string;
  maxUses: number | null;
  status: string;
  approvedBy: number | null;
  reviewReason: string | null;
};
type Draft = {
  code: string;
  name: string;
  vehicleType: string;
  discountType: Promotion["discountType"];
  discountValue: string;
  startsAt: string;
  endsAt: string;
  maxUses: string;
};
const emptyDraft: Draft = { code: "", name: "", vehicleType: "all", discountType: "percent", discountValue: "10", startsAt: "", endsAt: "", maxUses: "" };
const labels: Record<string, string> = { draft: "Bản nháp", pending_approval: "Chờ Super Admin duyệt", approved: "Đã duyệt", rejected: "Bị từ chối", disabled: "Đã tắt" };

export default function SiteAdminDiscounts() {
  const token = useAuthStore((state) => state.token);
  const [rows, setRows] = useState<Promotion[]>([]);
  const [draft, setDraft] = useState(emptyDraft);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const load = async () => {
    setLoading(true); setError("");
    try {
      const response = await fetch("/api/pricing/site-promotions", { credentials: "include", cache: "no-store", headers: token ? { Authorization: `Bearer ${token}` } : {} });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? "Không tải được ưu đãi trong phạm vi bãi.");
      setRows(body);
    } catch (e) { setError(e instanceof Error ? e.message : "Không tải được ưu đãi."); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, [token]);
  const save = async (event: React.FormEvent) => {
    event.preventDefault(); setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/pricing/site-promotions", {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({
          ...draft, code: draft.code.trim().toUpperCase(), name: draft.name.trim(),
          discountValue: draft.discountType === "free" ? 0 : Number(draft.discountValue),
          startsAt: new Date(draft.startsAt).toISOString(), endsAt: new Date(draft.endsAt).toISOString(),
          maxUses: draft.maxUses ? Number(draft.maxUses) : null,
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? "Không lưu được bản nháp.");
      setDraft(emptyDraft); setNotice("Đã lưu bản nháp vào bãi này. Gửi Super Admin duyệt trước khi sử dụng.");
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Không lưu được ưu đãi."); }
    finally { setSaving(false); }
  };
  const submit = async (id: number) => {
    setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch(`/api/pricing/site-promotions/${id}/submit`, { method: "POST", credentials: "include", headers: token ? { Authorization: `Bearer ${token}` } : {} });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? "Không gửi duyệt được.");
      setNotice("Đã gửi yêu cầu đến Super Admin."); await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Không gửi duyệt được."); }
    finally { setSaving(false); }
  };
  return <main className="mx-auto max-w-6xl space-y-5" data-testid="site-admin-discounts">
    <header className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wider text-primary">Pricing · Site Admin</p><h1 className="mt-1 text-2xl font-bold">Ưu đãi & miễn phí</h1><p className="mt-1 text-sm text-muted-foreground">Bản nháp được khóa trong bãi hiện tại; chỉ ưu đãi đã được Super Admin duyệt mới áp dụng được.</p></div><button type="button" onClick={() => void load()} disabled={loading} className="inline-flex h-10 items-center gap-2 rounded-lg border px-3 text-sm font-semibold disabled:opacity-50" data-testid="button-refresh-site-promotions"><RefreshCw className="h-4 w-4"/>Làm mới</button></header>
    {error && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm">{error}</p>}
    {notice && <p role="status" className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3 text-sm">{notice}</p>}
    <form onSubmit={(e) => void save(e)} className="grid gap-3 rounded-xl border bg-card p-4 md:grid-cols-3" data-testid="form-site-promotion">
      <label className="text-sm">Mã ưu đãi<input required minLength={3} maxLength={32} value={draft.code} onChange={(e) => setDraft({...draft,code:e.target.value})} className="mt-1 h-10 w-full rounded-md border bg-background px-3" /></label>
      <label className="text-sm">Tên / lý do áp dụng<input required minLength={2} maxLength={120} value={draft.name} onChange={(e) => setDraft({...draft,name:e.target.value})} className="mt-1 h-10 w-full rounded-md border bg-background px-3" /></label>
      <label className="text-sm">Loại xe<select value={draft.vehicleType} onChange={(e) => setDraft({...draft,vehicleType:e.target.value})} className="mt-1 h-10 w-full rounded-md border bg-background px-3"><option value="all">Tất cả</option><option value="motorbike">Xe máy</option><option value="car">Ô tô</option><option value="truck">Xe tải</option></select></label>
      <label className="text-sm">Kiểu giảm<select value={draft.discountType} onChange={(e) => setDraft({...draft,discountType:e.target.value as Draft["discountType"]})} className="mt-1 h-10 w-full rounded-md border bg-background px-3"><option value="percent">Phần trăm</option><option value="fixed">Số tiền (₫)</option><option value="free">Miễn phí</option></select></label>
      <label className="text-sm">Mức giảm<input required type="number" min={0} max={draft.discountType==="percent"?100:undefined} disabled={draft.discountType==="free"} value={draft.discountType==="free"?"0":draft.discountValue} onChange={(e) => setDraft({...draft,discountValue:e.target.value})} className="mt-1 h-10 w-full rounded-md border bg-background px-3" /></label>
      <label className="text-sm">Số lượt tối đa<input type="number" min={1} value={draft.maxUses} onChange={(e) => setDraft({...draft,maxUses:e.target.value})} className="mt-1 h-10 w-full rounded-md border bg-background px-3" placeholder="Không giới hạn" /></label>
      <label className="text-sm">Bắt đầu<input required type="datetime-local" value={draft.startsAt} onChange={(e) => setDraft({...draft,startsAt:e.target.value})} className="mt-1 h-10 w-full rounded-md border bg-background px-3" /></label>
      <label className="text-sm">Kết thúc<input required type="datetime-local" value={draft.endsAt} onChange={(e) => setDraft({...draft,endsAt:e.target.value})} className="mt-1 h-10 w-full rounded-md border bg-background px-3" /></label>
      <div className="flex items-end"><button disabled={saving} className="h-10 rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50">Lưu bản nháp</button></div>
    </form>
    <section className="overflow-hidden rounded-xl border bg-card">
      {loading ? <p role="status" className="p-8 text-center text-sm text-muted-foreground">Đang tải ưu đãi…</p> : rows.length === 0 ? <p className="p-8 text-center text-sm text-muted-foreground"><Tag className="mx-auto mb-2 h-5 w-5"/>Chưa có ưu đãi cho bãi này.</p> :
      <ul className="divide-y">{rows.map((row) => <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 p-4" data-testid={`site-promotion-${row.id}`}><div><strong>{row.code} · {row.name}</strong><p className="mt-1 text-xs text-muted-foreground">{row.lotId == null ? "Toàn hệ thống" : "Bãi được phân quyền"} · {row.discountType === "free" ? "Miễn phí" : `${row.discountValue}${row.discountType === "percent" ? "%" : " ₫"}`} · {labels[row.status] ?? row.status}{row.approvedBy ? ` · Duyệt bởi tài khoản #${row.approvedBy}` : ""}</p>{row.status === "rejected" && row.reviewReason && <p className="mt-2 rounded-md border border-amber-500/30 bg-amber-500/5 p-2 text-sm" data-testid={`site-promotion-rejection-reason-${row.id}`}><strong>Lý do từ chối:</strong> {row.reviewReason}</p>}</div>{row.lotId !== null && ["draft","rejected"].includes(row.status) && <button type="button" disabled={saving} onClick={() => void submit(row.id)} className="rounded-md border px-3 py-2 text-sm font-semibold disabled:opacity-50" data-testid={`button-submit-site-promotion-${row.id}`}>Gửi Super Admin duyệt</button>}</li>)}</ul>}
    </section>
  </main>;
}
