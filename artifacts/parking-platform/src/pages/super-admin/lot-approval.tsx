import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useQueryClient } from "@tanstack/react-query";
import { useListParkingLots } from "@workspace/api-client-react";
import {
  MapPin, Clock, CheckCircle, XCircle, ChevronDown, Building2,
  Car, Search, Check, X, Hash, AlertTriangle, RefreshCw, Users
} from "lucide-react";
import { format } from "date-fns";
import { LotReadiness } from "@/components/lot-readiness";

type UIStatus = "pending" | "approved" | "rejected";

function dbToUI(status: string): UIStatus {
  if (status === "active") return "approved";
  if (status === "rejected") return "rejected";
  if (status === "inactive" || status === "maintenance") return "approved";
  return "pending";
}

const STATUS_CFG: Record<UIStatus,{label:string;color:string;bg:string;border:string;dot:string;icon:any}> = {
  pending:  {label:"Chờ Duyệt", color:"text-amber-400",   bg:"bg-amber-500/10",   border:"border-amber-500/20",   dot:"bg-amber-400",   icon:Clock},
  approved: {label:"Đã Duyệt", color:"text-emerald-400", bg:"bg-emerald-500/10", border:"border-emerald-500/20", dot:"bg-emerald-400", icon:CheckCircle},
  rejected: {label:"Từ Chối",  color:"text-red-400",     bg:"bg-red-500/10",     border:"border-red-500/20",     dot:"bg-red-400",     icon:XCircle},
};

/** Official site code: derived from the lot id and stored by the server on approval. */
function lotCodeFor(id: number) { return `LOT-${String(id).padStart(6,"0")}`; }

function formatCreatedAt(value: unknown) {
  if (typeof value !== "string" && !(value instanceof Date)) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : format(date, "dd/MM/yyyy");
}

