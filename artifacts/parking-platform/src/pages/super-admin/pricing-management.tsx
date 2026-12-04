import { useEffect, useMemo, useState } from "react";
import { Search, Plus, Pencil, Trash2, RefreshCw, X, Save } from "lucide-react";
import { formatCurrency } from "@/lib/utils";
import { askText } from "@/components/prompt-dialog";

type PricingRule = {
  id: number; lotId: number | null; name: string; vehicleType: "motorbike" | "car" | "truck" | "all";
  pricingType: "hourly" | "daily" | "monthly" | "overnight"; pricePerHour: number | null;
  pricePerDay: number | null; pricePerMonth: number | null; maxDailyPrice: number | null; isDefault: boolean;
};
type Lot = { id: number; name: string };
type Promotion = { id:number; code:string; name:string; lotId:number|null; vehicleType:string; discountType:"percent"|"fixed"|"free"; discountValue:string; startsAt:string; endsAt:string; maxUses:number|null; status:"draft"|"pending_approval"|"approved"|"rejected"|"disabled"; version:number; submittedBy:number|null };
type Draft = Omit<PricingRule, "id">;
const emptyDraft: Draft = { lotId: null, name: "", vehicleType: "car", pricingType: "hourly", pricePerHour: null, pricePerDay: null, pricePerMonth: null, maxDailyPrice: null, isDefault: false };
const token = () => localStorage.getItem("parkos_token") ?? "";
async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, { ...init, headers: { "Content-Type": "application/json", Authorization: `Bearer ${token()}`, ...init?.headers } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error?.issues?.[0]?.message ?? body.error ?? `HTTP ${response.status}`);
  return body as T;
}
const money = (amount: number | null) => amount == null ? "—" : formatCurrency(amount);
const valueFor = (rule: PricingRule) => rule.pricingType === "hourly" || rule.pricingType === "overnight" ? rule.pricePerHour : rule.pricingType === "daily" ? rule.pricePerDay : rule.pricePerMonth;

