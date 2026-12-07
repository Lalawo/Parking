import { useCallback, useMemo, useState, useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  useListPartners, useCreatePartner, useUpdatePartner, useListPartnerContracts, useCreatePartnerContract,
  useListOrganizationSiteRoles, useCreateOrganizationSiteRole, useUpdateOrganizationSiteRole,
  useEndOrganizationSiteRole, getListOrganizationSiteRolesQueryKey, useListParkingLots,
  useListPartnerStatusHistory,
} from "@workspace/api-client-react";
import { ArrowLeft, Building2, CarFront, ChevronRight, Plus, Search, Download, Upload, FileText, MapPin, Users, Clock3, LockKeyhole, CheckCircle2 } from "lucide-react";
import { CleanupPreviewDialog } from "@/components/cleanup-preview-dialog";
import { serializeCsv } from "@/lib/safe-csv";
import { PartnerOnboardingWizard } from "./partner-onboarding-wizard";
import { useCreateFromUrl } from "./use-create-from-url";

type PartnerRow = {
  id:number; organizationId?:number|null; partnerCode?:string|null; partnerType?:string; companyName:string; taxCode:string;
  address:string; city:string; contactPerson:string; phone:string; email:string;
  commissionRate:number|string; status:string; totalParkingLots?:number; totalStaff?:number; revenueThisMonth?:number;
};
type SiteRole = "owner"|"investor"|"operator"|"franchise"|"service";
const token = () => localStorage.getItem("parkos_token") ?? "";
const api = async (url:string, init:RequestInit = {}) => {
  const response = await fetch(`/api${url}`, { ...init, headers:{ "Content-Type":"application/json", Authorization:`Bearer ${token()}`, ...init.headers } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`);
  return body;
};
const fmt = (value:number) => new Intl.NumberFormat("vi-VN").format(value || 0);
const roleLabel = (role:string) => ({owner:"Chủ sở hữu",investor:"Nhà đầu tư",operator:"Đơn vị vận hành",franchise:"Nhượng quyền",service:"Đối tác dịch vụ"}[role] ?? role);
const effectiveLabel = (row:any) => {
  if (row.status !== "active") return "Đã kết thúc";
  if (new Date(row.validFrom).getTime() > Date.now()) return "Sắp hiệu lực";
  if (row.validTo && new Date(row.validTo).getTime() <= Date.now()) return "Hết thời hạn";
  return "Đang hiệu lực";
};

export default function SuperAdminPartnersDirectory() {
  const qc = useQueryClient();
  const { data = [], isLoading, isError, refetch } = useListPartners() as any;
  const partners = data as PartnerRow[];
  const createPartner = useCreatePartner();
  const updatePartner = useUpdatePartner();
  const [selectedId, setSelectedId] = useState<number|null>(null);
  const [showDetails, setShowDetails] = useState(false);
  const selected = partners.find(p => p.id === selectedId) ?? null;
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [sort, setSort] = useState<"name"|"lots"|"revenue">("name");
  const [tab, setTab] = useState<"overview"|"contracts"|"sites"|"users"|"contacts"|"documents"|"history">("overview");
  const [notice, setNotice] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  useCreateFromUrl(useCallback(() => setShowCreate(true), []));
  const [editing, setEditing] = useState(false);
  const [editDraft, setEditDraft] = useState<Partial<PartnerRow>>({});
  const [contactDraft, setContactDraft] = useState({name:"",title:"",email:"",phone:"",isPrimary:false});
  const [documentDraft, setDocumentDraft] = useState({fileName:"",objectPath:"",contentType:"application/pdf"});
  const [contractForm, setContractForm] = useState({contractCode:"",servicePackage:"",startDate:"",endDate:"",platformFee:"0",feePaymentStatus:"unpaid"});
  const [siteForm, setSiteForm] = useState<{parkingLotId:string;relationshipRole:SiteRole;isPrimaryManager:boolean;validTo:string}>({parkingLotId:"",relationshipRole:"operator",isPrimaryManager:false,validTo:""});
  const [editingSiteId, setEditingSiteId] = useState<number|null>(null);
  const [orgRows, setOrgRows] = useState<any[]>([]);
  const [draft, setDraft] = useState({companyName:"",partnerCode:"",partnerType:"operator",taxCode:"",address:"",city:"",contactPerson:"",phone:"",email:"",commissionRate:"10"});
  const contracts = useListPartnerContracts(selectedId ?? 0, { query:{ enabled:tab==="contracts" && !!selectedId } } as any) as any;
  const siteRoles = useListOrganizationSiteRoles({query:{refetchInterval:300_000}} as any) as any;
  const sites = siteRoles;
  const parkingLots = useListParkingLots() as any;
  const history = useListPartnerStatusHistory(selectedId ?? 0, { query:{ enabled:tab==="history" && !!selectedId } } as any) as any;
  const createContract = useCreatePartnerContract();
  const createSite = useCreateOrganizationSiteRole();
  const updateSite = useUpdateOrganizationSiteRole();
  const endSite = useEndOrganizationSiteRole();

  useEffect(() => {
    if (!selectedId || !["users","contacts","documents"].includes(tab)) { setOrgRows([]); return; }
    let live = true;
    api(`/partners/${selectedId}/${tab}`).then(rows => { if (live) setOrgRows(rows); }).catch(error => { if (live) setNotice(error.message); });
    return () => { live = false; };
  }, [selectedId, tab]);

  const filtered = useMemo(() => partners
    .filter(p => statusFilter==="all" || p.status===statusFilter)
    .filter(p => `${p.companyName} ${p.partnerCode ?? ""} ${p.taxCode} ${p.email} ${p.city}`.toLowerCase().includes(query.toLowerCase()))
    .sort((a,b) => sort==="name" ? a.companyName.localeCompare(b.companyName,"vi") : sort==="lots" ? (b.totalParkingLots??0)-(a.totalParkingLots??0) : Number(b.revenueThisMonth??0)-Number(a.revenueThisMonth??0)), [partners,statusFilter,query,sort]);
  const summary = [
    { label: "Tổng đối tác", value: partners.length, detail: "Hồ sơ trong hệ thống", icon: Building2 },
    { label: "Đang hoạt động", value: partners.filter(p => p.status === "active").length, detail: "Đối tác đã kích hoạt", icon: CheckCircle2 },
    { label: "Bãi xe liên kết", value: partners.reduce((sum, p) => sum + (p.totalParkingLots ?? 0), 0), detail: "Theo quan hệ hiện có", icon: MapPin },
    { label: "Chờ xử lý", value: partners.filter(p => p.status === "pending").length, detail: "Hồ sơ chờ duyệt", icon: Clock3 },
  ];
  const invalidate = async () => { void qc.invalidateQueries({ queryKey:["/api/partners"] }); };

  const setPartnerStatus = async (partner:PartnerRow) => {
    const status = partner.status==="active" ? "suspended" : "active";
    if (!window.confirm(`${status==="active"?"Kích hoạt":"Khóa"} ${partner.companyName}?`)) return;
    try { await api(`/partners/${partner.id}/status`,{method:"PATCH",body:JSON.stringify({status})}); setNotice("Đã cập nhật trạng thái."); await invalidate(); }
    catch(error) { setNotice(error instanceof Error ? error.message : "Không thể cập nhật trạng thái."); }
  };

  const exportCsv = () => {
    const rows = [["Mã đối tác","Tên pháp lý","Mã số thuế","Loại","Địa chỉ","Thành phố","Người đại diện","Điện thoại","Email","Trạng thái"],
      ...filtered.map(p=>[p.partnerCode,p.companyName,p.taxCode,p.partnerType,p.address,p.city,p.contactPerson,p.phone,p.email,p.status])];
    const blob = new Blob([serializeCsv(rows)],{type:"text/csv;charset=utf-8"});
    const link=document.createElement("a"); link.href=URL.createObjectURL(blob); link.download="organizations.csv"; link.click(); URL.revokeObjectURL(link.href);
  };
  const importCsv = async (file?:File) => {
    if (!file) return;
    const lines=(await file.text()).replace(/^\uFEFF/,"").split(/\r?\n/).filter(Boolean).slice(1);
    let added=0, failed=0;
    for (const line of lines) {
      const cols=line.match(/("(?:[^"]|"")*"|[^,]*)(,|$)/g)?.map(v=>v.replace(/,$/,"").replace(/^"|"$/g,"").replaceAll('""','"')) ?? [];
      const [partnerCode,companyName,taxCode,partnerType,address,city,contactPerson,phone,email]=cols;
      try {
        await createPartner.mutateAsync({data:{partnerCode,companyName,taxCode,address,city,contactPerson,phone,email,partnerType:partnerType||"operator",commissionRate:10,status:"pending"} as any});
        added++;
      } catch { failed++; }
    }
    setNotice(`Đã nhập ${added} đối tác; ${failed} dòng bị từ chối do dữ liệu lỗi hoặc trùng mã.`); await invalidate();
  };

  const saveContract = async (event:React.FormEvent) => {
    event.preventDefault(); if (!selectedId) return;
    try {
      await createContract.mutateAsync({id:selectedId,data:{...contractForm,startDate:new Date(contractForm.startDate).toISOString(),endDate:new Date(contractForm.endDate).toISOString(),platformFee:Number(contractForm.platformFee),notes:""} as any});
      setContractForm({contractCode:"",servicePackage:"",startDate:"",endDate:"",platformFee:"0",feePaymentStatus:"unpaid"});
      await qc.invalidateQueries({queryKey:["/api/partners",selectedId,"contracts"]}); setNotice("Đã lưu hợp đồng.");
    } catch(error) { setNotice(error instanceof Error ? error.message : "Không thể lưu hợp đồng."); }
  };
  const savePartner = async (event:React.FormEvent) => {
    event.preventDefault(); if (!selected) return;
    try {
      await updatePartner.mutateAsync({id:selected.id,data:{...selected,...editDraft,commissionRate:Number(editDraft.commissionRate??selected.commissionRate)} as any});
      setEditing(false); setNotice("Đã cập nhật hồ sơ đối tác."); await invalidate();
    } catch(error) { setNotice(error instanceof Error ? error.message : "Không thể cập nhật hồ sơ."); }
  };
  const partnerSiteRoles = (sites.data??[]).filter((s:any)=>s.organizationId===selected?.organizationId || s.partnerId===selectedId);
  const relatedLotIds = new Set(partnerSiteRoles
    .filter((role:any)=>role.status==="active" && effectiveLabel(role)==="Đang hiệu lực")
    .map((role:any)=>Number(role.parkingLotId)));
  const partnerLots = ((parkingLots.data??[]) as any[]).filter((lot:any)=>
    Number(lot.partnerId)===selectedId || relatedLotIds.has(Number(lot.id)));
  const refreshSiteRoles = async () => { await qc.invalidateQueries({queryKey:getListOrganizationSiteRolesQueryKey()}); };
  const saveSite = async (event:React.FormEvent) => {
    event.preventDefault(); if (!selectedId) return;
    if (!selected?.organizationId) { setNotice("Đối tác chưa được liên kết với hồ sơ tổ chức."); return; }
    const validTo = siteForm.validTo ? new Date(`${siteForm.validTo}T23:59:59`).toISOString() : null;
    try {
      if (editingSiteId) {
        await updateSite.mutateAsync({id:editingSiteId,data:{relationshipRole:siteForm.relationshipRole,isPrimaryManager:siteForm.isPrimaryManager,validTo}});
        setNotice("Đã lưu phiên bản mới; phiên bản trước vẫn được giữ trong lịch sử.");
      } else {
        await createSite.mutateAsync({data:{organizationId:selected.organizationId,parkingLotId:Number(siteForm.parkingLotId),relationshipRole:siteForm.relationshipRole,isPrimaryManager:siteForm.isPrimaryManager,...(validTo ? {validTo}:{})}});
        setNotice("Đã gán quan hệ với bãi xe.");
      }
      setEditingSiteId(null);
      setSiteForm({parkingLotId:"",relationshipRole:"operator",isPrimaryManager:false,validTo:""});
      await refreshSiteRoles();
    } catch(error) { setNotice(error instanceof Error ? error.message : "Không thể gán bãi xe."); }
  };

  return <main className="space-y-5 p-4 md:p-6">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div><h1 className="text-2xl font-display font-black text-foreground">Danh sách đối tác & bãi xe</h1><p className="mt-1 text-sm text-muted-foreground">Chọn đối tác để xem các bãi xe được liên kết và mở hồ sơ quản lý chi tiết.</p></div>
      <div className="flex flex-wrap gap-2">
        <button onClick={exportCsv} className="rounded-lg border border-border px-3 py-2 text-sm"><Download className="mr-2 inline h-4 w-4"/>Xuất CSV</button>
        <label className="cursor-pointer rounded-lg border border-border px-3 py-2 text-sm"><Upload className="mr-2 inline h-4 w-4"/>Nhập CSV<input className="hidden" type="file" accept=".csv,text/csv" onChange={e=>void importCsv(e.target.files?.[0])}/></label>
        <button onClick={()=>setShowCreate(true)} className="rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground"><Plus className="mr-2 inline h-4 w-4"/>Thêm đối tác</button>
        <a href="/super-admin/parking-lots?create=1" data-testid="button-add-parking-lot" className="rounded-lg border border-primary px-3 py-2 text-sm font-semibold text-primary hover:bg-primary/5"><Plus className="mr-2 inline h-4 w-4"/>Thêm bãi giữ xe</a>
      </div>
    </header>
    {notice && <div role="status" className="flex items-center justify-between rounded-lg border border-border bg-card p-3 text-sm">{notice}<button onClick={()=>setNotice("")} aria-label="Đóng">×</button></div>}
    {!showDetails && <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Tổng quan đối tác và bãi xe">
      {summary.map(({label,value,detail,icon:Icon})=><article key={label} className="rounded-2xl border border-border bg-card p-4">
        <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground"><span>{label}</span><Icon className="h-4 w-4 text-primary"/></div>
        <div className="mt-3 font-display text-3xl font-black text-foreground">{isLoading?"—":fmt(value)}</div>
        <div className="mt-1 text-xs text-muted-foreground">{detail}</div>
      </article>)}
    </section>}
    {showCreate && <PartnerOnboardingWizard
      onClose={()=>setShowCreate(false)}
      onCreated={async (partner, summary)=>{ setNotice(summary); await invalidate(); setSelectedId(partner.id); }}
    />}
    <section className={`grid grid-cols-1 gap-4 ${showDetails ? "" : "lg:grid-cols-[minmax(260px,350px)_minmax(0,1fr)]"}`}>
      {!showDetails && <aside className="overflow-hidden rounded-xl border border-border bg-card" aria-label="Danh sách đối tác">
        <div className="border-b border-border p-4">
          <h2 className="font-bold">Danh sách đối tác</h2>
          <p className="mt-1 text-xs text-muted-foreground">{filtered.length.toLocaleString("vi-VN")} đối tác phù hợp</p>
        </div>
        <div className="flex flex-wrap gap-2 border-b border-border p-3">
          <div className="relative min-w-48 flex-1"><Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground"/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Tìm tên, mã, MST…" className="w-full rounded-lg border border-border bg-background py-2 pl-9 pr-3 text-sm"/></div>
          <select value={statusFilter} onChange={e=>setStatusFilter(e.target.value)} className="rounded-lg border border-border bg-background px-3 text-sm"><option value="all">Mọi trạng thái</option><option value="active">Đang hoạt động</option><option value="pending">Chờ duyệt</option><option value="suspended">Đã khóa</option></select>
          <select value={sort} onChange={e=>setSort(e.target.value as any)} className="rounded-lg border border-border bg-background px-3 text-sm"><option value="name">Tên A–Z</option><option value="lots">Nhiều bãi</option><option value="revenue">Doanh thu tháng</option></select>
        </div>
        {isLoading ? <p className="p-8 text-center text-sm text-muted-foreground">Đang tải đối tác…</p> : isError ? <div className="p-8 text-center"><p className="mb-3 text-sm text-destructive">Không tải được dữ liệu đối tác.</p><button onClick={()=>void refetch()} className="rounded border px-3 py-2 text-sm">Thử lại</button></div> : filtered.length===0 ? <p className="p-8 text-center text-sm text-muted-foreground">Chưa có đối tác phù hợp.</p> :
          <div className="max-h-[min(68vh,680px)] space-y-1 overflow-y-auto overscroll-contain p-2">{filtered.map(p=><button key={p.id} type="button" aria-pressed={selectedId===p.id} onClick={()=>{setSelectedId(p.id);setShowDetails(false);setTab("overview")}} className={`w-full rounded-xl border px-3 py-3 text-left transition hover:border-primary/40 hover:bg-secondary/50 ${selectedId===p.id?"border-primary bg-primary/5 ring-1 ring-primary/20":"border-transparent"}`}>
           <div className="flex items-start justify-between gap-2"><span className="flex min-w-0 gap-2.5"><Building2 className={`mt-0.5 h-4 w-4 shrink-0 ${selectedId===p.id?"text-primary":"text-muted-foreground"}`}/><span className="min-w-0"><strong className="block truncate text-sm">{p.companyName}</strong><span className="mt-1 block truncate text-xs text-muted-foreground">{p.partnerCode||"—"} · {p.city||"Chưa có địa chỉ"}</span></span></span><span className="shrink-0 text-[10px] font-semibold">{p.status==="active"?"Hoạt động":p.status==="pending"?"Chờ duyệt":"Đã khóa"}</span></div>
           <span className="mt-2 flex items-center gap-1 pl-6 text-xs text-muted-foreground"><MapPin className="h-3.5 w-3.5"/>{p.totalParkingLots??0} bãi liên kết</span>
         </button>)}</div>}
      </aside>}
      {showDetails && selected ? <div className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-4">
          <div className="flex items-center gap-3">
             <button type="button" data-testid="button-back-to-partners" onClick={()=>{setShowDetails(false);setEditing(false)}} className="inline-flex h-9 items-center gap-2 rounded-lg border border-border px-3 text-xs font-semibold transition hover:bg-secondary"><ArrowLeft className="h-4 w-4"/>Quay lại</button>
            <div><h2 className="font-display text-lg font-black">{selected.companyName}</h2><p className="text-xs text-muted-foreground">{selected.partnerCode||"—"} · {selected.partnerType} · {selected.email}</p></div>
          </div>
          <div className="flex flex-wrap gap-2"><CleanupPreviewDialog resource="partners" id={selected.id} name={selected.companyName} onComplete={(result)=>{const before=result.beforeCounts.record??0,after=result.afterCounts.record??0;setNotice(`Đã hoàn tất ${result.actionLabel.toLocaleLowerCase("vi")}. Hồ sơ: ${before} trước → ${after} sau.`);void invalidate();if(result.action==="delete")setSelectedId(null);}}/><button onClick={()=>{setEditDraft({...selected});setEditing(v=>!v)}} className="rounded-lg border border-border px-3 py-2 text-xs">Sửa hồ sơ</button><button onClick={()=>void setPartnerStatus(selected)} className="rounded-lg border border-border px-3 py-2 text-xs">{selected.status==="active"?<><LockKeyhole className="mr-1 inline h-4 w-4"/>Khóa</>:<><CheckCircle2 className="mr-1 inline h-4 w-4"/>Kích hoạt</>}</button></div>
        </div>
        <nav className="flex flex-wrap gap-1 border-b border-border p-2">{(["overview","contracts","sites","users","contacts","documents","history"] as const).map(t=><button key={t} onClick={()=>setTab(t)} className={`rounded-md px-2.5 py-2 text-xs ${tab===t?"bg-primary text-primary-foreground":"hover:bg-secondary"}`}>{{overview:"Chi tiết",contracts:"Hợp đồng",sites:"Bãi xe",users:"Người dùng",contacts:"Liên hệ",documents:"Tài liệu",history:"Lịch sử"}[t]}</button>)}</nav>
        <div className="max-h-[640px] space-y-3 overflow-auto p-4">
          {tab==="overview" && <>{editing && <form onSubmit={savePartner} className="mb-4 grid gap-2 sm:grid-cols-2">{(["companyName","partnerCode","taxCode","address","city","contactPerson","phone","email"] as const).map(key=><input key={key} required placeholder={key} value={String(editDraft[key]??"")} onChange={e=>setEditDraft({...editDraft,[key]:e.target.value})} className="rounded border bg-background p-2 text-sm"/>)}<select value={String(editDraft.partnerType??"operator")} onChange={e=>setEditDraft({...editDraft,partnerType:e.target.value})} className="rounded border bg-background p-2 text-sm"><option value="owner">Chủ đầu tư</option><option value="operator">Đơn vị vận hành</option><option value="franchise">Nhượng quyền</option><option value="service">Đối tác dịch vụ</option></select><input type="number" min="0" max="100" value={String(editDraft.commissionRate??10)} onChange={e=>setEditDraft({...editDraft,commissionRate:Number(e.target.value)})} className="rounded border bg-background p-2 text-sm"/><button disabled={updatePartner.isPending} className="rounded bg-primary p-2 text-primary-foreground">Lưu thay đổi</button><button type="button" onClick={()=>setEditing(false)} className="rounded border p-2">Hủy</button></form>}<div className="grid gap-3 text-sm sm:grid-cols-2">{Object.entries({ "Tên pháp lý":selected.companyName,"Mã số thuế":selected.taxCode,"Loại đối tác":selected.partnerType,"Địa chỉ":selected.address,"Thành phố":selected.city,"Đại diện":selected.contactPerson,"Điện thoại":selected.phone,"Email":selected.email,"Trạng thái":selected.status }).map(([k,v])=><div key={k} className="rounded-lg bg-secondary/50 p-3"><small className="text-muted-foreground">{k}</small><div className="mt-1 font-medium">{v||"—"}</div></div>)}</div></>}
          {tab==="contracts" && <><form onSubmit={saveContract} className="grid gap-2 sm:grid-cols-2"><input required placeholder="Mã hợp đồng" value={contractForm.contractCode} onChange={e=>setContractForm({...contractForm,contractCode:e.target.value})} className="rounded border bg-background p-2 text-sm"/><input required placeholder="Gói dịch vụ" value={contractForm.servicePackage} onChange={e=>setContractForm({...contractForm,servicePackage:e.target.value})} className="rounded border bg-background p-2 text-sm"/><label className="text-xs">Bắt đầu<input required type="date" value={contractForm.startDate} onChange={e=>setContractForm({...contractForm,startDate:e.target.value})} className="mt-1 w-full rounded border bg-background p-2 text-sm"/></label><label className="text-xs">Kết thúc<input required type="date" value={contractForm.endDate} onChange={e=>setContractForm({...contractForm,endDate:e.target.value})} className="mt-1 w-full rounded border bg-background p-2 text-sm"/></label><input type="number" min="0" placeholder="Phí nền tảng" value={contractForm.platformFee} onChange={e=>setContractForm({...contractForm,platformFee:e.target.value})} className="rounded border bg-background p-2 text-sm"/><select value={contractForm.feePaymentStatus} onChange={e=>setContractForm({...contractForm,feePaymentStatus:e.target.value})} className="rounded border bg-background p-2 text-sm"><option value="unpaid">Chưa thanh toán</option><option value="paid">Đã thanh toán</option><option value="overdue">Quá hạn</option><option value="waived">Miễn phí</option></select><button className="rounded bg-primary p-2 text-sm text-primary-foreground">Thêm hợp đồng</button></form>{(contracts.data??[]).map((c:any)=><div key={c.id} className="flex items-center justify-between rounded-lg border border-border p-3 text-sm"><div><b>{c.contractCode}</b> · {c.servicePackage}<div className="text-xs text-muted-foreground">{new Date(c.startDate).toLocaleDateString("vi-VN")} – {new Date(c.endDate).toLocaleDateString("vi-VN")} · {c.feePaymentStatus}</div></div><div className="flex gap-2"><button onClick={async()=>{const next=c.feePaymentStatus==="paid"?"unpaid":"paid";try{await api(`/partners/${selectedId}/contracts/${c.id}`,{method:"PATCH",body:JSON.stringify({...c,feePaymentStatus:next})});await contracts.refetch();}catch(err){setNotice(err instanceof Error?err.message:"Không cập nhật được hợp đồng.");}}} className="rounded border px-2 py-1 text-xs">Đổi thanh toán</button><button onClick={async()=>{if(!window.confirm("Xóa hợp đồng này?"))return;try{await api(`/partners/${selectedId}/contracts/${c.id}`,{method:"DELETE"});await contracts.refetch();}catch(err){setNotice(err instanceof Error?err.message:"Không xóa được hợp đồng.");}}} className="rounded border px-2 py-1 text-xs text-destructive">Xóa</button></div></div>)}</>}
          {tab==="sites" && <>
            <form onSubmit={saveSite} className="grid gap-2 sm:grid-cols-2">
              <select required value={siteForm.parkingLotId} disabled={!!editingSiteId||parkingLots.isLoading||parkingLots.isError||(parkingLots.data??[]).length===0} onChange={e=>setSiteForm({...siteForm,parkingLotId:e.target.value})} className="rounded border bg-background p-2 text-sm"><option value="">{parkingLots.isLoading?"Đang tải bãi xe…":parkingLots.isError?"Không tải được bãi xe":(parkingLots.data??[]).length===0?"Chưa có bãi xe":"Chọn bãi xe"}</option>{(parkingLots.data??[]).map((lot:any)=><option key={lot.id} value={lot.id}>{lot.name} · {lot.city}</option>)}</select>
              {parkingLots.isError&&<p className="text-xs text-destructive">Không tải được danh sách bãi. <button type="button" onClick={()=>void parkingLots.refetch()} className="underline">Thử lại</button></p>}
              <select value={siteForm.relationshipRole} onChange={e=>setSiteForm({...siteForm,relationshipRole:e.target.value as SiteRole})} className="rounded border bg-background p-2 text-sm"><option value="owner">Chủ sở hữu</option><option value="operator">Đơn vị vận hành</option><option value="investor">Nhà đầu tư</option><option value="franchise">Nhượng quyền</option><option value="service">Đối tác dịch vụ</option></select>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={siteForm.isPrimaryManager} onChange={e=>setSiteForm({...siteForm,isPrimaryManager:e.target.checked})}/> Đơn vị quản lý chính</label>
              <label className="text-xs text-muted-foreground">Kết thúc hiệu lực (không bắt buộc)<input type="date" value={siteForm.validTo} onChange={e=>setSiteForm({...siteForm,validTo:e.target.value})} className="mt-1 w-full rounded border bg-background p-2 text-sm"/></label>
              <div className="flex gap-2"><button disabled={createSite.isPending||updateSite.isPending||parkingLots.isLoading||!selected?.organizationId} className="rounded bg-primary p-2 text-sm text-primary-foreground">{editingSiteId?"Lưu phiên bản mới":"Gán bãi xe"}</button>{editingSiteId&&<button type="button" onClick={()=>{setEditingSiteId(null);setSiteForm({parkingLotId:"",relationshipRole:"operator",isPrimaryManager:false,validTo:""});}} className="rounded border px-3 text-sm">Hủy sửa</button>}</div>
              {!selected?.organizationId&&<p className="text-xs text-destructive">Đối tác này chưa liên kết với tổ chức chuẩn hóa nên chưa thể gán vai trò.</p>}
            </form>
            {sites.isLoading?<p className="text-sm text-muted-foreground">Đang tải quan hệ với bãi xe…</p>:sites.isError?<div className="text-sm text-destructive">Không tải được quan hệ bãi xe. <button onClick={()=>void sites.refetch()} className="underline">Thử lại</button></div>:partnerSiteRoles.length===0?<p className="text-sm text-muted-foreground">Chưa có quan hệ tổ chức-bãi xe.</p>:partnerSiteRoles.map((s:any)=><div key={s.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3 text-sm"><div><b>{s.lotName||`Bãi #${s.parkingLotId}`}</b> · {s.city} · {roleLabel(s.relationshipRole)}{s.isPrimaryManager?" · Quản lý chính":""}<div className="text-xs text-muted-foreground">{effectiveLabel(s)} · {new Date(s.validFrom).toLocaleDateString("vi-VN")} – {s.validTo?new Date(s.validTo).toLocaleDateString("vi-VN"):"Chưa xác định"}</div><div className="text-xs text-muted-foreground">Người thao tác: {s.changedByName||s.changedByEmail||"Chưa có dữ liệu người thao tác"}{s.changedByEmail&&s.changedByName?` · ${s.changedByEmail}`:""}</div></div>{s.status==="active"&&<div className="flex gap-2"><button onClick={()=>{setEditingSiteId(s.id);setSiteForm({parkingLotId:String(s.parkingLotId),relationshipRole:s.relationshipRole,isPrimaryManager:s.isPrimaryManager,validTo:s.validTo?new Date(s.validTo).toISOString().slice(0,10):""});}} className="rounded border px-2 py-1 text-xs">Sửa</button><button onClick={async()=>{if(!window.confirm("Kết thúc hiệu lực quan hệ này? Lịch sử sẽ được giữ lại."))return;try{await endSite.mutateAsync({id:s.id});await refreshSiteRoles();setNotice("Đã kết thúc quan hệ; lịch sử được giữ lại.");}catch(err){setNotice(err instanceof Error?err.message:"Không thể kết thúc quan hệ.");}}} className="rounded border px-2 py-1 text-xs text-destructive">Kết thúc</button></div>}</div>)}
          </>}
          {tab==="contacts" && <><form onSubmit={async e=>{e.preventDefault();try{const row=await api(`/partners/${selectedId}/contacts`,{method:"POST",body:JSON.stringify(contactDraft)});setOrgRows([row,...orgRows]);setContactDraft({name:"",title:"",email:"",phone:"",isPrimary:false});}catch(err){setNotice(err instanceof Error?err.message:"Không lưu được liên hệ.");}}} className="grid gap-2 sm:grid-cols-2"><input required placeholder="Họ tên" value={contactDraft.name} onChange={e=>setContactDraft({...contactDraft,name:e.target.value})} className="rounded border bg-background p-2 text-sm"/><input placeholder="Chức vụ" value={contactDraft.title} onChange={e=>setContactDraft({...contactDraft,title:e.target.value})} className="rounded border bg-background p-2 text-sm"/><input placeholder="Email" type="email" value={contactDraft.email} onChange={e=>setContactDraft({...contactDraft,email:e.target.value})} className="rounded border bg-background p-2 text-sm"/><input placeholder="Điện thoại" value={contactDraft.phone} onChange={e=>setContactDraft({...contactDraft,phone:e.target.value})} className="rounded border bg-background p-2 text-sm"/><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={contactDraft.isPrimary} onChange={e=>setContactDraft({...contactDraft,isPrimary:e.target.checked})}/> Liên hệ chính</label><button className="rounded bg-primary p-2 text-sm text-primary-foreground">Thêm liên hệ</button></form>{orgRows.length===0?<p className="text-sm text-muted-foreground">Chưa có liên hệ bổ sung.</p>:orgRows.map(r=><div key={r.id} className="rounded border p-3 text-sm">{r.name} · {r.title||"Liên hệ"} · {r.email||r.phone}{r.isPrimary?" · Chính":""}</div>)}</>}
          {tab==="users" && (orgRows.length===0?<p className="text-sm text-muted-foreground">Chưa có tài khoản gán cho đối tác này.</p>:orgRows.map(r=><div key={r.id} className="rounded border p-3 text-sm"><b>{r.name}</b> · {r.email}<div className="text-xs text-muted-foreground">{r.organizationRole||r.role} · {r.status} · {r.parkingLotId?`Bãi #${r.parkingLotId}`:"Toàn đối tác"} · Phạm vi {r.dataScope||"—"}</div></div>))}
          {tab==="documents" && <><form onSubmit={async e=>{e.preventDefault();try{const row=await api(`/partners/${selectedId}/documents`,{method:"POST",body:JSON.stringify(documentDraft)});setOrgRows([row,...orgRows]);setDocumentDraft({fileName:"",objectPath:"",contentType:"application/pdf"});}catch(err){setNotice(err instanceof Error?err.message:"Không lưu được tài liệu.");}}} className="grid gap-2 sm:grid-cols-2"><input required placeholder="Tên tài liệu" value={documentDraft.fileName} onChange={e=>setDocumentDraft({...documentDraft,fileName:e.target.value})} className="rounded border bg-background p-2 text-sm"/><input required placeholder="Đường dẫn tệp đã lưu trong App Storage" value={documentDraft.objectPath} onChange={e=>setDocumentDraft({...documentDraft,objectPath:e.target.value})} className="rounded border bg-background p-2 text-sm"/><input placeholder="Loại tệp" value={documentDraft.contentType} onChange={e=>setDocumentDraft({...documentDraft,contentType:e.target.value})} className="rounded border bg-background p-2 text-sm"/><button className="rounded bg-primary p-2 text-sm text-primary-foreground">Ghi nhận tài liệu</button></form>{orgRows.length===0?<p className="text-sm text-muted-foreground">Chưa có tài liệu. Đường dẫn phải trỏ đến tệp đã tải lên kho lưu trữ.</p>:orgRows.map(r=><a key={r.id} href={r.objectPath} target="_blank" rel="noreferrer" className="block rounded border p-3 text-sm"><FileText className="mr-2 inline h-4 w-4"/>{r.fileName}</a>)}</>}
          {tab==="history" && (history.data??[]).map((r:any)=><div key={r.id} className="rounded border p-3 text-sm"><Clock3 className="mr-2 inline h-4 w-4"/>{r.fromStatus||"Mới"} → {r.toStatus} · {new Date(r.createdAt).toLocaleString("vi-VN")}<div className="text-xs text-muted-foreground">{r.notes}</div></div>)}
         </div>
       </div> : !showDetails ? <section className="overflow-hidden rounded-xl border border-border bg-card" aria-label="Bãi xe thuộc đối tác">
         {selected ? <>
           <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-4">
             <div className="min-w-0"><p className="text-xs font-semibold uppercase tracking-wide text-primary">Bãi xe được liên kết</p><h2 className="mt-1 truncate text-lg font-black">{selected.companyName}</h2><p className="mt-1 text-xs text-muted-foreground">{parkingLots.isLoading ? "Đang tải danh sách bãi…" : `${partnerLots.length.toLocaleString("vi-VN")} bãi xe`}</p></div>
             <button type="button" onClick={()=>setShowDetails(true)} className="rounded-lg border border-border px-3 py-2 text-sm font-semibold hover:bg-secondary">Hồ sơ đối tác<ChevronRight className="ml-1 inline h-4 w-4"/></button>
           </header>
           {parkingLots.isLoading || sites.isLoading ? <p className="p-8 text-center text-sm text-muted-foreground">Đang tải bãi xe được liên kết…</p> : parkingLots.isError || sites.isError ? <div className="p-8 text-center text-sm text-destructive">Không tải được đầy đủ danh sách liên kết. <button type="button" onClick={()=>{void parkingLots.refetch();void sites.refetch()}} className="underline">Thử lại</button></div> : partnerLots.length ? <div className="max-h-[min(68vh,680px)] divide-y divide-border overflow-y-auto overscroll-contain">
             {partnerLots.map((lot:any)=>{
               const relationship=partnerSiteRoles.find((role:any)=>Number(role.parkingLotId)===Number(lot.id)&&role.status==="active"&&effectiveLabel(role)==="Đang hiệu lực");
               return <article key={lot.id} className="grid gap-3 p-4 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_auto] sm:items-center">
                 <div className="min-w-0"><h3 className="truncate text-sm font-bold">{lot.name}</h3><p className="mt-1 truncate text-xs text-muted-foreground">{lot.address||"Chưa có địa chỉ"} · {lot.city||"Chưa có tỉnh/thành"}</p><p className="mt-1 text-xs text-muted-foreground">{relationship?`${roleLabel(relationship.relationshipRole)}${relationship.isPrimaryManager?" · Quản lý chính":""}`:"Đối tác liên kết trực tiếp"}</p></div>
                 <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground"><span>{lot.siteType||"Chưa phân loại"}</span><span>{fmt(Number(lot.capacity))} chỗ</span></div>
                 <span className="w-fit rounded-full bg-secondary px-2.5 py-1 text-[11px] font-semibold">{lot.status||"—"}</span>
               </article>;
             })}
           </div> : <div className="flex min-h-60 flex-col items-center justify-center p-8 text-center"><CarFront className="h-8 w-8 text-muted-foreground"/><h3 className="mt-3 font-semibold">Chưa có bãi xe liên kết</h3><p className="mt-1 text-sm text-muted-foreground">Đối tác này chưa được gán bãi xe nào.</p><button type="button" onClick={()=>{setShowDetails(true);setTab("sites")}} className="mt-4 rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground">Quản lý liên kết bãi</button></div>}
         </> : <div className="grid min-h-60 place-items-center p-8 text-center text-sm text-muted-foreground"><div><Building2 className="mx-auto mb-3 h-7 w-7"/><p>Chọn một đối tác để xem danh sách bãi xe.</p></div></div>}
       </section> : <div className="grid min-h-60 place-items-center rounded-xl border border-dashed border-border text-sm text-muted-foreground">Chọn một đối tác để xem hồ sơ chi tiết.</div>}
    </section>
  </main>;
}