async function patchLotStatus(id: number, status: string, notes?: string) {
  const res = await fetch(`/api/parking-lots/${id}/status`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("parkos_token") ?? ""}` },
    body: JSON.stringify({ status, notes }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof body?.error === "string" ? body.error : "Không cập nhật được trạng thái bãi.");
  return body;
}

export default function SuperAdminLotApproval({ embedded = false }: { embedded?: boolean }) {
  const queryClient = useQueryClient();
  const { data: allLots = [], isLoading, refetch } = useListParkingLots() as any;
  const [expandedId,   setExpandedId]   = useState<number|null>(null);
  const [statusFilter, setStatusFilter] = useState<"all"|UIStatus>("all");
  const [search,       setSearch]       = useState("");
  const [rejectModal,  setRejectModal]  = useState<{id:number;name:string}|null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [actionLoading, setActionLoading] = useState<number|null>(null);
  const [localStatus, setLocalStatus] = useState<Record<number,UIStatus>>({});
  const [localNotes, setLocalNotes] = useState<Record<number,string>>({});
  const [lotIdMap, setLotIdMap] = useState<Record<number,string>>({});
  const [actionError, setActionError] = useState<string|null>(null);

  const lots = (allLots as any[]).map((l: any) => ({
    ...l,
    uiStatus: localStatus[l.id] ?? dbToUI(l.status),
    rejectReason: (localStatus[l.id] === "rejected" ? localNotes[l.id] : null) ?? (l.status === "rejected" ? l.notes : null),
    assignedLotId: lotIdMap[l.id] ?? l.siteCode ?? null,
  }));

  const filtered = lots.filter((r: any) =>
    (statusFilter === "all" || r.uiStatus === statusFilter) &&
    (r.name.toLowerCase().includes(search.toLowerCase()) ||
     (r.partnerName ?? "").toLowerCase().includes(search.toLowerCase()) ||
     r.city.toLowerCase().includes(search.toLowerCase()))
  );

  const pending  = lots.filter((r: any) => r.uiStatus === "pending").length;
  const approved = lots.filter((r: any) => r.uiStatus === "approved").length;
  const rejected = lots.filter((r: any) => r.uiStatus === "rejected").length;

  const handleApprove = async (id: number) => {
    setActionLoading(id);
    setActionError(null);
    try {
      const updated = await patchLotStatus(id, "active");
      setLocalStatus(p => ({ ...p, [id]: "approved" }));
      setLotIdMap(p => ({ ...p, [id]: updated.siteCode ?? lotCodeFor(id) }));
      queryClient.invalidateQueries({ queryKey: ["/api/parking-lots"] });
      queryClient.invalidateQueries({ queryKey: ["/api/dashboard/super-admin"] });
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Không duyệt được bãi.");
    } finally { setActionLoading(null); }
  };

  const handleReject = async () => {
    if (!rejectModal) return;
    if (rejectReason.trim().length < 8) { setActionError("Cần ghi lý do từ chối (tối thiểu 8 ký tự)."); return; }
    setActionLoading(rejectModal.id);
    setActionError(null);
    try {
      await patchLotStatus(rejectModal.id, "rejected", rejectReason.trim());
      setLocalStatus(p => ({ ...p, [rejectModal.id]: "rejected" }));
      setLocalNotes(p => ({ ...p, [rejectModal.id]: rejectReason.trim() }));
      queryClient.invalidateQueries({ queryKey: ["/api/parking-lots"] });
      queryClient.invalidateQueries({ queryKey: ["/api/dashboard/super-admin"] });
      setRejectModal(null); setRejectReason("");
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Không từ chối được bãi.");
    } finally { setActionLoading(null); }
  };

  return (
    <div className="space-y-5">
      {!embedded && <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-display font-black text-foreground">Phê Duyệt Bãi Đỗ Xe</h1>
          <p className="text-muted-foreground text-sm mt-0.5">Xét duyệt bãi xe mới do Partner Admin đăng ký — cấp LOT ID sau khi duyệt</p>
        </div>
        <button onClick={() => refetch()} className="flex items-center gap-2 px-4 py-2 bg-secondary hover:bg-secondary/70 border border-border rounded-xl text-sm font-bold text-muted-foreground transition-colors">
          <RefreshCw className="w-4 h-4"/>Làm Mới
        </button>
      </div>}

      {!embedded && <div className="grid grid-cols-3 gap-3">
        {[
          {label:"Chờ Xét Duyệt", val:pending,  color:"text-amber-400",   bg:"bg-amber-500/10 border-amber-500/20",   icon:Clock},
          {label:"Đã Cấp LOT ID", val:approved, color:"text-emerald-400", bg:"bg-emerald-500/10 border-emerald-500/20",icon:CheckCircle},
          {label:"Đã Từ Chối",    val:rejected, color:"text-red-400",     bg:"bg-red-500/10 border-red-500/20",        icon:XCircle},
        ].map(k=>(
          <div key={k.label} className={`border rounded-2xl p-4 flex items-center gap-4 ${k.bg}`}>
            <k.icon className={`w-8 h-8 ${k.color} shrink-0`}/>
            <div>
              <div className={`text-3xl font-black ${k.color}`}>{isLoading ? "..." : k.val}</div>
              <div className="text-xs text-muted-foreground mt-0.5">{k.label}</div>
            </div>
          </div>
        ))}
      </div>}

      {actionError && !rejectModal && <div role="alert" data-testid="lot-approval-error" className="flex items-start justify-between gap-3 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm font-semibold text-red-500">
        <span>{actionError}</span>
        <button type="button" onClick={()=>setActionError(null)} className="text-xs underline">Đóng</button>
      </div>}

      <div className="flex gap-3 flex-wrap">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground"/>
          <input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Tìm tên bãi, đối tác, thành phố..."
            className="w-full pl-11 pr-4 py-2.5 bg-card border border-border rounded-xl text-sm focus:outline-none focus:border-primary/50 text-foreground placeholder:text-muted-foreground transition-all"/>
        </div>
        <div className="flex gap-1.5">
          {(["all","pending","approved","rejected"] as const).map(s=>(
            <button key={s} onClick={()=>setStatusFilter(s)}
              className={`px-3 py-2 rounded-xl text-xs font-bold transition-all ${statusFilter===s?"bg-primary text-white":"bg-card border border-border text-muted-foreground hover:border-primary/40"}`}>
              {s==="all"?"Tất Cả":STATUS_CFG[s].label}
            </button>
          ))}
        </div>
      </div>

      {isLoading && (
        <div className="flex items-center justify-center py-16 text-muted-foreground text-sm gap-3">
          <RefreshCw className="w-5 h-5 animate-spin"/><span>Đang tải dữ liệu...</span>
        </div>
      )}
      {!isLoading && filtered.length === 0 && (
        <div className="text-center py-16 text-muted-foreground">
          <MapPin className="w-12 h-12 mx-auto mb-3 opacity-30"/>
          <p className="font-bold">Không có bãi xe nào</p>
          <p className="text-sm mt-1">Chưa có bãi xe nào {statusFilter==="pending"?"đang chờ duyệt":statusFilter==="approved"?"được duyệt":"bị từ chối"}</p>
        </div>
      )}

      <div className="space-y-3">
        {filtered.map((r: any) => {
          const sc      = STATUS_CFG[r.uiStatus as UIStatus];
          const SIcon   = sc.icon;
          const isOpen  = expandedId === r.id;
          const isProc  = actionLoading === r.id;

          return (
            <div key={r.id} className={`border rounded-2xl overflow-hidden transition-all duration-200 ${isOpen?"border-primary/40 shadow-[0_0_24px_hsl(var(--primary)/0.08)]":"border-border"} ${r.uiStatus==="pending"?"border-amber-500/30":""}`}>
              <button onClick={()=>setExpandedId(prev=>prev===r.id?null:r.id)}
                className={`w-full flex items-center gap-4 px-5 py-4 text-left hover:bg-secondary/20 transition-all ${isOpen?"bg-primary/5":""}`}>
                <div className={`w-12 h-12 rounded-2xl flex items-center justify-center border-2 shrink-0 ${sc.bg} ${sc.border}`}>
                  <MapPin className={`w-6 h-6 ${sc.color}`}/>
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-black text-foreground">{r.name}</span>
                    {r.assignedLotId && (
                      <span className="font-mono text-[9px] px-2 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 font-bold">{r.assignedLotId}</span>
                    )}
                    <span className={`flex items-center gap-1 text-[9px] font-bold px-2 py-0.5 rounded-full border ${sc.bg} ${sc.border} ${sc.color}`}>
                      <span className={`w-1.5 h-1.5 rounded-full ${sc.dot} ${r.uiStatus==="pending"?"animate-pulse":""}`}/>
                      {sc.label}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 text-xs text-muted-foreground mt-0.5">
                    <span className="flex items-center gap-1"><Building2 className="w-3 h-3"/>{r.partnerName ?? `Partner #${r.partnerId}`}</span>
                    <span className="flex items-center gap-1"><MapPin className="w-3 h-3"/>{r.city}</span>
                    <span className="flex items-center gap-1"><Clock className="w-3 h-3"/>
                      {formatCreatedAt(r.createdAt)}
                    </span>
                  </div>
                </div>
                <div className="hidden md:flex items-center gap-5 text-center shrink-0">
                  <div><div className="text-lg font-black text-foreground">{(r.capacity??0).toLocaleString("vi")}</div><div className="text-[10px] text-muted-foreground">Sức Chứa</div></div>
                  <div><div className="text-lg font-black text-foreground">{r.carCapacity??0}</div><div className="text-[10px] text-muted-foreground">Ô Tô</div></div>
                  <div><div className="text-lg font-black text-foreground">{r.motorbikeCapacity??0}</div><div className="text-[10px] text-muted-foreground">Xe Máy</div></div>
                </div>
                {r.uiStatus === "pending" && (
                  <div className="hidden md:flex gap-2 shrink-0" onClick={e=>e.stopPropagation()}>
                    <button onClick={()=>handleApprove(r.id)} disabled={isProc}
                      className="flex items-center gap-1.5 px-4 py-2 bg-emerald-500 hover:bg-emerald-600 disabled:opacity-50 text-white rounded-xl text-xs font-bold transition-colors">
                      {isProc ? <RefreshCw className="w-3.5 h-3.5 animate-spin"/> : <Check className="w-3.5 h-3.5"/>}Duyệt & cấp mã
                    </button>
                    <button onClick={()=>{setRejectModal({id:r.id,name:r.name});setRejectReason("");}}
                      className="flex items-center gap-1.5 px-3 py-2 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/20 rounded-xl text-xs font-bold transition-colors">
                      <X className="w-3.5 h-3.5"/>
                    </button>
                  </div>
                )}
                <ChevronDown className={`w-5 h-5 text-muted-foreground transition-transform duration-300 shrink-0 ${isOpen?"rotate-180":""}`}/>
              </button>

              <AnimatePresence>
                {isOpen && (
                  <motion.div initial={{height:0,opacity:0}} animate={{height:"auto",opacity:1}} exit={{height:0,opacity:0}} transition={{duration:0.25,ease:"easeOut"}}
                    className="overflow-hidden border-t border-border">
                    <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-5 bg-secondary/10">

                      {/* Col 1: Lot specs */}
                      <div className="space-y-4">
                        <h4 className="text-[10px] font-black text-muted-foreground uppercase tracking-wider mb-2">Thông Số Bãi Xe</h4>
                        <div className="space-y-1.5">
                          {[
                            {label:"Địa Chỉ",    val: r.address},
                            {label:"Thành Phố",  val: r.city},
                            {label:"Sức Chứa",   val: `${(r.capacity??0).toLocaleString("vi")} xe`},
                            {label:"  Ô Tô",     val: `${r.carCapacity??0} xe`},
                            {label:"  Xe Máy",   val: `${r.motorbikeCapacity??0} xe`},
                            {label:"Giờ Mở Cửa", val: `${r.openingHour ?? "06:00"} – ${r.closingHour ?? "22:00"}`},
                          ].map(f=>(
                            <div key={f.label} className="flex justify-between text-xs py-1.5 border-b border-border/30 last:border-0">
                              <span className="text-muted-foreground">{f.label}</span>
                              <span className="font-bold text-foreground">{f.val}</span>
                            </div>
                          ))}
                        </div>
                        {r.uiStatus === "rejected" && r.rejectReason && (
                          <div className="bg-red-500/10 border border-red-500/20 rounded-xl p-3 text-xs text-red-400">
                            <div className="flex items-center gap-1.5 font-bold mb-1"><AlertTriangle className="w-3 h-3"/>Lý Do Từ Chối</div>
                            {r.rejectReason}
                          </div>
                        )}
                      </div>

                      {/* Col 2: Actions */}
                      <div className="space-y-4">
                        {r.uiStatus === "pending" ? (
                          <>
                            <h4 className="text-[10px] font-black text-muted-foreground uppercase tracking-wider">Cấp mã bãi</h4>
                            <div className="bg-emerald-500/10 border border-emerald-500/20 rounded-xl p-4 text-center">
                              <div className="text-[10px] text-muted-foreground mb-1">Mã bãi sẽ được cấp khi duyệt</div>
                              <div className="font-mono font-black text-2xl text-emerald-400 flex items-center justify-center gap-2">
                                <Hash className="w-5 h-5"/>{lotCodeFor(r.id)}
                              </div>
                              <div className="text-[10px] text-muted-foreground mt-1">Mã cố định theo hồ sơ bãi, được lưu vào hệ thống.</div>
                            </div>
                            <button onClick={()=>handleApprove(r.id)} disabled={isProc}
                              className="w-full py-3 bg-emerald-500 hover:bg-emerald-600 disabled:opacity-50 text-white rounded-xl text-sm font-bold transition-colors flex items-center justify-center gap-2">
                              {isProc ? <RefreshCw className="w-4 h-4 animate-spin"/> : <CheckCircle className="w-4 h-4"/>}
                              Phê Duyệt & Cấp {lotCodeFor(r.id)}
                            </button>
                            <button onClick={()=>{setRejectModal({id:r.id,name:r.name});setRejectReason("");}}
                              className="w-full py-2.5 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/20 rounded-xl text-sm font-bold transition-colors flex items-center justify-center gap-2">
                              <XCircle className="w-4 h-4"/>Từ Chối
                            </button>
                          </>
                        ) : (
                          <>
                            <h4 className="text-[10px] font-black text-muted-foreground uppercase tracking-wider">Kết Quả</h4>
                            <div className={`rounded-xl p-4 border ${sc.bg} ${sc.border}`}>
                              <div className={`flex items-center gap-2 font-bold text-sm ${sc.color} mb-2`}>
                                <SIcon className="w-4 h-4"/>{sc.label}
                              </div>
                              {r.assignedLotId && (
                                <div className="font-mono font-black text-emerald-400 text-lg">{r.assignedLotId}</div>
                              )}
                              <div className="text-xs text-muted-foreground mt-2">
                                Cập nhật: <span className="font-bold text-foreground">
                                  {r.createdAt ? format(new Date(r.createdAt),"dd/MM/yyyy HH:mm") : "—"}
                                </span>
                              </div>
                            </div>
                            {r.uiStatus === "approved" && (
                              <div className="bg-emerald-500/10 border border-emerald-500/20 rounded-xl p-3 text-xs text-emerald-400">
                                ✓ Bãi xe đã được kích hoạt và tự tạo cổng cho từng làn vào/ra. Hoàn tất các mục còn thiếu bên dưới để bắt đầu nhận xe.
                              </div>
                            )}
                          </>
                        )}
                        <LotReadiness lotId={r.id} key={`${r.id}-${r.uiStatus}`} />
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          );
        })}
      </div>

      <AnimatePresence>
        {rejectModal && (
          <motion.div initial={{opacity:0}} animate={{opacity:1}} exit={{opacity:0}}
            className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
            <motion.div initial={{scale:0.9,opacity:0}} animate={{scale:1,opacity:1}} exit={{scale:0.9,opacity:0}}
              className="bg-card border border-border rounded-2xl p-6 w-full max-w-md shadow-2xl">
              <div className="flex items-center gap-3 mb-4">
                <div className="w-10 h-10 rounded-xl bg-red-500/10 border border-red-500/20 flex items-center justify-center">
                  <XCircle className="w-5 h-5 text-red-400"/>
                </div>
                <div>
                  <h3 className="font-black text-foreground">Từ Chối Bãi Xe</h3>
                  <p className="text-xs text-muted-foreground">{rejectModal.name}</p>
                </div>
              </div>
              <div className="space-y-3">
                <label className="text-sm font-bold text-foreground block">Lý Do Từ Chối *</label>
                <textarea rows={4} value={rejectReason} onChange={e=>setRejectReason(e.target.value)}
                  placeholder="Lý do cụ thể (sẽ ghi vào hồ sơ bãi xe)..."
                  className="w-full px-4 py-3 bg-secondary border border-border rounded-xl text-sm focus:outline-none focus:border-red-500/50 text-foreground placeholder:text-muted-foreground resize-none"/>
                <p className="mt-1 text-[11px] text-muted-foreground">Tối thiểu 8 ký tự · hiện có {rejectReason.trim().length}. Đối tác sẽ thấy lý do này.</p>
                {actionError && <p role="alert" className="mt-1 text-xs font-semibold text-red-400">{actionError}</p>}
                <div className="bg-amber-500/10 border border-amber-500/20 rounded-xl p-3 text-xs text-amber-400">
                  ⚠️ Lý do từ chối sẽ được lưu vào hồ sơ bãi xe.
                </div>
                <div className="flex gap-2">
                  <button onClick={()=>setRejectModal(null)}
                    className="flex-1 py-2.5 bg-secondary hover:bg-secondary/70 text-foreground rounded-xl text-sm font-bold transition-colors">Hủy</button>
                  <button onClick={handleReject} disabled={rejectReason.trim().length < 8 || actionLoading !== null} title="Lý do tối thiểu 8 ký tự"
                    className="flex-1 py-2.5 bg-red-500 hover:bg-red-600 disabled:opacity-50 text-white rounded-xl text-sm font-bold transition-colors flex items-center justify-center gap-2">
                    {actionLoading !== null ? <RefreshCw className="w-4 h-4 animate-spin"/> : <XCircle className="w-4 h-4"/>}
                    Xác Nhận Từ Chối
                  </button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
