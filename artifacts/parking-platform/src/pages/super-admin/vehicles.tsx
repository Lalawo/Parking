import { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Car, ScanLine, ShieldX, ShieldCheck, Search, Plus, RefreshCw, X, Phone, User, Clock, AlertTriangle } from "lucide-react";
import { Link } from "wouter";
import { useAuthStore } from "@/store/auth-store";
import { vehicle360Href } from "./customer-vehicle";

const API = import.meta.env.BASE_URL.replace(/\/$/, "");
function useToken() { const { token } = useAuthStore(); return token; }

const VEHICLE_TYPES: Record<string, { label: string; color: string }> = {
  car: { label: "Ô Tô", color: "text-blue-400" },
  motorbike: { label: "Xe Máy", color: "text-amber-400" },
  truck: { label: "Xe Tải", color: "text-orange-400" },
  bus: { label: "Xe Bus", color: "text-purple-400" },
  bicycle: { label: "Xe Đạp", color: "text-emerald-400" },
};

export default function VehiclesPage() {
  const token = useToken();
  const [vehicles, setVehicles] = useState<any[]>([]);
  const [blacklist, setBlacklist] = useState<any[]>([]);
  const [lprLogs, setLprLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<"registry" | "blacklist" | "lpr">("registry");
  const [search, setSearch] = useState("");
  const [showAddVehicle, setShowAddVehicle] = useState(false);
  const [showAddBlacklist, setShowAddBlacklist] = useState(false);
  const [vForm, setVForm] = useState({ plateNumber: "", vehicleType: "car", ownerName: "", ownerPhone: "", color: "", brand: "" });
  const [bForm, setBForm] = useState({ plateNumber: "", reason: "" });
  const [formError, setFormError] = useState("");

  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${token}` };

  const load = async () => {
    setLoading(true);
    try {
      const [vRes, blRes, lRes] = await Promise.all([
        fetch(`${API}/api/vehicles`, { headers }),
        fetch(`${API}/api/vehicles/blacklist`, { headers }),
        fetch(`${API}/api/vehicles/lpr-logs?limit=50`, { headers }),
      ]);
      setVehicles(await vRes.json());
      setBlacklist(await blRes.json());
      setLprLogs(await lRes.json());
    } finally { setLoading(false); }
  };

  useEffect(() => { load(); }, []);

  /** Sends a write and keeps the form open with the server's message when it is refused (duplicate plate, short reason…). */
  const send = async (path: string, init: RequestInit) => {
    setFormError("");
    const response = await fetch(`${API}/api${path}`, { ...init, headers });
    if (response.ok) return true;
    const body = await response.json().catch(() => null);
    setFormError(body?.error ?? `Thao tác không thành công (HTTP ${response.status}).`);
    return false;
  };

  const addVehicle = async () => {
    if (!vForm.plateNumber) return;
    if (!await send("/vehicles", { method: "POST", body: JSON.stringify(vForm) })) return;
    setShowAddVehicle(false); setVForm({ plateNumber: "", vehicleType: "car", ownerName: "", ownerPhone: "", color: "", brand: "" }); load();
  };

  const addBlacklist = async () => {
    if (!bForm.plateNumber || !bForm.reason) return;
    if (!await send("/vehicles/blacklist", { method: "POST", body: JSON.stringify(bForm) })) return;
    setShowAddBlacklist(false); setBForm({ plateNumber: "", reason: "" }); load();
  };

  const removeBlacklist = async (id: number) => {
    if (!confirm("Xóa khỏi danh sách đen?")) return;
    if (!await send(`/vehicles/blacklist/${id}`, { method: "DELETE" })) return;
    load();
  };

  const filtered = vehicles.filter(v => !search || v.plateNumber.includes(search.toUpperCase()) || (v.ownerName || "").toLowerCase().includes(search.toLowerCase()));

  if (loading) return <div className="flex items-center justify-center h-64"><div className="w-8 h-8 rounded-full border-2 border-primary border-t-transparent animate-spin" /></div>;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-black text-foreground flex items-center gap-2"><Car className="w-6 h-6 text-primary" />Quản Lý Phương Tiện</h1>
          <p className="text-sm text-muted-foreground mt-1">Danh sách xe · Biển số đen · Lịch sử LPR</p>
        </div>
        <div className="flex gap-2">
          <button onClick={() => { setFormError(""); setShowAddBlacklist(true); }} className="flex items-center gap-2 px-3 py-2 rounded-xl bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/20 text-sm font-bold transition-all">
            <ShieldX className="w-4 h-4" />Thêm Vào Blacklist
          </button>
          <button onClick={() => { setFormError(""); setShowAddVehicle(true); }} className="flex items-center gap-2 px-4 py-2 rounded-xl bg-primary hover:bg-primary/90 text-white text-sm font-bold transition-all">
            <Plus className="w-4 h-4" />Đăng Ký Xe
          </button>
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {[
          { label: "Tổng Xe Đăng Ký", value: vehicles.length, color: "text-primary", bg: "bg-primary/10 border-primary/20", icon: Car },
          { label: "Xe Bị Chặn", value: blacklist.length, color: "text-red-400", bg: "bg-red-500/10 border-red-500/20", icon: ShieldX },
          { label: "Nhận Diện Hôm Nay", value: lprLogs.filter(l => new Date(l.processedAt).toDateString() === new Date().toDateString()).length, color: "text-blue-400", bg: "bg-blue-500/10 border-blue-500/20", icon: ScanLine },
          { label: "Xe Whitelist", value: vehicles.filter(v => v.isWhitelisted).length, color: "text-emerald-400", bg: "bg-emerald-500/10 border-emerald-500/20", icon: ShieldCheck },
        ].map(s => (
          <div key={s.label} className={`rounded-2xl border p-4 ${s.bg}`}>
            <div className="flex items-center justify-between mb-2"><span className="text-xs text-muted-foreground">{s.label}</span><s.icon className={`w-4 h-4 ${s.color}`} /></div>
            <div className={`text-3xl font-black ${s.color}`}>{s.value}</div>
          </div>
        ))}
      </div>

      {/* Tabs */}
      <div className="flex gap-2">
        {([["registry", `Đăng Ký (${vehicles.length})`], ["blacklist", `Danh Sách Đen (${blacklist.length})`], ["lpr", `LPR Log (${lprLogs.length})`]] as const).map(([t, label]) => (
          <button key={t} onClick={() => setTab(t)} className={`px-5 py-2 rounded-xl text-sm font-bold transition-all border ${tab === t ? "bg-primary text-white border-primary" : "bg-secondary border-border text-muted-foreground"}`}>{label}</button>
        ))}
      </div>

      {tab === "registry" && (
        <>
          {vehicles.length > 0 && vehicles.every(v => !("ownerName" in v)) && <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700">Chủ xe và số điện thoại đang được ẩn vì tài khoản của bạn chưa bật quyền xem dữ liệu chủ xe (Vé và chứng từ gửi xe → Quyền dữ liệu nhạy cảm).</p>}
          <div className="relative"><Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" /><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Tìm biển số, chủ xe..." className="w-full bg-secondary border border-border rounded-xl pl-9 pr-4 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50" /></div>
          <div className="rounded-2xl border border-border bg-card overflow-hidden">
            <div className="hidden sm:grid grid-cols-6 gap-4 px-5 py-3 border-b border-border bg-secondary/30 text-xs font-bold text-muted-foreground uppercase tracking-wider">
              <div>Biển Số</div><div>Loại Xe</div><div>Chủ Xe</div><div>SĐT</div><div>Màu / Hãng</div><div>Trạng Thái</div>
            </div>
            <div className="divide-y divide-border max-h-[50vh] overflow-y-auto">
              {filtered.map((v, idx) => {
                const vt = VEHICLE_TYPES[v.vehicleType] || { label: v.vehicleType, color: "text-muted-foreground" };
                return (
                  <motion.div key={v.id} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: idx * 0.02 }}
                    className="grid grid-cols-2 gap-x-4 gap-y-2 px-4 py-3.5 sm:grid-cols-6 sm:gap-4 sm:px-5 hover:bg-secondary/20 transition-all">
                    <Link href={vehicle360Href(v.plateNumber)} className="font-mono font-black text-foreground text-sm hover:underline" title="Hồ sơ xe 360°">{v.plateNumber}</Link>
                    <div className={`text-xs font-bold ${vt.color}`}>{vt.label}</div>
                    <div className="text-sm text-foreground truncate">{v.ownerName || "—"}</div>
                    <div className="text-xs text-muted-foreground">{v.ownerPhone || "—"}</div>
                    <div className="text-xs text-muted-foreground">{[v.color, v.brand].filter(Boolean).join(" · ") || "—"}</div>
                    <div>
                      {v.isBlacklisted && <span className="text-[10px] font-bold text-red-400 bg-red-500/10 border border-red-500/20 px-2 py-0.5 rounded-full flex items-center gap-1 w-fit"><ShieldX className="w-2.5 h-2.5" />Blacklist</span>}
                      {v.isWhitelisted && <span className="text-[10px] font-bold text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded-full flex items-center gap-1 w-fit"><ShieldCheck className="w-2.5 h-2.5" />Whitelist</span>}
                      {!v.isBlacklisted && !v.isWhitelisted && <span className="text-[10px] text-muted-foreground">Bình Thường</span>}
                    </div>
                  </motion.div>
                );
              })}
              {filtered.length === 0 && <div className="text-center py-10 text-muted-foreground text-sm"><Car className="w-10 h-10 mx-auto mb-2 opacity-20" />Không tìm thấy xe</div>}
            </div>
          </div>
        </>
      )}

      {tab === "blacklist" && (
        <div className="space-y-3">
          {formError && !showAddBlacklist && <p className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-400">{formError}</p>}
          {blacklist.map((bl, idx) => (
            <motion.div key={bl.id} initial={{ opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: idx * 0.05 }}
              className="flex items-center gap-4 p-5 rounded-2xl border border-red-500/20 bg-red-500/5">
              <div className="w-10 h-10 rounded-xl bg-red-500/20 border border-red-500/30 flex items-center justify-center">
                <ShieldX className="w-4 h-4 text-red-400" />
              </div>
              <div className="flex-1">
                <div className="flex items-center gap-2">
                  <span className="font-mono font-black text-red-400 text-base">{bl.plateNumber}</span>
                </div>
                <div className="text-xs text-muted-foreground mt-0.5">{bl.reason}</div>
                <div className="text-[10px] text-muted-foreground mt-1">{new Date(bl.createdAt).toLocaleDateString("vi-VN")}</div>
              </div>
              <button onClick={() => removeBlacklist(bl.id)} className="px-3 py-1.5 rounded-xl text-xs font-bold bg-secondary hover:bg-emerald-500/20 hover:text-emerald-400 text-muted-foreground border border-border transition-all">Gỡ Khỏi Blacklist</button>
            </motion.div>
          ))}
          {blacklist.length === 0 && <div className="text-center py-12 text-muted-foreground text-sm"><ShieldCheck className="w-10 h-10 mx-auto mb-2 opacity-20" />Danh sách đen trống</div>}
        </div>
      )}

      {tab === "lpr" && (
        <div className="rounded-2xl border border-border bg-card overflow-hidden">
          <div className="hidden sm:grid grid-cols-5 gap-4 px-5 py-3 border-b border-border bg-secondary/30 text-xs font-bold text-muted-foreground uppercase tracking-wider">
            <div>Biển Số</div><div>Camera</div><div>Sự Kiện</div><div>Độ Chính Xác</div><div>Thời Gian</div>
          </div>
          <div className="divide-y divide-border max-h-[50vh] overflow-y-auto">
            {lprLogs.map((log, idx) => (
              <motion.div key={log.id} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: idx * 0.02 }}
                className="grid grid-cols-2 gap-x-4 gap-y-2 px-4 py-3.5 sm:grid-cols-5 sm:gap-4 sm:px-5 hover:bg-secondary/20 transition-all">
                <div className="font-mono font-black text-foreground text-sm">{log.plateNumber}</div>
                <div className="text-xs text-muted-foreground">Camera #{log.cameraId}</div>
                <div>
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${log.eventType === "entry" ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20" : "bg-red-500/10 text-red-400 border-red-500/20"}`}>
                    {log.eventType === "entry" ? "Xe Vào" : "Xe Ra"}
                  </span>
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <div className="flex-1 h-1.5 bg-secondary rounded-full overflow-hidden">
                      <div className={`h-full rounded-full ${log.confidence >= 95 ? "bg-emerald-500" : log.confidence >= 85 ? "bg-amber-500" : "bg-red-500"}`} style={{ width: `${log.confidence}%` }} />
                    </div>
                    <span className="text-xs text-muted-foreground">{log.confidence}%</span>
                  </div>
                </div>
                <div className="text-xs text-muted-foreground">{new Date(log.processedAt).toLocaleString("vi-VN")}</div>
              </motion.div>
            ))}
          </div>
        </div>
      )}

      {/* Add Vehicle Modal */}
      <AnimatePresence>
        {showAddVehicle && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4" onClick={e => e.target === e.currentTarget && setShowAddVehicle(false)}>
            <motion.div initial={{ scale: 0.95, y: 20 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.95, y: 20 }} className="bg-card border border-border rounded-3xl w-full max-w-md p-6 shadow-2xl">
              <div className="flex items-center justify-between mb-5"><h2 className="text-lg font-black">Đăng Ký Xe Mới</h2><button onClick={() => setShowAddVehicle(false)} className="w-8 h-8 rounded-full bg-secondary flex items-center justify-center hover:bg-red-500/20 transition-all"><X className="w-4 h-4" /></button></div>
              <div className="space-y-4">
                <div><label className="block text-xs font-bold text-muted-foreground mb-1.5 uppercase">Biển Số <span className="text-red-400">*</span></label><input value={vForm.plateNumber} onChange={e => setVForm(p => ({ ...p, plateNumber: e.target.value.toUpperCase() }))} placeholder="30A-12345" className="w-full bg-secondary border border-border rounded-xl px-3 py-2.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50 font-mono" /></div>
                <div><label className="block text-xs font-bold text-muted-foreground mb-1.5 uppercase">Loại Xe</label><select value={vForm.vehicleType} onChange={e => setVForm(p => ({ ...p, vehicleType: e.target.value }))} className="w-full bg-secondary border border-border rounded-xl px-3 py-2.5 text-sm text-foreground focus:outline-none"><option value="car">Ô Tô</option><option value="motorbike">Xe Máy</option><option value="truck">Xe Tải</option><option value="bus">Xe Bus</option></select></div>
                <div className="grid grid-cols-2 gap-3">
                  <div><label className="block text-xs font-bold text-muted-foreground mb-1.5 uppercase">Chủ Xe</label><input value={vForm.ownerName} onChange={e => setVForm(p => ({ ...p, ownerName: e.target.value }))} placeholder="Nguyễn Văn A" className="w-full bg-secondary border border-border rounded-xl px-3 py-2.5 text-sm text-foreground focus:outline-none" /></div>
                  <div><label className="block text-xs font-bold text-muted-foreground mb-1.5 uppercase">SĐT</label><input value={vForm.ownerPhone} onChange={e => setVForm(p => ({ ...p, ownerPhone: e.target.value }))} placeholder="0901234567" className="w-full bg-secondary border border-border rounded-xl px-3 py-2.5 text-sm text-foreground focus:outline-none" /></div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div><label className="block text-xs font-bold text-muted-foreground mb-1.5 uppercase">Màu Xe</label><input value={vForm.color} onChange={e => setVForm(p => ({ ...p, color: e.target.value }))} placeholder="Trắng" className="w-full bg-secondary border border-border rounded-xl px-3 py-2.5 text-sm text-foreground focus:outline-none" /></div>
                  <div><label className="block text-xs font-bold text-muted-foreground mb-1.5 uppercase">Hãng Xe</label><input value={vForm.brand} onChange={e => setVForm(p => ({ ...p, brand: e.target.value }))} placeholder="Toyota" className="w-full bg-secondary border border-border rounded-xl px-3 py-2.5 text-sm text-foreground focus:outline-none" /></div>
                </div>
              </div>
              {formError && <p className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-400" data-testid="text-vehicle-form-error">{formError}</p>}
              <div className="flex gap-3 mt-6">
                <button onClick={() => setShowAddVehicle(false)} className="flex-1 py-2.5 rounded-xl bg-secondary text-muted-foreground text-sm font-bold hover:bg-secondary/80 transition-all">Hủy</button>
                <button onClick={addVehicle} disabled={!vForm.plateNumber} className="flex-1 py-2.5 rounded-xl bg-primary hover:bg-primary/90 text-white text-sm font-bold transition-all disabled:opacity-50">Đăng Ký</button>
              </div>
            </motion.div>
          </motion.div>
        )}
        {showAddBlacklist && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4" onClick={e => e.target === e.currentTarget && setShowAddBlacklist(false)}>
            <motion.div initial={{ scale: 0.95, y: 20 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.95, y: 20 }} className="bg-card border border-border rounded-3xl w-full max-w-sm p-6 shadow-2xl">
              <div className="flex items-center justify-between mb-5"><h2 className="text-lg font-black text-red-400">Thêm Vào Blacklist</h2><button onClick={() => setShowAddBlacklist(false)} className="w-8 h-8 rounded-full bg-secondary flex items-center justify-center hover:bg-red-500/20 transition-all"><X className="w-4 h-4" /></button></div>
              <div className="space-y-4">
                <div><label className="block text-xs font-bold text-muted-foreground mb-1.5 uppercase">Biển Số <span className="text-red-400">*</span></label><input value={bForm.plateNumber} onChange={e => setBForm(p => ({ ...p, plateNumber: e.target.value.toUpperCase() }))} placeholder="43C-22222" className="w-full bg-secondary border border-red-500/30 rounded-xl px-3 py-2.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-red-500/50 font-mono" /></div>
                <div><label className="block text-xs font-bold text-muted-foreground mb-1.5 uppercase">Lý Do <span className="text-red-400">*</span></label><textarea value={bForm.reason} onChange={e => setBForm(p => ({ ...p, reason: e.target.value }))} rows={3} placeholder="Lý do chặn xe này..." className="w-full bg-secondary border border-border rounded-xl px-3 py-2.5 text-sm text-foreground focus:outline-none resize-none" /></div>
              </div>
              {formError && <p className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-400">{formError}</p>}
              <div className="flex gap-3 mt-6">
                <button onClick={() => setShowAddBlacklist(false)} className="flex-1 py-2.5 rounded-xl bg-secondary text-muted-foreground text-sm font-bold hover:bg-secondary/80 transition-all">Hủy</button>
                <button onClick={addBlacklist} disabled={!bForm.plateNumber || !bForm.reason} className="flex-1 py-2.5 rounded-xl bg-red-500 hover:bg-red-600 text-white text-sm font-bold transition-all disabled:opacity-50">Chặn Biển Số</button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
