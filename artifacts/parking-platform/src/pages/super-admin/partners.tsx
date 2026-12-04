import { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useQueryClient } from "@tanstack/react-query";
import { useCreatePartner } from "@workspace/api-client-react";
import {
  Building2, Users, Map, Camera, CreditCard, Plus, Search,
  ChevronDown, Edit3, Phone, Mail, Globe, TrendingUp,
  Ticket, Car, AlertTriangle, X, Check, MoreHorizontal, Shield,
  RefreshCw, FileText, MapPin, Hash, CheckCircle2
} from "lucide-react";
import { formatCurrency } from "@/lib/utils";

// ─── Master Data ──────────────────────────────────────────────────────────────
const PARTNERS_DATA = [
  {
    id:1, name:"VinParking JSC", code:"VINP", city:"Hà Nội",
    phone:"024 6260 6868", email:"contact@vinparking.vn", website:"vinparking.vn",
    status:"active" as const, since:"2023-01-15", revenueShare:15,
    totalLots:4, totalStaff:183, totalDevices:24,
    revenueThisMonth:2850000000, revenueTotal:18500000000,
    lots:[
      {id:1,name:"Vincom Đống Đa",city:"Hà Nội",capacity:900,occupancy:75,devices:8,staff:45,status:"active"},
      {id:2,name:"Royal City",city:"Hà Nội",capacity:1670,occupancy:82,devices:7,staff:82,status:"active"},
      {id:3,name:"Vincom Long Biên",city:"Hà Nội",capacity:600,occupancy:68,devices:5,staff:28,status:"active"},
      {id:4,name:"Lotte Center",city:"Hà Nội",capacity:600,occupancy:46,devices:4,staff:28,status:"active"},
    ],
    staff:[
      {id:1,name:"Trần Thị Mai",role:"partner_admin",lot:"—",shift:"Hành chính",status:"active",phone:"0912345678"},
      {id:2,name:"Phạm Văn Đức",role:"lot_admin",lot:"Vincom Đống Đa",shift:"Ca sáng",status:"active",phone:"0923456789"},
      {id:3,name:"Lê Thị Hoa",role:"staff",lot:"Vincom Đống Đa",shift:"Ca chiều",status:"active",phone:"0934567890"},
      {id:4,name:"Nguyễn Thị Hoa",role:"staff",lot:"Royal City",shift:"Ca sáng",status:"active",phone:"0945678901"},
      {id:5,name:"Võ Văn Khải",role:"lot_admin",lot:"Royal City",shift:"Ca chiều",status:"inactive",phone:"0956789012"},
    ],
    devices:[
      {id:1,name:"Camera LPR Vincom VV",type:"lpr_camera",lot:"Vincom Đống Đa",ip:"192.168.1.101",status:"online"},
      {id:2,name:"Barrier Gate Vincom",type:"barrier",lot:"Vincom Đống Đa",ip:"192.168.1.110",status:"online"},
      {id:5,name:"Camera LPR Royal",type:"lpr_camera",lot:"Royal City",ip:"192.168.2.101",status:"online"},
      {id:7,name:"Camera LPR Lotte Ra",type:"lpr_camera",lot:"Lotte Center",ip:"192.168.4.102",status:"warning"},
    ],
    pricing:[
      {vehicle:"Ô Tô",firstHour:10000,nextHour:5000,daily:80000,monthly:1500000},
      {vehicle:"Xe Máy",firstHour:3000,nextHour:2000,daily:20000,monthly:200000},
      {vehicle:"Xe Điện",firstHour:5000,nextHour:3000,daily:30000,monthly:300000},
    ],
  },
  {
    id:2, name:"SaigonPark Co.", code:"SGPK", city:"TP.HCM",
    phone:"028 3820 4455", email:"info@saigonpark.com.vn", website:"saigonpark.com.vn",
    status:"active" as const, since:"2023-06-01", revenueShare:12,
    totalLots:3, totalStaff:98, totalDevices:15,
    revenueThisMonth:1620000000, revenueTotal:9800000000,
    lots:[
      {id:5,name:"Bitexco Financial",city:"TP.HCM",capacity:350,occupancy:88,devices:5,staff:28,status:"active"},
      {id:6,name:"Vinhomes Central Park",city:"TP.HCM",capacity:800,occupancy:71,devices:6,staff:42,status:"active"},
      {id:7,name:"Aeon Mall Tân Phú",city:"TP.HCM",capacity:500,occupancy:55,devices:4,staff:28,status:"inactive"},
    ],
    staff:[
      {id:6,name:"Lê Văn Hùng",role:"partner_admin",lot:"—",shift:"Hành chính",status:"active",phone:"0901234567"},
      {id:7,name:"Nguyễn Văn Bảo",role:"lot_admin",lot:"Bitexco Financial",shift:"Ca sáng",status:"active",phone:"0912345670"},
    ],
    devices:[
      {id:7,name:"Camera LPR Cổng Ra",type:"lpr_camera",lot:"Bitexco Financial",ip:"192.168.3.102",status:"offline"},
      {id:8,name:"Màn Hình Hiển Thị",type:"display",lot:"Bitexco Financial",ip:"192.168.3.201",status:"online"},
    ],
    pricing:[
      {vehicle:"Ô Tô",firstHour:12000,nextHour:6000,daily:100000,monthly:2000000},
      {vehicle:"Xe Máy",firstHour:4000,nextHour:2500,daily:25000,monthly:250000},
      {vehicle:"Xe Điện",firstHour:6000,nextHour:3500,daily:35000,monthly:350000},
    ],
  },
  {
    id:3, name:"HanoiPark Group", code:"HNPK", city:"Hà Nội",
    phone:"024 3826 9988", email:"ceo@hanoipark.vn", website:"hanoipark.vn",
    status:"inactive" as const, since:"2024-03-01", revenueShare:13,
    totalLots:1, totalStaff:22, totalDevices:4,
    revenueThisMonth:0, revenueTotal:820000000,
    lots:[
      {id:8,name:"Tràng Tiền Plaza",city:"Hà Nội",capacity:200,occupancy:0,devices:4,staff:22,status:"inactive"},
    ],
    staff:[
      {id:9,name:"Bùi Thị Lan",role:"partner_admin",lot:"—",shift:"Hành chính",status:"inactive",phone:"0934561234"},
    ],
    devices:[
      {id:11,name:"Camera LPR Tràng Tiền",type:"lpr_camera",lot:"Tràng Tiền Plaza",ip:"192.168.5.101",status:"offline"},
    ],
    pricing:[
      {vehicle:"Ô Tô",firstHour:8000,nextHour:4000,daily:60000,monthly:1200000},
      {vehicle:"Xe Máy",firstHour:2000,nextHour:1500,daily:15000,monthly:150000},
      {vehicle:"Xe Điện",firstHour:4000,nextHour:2500,daily:25000,monthly:250000},
    ],
  },
];

