import { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Cpu, Wifi, WifiOff, AlertTriangle, Activity, Server, RefreshCw, Plus, ChevronDown, ChevronUp, Thermometer, HardDrive, Zap, MapPin, Clock, CheckCircle2, X, Radio, Pencil } from "lucide-react";
import { useAuthStore } from "@/store/auth-store";

const API = import.meta.env.BASE_URL.replace(/\/$/, "");
function useToken() { const { token } = useAuthStore(); return token; }

function StatusBadge({ status }: { status: string }) {
  const cfg: Record<string, { label: string; color: string; dot: string; pulse?: boolean }> = {
    online: { label: "Trực Tuyến", color: "text-emerald-400", dot: "bg-emerald-400", pulse: true },
    offline: { label: "Ngoại Tuyến", color: "text-slate-400", dot: "bg-slate-400" },
    error: { label: "Lỗi", color: "text-red-400", dot: "bg-red-400", pulse: true },
    maintenance: { label: "Bảo Trì", color: "text-amber-400", dot: "bg-amber-400" },
  };
  const c = cfg[status] || cfg.offline;
  return (
    <span className={`flex items-center gap-1.5 text-[10px] font-bold ${c.color}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${c.dot} ${c.pulse ? "animate-pulse" : ""}`} />
      {c.label}
    </span>
  );
}

function GaugeBar({ value, max = 100, color }: { value: number; max?: number; color: string }) {
  const pct = Math.min((value / max) * 100, 100);
  const c = pct > 80 ? "bg-red-500" : pct > 60 ? "bg-amber-500" : color;
  return (
    <div className="flex items-center gap-2">
      <div className="flex-1 h-1.5 bg-secondary rounded-full overflow-hidden">
        <motion.div initial={{ width: 0 }} animate={{ width: `${pct}%` }} transition={{ duration: 0.8 }}
          className={`h-full rounded-full ${c}`} />
      </div>
      <span className="text-xs text-muted-foreground w-8 text-right">{value}%</span>
    </div>
  );
}

