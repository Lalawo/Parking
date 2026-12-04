import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { formatCurrency } from "@/lib/utils";
import { Tag, Plus, ChevronDown, Edit2, Car, Clock, Calendar, CheckCircle, CheckCircle2, Zap, Save, X, Copy, Trash2, RefreshCw } from "lucide-react";

const MOCK_PRICING = [
  { id: 1, name: "Xe Máy - Theo Giờ",     vehicleType: "motorbike", pricingType: "hourly",  pricePerHour: 5000,  pricePerDay: 50000,  pricePerMonth: null,    maxDailyPrice: 50000,  isDefault: true,  lotId: null, lotName: "Tất Cả Bãi",    description: "Áp dụng cho tất cả bãi, miễn phí 30 phút đầu", freeMinutes: 30 },
  { id: 2, name: "Ô Tô - Theo Giờ",       vehicleType: "car",       pricingType: "hourly",  pricePerHour: 15000, pricePerDay: 150000, pricePerMonth: null,    maxDailyPrice: 150000, isDefault: true,  lotId: null, lotName: "Tất Cả Bãi",    description: "Áp dụng cho tất cả bãi, miễn phí 30 phút đầu", freeMinutes: 30 },
  { id: 3, name: "Xe Tải - Theo Giờ",     vehicleType: "truck",     pricingType: "hourly",  pricePerHour: 25000, pricePerDay: 250000, pricePerMonth: null,    maxDailyPrice: 250000, isDefault: true,  lotId: null, lotName: "Tất Cả Bãi",    description: "Xe tải và xe thương mại", freeMinutes: 0 },
  { id: 4, name: "Xe Máy VIP - Vincom",   vehicleType: "motorbike", pricingType: "monthly", pricePerHour: null,  pricePerDay: null,   pricePerMonth: 500000,  maxDailyPrice: null,   isDefault: false, lotId: 1,   lotName: "Vincom Đống Đa", description: "Gói tháng cho xe máy, không giới hạn ra vào", freeMinutes: null },
  { id: 5, name: "Ô Tô VIP - Vincom",     vehicleType: "car",       pricingType: "monthly", pricePerHour: null,  pricePerDay: null,   pricePerMonth: 2000000, maxDailyPrice: null,   isDefault: false, lotId: 1,   lotName: "Vincom Đống Đa", description: "Gói tháng cho ô tô, ưu tiên Zone VIP", freeMinutes: null },
  { id: 6, name: "Xe Máy - Đêm (22h-6h)", vehicleType: "motorbike", pricingType: "hourly",  pricePerHour: 3000,  pricePerDay: null,   pricePerMonth: null,    maxDailyPrice: 30000,  isDefault: false, lotId: null, lotName: "Tất Cả Bãi",    description: "Giá đêm ưu đãi cho xe máy", freeMinutes: 0 },
  { id: 7, name: "Ô Tô - Đêm (22h-6h)",  vehicleType: "car",       pricingType: "hourly",  pricePerHour: 10000, pricePerDay: null,   pricePerMonth: null,    maxDailyPrice: 80000,  isDefault: false, lotId: null, lotName: "Tất Cả Bãi",    description: "Giá đêm ưu đãi cho ô tô", freeMinutes: 0 },
];

const V_CONFIG: Record<string,{label:string;emoji:string;color:string;bg:string;border:string}> = {
  car:       {label:"Ô Tô",   emoji:"🚗",color:"text-blue-400",   bg:"bg-blue-500/10",   border:"border-blue-500/20"},
  motorbike: {label:"Xe Máy",emoji:"🏍️",color:"text-emerald-400",bg:"bg-emerald-500/10",border:"border-emerald-500/20"},
  truck:     {label:"Xe Tải",emoji:"🚛",color:"text-orange-400", bg:"bg-orange-500/10", border:"border-orange-500/20"},
};
const P_CONFIG: Record<string,{label:string;icon:any;color:string}> = {
  hourly:  {label:"Theo Giờ",  icon:Clock,    color:"text-blue-400"},
  daily:   {label:"Theo Ngày", icon:Zap,      color:"text-yellow-400"},
  monthly: {label:"Theo Tháng",icon:Calendar, color:"text-violet-400"},
};

const VTYPES = ["Tất Cả","car","motorbike","truck"];
const PTYPES = ["Tất Cả","hourly","monthly"];