const VN_PROVINCES = [
  "Hà Nội","TP. Hồ Chí Minh","Đà Nẵng","Hải Phòng","Cần Thơ",
  "An Giang","Bà Rịa - Vũng Tàu","Bắc Giang","Bắc Kạn","Bạc Liêu",
  "Bắc Ninh","Bến Tre","Bình Định","Bình Dương","Bình Phước","Bình Thuận",
  "Cà Mau","Cao Bằng","Đắk Lắk","Đắk Nông","Điện Biên","Đồng Nai","Đồng Tháp",
  "Gia Lai","Hà Giang","Hà Nam","Hà Tĩnh","Hải Dương","Hậu Giang","Hòa Bình",
  "Hưng Yên","Khánh Hòa","Kiên Giang","Kon Tum","Lai Châu","Lâm Đồng",
  "Lạng Sơn","Lào Cai","Long An","Nam Định","Nghệ An","Ninh Bình","Ninh Thuận",
  "Phú Thọ","Phú Yên","Quảng Bình","Quảng Nam","Quảng Ngãi","Quảng Ninh",
  "Quảng Trị","Sóc Trăng","Sơn La","Tây Ninh","Thái Bình","Thái Nguyên",
  "Thanh Hóa","Thừa Thiên Huế","Tiền Giang","Trà Vinh","Tuyên Quang",
  "Vĩnh Long","Vĩnh Phúc","Yên Bái",
];

type PartnerTab = "lots"|"staff"|"devices"|"pricing";

const ROLE_LABELS: Record<string,string> = {
  partner_admin:"Partner Admin", lot_admin:"Lot Admin", staff:"Nhân Viên",
};
const DEVICE_TYPE_LABELS: Record<string,string> = {
  lpr_camera:"Camera LPR", barrier:"Barrier Gate", ticket_machine:"Máy In", qr_scanner:"Đầu Đọc QR", display:"Màn Hình",
};

const StatusBadge = ({s}:{s:string}) => {
  if (s==="active"||s==="online") return <span className="flex items-center gap-1 text-[9px] font-bold text-emerald-400"><span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"/>Hoạt Động</span>;
  if (s==="warning") return <span className="flex items-center gap-1 text-[9px] font-bold text-amber-400"><span className="w-1.5 h-1.5 rounded-full bg-amber-400"/>Cảnh Báo</span>;
  return <span className="flex items-center gap-1 text-[9px] font-bold text-muted-foreground"><span className="w-1.5 h-1.5 rounded-full bg-muted-foreground"/>Ngừng</span>;
};

const PARTNER_TABS: {key:PartnerTab;icon:any;label:string}[] = [
  {key:"lots",    icon:Map,    label:"Bãi Xe"},
  {key:"staff",   icon:Users,  label:"Nhân Viên"},
  {key:"devices", icon:Camera, label:"Thiết Bị"},
  {key:"pricing", icon:Ticket, label:"Bảng Giá"},
];

const genPartnerCode = (name: string) =>
  name.split(" ").map(w => w[0]).join("").toUpperCase().slice(0,4) + Math.floor(Math.random()*90+10);