export default function SuperAdminPricingManagement() {
  const [rules, setRules] = useState<PricingRule[]>([]);
  const [lots, setLots] = useState<Lot[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [vehicleFilter, setVehicleFilter] = useState("all");
  const [modeFilter, setModeFilter] = useState("all");
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [promotions, setPromotions] = useState<Promotion[]>([]);
  const [promoDraft, setPromoDraft] = useState({code:"",name:"",lotId:"",vehicleType:"all",discountType:"percent" as Promotion["discountType"],discountValue:"10",startsAt:"",endsAt:"",maxUses:""});

  const load = async () => {
    setLoading(true); setError("");
    try {
      const [ruleRows, lotRows, promoRows] = await Promise.all([api<PricingRule[]>("/pricing"), api<Lot[]>("/parking-lots"), api<Promotion[]>("/pricing/promotions")]);
      setRules(ruleRows); setLots(lotRows); setPromotions(promoRows);
    } catch (err) { setError(err instanceof Error ? err.message : "Không thể tải bảng giá."); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);
  const filtered = useMemo(() => rules.filter(rule =>
    (vehicleFilter === "all" || rule.vehicleType === vehicleFilter) &&
    (modeFilter === "all" || rule.pricingType === modeFilter) &&
    `${rule.name} ${lots.find(lot => lot.id === rule.lotId)?.name ?? "Toàn hệ thống"}`.toLowerCase().includes(query.toLowerCase())
  ), [rules, lots, query, vehicleFilter, modeFilter]);
  const openCreate = () => { setEditingId(null); setDraft(emptyDraft); setError(""); setModalOpen(true); };
  const openEdit = (rule: PricingRule) => {
    setEditingId(rule.id);
    setDraft({ lotId: rule.lotId, name: rule.name, vehicleType: rule.vehicleType, pricingType: rule.pricingType, pricePerHour: rule.pricePerHour, pricePerDay: rule.pricePerDay, pricePerMonth: rule.pricePerMonth, maxDailyPrice: rule.maxDailyPrice, isDefault: rule.isDefault });
    setError(""); setModalOpen(true);
  };
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    const rate = draft.pricingType === "hourly" || draft.pricingType === "overnight" ? draft.pricePerHour : draft.pricingType === "daily" ? draft.pricePerDay : draft.pricePerMonth;
    if (!draft.name.trim() || rate == null || rate <= 0) { setError("Nhập tên và mức giá hợp lệ cho chu kỳ đã chọn."); return; }
    setSaving(true); setError("");
    try {
      const payload = { ...draft, name: draft.name.trim() };
      await api(editingId ? `/pricing/${editingId}` : "/pricing", { method: editingId ? "PUT" : "POST", body: JSON.stringify(payload) });
      setModalOpen(false); await load();
    } catch (err) { setError(err instanceof Error ? err.message : "Không thể lưu bảng giá."); }
    finally { setSaving(false); }
  };
  const remove = async (rule: PricingRule) => {
    if (!window.confirm(`Xóa quy tắc “${rule.name}”? Thao tác này không thể hoàn tác.`)) return;
    setError("");
    try { await api(`/pricing/${rule.id}`, { method: "DELETE" }); await load(); }
    catch (err) { setError(err instanceof Error ? err.message : "Không thể xóa quy tắc."); }
  };
  const setAmount = (key: "pricePerHour" | "pricePerDay" | "pricePerMonth" | "maxDailyPrice", raw: string) =>
    setDraft(current => ({ ...current, [key]: raw === "" ? null : Number(raw) }));
  const savePromotion = async (event: React.FormEvent) => {
    event.preventDefault(); setSaving(true); setError("");
    try {
      await api<Promotion>("/pricing/promotions", {method:"POST",body:JSON.stringify({
        code:promoDraft.code, name:promoDraft.name, lotId:promoDraft.lotId ? Number(promoDraft.lotId) : null,
        vehicleType:promoDraft.vehicleType, discountType:promoDraft.discountType,
        discountValue:promoDraft.discountType === "free" ? 0 : Number(promoDraft.discountValue),
        startsAt:new Date(promoDraft.startsAt).toISOString(), endsAt:new Date(promoDraft.endsAt).toISOString(),
        maxUses:promoDraft.maxUses ? Number(promoDraft.maxUses) : null,
      })});
      setPromoDraft({code:"",name:"",lotId:"",vehicleType:"all",discountType:"percent",discountValue:"10",startsAt:"",endsAt:"",maxUses:""});
      await load();
    } catch(err) { setError(err instanceof Error ? err.message : "Không thể tạo chính sách ưu đãi."); }
    finally { setSaving(false); }
  };
  const promotionAction = async (id:number, action:"submit"|"review", decision?:"approve"|"reject") => {
    setError("");
    try {
      if (action === "submit") await api(`/pricing/promotions/${id}/submit`,{method:"POST",body:"{}"});
      else {
        const reason = decision === "reject" ? (await askText("Nhập lý do từ chối (tối thiểu 8 ký tự):")) : "Đã kiểm tra phạm vi, thời hạn và giới hạn sử dụng.";
        if (!reason) return;
        await api(`/pricing/promotions/${id}/review`,{method:"POST",body:JSON.stringify({decision,reason})});
      }
      await load();
    } catch(err) { setError(err instanceof Error ? err.message : "Không thể cập nhật trạng thái ưu đãi."); }
  };

  return <div className="space-y-5">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div><h1 className="text-2xl font-black">Giá và chính sách</h1><p className="mt-1 text-sm text-muted-foreground">Quản lý quy tắc giá thật đang lưu trong ParkOS.</p></div>
      <div className="flex gap-2"><button onClick={() => void load()} className="rounded-lg border px-3 py-2 text-sm"><RefreshCw className="mr-2 inline h-4 w-4"/>Làm mới</button><button onClick={openCreate} className="rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground"><Plus className="mr-2 inline h-4 w-4"/>Thêm quy tắc</button></div>
    </header>
    {error && <div role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">{error}</div>}
    <section className="flex flex-wrap gap-3 rounded-xl border bg-card p-3">
      <label className="relative min-w-52 flex-1"><Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground"/><input aria-label="Tìm bảng giá" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Tìm tên bảng giá hoặc bãi xe" className="w-full rounded-lg border bg-background py-2 pl-9 pr-3 text-sm"/></label>
      <select aria-label="Lọc loại xe" value={vehicleFilter} onChange={e=>setVehicleFilter(e.target.value)} className="rounded-lg border bg-background px-3 py-2 text-sm"><option value="all">Tất cả loại xe</option><option value="car">Ô tô</option><option value="motorbike">Xe máy</option><option value="truck">Xe tải</option></select>
      <select aria-label="Lọc chu kỳ giá" value={modeFilter} onChange={e=>setModeFilter(e.target.value)} className="rounded-lg border bg-background px-3 py-2 text-sm"><option value="all">Tất cả chu kỳ</option><option value="hourly">Theo giờ</option><option value="daily">Theo ngày</option><option value="monthly">Theo tháng</option><option value="overnight">Qua đêm</option></select>
    </section>
    <section className="overflow-hidden rounded-xl border bg-card">
      {loading ? <div className="p-10 text-center text-sm text-muted-foreground">Đang tải bảng giá…</div> : filtered.length === 0 ? <div className="p-10 text-center text-sm text-muted-foreground">{rules.length ? "Không có quy tắc phù hợp bộ lọc." : "Chưa có quy tắc giá thật. Tạo quy tắc đầu tiên để bắt đầu."}</div> :
        <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-left text-sm"><thead className="border-b bg-muted/30 text-xs uppercase text-muted-foreground"><tr><th className="p-3">Quy tắc</th><th className="p-3">Phạm vi bãi</th><th className="p-3">Loại xe</th><th className="p-3">Chu kỳ</th><th className="p-3">Mức giá áp dụng</th><th className="p-3">Mặc định</th><th className="p-3">Thao tác</th></tr></thead><tbody>{filtered.map(rule=><tr key={rule.id} className="border-b last:border-0"><td className="p-3 font-semibold">{rule.name}</td><td className="p-3">{rule.lotId ? lots.find(lot=>lot.id===rule.lotId)?.name ?? `Bãi #${rule.lotId}` : "Toàn hệ thống"}</td><td className="p-3">{({car:"Ô tô",motorbike:"Xe máy",truck:"Xe tải",all:"Tất cả"})[rule.vehicleType]}</td><td className="p-3">{({hourly:"Theo giờ",daily:"Theo ngày",monthly:"Theo tháng",overnight:"Qua đêm"})[rule.pricingType]}</td><td className="p-3 font-bold">{money(valueFor(rule))}</td><td className="p-3">{rule.isDefault ? "Có" : "Không"}</td><td className="p-3"><div className="flex gap-2"><button aria-label={`Sửa ${rule.name}`} onClick={()=>openEdit(rule)} className="rounded-md border p-2"><Pencil className="h-4 w-4"/></button><button aria-label={`Xóa ${rule.name}`} onClick={()=>void remove(rule)} className="rounded-md border border-red-500/30 p-2 text-red-400"><Trash2 className="h-4 w-4"/></button></div></td></tr>)}</tbody></table></div>}
    </section>
    <section className="space-y-4 rounded-xl border bg-card p-4">
      <div><h2 className="text-lg font-bold">Mã ưu đãi & ngoại lệ</h2><p className="text-sm text-muted-foreground">Mã chỉ áp dụng sau khi người khác gửi duyệt và Super Admin duyệt. Mỗi khoản giảm được lưu cùng phiên và giao dịch.</p></div>
      <form onSubmit={savePromotion} className="grid gap-3 md:grid-cols-4">
        <input required maxLength={32} placeholder="Mã, ví dụ VIP10" value={promoDraft.code} onChange={e=>setPromoDraft({...promoDraft,code:e.target.value.toUpperCase()})} className="rounded-lg border bg-background px-3 py-2 text-sm"/>
        <input required maxLength={120} placeholder="Tên chính sách" value={promoDraft.name} onChange={e=>setPromoDraft({...promoDraft,name:e.target.value})} className="rounded-lg border bg-background px-3 py-2 text-sm"/>
        <select value={promoDraft.lotId} onChange={e=>setPromoDraft({...promoDraft,lotId:e.target.value})} className="rounded-lg border bg-background px-3 py-2 text-sm"><option value="">Toàn hệ thống</option>{lots.map(l=><option key={l.id} value={l.id}>{l.name}</option>)}</select>
        <select value={promoDraft.vehicleType} onChange={e=>setPromoDraft({...promoDraft,vehicleType:e.target.value})} className="rounded-lg border bg-background px-3 py-2 text-sm"><option value="all">Mọi loại xe</option><option value="motorbike">Xe máy</option><option value="car">Ô tô</option><option value="truck">Xe tải</option></select>
        <select value={promoDraft.discountType} onChange={e=>setPromoDraft({...promoDraft,discountType:e.target.value as Promotion["discountType"]})} className="rounded-lg border bg-background px-3 py-2 text-sm"><option value="percent">Giảm %</option><option value="fixed">Giảm số tiền (₫)</option><option value="free">Miễn phí</option></select>
        <input type="number" min="0" max={promoDraft.discountType==="percent"?100:undefined} disabled={promoDraft.discountType==="free"} value={promoDraft.discountType==="free"?"0":promoDraft.discountValue} onChange={e=>setPromoDraft({...promoDraft,discountValue:e.target.value})} className="rounded-lg border bg-background px-3 py-2 text-sm" aria-label="Giá trị giảm"/>
        <input required type="datetime-local" aria-label="Bắt đầu" value={promoDraft.startsAt} onChange={e=>setPromoDraft({...promoDraft,startsAt:e.target.value})} className="rounded-lg border bg-background px-3 py-2 text-sm"/>
        <input required type="datetime-local" aria-label="Kết thúc" value={promoDraft.endsAt} onChange={e=>setPromoDraft({...promoDraft,endsAt:e.target.value})} className="rounded-lg border bg-background px-3 py-2 text-sm"/>
        <input type="number" min="1" placeholder="Giới hạn lượt (trống = không giới hạn)" value={promoDraft.maxUses} onChange={e=>setPromoDraft({...promoDraft,maxUses:e.target.value})} className="rounded-lg border bg-background px-3 py-2 text-sm md:col-span-2"/>
        <button disabled={saving} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-60 md:col-span-2">{saving?"Đang lưu…":"Tạo bản nháp ưu đãi"}</button>
      </form>
      <div className="overflow-x-auto"><table className="w-full min-w-[780px] text-left text-sm"><thead className="border-b text-xs text-muted-foreground"><tr><th className="p-2">Mã / chính sách</th><th className="p-2">Phạm vi</th><th className="p-2">Mức giảm</th><th className="p-2">Hiệu lực / giới hạn</th><th className="p-2">Phiên bản / trạng thái</th><th className="p-2">Thao tác</th></tr></thead><tbody>{promotions.map(p=><tr key={p.id} className="border-b last:border-0"><td className="p-2"><b>{p.code}</b><div className="text-muted-foreground">{p.name}</div></td><td className="p-2">{p.lotId?lots.find(l=>l.id===p.lotId)?.name:`Toàn hệ thống`} · {p.vehicleType}</td><td className="p-2">{p.discountType==="free"?"Miễn phí":p.discountType==="percent"?`${p.discountValue}%`:money(Number(p.discountValue))}</td><td className="p-2">{new Date(p.startsAt).toLocaleString("vi-VN")} – {new Date(p.endsAt).toLocaleString("vi-VN")}<div>Giới hạn: {p.maxUses??"Không giới hạn"}</div></td><td className="p-2">v{p.version} · {({draft:"Bản nháp",pending_approval:"Chờ duyệt",approved:"Đã duyệt",rejected:"Từ chối",disabled:"Đã tắt"})[p.status]}</td><td className="p-2"><div className="flex flex-wrap gap-1">{["draft","rejected"].includes(p.status)&&<button onClick={()=>void promotionAction(p.id,"submit")} className="rounded border px-2 py-1">Gửi duyệt</button>}{p.status==="pending_approval"&&<><button onClick={()=>void promotionAction(p.id,"review","approve")} className="rounded border border-emerald-500/40 px-2 py-1 text-emerald-400">Duyệt</button><button onClick={()=>void promotionAction(p.id,"review","reject")} className="rounded border border-red-500/40 px-2 py-1 text-red-400">Từ chối</button></>}</div></td></tr>)}</tbody></table>{promotions.length===0&&<p className="p-6 text-center text-sm text-muted-foreground">Chưa có mã ưu đãi.</p>}</div>
    </section>
    {modalOpen && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setModalOpen(false);}}><form onSubmit={save} className="max-h-[90vh] w-full max-w-xl space-y-4 overflow-y-auto rounded-2xl border bg-card p-5">
      <div className="flex items-center justify-between"><h2 className="text-lg font-bold">{editingId ? "Sửa quy tắc giá" : "Tạo quy tắc giá"}</h2><button type="button" aria-label="Đóng" onClick={()=>setModalOpen(false)}><X className="h-5 w-5"/></button></div>
      <label className="block text-sm">Tên quy tắc<input required value={draft.name} onChange={e=>setDraft({...draft,name:e.target.value})} className="mt-1 w-full rounded-lg border bg-background px-3 py-2"/></label>
      <div className="grid gap-3 sm:grid-cols-2"><label className="text-sm">Áp dụng cho bãi<select value={draft.lotId ?? ""} onChange={e=>setDraft({...draft,lotId:e.target.value ? Number(e.target.value) : null})} className="mt-1 w-full rounded-lg border bg-background px-3 py-2"><option value="">Toàn hệ thống</option>{lots.map(lot=><option key={lot.id} value={lot.id}>{lot.name}</option>)}</select></label><label className="text-sm">Loại xe<select value={draft.vehicleType} onChange={e=>setDraft({...draft,vehicleType:e.target.value as Draft["vehicleType"]})} className="mt-1 w-full rounded-lg border bg-background px-3 py-2"><option value="car">Ô tô</option><option value="motorbike">Xe máy</option><option value="truck">Xe tải</option><option value="all">Tất cả</option></select></label></div>
      <label className="block text-sm">Chu kỳ giá<select value={draft.pricingType} onChange={e=>setDraft({...draft,pricingType:e.target.value as Draft["pricingType"]})} className="mt-1 w-full rounded-lg border bg-background px-3 py-2"><option value="hourly">Theo giờ</option><option value="daily">Theo ngày</option><option value="monthly">Theo tháng</option><option value="overnight">Qua đêm</option></select></label>
      <div className="grid gap-3 sm:grid-cols-2">{([["pricePerHour","Giá theo giờ"],["pricePerDay","Giá theo ngày"],["pricePerMonth","Giá theo tháng"],["maxDailyPrice","Mức trần/ngày"]] as const).map(([key,label])=><label key={key} className="text-sm">{label} (₫)<input type="number" min="0" step="100" value={draft[key] ?? ""} onChange={e=>setAmount(key,e.target.value)} className="mt-1 w-full rounded-lg border bg-background px-3 py-2"/></label>)}</div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.isDefault} onChange={e=>setDraft({...draft,isDefault:e.target.checked})}/>Quy tắc mặc định</label>
      {error && <p role="alert" className="text-sm text-red-400">{error}</p>}<div className="flex justify-end gap-2"><button type="button" onClick={()=>setModalOpen(false)} className="rounded-lg border px-4 py-2">Hủy</button><button disabled={saving} className="rounded-lg bg-primary px-4 py-2 font-semibold text-primary-foreground disabled:opacity-60"><Save className="mr-2 inline h-4 w-4"/>{saving ? "Đang lưu…" : "Lưu"}</button></div>
    </form></div>}
  </div>;
}
