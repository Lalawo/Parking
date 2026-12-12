import { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Crown, CheckCircle2, Clock, AlertCircle, X, Plus, Building2, Package, DollarSign, Calendar, Star } from "lucide-react";
import { useAuthStore } from "@/store/auth-store";

const API = import.meta.env.BASE_URL.replace(/\/$/, "");
function useToken() { const { token } = useAuthStore(); return token; }

function formatVND(n: number) { return new Intl.NumberFormat("vi-VN").format(n) + "đ"; }
function daysLeft(endDate: string) { return Math.max(0, Math.ceil((new Date(endDate).getTime() - Date.now()) / 86400000)); }

const PLAN_COLORS: Record<string, { bg: string; text: string; border: string; icon: string }> = {
  STARTER: { bg: "bg-slate-500/10", text: "text-slate-300", border: "border-slate-500/30", icon: "⚡" },
  PRO: { bg: "bg-blue-500/10", text: "text-blue-400", border: "border-blue-500/30", icon: "🚀" },
  ENTERPRISE: { bg: "bg-purple-500/10", text: "text-purple-400", border: "border-purple-500/30", icon: "🏆" },
  ULTIMATE: { bg: "bg-amber-500/10", text: "text-amber-400", border: "border-amber-500/30", icon: "👑" },
};

