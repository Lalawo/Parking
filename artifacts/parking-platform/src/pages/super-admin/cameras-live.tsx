import { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Camera, Wifi, WifiOff, AlertTriangle, Plus, Search, Eye, Cpu, Activity, Settings, X, RefreshCw, ScanLine, CheckCircle2, Video, Zap } from "lucide-react";
import { useAuthStore } from "@/store/auth-store";

const API = import.meta.env.BASE_URL.replace(/\/$/, "");
function useToken() { const { token } = useAuthStore(); return token; }

const POSITION_LABEL: Record<string, { label: string; color: string }> = {
  entry: { label: "Camera Vào", color: "text-emerald-400" },
  exit: { label: "Camera Ra", color: "text-red-400" },
  monitoring: { label: "Giám Sát", color: "text-blue-400" },
  overview: { label: "Tổng Quan", color: "text-purple-400" },
};

function StatusBadge({ status }: { status: string }) {
  const cfg: Record<string, { label: string; color: string; pulse?: boolean }> = {
    online: { label: "Online", color: "text-emerald-400", pulse: true },
    offline: { label: "Offline", color: "text-slate-400" },
    error: { label: "Lỗi", color: "text-red-400", pulse: true },
    maintenance: { label: "Bảo Trì", color: "text-amber-400" },
  };
  const c = cfg[status] || cfg.offline;
  return (
    <span className={`flex items-center gap-1 text-[10px] font-bold ${c.color}`}>
      <span className={`w-1.5 h-1.5 rounded-full bg-current ${c.pulse ? "animate-pulse" : ""}`} />{c.label}
    </span>
  );
}

