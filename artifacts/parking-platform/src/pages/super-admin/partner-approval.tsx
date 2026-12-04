import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useQueryClient } from "@tanstack/react-query";
import { useListPartners } from "@workspace/api-client-react";
import {
  Building2, Clock, CheckCircle, XCircle, ChevronDown,
  Phone, Mail, Globe, MapPin, FileText, Users, Car,
  AlertTriangle, Search, Check, X, MessageSquare, RefreshCw
} from "lucide-react";
import { format } from "date-fns";
import { formatCurrency } from "@/lib/utils";

type UIStatus = "pending" | "approved" | "rejected";

function dbToUI(status: string): UIStatus {
  if (status === "active") return "approved";
  if (status === "rejected" || status === "suspended") return "rejected";
  return "pending";
}

const STATUS_CFG: Record<UIStatus,{label:string;color:string;bg:string;border:string;dot:string;icon:any}> = {
  pending:  {label:"Chờ Duyệt", color:"text-amber-400",   bg:"bg-amber-500/10",   border:"border-amber-500/20",   dot:"bg-amber-400",   icon:Clock},
  approved: {label:"Đã Duyệt", color:"text-emerald-400", bg:"bg-emerald-500/10", border:"border-emerald-500/20", dot:"bg-emerald-400", icon:CheckCircle},
  rejected: {label:"Từ Chối",  color:"text-red-400",     bg:"bg-red-500/10",     border:"border-red-500/20",     dot:"bg-red-400",     icon:XCircle},
};