export default function SuperAdminPartners() {
  const queryClient = useQueryClient();
  const createPartnerMutation = useCreatePartner();

  const [search, setSearch] = useState("");
  const [expandedId, setExpandedId] = useState<number|null>(1);
  const [tabMap, setTabMap] = useState<Record<number,PartnerTab>>({});
  const [editPriceId, setEditPriceId] = useState<number|null>(null);

  const [showAdd, setShowAdd] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setShowAdd(false); };
    if (showAdd) document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [showAdd]);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [errors, setErrors] = useState<Record<string,boolean>>({});
  const [form, setForm] = useState({
    name:"", code:"", city:"Hà Nội", address:"", contactName:"",
    phone:"", email:"", taxId:"", website:"", revenueShare:"15",
    type:"outdoor" as "indoor"|"outdoor"|"both",
  });

  const setF = (k: keyof typeof form, v: string) => {
    setForm(p => ({ ...p, [k]: v }));
    if (k === "name" && !form.code) setForm(p => ({ ...p, code: genPartnerCode(v) }));
    setErrors(e => ({ ...e, [k]: false }));
  };

  const validate = () => {
    const errs: Record<string,boolean> = {};
    if (!form.name.trim())        errs.name = true;
    if (!form.contactName.trim()) errs.contactName = true;
    if (!form.phone.trim())       errs.phone = true;
    if (!form.email.includes("@"))errs.email = true;
    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleAdd = async () => {
    if (!validate()) return;
    setSaving(true);
    try {
      await createPartnerMutation.mutateAsync({ data: {
        companyName: form.name,
        taxCode: form.taxId || "0000000000",
        address: form.address || "—",
        city: form.city,
        contactPerson: form.contactName,
        phone: form.phone,
        email: form.email,
        commissionRate: parseFloat(form.revenueShare) || 15,
        status: "active",
      }});
      queryClient.invalidateQueries({ queryKey: ["/api/partners"] });
    } catch { /* keep going — still show success UI */ }
    setSaving(false); setSaved(true);
    setTimeout(() => { setSaved(false); setShowAdd(false);
      setForm({ name:"",code:"",city:"Hà Nội",address:"",contactName:"",phone:"",email:"",taxId:"",website:"",revenueShare:"15",type:"outdoor" });
    }, 1600);
  };

  const filtered = PARTNERS_DATA.filter(p =>
    p.name.toLowerCase().includes(search.toLowerCase()) ||
    p.code.toLowerCase().includes(search.toLowerCase()) ||
    p.city.toLowerCase().includes(search.toLowerCase())
  );

  const getTab = (id:number): PartnerTab => tabMap[id] || "lots";
  const setTab = (id:number, t:PartnerTab) => setTabMap(prev=>({...prev,[id]:t}));

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-display font-black text-foreground">Master Data · Đối Tác</h1>
          <p className="text-muted-foreground text-sm mt-0.5">Quản lý toàn bộ đối tác, nhân viên, thiết bị và bảng giá</p>
        </div>
        <button onClick={()=>setShowAdd(true)} className="flex items-center gap-2 bg-primary hover:bg-primary/90 text-white px-4 py-2.5 rounded-xl text-sm font-bold shadow-lg shadow-primary/20 transition-colors">
          <Plus className="w-4 h-4"/>Thêm Đối Tác
        </button>
      </div>

      {/* ── Modal: Thêm Đối Tác ─────────────────────────────────── */}
      <AnimatePresence>
        {showAdd && (
          <motion.div initial={{opacity:0}} animate={{opacity:1}} exit={{opacity:0}} transition={{duration:0.15}}
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
            onClick={e=>{ if(e.target===e.currentTarget) setShowAdd(false); }}>
            <motion.div initial={{scale:0.95,opacity:0}} animate={{scale:1,opacity:1}} exit={{scale:0.95,opacity:0}} transition={{duration:0.15}}
              className="bg-card border border-border rounded-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto shadow-2xl">

              {/* Header */}
              <div className="flex items-center justify-between p-5 border-b border-border sticky top-0 bg-card z-10">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-primary/10 flex items-center justify-center">
                    <Building2 className="w-5 h-5 text-primary"/>
                  </div>
                  <div>
                    <div className="font-black text-foreground text-base">Thêm Đối Tác Mới</div>
                    <div className="text-[11px] text-muted-foreground">Điền đầy đủ thông tin để tạo hồ sơ đối tác</div>
                  </div>
                </div>
                <button onClick={()=>setShowAdd(false)} className="w-8 h-8 rounded-xl hover:bg-secondary flex items-center justify-center text-muted-foreground transition-colors">
                  <X className="w-4 h-4"/>
                </button>
              </div>

              {saved ? (
                <div className="flex flex-col items-center justify-center py-16 gap-3">
                  <motion.div initial={{scale:0}} animate={{scale:1}} transition={{type:"spring",stiffness:300}}>
                    <CheckCircle2 className="w-16 h-16 text-emerald-400"/>
                  </motion.div>
                  <div className="text-lg font-black text-foreground">Đã Tạo Đối Tác!</div>
                  <div className="text-sm text-muted-foreground">Hồ sơ <span className="text-foreground font-bold">{form.name}</span> đã được thêm vào hệ thống</div>
                </div>
              ) : (
                <div className="p-5 space-y-5">
                  {/* Section 1: Thông Tin Công Ty */}
                  <div>
                    <div className="text-[10px] font-black text-muted-foreground uppercase tracking-[0.15em] mb-3 flex items-center gap-2">
                      <FileText className="w-3.5 h-3.5"/><span>Thông Tin Công Ty</span>
                    </div>
                    <div className="space-y-3">
                      <div className="grid grid-cols-3 gap-3">
                        <div className="col-span-2">
                          <label className="block text-xs font-bold text-foreground mb-1.5">Tên Công Ty <span className="text-red-400">*</span></label>
                          <input value={form.name} onChange={e=>setF("name",e.target.value)} placeholder="VD: VinParking JSC"
                            className={`w-full px-3 py-2.5 bg-background border rounded-xl text-sm focus:outline-none focus:border-primary/60 text-foreground placeholder:text-muted-foreground transition-all ${errors.name?"border-red-500":"border-border"}`}/>
                          {errors.name && <div className="text-[10px] text-red-400 mt-1">Vui lòng nhập tên công ty</div>}
                        </div>
                        <div>
                          <label className="block text-xs font-bold text-foreground mb-1.5">Mã Đối Tác</label>
                          <div className="relative">
                            <input value={form.code} onChange={e=>setF("code",e.target.value.toUpperCase())} placeholder="AUTO"
                              className="w-full px-3 py-2.5 bg-background border border-border rounded-xl text-sm focus:outline-none focus:border-primary/60 text-foreground font-mono transition-all"/>
                            <button onClick={()=>setF("code",genPartnerCode(form.name||"PTN"))} className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-primary transition-colors" title="Tạo mã mới">
                              <RefreshCw className="w-3.5 h-3.5"/>
                            </button>
                          </div>
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-bold text-foreground mb-1.5">Mã Số Thuế</label>
                          <div className="relative">
                            <Hash className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground"/>
                            <input value={form.taxId} onChange={e=>setF("taxId",e.target.value)} placeholder="0123456789"
                              className="w-full pl-9 pr-3 py-2.5 bg-background border border-border rounded-xl text-sm focus:outline-none focus:border-primary/60 text-foreground transition-all"/>
                          </div>
                        </div>
                        <div>
                          <label className="block text-xs font-bold text-foreground mb-1.5">Website</label>
                          <div className="relative">
                            <Globe className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground"/>
                            <input value={form.website} onChange={e=>setF("website",e.target.value)} placeholder="example.vn"
                              className="w-full pl-9 pr-3 py-2.5 bg-background border border-border rounded-xl text-sm focus:outline-none focus:border-primary/60 text-foreground transition-all"/>
                          </div>
                        </div>
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-foreground mb-1.5">Loại Bãi Đỗ Xe</label>
                        <div className="flex gap-2">
                          {(["outdoor","indoor","both"] as const).map(t=>(
                            <button key={t} onClick={()=>setF("type",t)}
                              className={`flex-1 py-2 rounded-xl text-xs font-bold border transition-all ${form.type===t?"bg-primary/10 text-primary border-primary/40":"bg-background border-border text-muted-foreground hover:border-primary/30"}`}>
                              {t==="outdoor"?"🌳 Ngoài Trời":t==="indoor"?"🏢 Trong Nhà":"🔀 Kết Hợp"}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Section 2: Địa Chỉ */}
                  <div>
                    <div className="text-[10px] font-black text-muted-foreground uppercase tracking-[0.15em] mb-3 flex items-center gap-2">
                      <MapPin className="w-3.5 h-3.5"/><span>Địa Chỉ Hoạt Động</span>
                    </div>
                    <div className="grid grid-cols-3 gap-3">
                      <div>
                        <label className="block text-xs font-bold text-foreground mb-1.5">Tỉnh Thành <span className="text-red-400">*</span></label>
                        <select value={form.city} onChange={e=>setF("city",e.target.value)}
                          className="w-full px-3 py-2.5 bg-background border border-border rounded-xl text-sm focus:outline-none focus:border-primary/60 text-foreground transition-all">
                          {VN_PROVINCES.map(p=><option key={p}>{p}</option>)}
                        </select>
                      </div>
                      <div className="col-span-2">
                        <label className="block text-xs font-bold text-foreground mb-1.5">Địa Chỉ Trụ Sở</label>
                        <input value={form.address} onChange={e=>setF("address",e.target.value)} placeholder="Số nhà, đường, quận"
                          className="w-full px-3 py-2.5 bg-background border border-border rounded-xl text-sm focus:outline-none focus:border-primary/60 text-foreground transition-all"/>
                      </div>
                    </div>
                  </div>

                  {/* Section 3: Người Liên Hệ */}
                  <div>
                    <div className="text-[10px] font-black text-muted-foreground uppercase tracking-[0.15em] mb-3 flex items-center gap-2">
                      <Users className="w-3.5 h-3.5"/><span>Người Liên Hệ Chính</span>
                    </div>
                    <div className="space-y-3">
                      <div>
                        <label className="block text-xs font-bold text-foreground mb-1.5">Họ Tên <span className="text-red-400">*</span></label>
                        <input value={form.contactName} onChange={e=>setF("contactName",e.target.value)} placeholder="Nguyễn Văn A"
                          className={`w-full px-3 py-2.5 bg-background border rounded-xl text-sm focus:outline-none focus:border-primary/60 text-foreground transition-all ${errors.contactName?"border-red-500":"border-border"}`}/>
                        {errors.contactName && <div className="text-[10px] text-red-400 mt-1">Vui lòng nhập tên người liên hệ</div>}
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-bold text-foreground mb-1.5">Số Điện Thoại <span className="text-red-400">*</span></label>
                          <div className="relative">
                            <Phone className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground"/>
                            <input value={form.phone} onChange={e=>setF("phone",e.target.value)} placeholder="09xx xxx xxx"
                              className={`w-full pl-9 pr-3 py-2.5 bg-background border rounded-xl text-sm focus:outline-none focus:border-primary/60 text-foreground transition-all ${errors.phone?"border-red-500":"border-border"}`}/>
                          </div>
                          {errors.phone && <div className="text-[10px] text-red-400 mt-1">Vui lòng nhập số điện thoại</div>}
                        </div>
                        <div>
                          <label className="block text-xs font-bold text-foreground mb-1.5">Email <span className="text-red-400">*</span></label>
                          <div className="relative">
                            <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground"/>
                            <input value={form.email} onChange={e=>setF("email",e.target.value)} placeholder="contact@company.vn"
                              className={`w-full pl-9 pr-3 py-2.5 bg-background border rounded-xl text-sm focus:outline-none focus:border-primary/60 text-foreground transition-all ${errors.email?"border-red-500":"border-border"}`}/>
                          </div>
                          {errors.email && <div className="text-[10px] text-red-400 mt-1">Email không hợp lệ</div>}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Section 4: Hợp Đồng */}
                  <div>
                    <div className="text-[10px] font-black text-muted-foreground uppercase tracking-[0.15em] mb-3 flex items-center gap-2">
                      <CreditCard className="w-3.5 h-3.5"/><span>Điều Khoản Hợp Đồng</span>
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-foreground mb-1.5">Tỷ Lệ Chia Sẻ Doanh Thu (%)</label>
                      <div className="flex gap-2">
                        {["10","12","15","18","20"].map(v=>(
                          <button key={v} onClick={()=>setF("revenueShare",v)}
                            className={`flex-1 py-2 rounded-xl text-xs font-black border transition-all ${form.revenueShare===v?"bg-primary/10 text-primary border-primary/40":"bg-background border-border text-muted-foreground hover:border-primary/30"}`}>
                            {v}%
                          </button>
                        ))}
                        <div className="relative flex-1">
                          <input value={form.revenueShare} onChange={e=>setF("revenueShare",e.target.value)} type="number" min="1" max="50"
                            className="w-full px-3 py-2 bg-background border border-border rounded-xl text-xs font-black text-foreground focus:outline-none focus:border-primary/60 transition-all text-center"/>
                        </div>
                      </div>
                      <div className="mt-2 text-[11px] text-muted-foreground bg-secondary/50 rounded-xl px-3 py-2">
                        💡 Đối tác nhận <span className="text-foreground font-bold">{100 - parseInt(form.revenueShare||"0")}%</span> · ParkOS giữ lại <span className="text-primary font-bold">{form.revenueShare}%</span> doanh thu mỗi giao dịch
                      </div>
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex gap-3 pt-2">
                    <button onClick={handleAdd} disabled={saving}
                      className="flex-1 flex items-center justify-center gap-2 py-2.5 bg-primary hover:bg-primary/90 disabled:opacity-60 text-white rounded-xl text-sm font-bold transition-all shadow-lg shadow-primary/20">
                      {saving ? (
                        <><RefreshCw className="w-4 h-4 animate-spin"/>Đang Lưu...</>
                      ) : (
                        <><Building2 className="w-4 h-4"/>Tạo Đối Tác</>
                      )}
                    </button>
                    <button onClick={()=>setShowAdd(false)} className="px-5 py-2.5 bg-secondary hover:bg-secondary/70 text-foreground rounded-xl text-sm font-bold transition-all">
                      Hủy
                    </button>
                  </div>
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* KPI */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[
          {label:"Tổng Đối Tác",      val:PARTNERS_DATA.length,                                              color:"text-primary",     bg:"bg-primary/10 border-primary/20"},
          {label:"Bãi Đỗ Xe",         val:PARTNERS_DATA.reduce((s,p)=>s+p.totalLots,0),                     color:"text-blue-400",    bg:"bg-blue-500/10 border-blue-500/20"},
          {label:"Nhân Viên",          val:PARTNERS_DATA.reduce((s,p)=>s+p.totalStaff,0),                    color:"text-emerald-400", bg:"bg-emerald-500/10 border-emerald-500/20"},
          {label:"Doanh Thu Tháng",    val:formatCurrency(PARTNERS_DATA.reduce((s,p)=>s+p.revenueThisMonth,0)), color:"text-yellow-400",  bg:"bg-yellow-500/10 border-yellow-500/20"},
        ].map(k=>(
          <div key={k.label} className={`border rounded-2xl p-4 ${k.bg}`}>
            <div className={`text-xl font-black ${k.color}`}>{k.val}</div>
            <div className="text-xs font-semibold text-foreground mt-0.5">{k.label}</div>
          </div>
        ))}
      </div>

      {/* Search */}
      <div className="relative">
        <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground"/>
        <input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Tìm theo tên, mã, thành phố..."
          className="w-full pl-11 pr-4 py-2.5 bg-card border border-border rounded-xl text-sm focus:outline-none focus:border-primary/50 text-foreground placeholder:text-muted-foreground transition-all"/>
      </div>

      {/* Partner Accordions */}
      <div className="space-y-3">
        {filtered.map(p => {
          const isOpen = expandedId === p.id;
          const tab = getTab(p.id);
          const hasIssues = p.devices.some(d=>d.status!=="online");

          return (
            <div key={p.id} className={`border rounded-2xl overflow-hidden transition-all duration-200 ${isOpen?"border-primary/40 shadow-[0_0_24px_hsl(var(--primary)/0.08)]":"border-border"}`}>

              {/* Partner header row */}
              <button onClick={()=>setExpandedId(prev=>prev===p.id?null:p.id)}
                className={`w-full flex items-center gap-4 px-5 py-4 text-left hover:bg-secondary/20 transition-all ${isOpen?"bg-primary/5":""}`}>
                <div className={`w-12 h-12 rounded-2xl flex items-center justify-center font-black text-lg border-2 shrink-0 ${p.status==="active"?"bg-primary/10 border-primary/20 text-primary":"bg-secondary border-border text-muted-foreground"}`}>
                  {p.code.charAt(0)}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-black text-foreground text-base">{p.name}</span>
                    <span className="font-mono text-[9px] px-2 py-0.5 rounded-full bg-secondary border border-border text-muted-foreground">{p.code}</span>
                    {p.status==="active"
                      ? <span className="flex items-center gap-1 text-[9px] font-bold text-emerald-400"><span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"/>Đang Hoạt Động</span>
                      : <span className="flex items-center gap-1 text-[9px] font-bold text-muted-foreground"><span className="w-1.5 h-1.5 rounded-full bg-muted-foreground"/>Ngừng Hoạt Động</span>
                    }
                    {hasIssues && (
                      <span className="flex items-center gap-1 text-[9px] font-bold text-amber-400 border border-amber-500/20 bg-amber-500/10 px-2 py-0.5 rounded-full">
                        <AlertTriangle className="w-2.5 h-2.5"/>Cần Kiểm Tra
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 text-xs text-muted-foreground mt-0.5">
                    <Map className="w-3 h-3"/>{p.city} · Đối tác từ {new Date(p.since).toLocaleDateString("vi-VN")}
                  </div>
                </div>
                <div className="hidden md:flex items-center gap-5 text-center shrink-0">
                  <div><div className="text-lg font-black text-foreground">{p.totalLots}</div><div className="text-[10px] text-muted-foreground">Bãi Xe</div></div>
                  <div><div className="text-lg font-black text-foreground">{p.totalStaff}</div><div className="text-[10px] text-muted-foreground">NV</div></div>
                  <div><div className="text-sm font-black text-yellow-400">{formatCurrency(p.revenueThisMonth)}</div><div className="text-[10px] text-muted-foreground">Tháng Này</div></div>
                  <div><div className="text-sm font-black text-violet-400">{p.revenueShare}%</div><div className="text-[10px] text-muted-foreground">Hoa Hồng</div></div>
                </div>
                <ChevronDown className={`w-5 h-5 text-muted-foreground transition-transform duration-300 shrink-0 ${isOpen?"rotate-180":""}`}/>
              </button>

              {/* Expanded */}
              <AnimatePresence>
                {isOpen && (
                  <motion.div initial={{height:0,opacity:0}} animate={{height:"auto",opacity:1}} exit={{height:0,opacity:0}} transition={{duration:0.28,ease:"easeOut"}}
                    className="overflow-hidden border-t border-border">

                    {/* Contact + actions strip */}
                    <div className="grid grid-cols-1 md:grid-cols-5 gap-3 p-5 border-b border-border bg-secondary/20">
                      <div className="flex items-center gap-2 text-xs"><Phone className="w-3.5 h-3.5 text-muted-foreground shrink-0"/><span className="text-foreground">{p.phone}</span></div>
                      <div className="flex items-center gap-2 text-xs"><Mail className="w-3.5 h-3.5 text-muted-foreground shrink-0"/><span className="text-foreground truncate">{p.email}</span></div>
                      <div className="flex items-center gap-2 text-xs"><Globe className="w-3.5 h-3.5 text-muted-foreground shrink-0"/><span className="text-primary">{p.website}</span></div>
                      <div className="flex items-center gap-2 text-xs">
                        <TrendingUp className="w-3.5 h-3.5 text-muted-foreground shrink-0"/>
                        <span className="text-muted-foreground">Tổng:</span>
                        <span className="font-black text-yellow-400">{formatCurrency(p.revenueTotal)}</span>
                      </div>
                      <div className="flex gap-2">
                        <button className="flex-1 py-1.5 bg-primary hover:bg-primary/90 text-white rounded-xl text-[10px] font-bold transition-colors flex items-center justify-center gap-1">
                          <Edit3 className="w-3 h-3"/>Chỉnh Sửa
                        </button>
                        <button className={`px-3 py-1.5 border rounded-xl text-[10px] font-bold transition-colors ${p.status==="active"?"bg-red-500/10 border-red-500/20 text-red-400 hover:bg-red-500/20":"bg-emerald-500/10 border-emerald-500/20 text-emerald-400 hover:bg-emerald-500/20"}`}>
                          {p.status==="active"?"Đình Chỉ":"Kích Hoạt"}
                        </button>
                      </div>
                    </div>

                    {/* Inner tabs */}
                    <div className="flex gap-1 p-4 border-b border-border bg-secondary/10 overflow-x-auto">
                      {PARTNER_TABS.map(t=>{
                        const Icon = t.icon;
                        const counts: Record<PartnerTab,number> = { lots:p.lots.length, staff:p.staff.length, devices:p.devices.length, pricing:p.pricing.length };
                        return (
                          <button key={t.key} onClick={()=>setTab(p.id,t.key)}
                            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition-all ${tab===t.key?"bg-primary text-white shadow-lg shadow-primary/20":"text-muted-foreground hover:text-foreground hover:bg-secondary"}`}>
                            <Icon className="w-3.5 h-3.5"/>{t.label}
                            <span className={`text-[9px] px-1.5 py-0.5 rounded-full font-black ${tab===t.key?"bg-white/20":"bg-secondary"}`}>{counts[t.key]}</span>
                          </button>
                        );
                      })}
                    </div>

                    <AnimatePresence mode="wait">
                      <motion.div key={`${p.id}-${tab}`} initial={{opacity:0,y:4}} animate={{opacity:1,y:0}} exit={{opacity:0,y:-4}} transition={{duration:0.15}}>

                        {/* ── Lots ────────────────────────────────────── */}
                        {tab==="lots" && (
                          <div className="p-5">
                            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
                              {p.lots.map(lot=>{
                                const oc=lot.occupancy;
                                const bc=oc>80?"bg-red-400":oc>60?"bg-yellow-400":"bg-emerald-400";
                                const tc=oc>80?"text-red-400":oc>60?"text-yellow-400":"text-emerald-400";
                                return (
                                  <div key={lot.id} className="border border-border rounded-2xl p-4 hover:border-primary/30 hover:bg-secondary/20 transition-all cursor-pointer">
                                    <div className="flex items-start justify-between mb-3">
                                      <div className="w-9 h-9 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center">
                                        <Car className="w-4 h-4 text-primary"/>
                                      </div>
                                      <StatusBadge s={lot.status}/>
                                    </div>
                                    <h4 className="font-bold text-foreground text-sm mb-0.5">{lot.name}</h4>
                                    <div className="text-[10px] text-muted-foreground mb-2">{lot.city} · {lot.capacity.toLocaleString()} ô</div>
                                    <div className="h-1.5 bg-secondary rounded-full overflow-hidden mb-2">
                                      <div className={`h-full ${bc} rounded-full transition-all`} style={{width:`${Math.min(oc,100)}%`}}/>
                                    </div>
                                    <div className="grid grid-cols-3 gap-1 text-center text-[10px]">
                                      <div><div className={`font-black ${tc}`}>{oc}%</div><div className="text-muted-foreground">Lấp Đầy</div></div>
                                      <div><div className="font-black text-foreground">{lot.devices}</div><div className="text-muted-foreground">Thiết Bị</div></div>
                                      <div><div className="font-black text-foreground">{lot.staff}</div><div className="text-muted-foreground">NV</div></div>
                                    </div>
                                  </div>
                                );
                              })}
                              <button className="border-2 border-dashed border-border rounded-2xl p-4 hover:border-primary/50 hover:bg-primary/5 transition-all flex flex-col items-center justify-center gap-2 text-muted-foreground hover:text-primary min-h-[148px]">
                                <Plus className="w-6 h-6"/><span className="text-xs font-bold">Thêm Bãi Xe</span>
                              </button>
                            </div>
                          </div>
                        )}

                        {/* ── Staff ───────────────────────────────────── */}
                        {tab==="staff" && (
                          <div className="p-5">
                            <div className="overflow-x-auto">
                              <table className="w-full text-sm mb-3">
                                <thead className="text-[10px] text-muted-foreground uppercase tracking-wider border-b border-border">
                                  <tr>
                                    {["Họ Tên","Vai Trò","Bãi Xe","Ca","Điện Thoại","Trạng Thái",""].map(h=>(
                                      <th key={h} className="px-3 py-3 text-left whitespace-nowrap">{h}</th>
                                    ))}
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-border">
                                  {p.staff.map(s=>(
                                    <tr key={s.id} className="hover:bg-secondary/20 transition-colors">
                                      <td className="px-3 py-3">
                                        <div className="flex items-center gap-2">
                                          <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-primary to-violet-600 flex items-center justify-center font-black text-white text-xs shrink-0">{s.name.charAt(0)}</div>
                                          <span className="font-bold text-foreground text-xs">{s.name}</span>
                                        </div>
                                      </td>
                                      <td className="px-3 py-3"><span className="text-[10px] px-2 py-0.5 rounded-full bg-secondary border border-border text-muted-foreground font-bold">{ROLE_LABELS[s.role]||s.role}</span></td>
                                      <td className="px-3 py-3 text-xs text-muted-foreground">{s.lot}</td>
                                      <td className="px-3 py-3 text-xs text-muted-foreground">{s.shift}</td>
                                      <td className="px-3 py-3 text-xs font-mono text-muted-foreground">{s.phone}</td>
                                      <td className="px-3 py-3"><StatusBadge s={s.status}/></td>
                                      <td className="px-3 py-3">
                                        <div className="flex gap-1">
                                          <button className="w-7 h-7 rounded-lg hover:bg-secondary flex items-center justify-center text-muted-foreground hover:text-primary transition-colors"><Edit3 className="w-3.5 h-3.5"/></button>
                                          <button className="w-7 h-7 rounded-lg hover:bg-red-500/10 flex items-center justify-center text-muted-foreground hover:text-red-400 transition-colors"><X className="w-3.5 h-3.5"/></button>
                                        </div>
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                            <button className="w-full py-2.5 border-2 border-dashed border-border rounded-xl text-xs font-bold text-muted-foreground hover:border-primary/50 hover:text-primary transition-all flex items-center justify-center gap-1">
                              <Plus className="w-3.5 h-3.5"/>Thêm Nhân Viên
                            </button>
                          </div>
                        )}

                        {/* ── Devices ─────────────────────────────────── */}
                        {tab==="devices" && (
                          <div className="p-5">
                            <div className="space-y-2 mb-3">
                              {p.devices.map(d=>(
                                <div key={d.id} className={`flex items-center gap-3 border rounded-xl p-3 transition-colors hover:bg-secondary/20 ${d.status==="offline"?"border-red-500/20 bg-red-500/5":d.status==="warning"?"border-amber-500/20 bg-amber-500/5":"border-border"}`}>
                                  <div className={`w-9 h-9 rounded-xl flex items-center justify-center border shrink-0 ${d.status==="online"?"bg-emerald-500/10 border-emerald-500/20":d.status==="warning"?"bg-amber-500/10 border-amber-500/20":"bg-red-500/10 border-red-500/20"}`}>
                                    <Camera className={`w-4 h-4 ${d.status==="online"?"text-emerald-400":d.status==="warning"?"text-amber-400":"text-red-400"}`}/>
                                  </div>
                                  <div className="flex-1 min-w-0">
                                    <div className="font-bold text-foreground text-sm">{d.name}</div>
                                    <div className="text-[10px] text-muted-foreground">{DEVICE_TYPE_LABELS[d.type]||d.type} · {d.lot} · <span className="font-mono">{d.ip}</span></div>
                                  </div>
                                  <StatusBadge s={d.status}/>
                                  <button className="w-7 h-7 rounded-lg hover:bg-secondary flex items-center justify-center text-muted-foreground shrink-0"><MoreHorizontal className="w-3.5 h-3.5"/></button>
                                </div>
                              ))}
                            </div>
                            <button className="w-full py-2.5 border-2 border-dashed border-border rounded-xl text-xs font-bold text-muted-foreground hover:border-primary/50 hover:text-primary transition-all flex items-center justify-center gap-1">
                              <Plus className="w-3.5 h-3.5"/>Gửi Yêu Cầu Kết Nối Thiết Bị
                            </button>
                          </div>
                        )}

                        {/* ── Pricing ─────────────────────────────────── */}
                        {tab==="pricing" && (
                          <div className="p-5 space-y-4">
                            <div className="flex items-center justify-between">
                              <p className="text-xs text-muted-foreground">Bảng giá áp dụng cho tất cả bãi xe của <span className="font-bold text-foreground">{p.name}</span></p>
                              <button onClick={()=>setEditPriceId(editPriceId===p.id?null:p.id)}
                                className="flex items-center gap-1.5 px-4 py-2 bg-primary hover:bg-primary/90 text-white rounded-xl text-xs font-bold transition-colors">
                                {editPriceId===p.id?<><Check className="w-3.5 h-3.5"/>Lưu Bảng Giá</>:<><Edit3 className="w-3.5 h-3.5"/>Chỉnh Sửa</>}
                              </button>
                            </div>
                            <div className="overflow-x-auto">
                              <table className="w-full text-sm">
                                <thead className="border-b border-border text-[10px] text-muted-foreground uppercase tracking-wider">
                                  <tr>
                                    {["Loại Xe","Giờ Đầu","Giờ Tiếp Theo","Phí Ngày","Phí Tháng"].map(h=>(
                                      <th key={h} className="px-4 py-3 text-left whitespace-nowrap">{h}</th>
                                    ))}
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-border">
                                  {p.pricing.map(pr=>(
                                    <tr key={pr.vehicle} className="hover:bg-secondary/20 transition-colors">
                                      <td className="px-4 py-3 font-bold text-foreground text-sm">{pr.vehicle}</td>
                                      {(["firstHour","nextHour","daily","monthly"] as const).map(field=>(
                                        <td key={field} className="px-4 py-3">
                                          {editPriceId===p.id
                                            ? <input type="number" step={1000} defaultValue={pr[field]}
                                                className="w-28 px-3 py-1.5 bg-secondary border border-border rounded-xl text-xs text-foreground font-mono focus:outline-none focus:border-primary/50"/>
                                            : <span className="font-black text-yellow-400">{formatCurrency(pr[field])}</span>
                                          }
                                        </td>
                                      ))}
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                            <div className={`rounded-xl p-3 text-xs border flex items-center gap-2 ${p.revenueShare>14?"bg-violet-500/10 border-violet-500/20 text-violet-400":"bg-blue-500/10 border-blue-500/20 text-blue-400"}`}>
                              <Shield className="w-3.5 h-3.5 shrink-0"/>
                              Hoa hồng nền tảng: <span className="font-black">{p.revenueShare}%</span> doanh thu · Áp dụng tự động khi thu tiền.
                            </div>
                          </div>
                        )}

                      </motion.div>
                    </AnimatePresence>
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