export default function SubscriptionsPage() {
  const token = useToken();
  const [subs, setSubs] = useState<any[]>([]);
  const [plans, setPlans] = useState<any[]>([]);
  const [partners, setPartners] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<"subs" | "plans">("subs");
  const [showAdd, setShowAdd] = useState(false);
  const [form, setForm] = useState({ partnerId: "", planId: "", billingCycle: "monthly", endDate: "", amount: "", notes: "" });

  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${token}` };

  const load = async () => {
    setLoading(true);
    try {
      const [sRes, pRes, partRes] = await Promise.all([
        fetch(`${API}/api/subscriptions`, { headers }),
        fetch(`${API}/api/subscriptions/plans`, { headers }),
        fetch(`${API}/api/partners`, { headers }),
      ]);
      setSubs(await sRes.json());
      setPlans(await pRes.json());
      setPartners(await partRes.json());
    } finally { setLoading(false); }
  };

  useEffect(() => { load(); }, []);

  const handleAdd = async () => {
    if (!form.partnerId || !form.planId || !form.endDate || !form.amount) return;
    await fetch(`${API}/api/subscriptions`, { method: "POST", headers, body: JSON.stringify(form) });
    setShowAdd(false); setForm({ partnerId: "", planId: "", billingCycle: "monthly", endDate: "", amount: "", notes: "" });
    load();
  };

  const changeStatus = async (id: number, status: string) => {
    await fetch(`${API}/api/subscriptions/${id}/status`, { method: "PATCH", headers, body: JSON.stringify({ status }) });
    load();
  };

  const totalMRR = subs.filter(s => s.status === "active").reduce((sum, s) => sum + (s.billingCycle === "yearly" ? s.amount / 12 : s.amount), 0);

  if (loading) return <div className="flex items-center justify-center h-64"><div className="w-8 h-8 rounded-full border-2 border-primary border-t-transparent animate-spin" /></div>;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-black text-foreground flex items-center gap-2"><Crown className="w-6 h-6 text-amber-400" />Quản Lý Gói Dịch Vụ</h1>
          <p className="text-sm text-muted-foreground mt-1">SaaS subscriptions · Gói cước · Doanh thu định kỳ</p>
        </div>
        <button onClick={() => setShowAdd(true)} className="flex items-center gap-2 px-4 py-2 rounded-xl bg-primary hover:bg-primary/90 text-white text-sm font-bold transition-all">
          <Plus className="w-4 h-4" />Tạo Subscription
        </button>
      </div>

      {/* MRR + Active subs */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {[
          { label: "MRR (Monthly Revenue)", value: formatVND(Math.round(totalMRR)), icon: DollarSign, color: "text-emerald-400", bg: "bg-emerald-500/10 border-emerald-500/20" },
          { label: "Active Subscriptions", value: subs.filter(s => s.status === "active").length, icon: CheckCircle2, color: "text-primary", bg: "bg-primary/10 border-primary/20" },
          { label: "Sắp Hết Hạn (30 ngày)", value: subs.filter(s => s.status === "active" && daysLeft(s.endDate) <= 30).length, icon: AlertCircle, color: "text-amber-400", bg: "bg-amber-500/10 border-amber-500/20" },
          { label: "Gói Sản Phẩm", value: plans.length, icon: Package, color: "text-purple-400", bg: "bg-purple-500/10 border-purple-500/20" },
        ].map(s => (
          <motion.div key={s.label} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className={`rounded-2xl border p-4 ${s.bg}`}>
            <div className="flex items-center justify-between mb-2"><span className="text-xs text-muted-foreground">{s.label}</span><s.icon className={`w-4 h-4 ${s.color}`} /></div>
            <div className={`text-xl font-black ${s.color}`}>{s.value}</div>
          </motion.div>
        ))}
      </div>

      {/* Tabs */}
      <div className="flex gap-2">
        {(["subs", "plans"] as const).map(t => (
          <button key={t} onClick={() => setTab(t)} className={`px-5 py-2 rounded-xl text-sm font-bold transition-all border ${tab === t ? "bg-primary text-white border-primary" : "bg-secondary border-border text-muted-foreground"}`}>
            {t === "subs" ? `Subscriptions (${subs.length})` : `Gói Sản Phẩm (${plans.length})`}
          </button>
        ))}
      </div>

      {tab === "subs" && (
        <div className="space-y-3">
          {subs.map((sub, idx) => {
            const pl = PLAN_COLORS[sub.planCode] || PLAN_COLORS.STARTER;
            const dl = daysLeft(sub.endDate);
            const isExpiringSoon = sub.status === "active" && dl <= 30;
            return (
              <motion.div key={sub.id} initial={{ opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: idx * 0.05 }}
                className={`rounded-2xl border bg-card p-5 ${isExpiringSoon ? "border-amber-500/30" : "border-border"}`}>
                <div className="flex items-center gap-4">
                  <div className={`w-12 h-12 rounded-2xl flex items-center justify-center text-xl border ${pl.bg} ${pl.border}`}>
                    {pl.icon}
                  </div>
                  <div className="flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-black text-foreground">{sub.partnerName}</span>
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${pl.bg} ${pl.text} ${pl.border}`}>{sub.planName}</span>
                      {isExpiringSoon && <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-400 border border-amber-500/20 flex items-center gap-1"><AlertCircle className="w-2.5 h-2.5" />Hết hạn sau {dl} ngày</span>}
                    </div>
                    <div className="flex items-center gap-3 mt-1 text-xs text-muted-foreground">
                      <span className="flex items-center gap-1"><Calendar className="w-3 h-3" />{new Date(sub.startDate).toLocaleDateString("vi-VN")} → {new Date(sub.endDate).toLocaleDateString("vi-VN")}</span>
                      <span className="flex items-center gap-1"><DollarSign className="w-3 h-3" />{formatVND(sub.amount)}/{sub.billingCycle === "monthly" ? "tháng" : "năm"}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className={`px-3 py-1.5 rounded-xl text-xs font-bold border ${sub.status === "active" ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20" : sub.status === "expired" ? "bg-red-500/10 text-red-400 border-red-500/20" : "bg-secondary text-muted-foreground border-border"}`}>
                      {sub.status === "active" ? "Đang Hoạt Động" : sub.status === "expired" ? "Hết Hạn" : sub.status === "cancelled" ? "Đã Hủy" : sub.status}
                    </span>
                    {sub.status === "active" && (
                      <button onClick={() => changeStatus(sub.id, "cancelled")} className="px-3 py-1.5 rounded-xl text-xs font-bold bg-secondary text-muted-foreground hover:bg-red-500/20 hover:text-red-400 border border-border transition-all">Hủy</button>
                    )}
                    {sub.status === "cancelled" && (
                      <button onClick={() => changeStatus(sub.id, "active")} className="px-3 py-1.5 rounded-xl text-xs font-bold bg-secondary text-muted-foreground hover:bg-emerald-500/20 hover:text-emerald-400 border border-border transition-all">Kích Hoạt</button>
                    )}
                  </div>
                </div>
              </motion.div>
            );
          })}
          {subs.length === 0 && <div className="text-center py-12 text-muted-foreground text-sm"><Crown className="w-10 h-10 mx-auto mb-2 opacity-20" />Chưa có subscription nào</div>}
        </div>
      )}

      {tab === "plans" && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          {plans.map((plan, idx) => {
            const pl = PLAN_COLORS[plan.code] || PLAN_COLORS.STARTER;
            return (
              <motion.div key={plan.id} initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: idx * 0.1 }}
                className={`rounded-2xl border p-5 ${pl.bg} ${pl.border}`}>
                <div className="text-3xl mb-3">{pl.icon}</div>
                <div className={`text-lg font-black ${pl.text} mb-1`}>{plan.name}</div>
                <div className="text-xs text-muted-foreground mb-4">{plan.description}</div>
                <div className="mb-4">
                  <div className={`text-2xl font-black ${pl.text}`}>{formatVND(plan.priceMonthly)}<span className="text-xs font-normal text-muted-foreground">/tháng</span></div>
                  <div className="text-xs text-muted-foreground">{formatVND(plan.priceYearly)}/năm</div>
                </div>
                <div className="space-y-1.5 text-xs text-muted-foreground">
                  <div className="flex items-center gap-2"><Building2 className="w-3 h-3" />{plan.maxLots === 999 ? "Không giới hạn" : plan.maxLots} bãi xe</div>
                  <div className="flex items-center gap-2"><Package className="w-3 h-3" />{plan.maxDevices === 9999 ? "Không giới hạn" : plan.maxDevices} thiết bị</div>
                  {(plan.features || []).slice(0, 3).map((f: string) => (
                    <div key={f} className="flex items-center gap-2"><CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />{f}</div>
                  ))}
                </div>
              </motion.div>
            );
          })}
        </div>
      )}

      {/* Add Modal */}
      <AnimatePresence>
        {showAdd && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={e => e.target === e.currentTarget && setShowAdd(false)}>
            <motion.div initial={{ scale: 0.95, y: 20 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.95, y: 20 }}
              className="bg-card border border-border rounded-3xl w-full max-w-md p-6 shadow-2xl">
              <div className="flex items-center justify-between mb-5">
                <h2 className="text-lg font-black">Tạo Subscription Mới</h2>
                <button onClick={() => setShowAdd(false)} className="w-8 h-8 rounded-full bg-secondary flex items-center justify-center hover:bg-red-500/20 transition-all"><X className="w-4 h-4" /></button>
              </div>
              <div className="space-y-4">
                <div><label className="block text-xs font-bold text-muted-foreground mb-1.5 uppercase">Đối Tác <span className="text-red-400">*</span></label>
                  <select value={form.partnerId} onChange={e => setForm(p => ({ ...p, partnerId: e.target.value }))} className="w-full bg-secondary border border-border rounded-xl px-3 py-2.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50">
                    <option value="">-- Chọn đối tác --</option>
                    {partners.filter(p => p.status === "active").map(p => <option key={p.id} value={p.id}>{p.companyName}</option>)}
                  </select></div>
                <div><label className="block text-xs font-bold text-muted-foreground mb-1.5 uppercase">Gói Dịch Vụ <span className="text-red-400">*</span></label>
                  <select value={form.planId} onChange={e => { const pl = plans.find(p => p.id === parseInt(e.target.value)); setForm(p => ({ ...p, planId: e.target.value, amount: pl ? String(pl.priceMonthly) : "" })); }} className="w-full bg-secondary border border-border rounded-xl px-3 py-2.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50">
                    <option value="">-- Chọn gói --</option>
                    {plans.map(p => <option key={p.id} value={p.id}>{p.name} - {formatVND(p.priceMonthly)}/tháng</option>)}
                  </select></div>
                <div className="grid grid-cols-2 gap-3">
                  <div><label className="block text-xs font-bold text-muted-foreground mb-1.5 uppercase">Chu Kỳ</label>
                    <select value={form.billingCycle} onChange={e => setForm(p => ({ ...p, billingCycle: e.target.value }))} className="w-full bg-secondary border border-border rounded-xl px-3 py-2.5 text-sm text-foreground focus:outline-none">
                      <option value="monthly">Hàng Tháng</option><option value="quarterly">Hàng Quý</option><option value="yearly">Hàng Năm</option>
                    </select></div>
                  <div><label className="block text-xs font-bold text-muted-foreground mb-1.5 uppercase">Ngày Hết Hạn <span className="text-red-400">*</span></label>
                    <input type="date" value={form.endDate} onChange={e => setForm(p => ({ ...p, endDate: e.target.value }))} className="w-full bg-secondary border border-border rounded-xl px-3 py-2.5 text-sm text-foreground focus:outline-none" /></div>
                </div>
                <div><label className="block text-xs font-bold text-muted-foreground mb-1.5 uppercase">Số Tiền <span className="text-red-400">*</span></label>
                  <input type="number" value={form.amount} onChange={e => setForm(p => ({ ...p, amount: e.target.value }))} placeholder="2990000" className="w-full bg-secondary border border-border rounded-xl px-3 py-2.5 text-sm text-foreground focus:outline-none" /></div>
                <div><label className="block text-xs font-bold text-muted-foreground mb-1.5 uppercase">Ghi Chú</label>
                  <textarea value={form.notes} onChange={e => setForm(p => ({ ...p, notes: e.target.value }))} rows={2} className="w-full bg-secondary border border-border rounded-xl px-3 py-2.5 text-sm text-foreground focus:outline-none resize-none" /></div>
              </div>
              <div className="flex gap-3 mt-6">
                <button onClick={() => setShowAdd(false)} className="flex-1 py-2.5 rounded-xl bg-secondary text-muted-foreground text-sm font-bold hover:bg-secondary/80 transition-all">Hủy</button>
                <button onClick={handleAdd} disabled={!form.partnerId || !form.planId || !form.endDate || !form.amount}
                  className="flex-1 py-2.5 rounded-xl bg-primary hover:bg-primary/90 text-white text-sm font-bold transition-all disabled:opacity-50">Tạo Subscription</button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