const LOTS_LIST = ["Tất Cả Bãi","Vincom Đống Đa","Royal City","Bitexco Financial","Lotte Center"];

export default function SuperAdminPricing() {
  const [vtFilter, setVtFilter]   = useState("Tất Cả");
  const [ptFilter, setPtFilter]   = useState("Tất Cả");
  const [expandedId, setExpandedId] = useState<number|null>(null);
  const [editingId,  setEditingId]  = useState<number|null>(null);
  const [editHour,   setEditHour]   = useState("");
  const [editDay,    setEditDay]    = useState("");
  const [editMonth,  setEditMonth]  = useState("");

  const [showAdd, setShowAdd] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved,  setSaved]  = useState(false);
  const [errs,   setErrs]   = useState<Record<string,boolean>>({});
  const [form, setForm] = useState({
    name:"", vehicleType:"car", pricingType:"hourly",
    pricePerHour:"15000", pricePerDay:"150000", pricePerMonth:"",
    maxDaily:"150000", freeMinutes:"30", lot:"Tất Cả Bãi", effectiveDate: new Date().toISOString().slice(0,10),
  });
  const setF = (k: keyof typeof form, v: string) => { setForm(p=>({...p,[k]:v})); setErrs(e=>({...e,[k]:false})); };
  const validate = () => { const e:Record<string,boolean>={}; if(!form.name.trim())e.name=true; if(form.pricingType==="hourly"&&!form.pricePerHour)e.pricePerHour=true; if(form.pricingType==="monthly"&&!form.pricePerMonth)e.pricePerMonth=true; setErrs(e); return !Object.keys(e).length; };
  const handleAdd = async () => {
    if(!validate())return; setSaving(true);
    await new Promise(r=>setTimeout(r,1200));
    setSaving(false); setSaved(true);
    setTimeout(()=>{ setSaved(false); setShowAdd(false); setForm({name:"",vehicleType:"car",pricingType:"hourly",pricePerHour:"15000",pricePerDay:"150000",pricePerMonth:"",maxDaily:"150000",freeMinutes:"30",lot:"Tất Cả Bãi",effectiveDate:new Date().toISOString().slice(0,10)}); },1600);
  };
  const fmtPreview = (v:string) => v ? `${parseInt(v).toLocaleString("vi")}₫` : "—";

  const filtered = MOCK_PRICING.filter(p =>
    (vtFilter==="Tất Cả" || p.vehicleType===vtFilter) &&
    (ptFilter==="Tất Cả" || p.pricingType===ptFilter)
  );

  const openEdit = (p: typeof MOCK_PRICING[0]) => {
    setEditingId(p.id);
    setEditHour(p.pricePerHour?.toString()||"");
    setEditDay(p.pricePerDay?.toString()||"");
    setEditMonth(p.pricePerMonth?.toString()||"");
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-display font-black text-foreground">Cấu Hình Bảng Giá</h1>
          <p className="text-muted-foreground text-sm mt-0.5">Nhấn vào quy tắc để xem chi tiết và chỉnh sửa</p>
        </div>
        <button onClick={()=>setShowAdd(true)} className="flex items-center gap-2 bg-primary hover:bg-primary/90 text-white px-4 py-2.5 rounded-xl text-sm font-bold shadow-lg shadow-primary/20 transition-colors">
          <Plus className="w-4 h-4" />Thêm Bảng Giá
        </button>
      </div>

      {/* ── Modal: Thêm Bảng Giá ─────────────────────────────────── */}
      <AnimatePresence>
        {showAdd && (
          <motion.div initial={{opacity:0}} animate={{opacity:1}} exit={{opacity:0}} transition={{duration:0.15}}
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
            onClick={e=>{ if(e.target===e.currentTarget)setShowAdd(false); }}>
            <motion.div initial={{scale:0.95,opacity:0}} animate={{scale:1,opacity:1}} exit={{scale:0.95,opacity:0}} transition={{duration:0.15}}
              className="bg-card border border-border rounded-2xl w-full max-w-xl max-h-[90vh] overflow-y-auto shadow-2xl">

              <div className="flex items-center justify-between p-5 border-b border-border sticky top-0 bg-card z-10">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-primary/10 flex items-center justify-center"><Tag className="w-5 h-5 text-primary"/></div>
                  <div>
                    <div className="font-black text-foreground text-base">Tạo Bảng Giá Mới</div>
                    <div className="text-[11px] text-muted-foreground">Cấu hình quy tắc tính phí cho phương tiện</div>
                  </div>
                </div>
                <button onClick={()=>setShowAdd(false)} className="w-8 h-8 rounded-xl hover:bg-secondary flex items-center justify-center text-muted-foreground"><X className="w-4 h-4"/></button>
              </div>

              {saved ? (
                <div className="flex flex-col items-center justify-center py-16 gap-3">
                  <motion.div initial={{scale:0}} animate={{scale:1}} transition={{type:"spring",stiffness:300}}>
                    <CheckCircle2 className="w-16 h-16 text-emerald-400"/>
                  </motion.div>
                  <div className="text-lg font-black text-foreground">Bảng Giá Đã Tạo!</div>
                  <div className="text-sm text-muted-foreground"><span className="text-foreground font-bold">{form.name}</span> đã được kích hoạt trong hệ thống</div>
                </div>
              ) : (
                <div className="p-5 space-y-5">
                  {/* Tên & áp dụng */}
                  <div>
                    <div className="text-[10px] font-black text-muted-foreground uppercase tracking-[0.15em] mb-3 flex items-center gap-2"><Tag className="w-3.5 h-3.5"/><span>Thông Tin Chung</span></div>
                    <div className="space-y-3">
                      <div>
                        <label className="block text-xs font-bold text-foreground mb-1.5">Tên Bảng Giá <span className="text-red-400">*</span></label>
                        <input value={form.name} onChange={e=>setF("name",e.target.value)} placeholder="VD: Ô Tô - Theo Giờ - Ban Đêm"
                          className={`w-full px-3 py-2.5 bg-background border rounded-xl text-sm focus:outline-none focus:border-primary/60 text-foreground transition-all ${errs.name?"border-red-500":"border-border"}`}/>
                        {errs.name && <div className="text-[10px] text-red-400 mt-1">Vui lòng nhập tên bảng giá</div>}
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-bold text-foreground mb-2">Loại Phương Tiện</label>
                          <div className="flex gap-2">
                            {[{k:"car",l:"🚗 Ô Tô"},{k:"motorbike",l:"🏍 Xe Máy"},{k:"truck",l:"🚛 Xe Tải"}].map(v=>(
                              <button key={v.k} onClick={()=>setF("vehicleType",v.k)}
                                className={`flex-1 py-2 rounded-xl text-xs font-bold border text-center transition-all ${form.vehicleType===v.k?"bg-primary/10 text-primary border-primary/40":"bg-background border-border text-muted-foreground"}`}>
                                {v.l}
                              </button>
                            ))}
                          </div>
                        </div>
                        <div>
                          <label className="block text-xs font-bold text-foreground mb-2">Loại Tính Phí</label>
                          <div className="flex gap-2">
                            {[{k:"hourly",l:"⏱ Giờ"},{k:"daily",l:"📅 Ngày"},{k:"monthly",l:"🗓 Tháng"}].map(t=>(
                              <button key={t.k} onClick={()=>setF("pricingType",t.k)}
                                className={`flex-1 py-2 rounded-xl text-xs font-bold border text-center transition-all ${form.pricingType===t.k?"bg-primary/10 text-primary border-primary/40":"bg-background border-border text-muted-foreground"}`}>
                                {t.l}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Mức giá */}
                  <div>
                    <div className="text-[10px] font-black text-muted-foreground uppercase tracking-[0.15em] mb-3 flex items-center gap-2"><Zap className="w-3.5 h-3.5"/><span>Cấu Hình Giá (VND)</span></div>
                    <div className="space-y-3">
                      {form.pricingType !== "monthly" && (
                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <label className="block text-xs font-bold text-foreground mb-1.5">Giá / Giờ <span className="text-red-400">*</span></label>
                            <input value={form.pricePerHour} onChange={e=>setF("pricePerHour",e.target.value)} type="number" min="0" step="1000" placeholder="15000"
                              className={`w-full px-3 py-2.5 bg-background border rounded-xl text-sm font-mono focus:outline-none focus:border-primary/60 text-foreground transition-all ${errs.pricePerHour?"border-red-500":"border-border"}`}/>
                            {form.pricePerHour && <div className="text-[10px] text-muted-foreground mt-1">{fmtPreview(form.pricePerHour)}/giờ</div>}
                          </div>
                          <div>
                            <label className="block text-xs font-bold text-foreground mb-1.5">Giá Tối Đa / Ngày</label>
                            <input value={form.maxDaily} onChange={e=>setF("maxDaily",e.target.value)} type="number" min="0" step="10000" placeholder="150000"
                              className="w-full px-3 py-2.5 bg-background border border-border rounded-xl text-sm font-mono focus:outline-none focus:border-primary/60 text-foreground transition-all"/>
                            {form.maxDaily && <div className="text-[10px] text-muted-foreground mt-1">Trần: {fmtPreview(form.maxDaily)}/ngày</div>}
                          </div>
                        </div>
                      )}
                      {form.pricingType === "monthly" && (
                        <div>
                          <label className="block text-xs font-bold text-foreground mb-1.5">Giá / Tháng <span className="text-red-400">*</span></label>
                          <input value={form.pricePerMonth} onChange={e=>setF("pricePerMonth",e.target.value)} type="number" min="0" step="50000" placeholder="500000"
                            className={`w-full px-3 py-2.5 bg-background border rounded-xl text-sm font-mono focus:outline-none focus:border-primary/60 text-foreground transition-all ${errs.pricePerMonth?"border-red-500":"border-border"}`}/>
                          {form.pricePerMonth && <div className="text-[10px] text-muted-foreground mt-1">{fmtPreview(form.pricePerMonth)}/tháng</div>}
                        </div>
                      )}
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-bold text-foreground mb-1.5">Miễn Phí (phút đầu)</label>
                          <div className="flex gap-2">
                            {["0","15","30","60"].map(v=>(
                              <button key={v} onClick={()=>setF("freeMinutes",v)}
                                className={`flex-1 py-2 rounded-xl text-xs font-bold border transition-all ${form.freeMinutes===v?"bg-emerald-500/10 text-emerald-400 border-emerald-500/40":"bg-background border-border text-muted-foreground"}`}>
                                {v}p
                              </button>
                            ))}
                          </div>
                        </div>
                        <div>
                          <label className="block text-xs font-bold text-foreground mb-1.5">Áp Dụng Bãi Xe</label>
                          <select value={form.lot} onChange={e=>setF("lot",e.target.value)}
                            className="w-full px-3 py-2.5 bg-background border border-border rounded-xl text-sm focus:outline-none focus:border-primary/60 text-foreground transition-all">
                            {LOTS_LIST.map(l=><option key={l}>{l}</option>)}
                          </select>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Ngày hiệu lực */}
                  <div>
                    <label className="block text-xs font-bold text-foreground mb-1.5">Ngày Bắt Đầu Hiệu Lực</label>
                    <div className="relative">
                      <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground"/>
                      <input value={form.effectiveDate} onChange={e=>setF("effectiveDate",e.target.value)} type="date"
                        className="w-full pl-9 pr-3 py-2.5 bg-background border border-border rounded-xl text-sm focus:outline-none focus:border-primary/60 text-foreground transition-all"/>
                    </div>
                  </div>

                  {/* Preview */}
                  <div className="bg-secondary/30 border border-border rounded-xl p-3 text-[11px]">
                    <div className="font-bold text-foreground mb-2">Xem Trước Quy Tắc</div>
                    <div className="grid grid-cols-2 gap-1 text-muted-foreground">
                      <div>📋 Tên: <span className="text-foreground">{form.name||"—"}</span></div>
                      <div>🚗 Loại xe: <span className="text-foreground">{form.vehicleType==="car"?"Ô Tô":form.vehicleType==="motorbike"?"Xe Máy":"Xe Tải"}</span></div>
                      <div>💰 Giá giờ: <span className="text-primary font-bold">{fmtPreview(form.pricePerHour)}</span></div>
                      <div>🏁 Trần ngày: <span className="text-foreground">{fmtPreview(form.maxDaily)}</span></div>
                      <div>🆓 Miễn phí: <span className="text-emerald-400">{form.freeMinutes} phút</span></div>
                      <div>📍 Bãi: <span className="text-foreground">{form.lot}</span></div>
                    </div>
                  </div>

                  <div className="flex gap-3 pt-2">
                    <button onClick={handleAdd} disabled={saving}
                      className="flex-1 flex items-center justify-center gap-2 py-2.5 bg-primary hover:bg-primary/90 disabled:opacity-60 text-white rounded-xl text-sm font-bold transition-all shadow-lg shadow-primary/20">
                      {saving ? <><RefreshCw className="w-4 h-4 animate-spin"/>Đang Lưu...</> : <><Tag className="w-4 h-4"/>Tạo Bảng Giá</>}
                    </button>
                    <button onClick={()=>setShowAdd(false)} className="px-5 py-2.5 bg-secondary hover:bg-secondary/70 text-foreground rounded-xl text-sm font-bold">Hủy</button>
                  </div>
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="grid grid-cols-3 gap-3">
        {[
          {label:"Giá Mặc Định",val:MOCK_PRICING.filter(p=>p.isDefault).length,  color:"text-primary",      bg:"bg-primary/10 border-primary/20"},
          {label:"Giá Tùy Chỉnh",val:MOCK_PRICING.filter(p=>!p.isDefault).length,color:"text-violet-400",   bg:"bg-violet-500/10 border-violet-500/20"},
          {label:"Tổng Quy Tắc", val:MOCK_PRICING.length,                        color:"text-foreground",   bg:"bg-secondary border-border"},
        ].map(k=>(
          <div key={k.label} className={`border rounded-2xl p-4 ${k.bg}`}>
            <div className={`text-2xl font-black ${k.color}`}>{k.val}</div>
            <div className="text-xs text-muted-foreground mt-0.5">{k.label}</div>
          </div>
        ))}
      </div>

      <div className="flex gap-3 flex-wrap">
        <div className="flex gap-1.5">
          {VTYPES.map(v=>(
            <button key={v} onClick={()=>setVtFilter(v)}
              className={`px-3 py-2 rounded-xl text-xs font-bold transition-all ${vtFilter===v?"bg-primary text-white":"bg-card border border-border text-muted-foreground hover:border-primary/40"}`}>
              {v==="Tất Cả"?"Tất Cả":V_CONFIG[v]?.emoji+" "+V_CONFIG[v]?.label}
            </button>
          ))}
        </div>
        <div className="flex gap-1.5">
          {PTYPES.map(p=>(
            <button key={p} onClick={()=>setPtFilter(p)}
              className={`px-3 py-2 rounded-xl text-xs font-bold transition-all ${ptFilter===p?"bg-primary text-white":"bg-card border border-border text-muted-foreground hover:border-primary/40"}`}>
              {p==="Tất Cả"?"Tất Cả":P_CONFIG[p]?.label}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-2">
        {filtered.map(p => {
          const isOpen    = expandedId === p.id;
          const isEditing = editingId  === p.id;
          const vc        = V_CONFIG[p.vehicleType];
          const pc        = P_CONFIG[p.pricingType];
          const PIcon     = pc?.icon || Clock;

          return (
            <div key={p.id} className={`border rounded-2xl overflow-hidden transition-all duration-200 ${isOpen?"border-primary/40 shadow-[0_0_20px_hsl(var(--primary)/0.07)]":"border-border"}`}>

              {/* ── Header row ── */}
              <button
                onClick={()=>{setExpandedId(prev=>prev===p.id?null:p.id);setEditingId(null);}}
                className={`w-full flex items-center gap-4 px-5 py-4 text-left hover:bg-secondary/20 transition-all ${isOpen?"bg-primary/5":""}`}
              >
                {/* Vehicle icon */}
                <div className={`w-12 h-12 rounded-2xl flex items-center justify-center text-2xl border-2 shrink-0 ${vc?.bg} ${vc?.border}`}>
                  {vc?.emoji}
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-black text-foreground">{p.name}</span>
                    {p.isDefault && (
                      <span className="text-[9px] px-2 py-0.5 rounded-full font-bold bg-primary/10 text-primary border border-primary/20">⭐ Mặc Định</span>
                    )}
                    <span className={`text-[9px] px-2 py-0.5 rounded-full font-bold border ${vc?.bg} ${vc?.border} ${vc?.color}`}>{vc?.label}</span>
                    <span className={`flex items-center gap-1 text-[9px] px-2 py-0.5 rounded-full font-bold bg-secondary border border-border ${pc?.color}`}>
                      <PIcon className="w-2.5 h-2.5"/>{pc?.label}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-muted-foreground mt-0.5">
                    <Tag className="w-3 h-3"/>{p.description}
                  </div>
                </div>

                {/* Price preview */}
                <div className="hidden md:flex items-center gap-5 text-center shrink-0">
                  {p.pricePerHour && (
                    <div>
                      <div className="text-sm font-black text-foreground">{formatCurrency(p.pricePerHour)}</div>
                      <div className="text-[10px] text-muted-foreground">/ giờ</div>
                    </div>
                  )}
                  {p.pricePerDay && (
                    <div>
                      <div className="text-sm font-black text-yellow-400">{formatCurrency(p.pricePerDay)}</div>
                      <div className="text-[10px] text-muted-foreground">/ ngày</div>
                    </div>
                  )}
                  {p.pricePerMonth && (
                    <div>
                      <div className="text-sm font-black text-violet-400">{formatCurrency(p.pricePerMonth)}</div>
                      <div className="text-[10px] text-muted-foreground">/ tháng</div>
                    </div>
                  )}
                  <div>
                    <div className="text-xs font-semibold text-muted-foreground">{p.lotName}</div>
                    <div className="text-[10px] text-muted-foreground">Phạm vi</div>
                  </div>
                </div>

                <ChevronDown className={`w-5 h-5 text-muted-foreground transition-transform duration-300 shrink-0 ${isOpen?"rotate-180":""}`}/>
              </button>

              {/* ── Expanded content ── */}
              <AnimatePresence>
                {isOpen && (
                  <motion.div
                    initial={{height:0,opacity:0}} animate={{height:"auto",opacity:1}} exit={{height:0,opacity:0}}
                    transition={{duration:0.25,ease:"easeOut"}}
                    className="overflow-hidden border-t border-border"
                  >
                    <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-5 bg-secondary/10">

                      {/* Col 1: Full detail / Edit form */}
                      <div className="space-y-4">
                        <div className="flex items-center justify-between">
                          <h4 className="text-[10px] font-black text-muted-foreground uppercase tracking-wider">
                            {isEditing?"✏️ Chỉnh Sửa Giá":"Chi Tiết Bảng Giá"}
                          </h4>
                          {!isEditing && (
                            <button onClick={()=>openEdit(p)}
                              className="flex items-center gap-1.5 text-xs font-bold text-primary hover:text-primary/80 transition-colors">
                              <Edit2 className="w-3 h-3"/>Chỉnh Sửa
                            </button>
                          )}
                        </div>

                        {!isEditing ? (
                          <div className="space-y-1.5">
                            {[
                              {label:"Giá / Giờ",         val:p.pricePerHour  ? formatCurrency(p.pricePerHour)  : "—"},
                              {label:"Giá / Ngày",         val:p.pricePerDay   ? formatCurrency(p.pricePerDay)   : "—"},
                              {label:"Giá / Tháng",        val:p.pricePerMonth ? formatCurrency(p.pricePerMonth) : "—"},
                              {label:"Giá Tối Đa / Ngày",  val:p.maxDailyPrice ? formatCurrency(p.maxDailyPrice) : "Không giới hạn"},
                              {label:"Miễn Phí",           val:p.freeMinutes && p.freeMinutes>0 ? `${p.freeMinutes} phút đầu` : "Không"},
                              {label:"Áp Dụng Cho",        val:p.lotName || "Tất Cả Bãi"},
                              {label:"Loại Quy Tắc",       val:p.isDefault?"⭐ Mặc Định":"Tùy Chỉnh"},
                            ].map(r=>(
                              <div key={r.label} className="flex items-center justify-between py-2.5 border-b border-border/40 last:border-0">
                                <span className="text-xs text-muted-foreground">{r.label}</span>
                                <span className="text-sm font-bold text-foreground">{r.val}</span>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="space-y-3">
                            {p.pricePerHour !== null && (
                              <div>
                                <label className="text-xs text-muted-foreground mb-1 block">Giá / Giờ (₫)</label>
                                <input type="number" value={editHour} onChange={e=>setEditHour(e.target.value)}
                                  className="w-full px-3 py-2.5 bg-card border border-border rounded-xl text-sm font-mono focus:outline-none focus:border-primary/50 text-foreground transition-all"/>
                              </div>
                            )}
                            {p.pricePerDay !== null && (
                              <div>
                                <label className="text-xs text-muted-foreground mb-1 block">Giá / Ngày (₫)</label>
                                <input type="number" value={editDay} onChange={e=>setEditDay(e.target.value)}
                                  className="w-full px-3 py-2.5 bg-card border border-border rounded-xl text-sm font-mono focus:outline-none focus:border-primary/50 text-foreground transition-all"/>
                              </div>
                            )}
                            {p.pricePerMonth !== null && (
                              <div>
                                <label className="text-xs text-muted-foreground mb-1 block">Giá / Tháng (₫)</label>
                                <input type="number" value={editMonth} onChange={e=>setEditMonth(e.target.value)}
                                  className="w-full px-3 py-2.5 bg-card border border-border rounded-xl text-sm font-mono focus:outline-none focus:border-primary/50 text-foreground transition-all"/>
                              </div>
                            )}
                            <div className="bg-primary/5 border border-primary/20 rounded-xl p-3 text-xs text-muted-foreground">
                              💡 Thay đổi sẽ áp dụng cho tất cả bãi liên kết với quy tắc giá này.
                            </div>
                            <div className="flex gap-2">
                              <button onClick={()=>setEditingId(null)}
                                className="flex-1 py-2.5 bg-secondary hover:bg-secondary/70 text-foreground rounded-xl text-xs font-bold transition-colors flex items-center justify-center gap-1">
                                <X className="w-3.5 h-3.5"/>Hủy
                              </button>
                              <button onClick={()=>setEditingId(null)}
                                className="flex-1 py-2.5 bg-primary hover:bg-primary/90 text-white rounded-xl text-xs font-bold transition-colors flex items-center justify-center gap-1">
                                <Save className="w-3.5 h-3.5"/>Lưu Thay Đổi
                              </button>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Col 2: Description + actions */}
                      <div className="space-y-4">
                        <div>
                          <h4 className="text-[10px] font-black text-muted-foreground uppercase tracking-wider mb-2">Mô Tả</h4>
                          <div className="bg-card rounded-xl p-4 border border-border/40 text-sm text-muted-foreground">
                            {p.description}
                          </div>
                        </div>

                        <div>
                          <h4 className="text-[10px] font-black text-muted-foreground uppercase tracking-wider mb-2">Phân Loại</h4>
                          <div className="flex flex-wrap gap-2">
                            <span className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border ${vc?.bg} ${vc?.border} ${vc?.color}`}>
                              {vc?.emoji} {vc?.label}
                            </span>
                            <span className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-secondary border border-border ${pc?.color}`}>
                              <PIcon className="w-3 h-3"/>{pc?.label}
                            </span>
                            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-secondary border border-border text-muted-foreground">
                              📍 {p.lotName}
                            </span>
                          </div>
                        </div>

                        {!isEditing && (
                          <div className="space-y-2">
                            <h4 className="text-[10px] font-black text-muted-foreground uppercase tracking-wider">Hành Động</h4>
                            <div className="grid grid-cols-2 gap-2">
                              <button onClick={()=>openEdit(p)}
                                className="py-2.5 bg-primary hover:bg-primary/90 text-white rounded-xl text-xs font-bold transition-colors flex items-center justify-center gap-1">
                                <Edit2 className="w-3.5 h-3.5"/>Chỉnh Sửa Giá
                              </button>
                              <button className="py-2.5 bg-secondary hover:bg-secondary/70 text-foreground rounded-xl text-xs font-bold transition-colors flex items-center justify-center gap-1">
                                <Copy className="w-3.5 h-3.5"/>Nhân Bản
                              </button>
                              {!p.isDefault && (
                                <button className="py-2.5 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 border border-emerald-500/20 rounded-xl text-xs font-bold transition-colors flex items-center justify-center gap-1 col-span-2">
                                  <CheckCircle className="w-3.5 h-3.5"/>Đặt Làm Mặc Định
                                </button>
                              )}
                              <button className="py-2.5 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/20 rounded-xl text-xs font-bold transition-colors flex items-center justify-center gap-1 col-span-2">
                                <Trash2 className="w-3.5 h-3.5"/>Xóa Quy Tắc
                              </button>
                            </div>
                          </div>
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
    </div>
  );
}