export default function CamerasLivePage() {
  const token = useToken();
  const [cameras, setCameras] = useState<any[]>([]);
  const [lots, setLots] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [filterStatus, setFilterStatus] = useState("all");
  const [filterLot, setFilterLot] = useState("all");
  const [showAdd, setShowAdd] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [stats, setStats] = useState<any>({});
  const [form, setForm] = useState({ lotId: "", name: "", position: "monitoring", resolution: "1080p", fps: "25", aiEnabled: true, lprEnabled: true, nightVision: true, ipAddress: "", rtspUrl: "", model: "", manufacturer: "Hikvision" });

  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${token}` };

  const load = async (silent = false) => {
    if (!silent) setLoading(true); else setRefreshing(true);
    try {
      const [cRes, sRes, lRes] = await Promise.all([
        fetch(`${API}/api/cameras`, { headers }),
        fetch(`${API}/api/cameras/stats`, { headers }),
        fetch(`${API}/api/parking-lots`, { headers }),
      ]);
      setCameras(await cRes.json());
      setStats(await sRes.json());
      setLots(await lRes.json());
    } finally { setLoading(false); setRefreshing(false); }
  };

  useEffect(() => { load(); }, []);

  const handleAdd = async () => {
    if (!form.lotId || !form.name) return;
    await fetch(`${API}/api/cameras`, { method: "POST", headers, body: JSON.stringify({ ...form, lotId: parseInt(form.lotId), fps: parseInt(form.fps) }) });
    setShowAdd(false);
    setForm({ lotId: "", name: "", position: "monitoring", resolution: "1080p", fps: "25", aiEnabled: true, lprEnabled: true, nightVision: true, ipAddress: "", rtspUrl: "", model: "", manufacturer: "Hikvision" });
    load(true);
  };

  const toggleAI = async (cam: any) => {
    await fetch(`${API}/api/cameras/${cam.id}`, { method: "PATCH", headers, body: JSON.stringify({ aiEnabled: !cam.aiEnabled }) });
    load(true);
  };

  const filtered = cameras
    .filter(c => filterStatus === "all" || c.status === filterStatus)
    .filter(c => filterLot === "all" || String(c.lotId) === filterLot)
    .filter(c => !search || c.name.toLowerCase().includes(search.toLowerCase()) || (c.ipAddress || "").includes(search));

  if (loading) return <div className="flex items-center justify-center h-64"><div className="w-8 h-8 rounded-full border-2 border-primary border-t-transparent animate-spin" /></div>;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-black text-foreground flex items-center gap-2"><Camera className="w-6 h-6 text-primary" />Quản Lý Camera</h1>
          <p className="text-sm text-muted-foreground mt-1">Camera AI · LPR · Giám sát realtime ({cameras.length} camera)</p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={() => load(true)} disabled={refreshing} className="flex items-center gap-2 px-3 py-2 rounded-xl bg-secondary hover:bg-secondary/80 text-muted-foreground text-sm transition-all">
            <RefreshCw className={`w-4 h-4 ${refreshing ? "animate-spin" : ""}`} />
          </button>
          <button onClick={() => setShowAdd(true)} className="flex items-center gap-2 px-4 py-2 rounded-xl bg-primary hover:bg-primary/90 text-white text-sm font-bold transition-all">
            <Plus className="w-4 h-4" />Thêm Camera
          </button>
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          { label: "Tổng Camera", value: stats.total || 0, icon: Camera, color: "text-primary", bg: "bg-primary/10 border-primary/20" },
          { label: "Online", value: stats.online || 0, icon: Wifi, color: "text-emerald-400", bg: "bg-emerald-500/10 border-emerald-500/20" },
          { label: "AI Enabled", value: stats.aiEnabled || 0, icon: Cpu, color: "text-purple-400", bg: "bg-purple-500/10 border-purple-500/20" },
          { label: "LPR Active", value: stats.lprEnabled || 0, icon: ScanLine, color: "text-blue-400", bg: "bg-blue-500/10 border-blue-500/20" },
        ].map(s => (
          <motion.div key={s.label} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className={`rounded-2xl border p-4 ${s.bg}`}>
            <div className="flex items-center justify-between mb-2"><span className="text-xs text-muted-foreground">{s.label}</span><s.icon className={`w-4 h-4 ${s.color}`} /></div>
            <div className={`text-3xl font-black ${s.color}`}>{s.value}</div>
          </motion.div>
        ))}
      </div>

      {/* Filters */}
      <div className="flex items-center gap-3 flex-wrap">
        <div className="relative flex-1 min-w-48">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Tìm camera..." className="w-full bg-secondary border border-border rounded-xl pl-9 pr-4 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50" />
        </div>
        <div className="flex gap-2">
          {["all", "online", "error", "offline"].map(f => (
            <button key={f} onClick={() => setFilterStatus(f)} className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all border ${filterStatus === f ? "bg-primary text-white border-primary" : "bg-secondary border-border text-muted-foreground"}`}>
              {f === "all" ? "Tất Cả" : f === "online" ? "Online" : f === "error" ? "Lỗi" : "Offline"}
            </button>
          ))}
        </div>
        <select value={filterLot} onChange={e => setFilterLot(e.target.value)} className="bg-secondary border border-border rounded-xl px-3 py-2 text-xs text-muted-foreground focus:outline-none">
          <option value="all">Tất cả bãi</option>
          {lots.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
      </div>

      {/* Camera Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        <AnimatePresence>
          {filtered.map((cam, idx) => {
            const pos = POSITION_LABEL[cam.position] || { label: cam.position, color: "text-muted-foreground" };
            return (
              <motion.div key={cam.id} initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: idx * 0.04 }}
                className="rounded-2xl border border-border bg-card overflow-hidden hover:border-primary/30 transition-all">
                {/* Camera preview area */}
                <div className={`relative h-36 flex items-center justify-center ${cam.status === "online" ? "bg-gradient-to-br from-slate-900 to-slate-800" : "bg-secondary/50"}`}>
                  <div className="absolute inset-0 opacity-10">
                    {cam.status === "online" && [...Array(8)].map((_, i) => (
                      <div key={i} className="absolute border border-primary/30" style={{ inset: `${i * 12}px`, borderRadius: "2px" }} />
                    ))}
                  </div>
                  <div className="relative flex flex-col items-center gap-2">
                    <div className={`w-14 h-14 rounded-2xl flex items-center justify-center ${cam.status === "online" ? "bg-primary/20 border border-primary/30" : "bg-secondary/80 border border-border"}`}>
                      <Camera className={`w-6 h-6 ${cam.status === "online" ? "text-primary" : cam.status === "error" ? "text-red-400" : "text-muted-foreground"}`} />
                    </div>
                    {cam.status === "online" && (
                      <div className="flex items-center gap-1.5 bg-red-500 px-2 py-0.5 rounded-full">
                        <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                        <span className="text-white text-[9px] font-bold">LIVE</span>
                      </div>
                    )}
                  </div>
                  <div className="absolute top-3 right-3"><StatusBadge status={cam.status} /></div>
                  <div className="absolute top-3 left-3">
                    <span className={`text-[10px] font-bold ${pos.color} bg-black/40 px-2 py-0.5 rounded-full`}>{pos.label}</span>
                  </div>
                </div>

                {/* Info */}
                <div className="p-4">
                  <div className="flex items-start justify-between mb-2">
                    <div>
                      <div className="font-bold text-foreground text-sm">{cam.name}</div>
                      <div className="text-xs text-muted-foreground mt-0.5">{cam.lotName}</div>
                    </div>
                    <div className="text-right">
                      <div className="text-xs text-muted-foreground">{cam.resolution} · {cam.fps}fps</div>
                      {cam.ipAddress && <div className="text-[10px] text-muted-foreground/70 font-mono">{cam.ipAddress}</div>}
                    </div>
                  </div>
                  <div className="text-xs text-muted-foreground mb-3">{cam.manufacturer} {cam.model && `· ${cam.model}`}</div>

                  {/* AI Badges */}
                  <div className="flex items-center gap-2 mb-3">
                    <button onClick={() => toggleAI(cam)} className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold transition-all border ${cam.aiEnabled ? "bg-purple-500/15 text-purple-400 border-purple-500/30 hover:bg-purple-500/25" : "bg-secondary text-muted-foreground border-border hover:bg-secondary/80"}`}>
                      <Cpu className="w-3 h-3" />AI {cam.aiEnabled ? "ON" : "OFF"}
                    </button>
                    <span className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold border ${cam.lprEnabled ? "bg-blue-500/15 text-blue-400 border-blue-500/30" : "bg-secondary text-muted-foreground border-border"}`}>
                      <ScanLine className="w-3 h-3" />LPR {cam.lprEnabled ? "ON" : "OFF"}
                    </span>
                    {cam.nightVision && <span className="flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold bg-amber-500/15 text-amber-400 border border-amber-500/30"><Eye className="w-3 h-3" />IR</span>}
                  </div>

                  {cam.streamConfigured && (
                    <div className="flex items-center gap-1 bg-secondary rounded-lg px-2 py-1.5 mb-3">
                      <Video className="w-3 h-3 text-muted-foreground shrink-0" />
                      <span className="text-[10px] text-muted-foreground">Đã cấu hình luồng riêng tư</span>
                    </div>
                  )}
                </div>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
      {filtered.length === 0 && (
        <div className="text-center py-16 text-muted-foreground"><Camera className="w-12 h-12 mx-auto mb-3 opacity-20" /><div className="text-sm">Không tìm thấy camera nào</div></div>
      )}

      {/* Add Modal */}
      <AnimatePresence>
        {showAdd && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={e => e.target === e.currentTarget && setShowAdd(false)}>
            <motion.div initial={{ scale: 0.95, y: 20 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.95, y: 20 }}
              className="bg-card border border-border rounded-3xl w-full max-w-lg p-6 shadow-2xl max-h-[90vh] overflow-y-auto">
              <div className="flex items-center justify-between mb-5">
                <h2 className="text-lg font-black">Thêm Camera Mới</h2>
                <button onClick={() => setShowAdd(false)} className="w-8 h-8 rounded-full bg-secondary flex items-center justify-center hover:bg-red-500/20 transition-all"><X className="w-4 h-4" /></button>
              </div>
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-bold text-muted-foreground mb-1.5 uppercase">Bãi Xe <span className="text-red-400">*</span></label>
                  <select value={form.lotId} onChange={e => setForm(p => ({ ...p, lotId: e.target.value }))} className="w-full bg-secondary border border-border rounded-xl px-3 py-2.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50">
                    <option value="">-- Chọn bãi xe --</option>
                    {lots.filter(l => l.status === "active").map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                  </select>
                </div>
                <div><label className="block text-xs font-bold text-muted-foreground mb-1.5 uppercase">Tên Camera <span className="text-red-400">*</span></label><input value={form.name} onChange={e => setForm(p => ({ ...p, name: e.target.value }))} placeholder="VD: Camera Cổng Vào Chính" className="w-full bg-secondary border border-border rounded-xl px-3 py-2.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50" /></div>
                <div className="grid grid-cols-2 gap-3">
                  <div><label className="block text-xs font-bold text-muted-foreground mb-1.5 uppercase">Vị Trí</label>
                    <select value={form.position} onChange={e => setForm(p => ({ ...p, position: e.target.value }))} className="w-full bg-secondary border border-border rounded-xl px-3 py-2.5 text-sm text-foreground focus:outline-none">
                      <option value="entry">Camera Vào</option><option value="exit">Camera Ra</option><option value="monitoring">Giám Sát</option><option value="overview">Tổng Quan</option>
                    </select></div>
                  <div><label className="block text-xs font-bold text-muted-foreground mb-1.5 uppercase">Độ Phân Giải</label>
                    <select value={form.resolution} onChange={e => setForm(p => ({ ...p, resolution: e.target.value }))} className="w-full bg-secondary border border-border rounded-xl px-3 py-2.5 text-sm text-foreground focus:outline-none">
                      <option value="720p">720p</option><option value="1080p">1080p Full HD</option><option value="2K">2K</option><option value="4K">4K Ultra HD</option>
                    </select></div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div><label className="block text-xs font-bold text-muted-foreground mb-1.5 uppercase">IP Address</label><input value={form.ipAddress} onChange={e => setForm(p => ({ ...p, ipAddress: e.target.value }))} placeholder="192.168.1.20" className="w-full bg-secondary border border-border rounded-xl px-3 py-2.5 text-sm text-foreground focus:outline-none" /></div>
                  <div><label className="block text-xs font-bold text-muted-foreground mb-1.5 uppercase">FPS</label><input type="number" value={form.fps} onChange={e => setForm(p => ({ ...p, fps: e.target.value }))} placeholder="25" className="w-full bg-secondary border border-border rounded-xl px-3 py-2.5 text-sm text-foreground focus:outline-none" /></div>
                </div>
                <div><label className="block text-xs font-bold text-muted-foreground mb-1.5 uppercase">RTSP URL</label><input value={form.rtspUrl} onChange={e => setForm(p => ({ ...p, rtspUrl: e.target.value }))} placeholder="rtsp://192.168.1.20:554/stream1" className="w-full bg-secondary border border-border rounded-xl px-3 py-2.5 text-sm text-foreground focus:outline-none" /></div>
                <div className="grid grid-cols-2 gap-3">
                  <div><label className="block text-xs font-bold text-muted-foreground mb-1.5 uppercase">Model</label><input value={form.model} onChange={e => setForm(p => ({ ...p, model: e.target.value }))} placeholder="DS-TCG205" className="w-full bg-secondary border border-border rounded-xl px-3 py-2.5 text-sm text-foreground focus:outline-none" /></div>
                  <div><label className="block text-xs font-bold text-muted-foreground mb-1.5 uppercase">Hãng SX</label><input value={form.manufacturer} onChange={e => setForm(p => ({ ...p, manufacturer: e.target.value }))} placeholder="Hikvision" className="w-full bg-secondary border border-border rounded-xl px-3 py-2.5 text-sm text-foreground focus:outline-none" /></div>
                </div>
                <div className="flex gap-4">
                  {[{ key: "aiEnabled", label: "AI Enabled" }, { key: "lprEnabled", label: "LPR Enabled" }, { key: "nightVision", label: "Night Vision" }].map(f => (
                    <label key={f.key} className="flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" checked={(form as any)[f.key]} onChange={e => setForm(p => ({ ...p, [f.key]: e.target.checked }))} className="w-4 h-4 rounded accent-primary" />
                      <span className="text-xs text-muted-foreground">{f.label}</span>
                    </label>
                  ))}
                </div>
              </div>
              <div className="flex gap-3 mt-6">
                <button onClick={() => setShowAdd(false)} className="flex-1 py-2.5 rounded-xl bg-secondary text-muted-foreground text-sm font-bold hover:bg-secondary/80 transition-all">Hủy</button>
                <button onClick={handleAdd} disabled={!form.lotId || !form.name} className="flex-1 py-2.5 rounded-xl bg-primary hover:bg-primary/90 text-white text-sm font-bold transition-all disabled:opacity-50">Thêm Camera</button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