export default function IotGatewaysPage() {
  const token = useToken();
  const [gateways, setGateways] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [filterStatus, setFilterStatus] = useState("all");
  const [refreshing, setRefreshing] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [editingGateway, setEditingGateway] = useState<any | null>(null);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [formError, setFormError] = useState("");
  const [lots, setLots] = useState<any[]>([]);
  const emptyForm = { lotId: "", name: "", serialNumber: "", ipAddress: "", macAddress: "", firmwareVersion: "", model: "", manufacturer: "", mqttTopic: "" };
  const [form, setForm] = useState(emptyForm);

  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${token}` };

  const load = async (silent = false) => {
    if (!silent) setLoading(true);
    else setRefreshing(true);
    try {
      const [gwRes, lotRes] = await Promise.all([
        fetch(`${API}/api/iot-gateways`, { headers, cache: "no-store" }),
        fetch(`${API}/api/parking-lots`, { headers, cache: "no-store" }),
      ]);
      const [gatewayData, lotData] = await Promise.all([gwRes.json(), lotRes.json()]);
      if (!gwRes.ok) throw new Error(gatewayData.error ?? "Không tải được danh sách gateway.");
      if (!lotRes.ok) throw new Error(lotData.error ?? "Không tải được danh sách bãi.");
      if (!Array.isArray(gatewayData) || !Array.isArray(lotData)) throw new Error("Dữ liệu gateway hoặc bãi trả về không đúng định dạng.");
      setGateways(gatewayData);
      setLots(lotData);
      setLoadError("");
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Không tải được dữ liệu gateway.");
    } finally {
      setLoading(false); setRefreshing(false);
    }
  };

  useEffect(() => { load(); }, []);

  const openCreate = () => {
    setEditingGateway(null);
    setForm(emptyForm);
    setFormError("");
    setShowAdd(true);
  };

  const openEdit = (gateway: any) => {
    setEditingGateway(gateway);
    setForm({
      lotId: String(gateway.lotId), name: gateway.name ?? "", serialNumber: gateway.serialNumber ?? "",
      ipAddress: gateway.ipAddress ?? "", macAddress: gateway.macAddress ?? "",
      firmwareVersion: gateway.firmwareVersion ?? "", model: gateway.model ?? "",
      manufacturer: gateway.manufacturer ?? "", mqttTopic: gateway.mqttTopic ?? "",
    });
    setFormError("");
    setShowAdd(true);
  };

  const closeEditor = () => {
    if (saving) return;
    setShowAdd(false);
    setEditingGateway(null);
    setForm(emptyForm);
    setFormError("");
  };

  const handleSave = async () => {
    if (!form.lotId || !form.name.trim() || !form.serialNumber.trim()) return;
    setSaving(true);
    setFormError("");
    try {
      const payload = {
        name: form.name.trim(), serialNumber: form.serialNumber.trim(),
        ipAddress: form.ipAddress.trim() || null, macAddress: form.macAddress.trim() || null,
        firmwareVersion: form.firmwareVersion.trim(), model: form.model.trim() || null,
        manufacturer: form.manufacturer.trim(), mqttTopic: form.mqttTopic.trim() || null,
      };
      const response = await fetch(editingGateway
        ? `${API}/api/iot-gateways/${editingGateway.id}`
        : `${API}/api/iot-gateways`, {
        method: editingGateway ? "PATCH" : "POST",
        headers,
        body: JSON.stringify(editingGateway ? payload : { ...payload, lotId: Number(form.lotId) }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error ?? "Không lưu được cấu hình gateway.");
      setShowAdd(false);
      setEditingGateway(null);
      setForm(emptyForm);
      await load(true);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Không lưu được cấu hình gateway.");
    } finally {
      setSaving(false);
    }
  };

  const filtered = gateways.filter(g => filterStatus === "all" || g.status === filterStatus);
  const stats = { total: gateways.length, online: gateways.filter(g => g.status === "online").length, offline: gateways.filter(g => g.status === "offline").length, error: gateways.filter(g => g.status === "error").length };

  if (loading) return <div className="flex items-center justify-center h-64"><div className="w-8 h-8 rounded-full border-2 border-primary border-t-transparent animate-spin" /></div>;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-black text-foreground flex items-center gap-2"><Radio className="w-6 h-6 text-primary" />IoT Gateway</h1>
          <p className="text-sm text-muted-foreground mt-1">Quản lý gateway IoT kết nối thiết bị với cloud</p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={() => load(true)} disabled={refreshing} className="flex items-center gap-2 px-3 py-2 rounded-xl bg-secondary hover:bg-secondary/80 text-muted-foreground text-sm transition-all">
            <RefreshCw className={`w-4 h-4 ${refreshing ? "animate-spin" : ""}`} />Làm Mới
          </button>
          <button onClick={openCreate} className="flex items-center gap-2 px-4 py-2 rounded-xl bg-primary hover:bg-primary/90 text-white text-sm font-bold transition-all">
            <Plus className="w-4 h-4" />Thêm Gateway
          </button>
        </div>
      </div>
      <p className="rounded-xl border border-amber-500/25 bg-amber-500/5 px-4 py-3 text-xs leading-relaxed text-muted-foreground">
        Đây là hồ sơ đăng ký gateway. Gateway mới bắt đầu ở trạng thái ngoại tuyến; trạng thái online và số liệu CPU, RAM, nhiệt độ chỉ được ghi nhận từ heartbeat thiết bị, không được giả lập khi tạo hồ sơ.
      </p>
      {loadError && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-500/25 bg-red-500/5 px-4 py-3 text-sm text-red-600" role="alert">
        <span>{loadError}</span><button type="button" onClick={() => void load(true)} className="font-bold underline">Thử tải lại</button>
      </div>}

      {/* Stats */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {[
          { label: "Tổng Gateway", value: stats.total, color: "text-primary", bg: "bg-primary/10 border-primary/20", icon: Server },
          { label: "Trực Tuyến", value: stats.online, color: "text-emerald-400", bg: "bg-emerald-500/10 border-emerald-500/20", icon: Wifi },
          { label: "Lỗi", value: stats.error, color: "text-red-400", bg: "bg-red-500/10 border-red-500/20", icon: AlertTriangle },
          { label: "Ngoại Tuyến", value: stats.offline, color: "text-slate-400", bg: "bg-secondary border-border", icon: WifiOff },
        ].map((s) => (
          <motion.div key={s.label} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}
            className={`rounded-2xl border p-4 ${s.bg}`}>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs text-muted-foreground font-medium">{s.label}</span>
              <s.icon className={`w-4 h-4 ${s.color}`} />
            </div>
            <div className={`text-3xl font-black ${s.color}`}>{s.value}</div>
          </motion.div>
        ))}
      </div>

      {/* Filter */}
      <div className="flex gap-2">
        {["all", "online", "error", "offline", "maintenance"].map(f => (
          <button key={f} onClick={() => setFilterStatus(f)}
            className={`px-4 py-1.5 rounded-xl text-xs font-bold transition-all border ${filterStatus === f ? "bg-primary text-white border-primary" : "bg-secondary border-border text-muted-foreground hover:text-foreground"}`}>
            {f === "all" ? "Tất Cả" : f === "online" ? "Trực Tuyến" : f === "error" ? "Lỗi" : f === "offline" ? "Ngoại Tuyến" : "Bảo Trì"}
          </button>
        ))}
      </div>

      {/* Gateway list */}
      <div className="space-y-3">
        <AnimatePresence>
          {filtered.map((gw, idx) => {
            const isOpen = expandedId === gw.id;
            const uptimeHours = Math.floor(gw.uptime / 3600);
            return (
              <motion.div key={gw.id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: idx * 0.05 }}
                className="rounded-2xl border border-border bg-card overflow-hidden">
                <button onClick={() => setExpandedId(isOpen ? null : gw.id)}
                  className={`w-full flex items-center gap-4 px-5 py-4 text-left hover:bg-secondary/20 transition-all ${isOpen ? "bg-primary/5" : ""}`}>
                  <div className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 border-2 ${gw.status === "online" ? "bg-primary/10 border-primary/20" : gw.status === "error" ? "bg-red-500/10 border-red-500/20" : "bg-secondary border-border"}`}>
                    <Radio className={`w-5 h-5 ${gw.status === "online" ? "text-primary" : gw.status === "error" ? "text-red-400" : "text-muted-foreground"}`} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-3 flex-wrap">
                      <span className="font-black text-foreground">{gw.name}</span>
                      <StatusBadge status={gw.status} />
                      <span className="text-[10px] text-muted-foreground border border-border px-2 py-0.5 rounded-full">{gw.firmwareVersion || "Firmware chưa ghi nhận"}</span>
                    </div>
                    <div className="flex items-center gap-3 text-xs text-muted-foreground mt-1">
                      <span className="flex items-center gap-1"><MapPin className="w-3 h-3" />{gw.lotName}</span>
                      <span className="flex items-center gap-1"><Server className="w-3 h-3" />{gw.serialNumber}</span>
                      {gw.ipAddress && <span className="flex items-center gap-1"><Wifi className="w-3 h-3" />{gw.ipAddress}</span>}
                    </div>
                  </div>
                  <div className="flex items-center gap-6 shrink-0">
                    <div className="text-center">
                      <div className="text-lg font-black text-foreground">{gw.connectedDevices}</div>
                      <div className="text-[9px] text-muted-foreground uppercase">Thiết Bị</div>
                    </div>
                    {gw.status === "online" && (
                      <>
                        <div className="text-center">
                          <div className={`text-lg font-black ${gw.cpuUsage > 80 ? "text-red-400" : gw.cpuUsage > 60 ? "text-amber-400" : "text-foreground"}`}>{gw.cpuUsage}%</div>
                          <div className="text-[9px] text-muted-foreground uppercase">CPU</div>
                        </div>
                        <div className="text-center">
                          <div className={`text-lg font-black ${gw.temperature > 70 ? "text-red-400" : gw.temperature > 55 ? "text-amber-400" : "text-foreground"}`}>{gw.temperature}°C</div>
                          <div className="text-[9px] text-muted-foreground uppercase">Nhiệt Độ</div>
                        </div>
                      </>
                    )}
                    {isOpen ? <ChevronUp className="w-4 h-4 text-muted-foreground" /> : <ChevronDown className="w-4 h-4 text-muted-foreground" />}
                  </div>
                </button>

                <AnimatePresence>
                  {isOpen && (
                    <motion.div initial={{ height: 0 }} animate={{ height: "auto" }} exit={{ height: 0 }} className="overflow-hidden">
                      <div className="px-5 pb-5 border-t border-border pt-4 grid grid-cols-3 gap-6">
                        <div className="space-y-3">
                          <div className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Tài Nguyên Hệ Thống</div>
                          <div className="space-y-2">
                            <div><div className="flex items-center gap-1 text-xs text-muted-foreground mb-1"><Cpu className="w-3 h-3" />CPU</div><GaugeBar value={gw.cpuUsage} color="bg-primary" /></div>
                            <div><div className="flex items-center gap-1 text-xs text-muted-foreground mb-1"><HardDrive className="w-3 h-3" />Memory</div><GaugeBar value={gw.memoryUsage} color="bg-blue-500" /></div>
                            <div><div className="flex items-center gap-1 text-xs text-muted-foreground mb-1"><Thermometer className="w-3 h-3" />Nhiệt Độ</div><GaugeBar value={gw.temperature} max={100} color="bg-orange-500" /></div>
                          </div>
                        </div>
                        <div className="space-y-3">
                          <div className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Thông Tin Mạng</div>
                          <div className="space-y-2 text-sm">
                            {[
                              { label: "IP Address", value: gw.ipAddress || "N/A" },
                              { label: "MAC", value: gw.macAddress || "N/A" },
                              { label: "MQTT Topic", value: gw.mqttTopic || "N/A" },
                              { label: "Nhà sản xuất", value: gw.manufacturer || "Chưa ghi nhận" },
                              { label: "Model", value: gw.model || "Chưa ghi nhận" },
                            ].map(item => (
                              <div key={item.label} className="flex justify-between">
                                <span className="text-muted-foreground text-xs">{item.label}</span>
                                <span className="text-foreground font-mono text-xs">{item.value}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                        <div className="space-y-3">
                          <div className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Trạng Thái Kết Nối</div>
                          <div className="space-y-2 text-sm">
                            <div className="flex justify-between"><span className="text-muted-foreground text-xs">Uptime</span><span className="text-foreground text-xs font-medium">{gw.lastHeartbeat ? `${uptimeHours}h ${Math.floor((gw.uptime % 3600) / 60)}m` : "Chưa ghi nhận"}</span></div>
                            <div className="flex justify-between"><span className="text-muted-foreground text-xs">Thiết bị kết nối</span><span className="text-foreground text-xs font-bold">{gw.connectedDevices}</span></div>
                            <div className="flex justify-between"><span className="text-muted-foreground text-xs">Heartbeat gần nhất</span><span className="text-foreground text-xs">{gw.lastHeartbeat ? new Date(gw.lastHeartbeat).toLocaleString("vi-VN") : "Chưa ghi nhận"}</span></div>
                            <div className="flex justify-between"><span className="text-muted-foreground text-xs">Firmware</span><span className="text-emerald-400 text-xs font-bold">{gw.firmwareVersion || "Chưa ghi nhận"}</span></div>
                          </div>
                          <div className={`mt-3 px-3 py-2 rounded-xl text-xs font-bold text-center ${gw.status === "online" ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20" : gw.status === "error" ? "bg-red-500/10 text-red-400 border border-red-500/20" : "bg-secondary text-muted-foreground border border-border"}`}>
                            {gw.status === "online" ? "✓ Gateway đang hoạt động bình thường" : gw.status === "error" ? "⚠ Gateway cần kiểm tra ngay" : "○ Gateway ngoại tuyến"}
                          </div>
                           <button type="button" onClick={() => openEdit(gw)} className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-border px-3 py-2 text-xs font-bold hover:bg-secondary">
                             <Pencil className="h-3.5 w-3.5" />Chỉnh sửa hồ sơ cấu hình
                           </button>
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </motion.div>
            );
          })}
        </AnimatePresence>
        {filtered.length === 0 && (
          <div className="text-center py-16 text-muted-foreground">
            <Radio className="w-12 h-12 mx-auto mb-3 opacity-20" />
            <div className="text-sm">Không có gateway nào</div>
          </div>
        )}
      </div>

      {/* Add Modal */}
      <AnimatePresence>
        {showAdd && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={(e) => e.target === e.currentTarget && closeEditor()}>
            <motion.div initial={{ scale: 0.95, y: 20 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.95, y: 20 }}
              className="bg-card border border-border rounded-3xl w-full max-w-md p-6 shadow-2xl">
              <div className="flex items-center justify-between mb-5">
                <h2 className="text-lg font-black">{editingGateway ? `Sửa gateway #${editingGateway.id}` : "Đăng ký IoT Gateway"}</h2>
                <button type="button" onClick={closeEditor} disabled={saving} className="w-8 h-8 rounded-full bg-secondary flex items-center justify-center hover:bg-red-500/20 transition-all disabled:opacity-50"><X className="w-4 h-4" /></button>
              </div>
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-bold text-muted-foreground mb-1.5 uppercase">Bãi Xe <span className="text-red-400">*</span></label>
                   <select value={form.lotId} onChange={e => setForm(p => ({ ...p, lotId: e.target.value }))} disabled={Boolean(editingGateway)} className="w-full bg-secondary border border-border rounded-xl px-3 py-2.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50 disabled:opacity-60">
                    <option value="">-- Chọn bãi xe --</option>
                    {lots.filter(l => l.status === "active").map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                  </select>
                </div>
                {[
                   { key: "name", label: "Tên Gateway", placeholder: "Tên trên nhãn thiết bị", required: true },
                   { key: "serialNumber", label: "Serial Number", placeholder: "Số serial trên nhãn thiết bị", required: true },
                   { key: "manufacturer", label: "Nhà sản xuất", placeholder: "Theo nhãn hoặc tài liệu thiết bị" },
                   { key: "model", label: "Model", placeholder: "Model trên nhãn thiết bị" },
                   { key: "ipAddress", label: "IP Address", placeholder: "Địa chỉ IP nội bộ (nếu đã cấp)" },
                   { key: "macAddress", label: "MAC", placeholder: "Địa chỉ MAC (nếu có)" },
                   { key: "firmwareVersion", label: "Firmware", placeholder: "Phiên bản đọc từ thiết bị" },
                   { key: "mqttTopic", label: "MQTT Topic", placeholder: "Chỉ điền nếu gateway đã được cấu hình" },
                ].map(f => (
                  <div key={f.key}>
                    <label className="block text-xs font-bold text-muted-foreground mb-1.5 uppercase">{f.label} {f.required && <span className="text-red-400">*</span>}</label>
                     <input value={(form as any)[f.key]} onChange={e => setForm(p => ({ ...p, [f.key]: e.target.value }))}
                       placeholder={f.placeholder} required={f.required} disabled={Boolean(editingGateway && f.key === "serialNumber")} maxLength={f.key === "mqttTopic" ? 255 : 120} className="w-full bg-secondary border border-border rounded-xl px-3 py-2.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50 disabled:opacity-60" />
                  </div>
                ))}
                 <p className="rounded-lg bg-secondary/70 p-3 text-xs leading-relaxed text-muted-foreground">Không nhập bí mật MQTT, mật khẩu hoặc khóa riêng tại đây. Trường chưa đọc được từ thiết bị hãy để trống; trạng thái sức khỏe không được đặt thủ công.</p>
                 {formError && <p role="alert" className="rounded-lg border border-red-500/25 bg-red-500/5 p-3 text-sm text-red-600">{formError}</p>}
              </div>
              <div className="flex gap-3 mt-6">
                 <button type="button" onClick={closeEditor} disabled={saving} className="flex-1 py-2.5 rounded-xl bg-secondary text-muted-foreground text-sm font-bold hover:bg-secondary/80 transition-all disabled:opacity-50">Hủy</button>
                 <button type="button" onClick={handleSave} disabled={saving || !form.lotId || !form.name.trim() || !form.serialNumber.trim()}
                   className="flex-1 py-2.5 rounded-xl bg-primary hover:bg-primary/90 text-white text-sm font-bold transition-all disabled:opacity-50">{saving ? "Đang lưu…" : editingGateway ? "Lưu thay đổi" : "Đăng ký gateway"}</button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