async function patchPartnerStatus(id: number, status: string, notes?: string) {
  const res = await fetch(`/api/partners/${id}/status`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("parkos_token") ?? ""}` },
    body: JSON.stringify({ status, notes }),
  });
  if (!res.ok) throw new Error("Failed to update status");
  return res.json();
}

export default function SuperAdminPartnerApproval({ embedded = false }: { embedded?: boolean }) {
  const queryClient = useQueryClient();
  const { data: allPartners = [], isLoading, refetch } = useListPartners() as any;
  const [expandedId,  setExpandedId]  = useState<number|null>(null);
  const [statusFilter,setStatusFilter]= useState<"all"|UIStatus>("all");
  const [search,      setSearch]      = useState("");
  const [rejectModal, setRejectModal] = useState<{id:number;name:string}|null>(null);
  const [rejectReason,setRejectReason]= useState("");
  const [actionLoading, setActionLoading] = useState<number|null>(null);
  const [localStatus, setLocalStatus] = useState<Record<number,UIStatus>>({});
  const [localNotes, setLocalNotes] = useState<Record<number,string>>({});

  const partners = (allPartners as any[]).map((p: any) => ({
    ...p,
    uiStatus: localStatus[p.id] ?? dbToUI(p.status),
    contactName: p.contactPerson,
    contactPhone: p.phone,
    contactEmail: p.email,
    revenueShare: p.commissionRate ?? 15,
    rejectReason: (localStatus[p.id] === "rejected" ? localNotes[p.id] : null) ?? (p.status === "rejected" || p.status === "suspended" ? p.notes : null),
    submittedAt: p.createdAt,
  }));

  const filtered = partners.filter((r: any) =>
    (statusFilter === "all" || r.uiStatus === statusFilter) &&
    (r.companyName.toLowerCase().includes(search.toLowerCase()) ||
     r.city.toLowerCase().includes(search.toLowerCase()) ||
     r.contactPerson.toLowerCase().includes(search.toLowerCase()))
  );

  const pending  = partners.filter((r: any) => r.uiStatus === "pending").length;
  const approved = partners.filter((r: any) => r.uiStatus === "approved").length;
  const rejected = partners.filter((r: any) => r.uiStatus === "rejected").length;

  const handleApprove = async (id: number) => {
    setActionLoading(id);
    try {
      await patchPartnerStatus(id, "active");
      setLocalStatus(p => ({ ...p, [id]: "approved" }));
      queryClient.invalidateQueries({ queryKey: ["/api/partners"] });
      queryClient.invalidateQueries({ queryKey: ["/api/dashboard/super-admin"] });
    } finally { setActionLoading(null); }
  };

  const handleReject = async () => {
    if (!rejectModal) return;
    setActionLoading(rejectModal.id);
    try {
      await patchPartnerStatus(rejectModal.id, "rejected", rejectReason);
      setLocalStatus(p => ({ ...p, [rejectModal.id]: "rejected" }));
      setLocalNotes(p => ({ ...p, [rejectModal.id]: rejectReason }));
      queryClient.invalidateQueries({ queryKey: ["/api/partners"] });
      queryClient.invalidateQueries({ queryKey: ["/api/dashboard/super-admin"] });
      setRejectModal(null); setRejectReason("");
    } finally { setActionLoading(null); }
  };

  return (
    <div className="space-y-5">
      {!embedded && <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-display font-black text-foreground">Phê Duyệt Đối Tác</h1>
          <p className="text-muted-foreground text-sm mt-0.5">Xét duyệt yêu cầu tham gia platform từ các đối tác mới</p>
        </div>
        <button onClick={() => refetch()} className="flex items-center gap-2 px-4 py-2 bg-secondary hover:bg-secondary/70 border border-border rounded-xl text-sm font-bold text-muted-foreground transition-colors">
          <RefreshCw className="w-4 h-4"/>Làm Mới
        </button>
      </div>}

      {/* KPIs */}
      {!embedded && <div className="grid grid-cols-3 gap-3">
        {[
          {label:"Chờ Xét Duyệt",val:pending,   color:"text-amber-400",   bg:"bg-amber-500/10 border-amber-500/20",   icon:Clock},
          {label:"Đã Phê Duyệt", val:approved,  color:"text-emerald-400", bg:"bg-emerald-500/10 border-emerald-500/20",icon:CheckCircle},
          {label:"Đã Từ Chối",   val:rejected,  color:"text-red-400",     bg:"bg-red-500/10 border-red-500/20",        icon:XCircle},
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

      {/* Filters */}
      <div className="flex gap-3 flex-wrap">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground"/>
          <input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Tìm công ty, thành phố, người liên hệ..."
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

      {/* Loading/empty */}
      {isLoading && (
        <div className="flex items-center justify-center py-16 text-muted-foreground text-sm gap-3">
          <RefreshCw className="w-5 h-5 animate-spin"/><span>Đang tải dữ liệu...</span>
        </div>
      )}
      {!isLoading && filtered.length === 0 && (
        <div className="text-center py-16 text-muted-foreground">
          <Building2 className="w-12 h-12 mx-auto mb-3 opacity-30"/>
          <p className="font-bold">Không có yêu cầu nào</p>
          <p className="text-sm mt-1">Chưa có đối tác nào {statusFilter==="pending"?"đang chờ duyệt":statusFilter==="approved"?"được duyệt":"bị từ chối"}</p>
        </div>
      )}

      {/* Request list */}
      <div className="space-y-3">
        {filtered.map((r: any) => {
          const sc    = STATUS_CFG[r.uiStatus as UIStatus];
          const SIcon = sc.icon;
          const isOpen = expandedId === r.id;
          const isProcessing = actionLoading === r.id;

          return (
            <div key={r.id} className={`border rounded-2xl overflow-hidden transition-all duration-200 ${isOpen?"border-primary/40 shadow-[0_0_24px_hsl(var(--primary)/0.08)]":"border-border"} ${r.uiStatus==="pending"?"border-amber-500/30":""}`}>

              {/* Header */}
              <button onClick={()=>setExpandedId(prev=>prev===r.id?null:r.id)}
                className={`w-full flex items-center gap-4 px-5 py-4 text-left hover:bg-secondary/20 transition-all ${isOpen?"bg-primary/5":""}`}>
                <div className={`w-12 h-12 rounded-2xl flex items-center justify-center text-xl font-black border-2 shrink-0 ${sc.bg} ${sc.border}`}>
                  {r.companyName.charAt(0)}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-black text-foreground">{r.companyName}</span>
                    <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-secondary border border-border text-muted-foreground">{r.taxCode}</span>
                    <span className={`flex items-center gap-1 text-[9px] font-bold px-2 py-0.5 rounded-full border ${sc.bg} ${sc.border} ${sc.color}`}>
                      <span className={`w-1.5 h-1.5 rounded-full ${sc.dot} ${r.uiStatus==="pending"?"animate-pulse":""}`}/>
                      {sc.label}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 text-xs text-muted-foreground mt-0.5">
                    <span className="flex items-center gap-1"><MapPin className="w-3 h-3"/>{r.city}</span>
                    <span className="flex items-center gap-1"><Users className="w-3 h-3"/>{r.contactPerson}</span>
                    <span className="flex items-center gap-1"><Clock className="w-3 h-3"/>
                      {r.createdAt ? format(new Date(r.createdAt),"dd/MM/yyyy") : "—"}
                    </span>
                  </div>
                </div>
                <div className="hidden md:flex items-center gap-5 text-center shrink-0">
                  <div><div className="text-sm font-black text-violet-400">{r.revenueShare}%</div><div className="text-[10px] text-muted-foreground">Hoa Hồng</div></div>
                  <div><div className="text-lg font-black text-foreground">{r.totalParkingLots}</div><div className="text-[10px] text-muted-foreground">Bãi Xe</div></div>
                  <div><div className="text-lg font-black text-foreground">{r.totalStaff}</div><div className="text-[10px] text-muted-foreground">Nhân Viên</div></div>
                </div>
                {r.uiStatus === "pending" && (
                  <div className="hidden md:flex gap-2 shrink-0" onClick={e=>e.stopPropagation()}>
                    <button onClick={()=>handleApprove(r.id)} disabled={isProcessing}
                      className="flex items-center gap-1.5 px-4 py-2 bg-emerald-500 hover:bg-emerald-600 disabled:opacity-50 text-white rounded-xl text-xs font-bold transition-colors">
                      {isProcessing ? <RefreshCw className="w-3.5 h-3.5 animate-spin"/> : <Check className="w-3.5 h-3.5"/>}Duyệt
                    </button>
                    <button onClick={()=>{setRejectModal({id:r.id,name:r.companyName});setRejectReason("");}}
                      className="flex items-center gap-1.5 px-3 py-2 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/20 rounded-xl text-xs font-bold transition-colors">
                      <X className="w-3.5 h-3.5"/>Từ Chối
                    </button>
                  </div>
                )}
                <ChevronDown className={`w-5 h-5 text-muted-foreground transition-transform duration-300 shrink-0 ${isOpen?"rotate-180":""}`}/>
              </button>

              {/* Expanded */}
              <AnimatePresence>
                {isOpen && (
                  <motion.div initial={{height:0,opacity:0}} animate={{height:"auto",opacity:1}} exit={{height:0,opacity:0}} transition={{duration:0.25,ease:"easeOut"}}
                    className="overflow-hidden border-t border-border">
                    <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-5 bg-secondary/10">

                      {/* Col 1: Company + contact */}
                      <div className="space-y-4">
                        <div>
                          <h4 className="text-[10px] font-black text-muted-foreground uppercase tracking-wider mb-2">Thông Tin Công Ty</h4>
                          <div className="space-y-2">
                            {[
                              {icon:FileText, label:"Mã Số Thuế", val:r.taxCode},
                              {icon:MapPin,   label:"Địa Chỉ",   val:r.address},
                              {icon:Building2,label:"Thành Phố", val:r.city},
                            ].map(f=>(
                              <div key={f.label} className="flex items-start gap-2 text-xs">
                                <f.icon className="w-3.5 h-3.5 text-primary/60 shrink-0 mt-0.5"/>
                                <span className="text-muted-foreground w-24 shrink-0">{f.label}</span>
                                <span className="text-foreground font-semibold">{f.val}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                        <div>
                          <h4 className="text-[10px] font-black text-muted-foreground uppercase tracking-wider mb-2">Người Liên Hệ</h4>
                          <div className="space-y-2">
                            {[
                              {icon:Users, label:"Họ Tên",      val:r.contactPerson},
                              {icon:Phone, label:"Điện Thoại",  val:r.phone},
                              {icon:Mail,  label:"Email",        val:r.email},
                            ].map(f=>(
                              <div key={f.label} className="flex items-center gap-2 text-xs">
                                <f.icon className="w-3.5 h-3.5 text-primary/60 shrink-0"/>
                                <span className="text-muted-foreground w-24 shrink-0">{f.label}</span>
                                <span className="text-foreground font-semibold">{f.val}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                        {r.notes && r.uiStatus !== "rejected" && (
                          <div className="bg-blue-500/10 border border-blue-500/20 rounded-xl p-3 text-xs text-blue-300">
                            <div className="flex items-center gap-1.5 font-bold mb-1"><MessageSquare className="w-3 h-3"/>Ghi Chú</div>
                            {r.notes}
                          </div>
                        )}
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
                            <h4 className="text-[10px] font-black text-muted-foreground uppercase tracking-wider">Xét Duyệt</h4>
                            <div className="space-y-2.5">
                              <div className="bg-card border border-border rounded-xl p-3">
                                <div className="grid grid-cols-2 gap-3 text-xs">
                                  <div><span className="text-muted-foreground">Hoa hồng:</span> <span className="font-black text-violet-400">{r.revenueShare}%</span></div>
                                  <div><span className="text-muted-foreground">Bãi xe:</span> <span className="font-black text-foreground">{r.totalParkingLots}</span></div>
                                  <div><span className="text-muted-foreground">Nhân viên:</span> <span className="font-black text-foreground">{r.totalStaff}</span></div>
                                  <div><span className="text-muted-foreground">Doanh thu:</span> <span className="font-black text-emerald-400">{formatCurrency(r.revenueThisMonth ?? 0)}</span></div>
                                </div>
                              </div>
                              <button onClick={()=>handleApprove(r.id)} disabled={isProcessing}
                                className="w-full py-3 bg-emerald-500 hover:bg-emerald-600 disabled:opacity-50 text-white rounded-xl text-sm font-bold transition-colors flex items-center justify-center gap-2">
                                {isProcessing ? <RefreshCw className="w-4 h-4 animate-spin"/> : <CheckCircle className="w-4 h-4"/>}
                                Phê Duyệt Đối Tác
                              </button>
                              <button onClick={()=>{setRejectModal({id:r.id,name:r.companyName});setRejectReason("");}}
                                className="w-full py-2.5 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/20 rounded-xl text-sm font-bold transition-colors flex items-center justify-center gap-2">
                                <XCircle className="w-4 h-4"/>Từ Chối
                              </button>
                            </div>
                          </>
                        ) : (
                          <>
                            <h4 className="text-[10px] font-black text-muted-foreground uppercase tracking-wider">Kết Quả Xét Duyệt</h4>
                            <div className={`rounded-xl p-4 border ${sc.bg} ${sc.border}`}>
                              <div className={`flex items-center gap-2 font-bold text-sm ${sc.color} mb-2`}>
                                <SIcon className="w-4 h-4"/>{sc.label}
                              </div>
                              <div className="text-xs text-muted-foreground">
                                Cập nhật: <span className="font-bold text-foreground">{r.createdAt ? format(new Date(r.createdAt),"HH:mm dd/MM/yyyy") : "—"}</span>
                              </div>
                            </div>
                            {r.uiStatus === "approved" && (
                              <div className="bg-emerald-500/10 border border-emerald-500/20 rounded-xl p-3 text-xs text-emerald-400">
                                ✓ Đối tác đã được kích hoạt. Partner Admin có thể đăng nhập và quản lý bãi xe.
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          );
        })}
      </div>

      {/* Reject reason modal */}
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
                  <h3 className="font-black text-foreground">Từ Chối Đối Tác</h3>
                  <p className="text-xs text-muted-foreground">{rejectModal.name}</p>
                </div>
              </div>
              <div className="space-y-3">
                <label className="text-sm font-bold text-foreground block">Lý Do Từ Chối *</label>
                <textarea rows={4} value={rejectReason} onChange={e=>setRejectReason(e.target.value)}
                  placeholder="Nhập lý do cụ thể để thông báo cho đối tác..."
                  className="w-full px-4 py-3 bg-secondary border border-border rounded-xl text-sm focus:outline-none focus:border-red-500/50 text-foreground placeholder:text-muted-foreground resize-none"/>
                <div className="bg-amber-500/10 border border-amber-500/20 rounded-xl p-3 text-xs text-amber-400">
                  ⚠️ Lý do từ chối sẽ được lưu vào hồ sơ đối tác.
                </div>
                <div className="flex gap-2">
                  <button onClick={()=>setRejectModal(null)}
                    className="flex-1 py-2.5 bg-secondary hover:bg-secondary/70 text-foreground rounded-xl text-sm font-bold transition-colors">
                    Hủy
                  </button>
                  <button onClick={handleReject} disabled={!rejectReason.trim() || actionLoading !== null}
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
