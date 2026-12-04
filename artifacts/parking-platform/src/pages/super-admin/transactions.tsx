import { useState } from "react";
import { useSearchTransactions } from "@workspace/api-client-react";
import type { SearchTransactionsParams, TransactionSearchItem } from "@workspace/api-client-react";
import { motion, AnimatePresence } from "framer-motion";
import { formatCurrency } from "@/lib/utils";
import { format } from "date-fns";
import { TransactionAnprEvidence } from "@/components/transaction-anpr-evidence";
import { serializeCsv } from "@/lib/safe-csv";
import {
  CreditCard, Search, Download, TrendingUp, BarChart3,
  QrCode, Banknote, Wallet, ChevronDown, Car, Building2, Receipt, Printer
} from "lucide-react";
import { BarChart, Bar, XAxis, Tooltip, ResponsiveContainer, PieChart, Pie, Cell } from "recharts";

const PAY_LABELS: Record<string,string> = {cash:"Tiền Mặt",qr:"QR Code",card:"Thẻ",wallet:"Ví Điện Tử"};
const STATUS_LABELS: Record<string,string> = {pending:"Đang chờ",succeeded:"Đã xác nhận",failed:"Thất bại",refunded:"Đã hoàn tiền"};
const STATUS_COLORS: Record<string,string> = {
  pending:"bg-amber-500/10 text-amber-300 border-amber-500/20",
  succeeded:"bg-emerald-500/10 text-emerald-300 border-emerald-500/20",
  failed:"bg-red-500/10 text-red-300 border-red-500/20",
  refunded:"bg-violet-500/10 text-violet-300 border-violet-500/20",
};
const PAY_COLORS: Record<string,string> = {
  cash:  "bg-yellow-500/10 text-yellow-400 border-yellow-500/20",
  qr:    "bg-blue-500/10 text-blue-400 border-blue-500/20",
  card:  "bg-violet-500/10 text-violet-400 border-violet-500/20",
  wallet:"bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
};
const PAY_ICONS: Record<string,any> = {cash:Banknote,qr:QrCode,card:CreditCard,wallet:Wallet};
const PAY_DOT: Record<string,string> = {cash:"bg-yellow-400",qr:"bg-blue-400",card:"bg-violet-400",wallet:"bg-emerald-400"};

export default function SuperAdminTransactions() {
  const [filters, setFilters] = useState<SearchTransactionsParams>({ page: 1, pageSize: 100 });
  const [sessionSearch, setSessionSearch] = useState("");
  const [referenceSearch, setReferenceSearch] = useState("");
  const [lotSearch, setLotSearch] = useState("");
  const [statusSearch, setStatusSearch] = useState("");
  const [fromSearch, setFromSearch] = useState("");
  const [toSearch, setToSearch] = useState("");
  const { data, isLoading, isError } = useSearchTransactions(filters);
  const reportTotals = data as (NonNullable<typeof data> & { succeededAmount: number }) | undefined;
  const txList = (data?.items ?? []) as (TransactionSearchItem & {
    orderReference?: string | null; providerReference?: string | null;
    sessionStatus?: string | null; exitAuthorizationStatus?: string | null;
    reconciliationStatus?: "matched" | "paid_not_exited" | "mismatch" | "pending" | "failed" | "refunded";
  })[];
  const [search,        setSearch]        = useState("");
  const [filterMethod,  setFilterMethod]  = useState("all");
  const [expandedId,    setExpandedId]    = useState<number|null>(null);
  const [showAnalytics, setShowAnalytics] = useState(true);

  const filtered = txList.filter(t => {
    const matchSearch = t.plateNumber.toLowerCase().includes(search.toLowerCase()) || t.lotName.toLowerCase().includes(search.toLowerCase());
    const matchMethod = filterMethod==="all" || t.paymentMethod===filterMethod;
    return matchSearch && matchMethod;
  });

  const settled = filtered.filter(t => t.status === "succeeded");
  const total  = reportTotals?.succeededAmount ?? settled.reduce((s,t)=>s+t.amount,0);
  const avgTx  = settled.length ? Math.round(total/settled.length) : 0;
  const maxTx  = settled.length ? Math.max(...settled.map(t=>t.amount)) : 0;

  const methodTotals = ["cash","qr","card","wallet"].map(m=>({
    method: m,
    total:  settled.filter(t=>t.paymentMethod===m).reduce((s,t)=>s+t.amount,0),
    count:  settled.filter(t=>t.paymentMethod===m).length,
  }));
  const paymentPie = methodTotals.map(m => ({
    name: PAY_LABELS[m.method],
    value: m.total,
    color: ({ qr:"#60a5fa", cash:"#fbbf24", card:"#a78bfa", wallet:"#34d399" } as Record<string,string>)[m.method],
  })).filter(m => m.value > 0);
  const hourlyRevenue = settled.reduce((hours, t) => {
    const hour = format(new Date(t.createdAt), "HH");
    hours.set(hour, (hours.get(hour) ?? 0) + t.amount);
    return hours;
  }, new Map<string, number>());
  const hourlyChart = [...hourlyRevenue.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([h,v]) => ({h,v}));
  const exportCurrentPage = () => {
    const rows = [
      ["Giao dịch", "Order", "Mã cổng", "Bãi xe", "Biển số", "Phương thức", "Trạng thái", "Số tiền", "Thời gian"],
      ...filtered.map((transaction) => [
        transaction.id,
        transaction.orderReference ?? "",
        transaction.providerReference ?? "",
        transaction.lotName,
        transaction.plateNumber,
        PAY_LABELS[transaction.paymentMethod] ?? transaction.paymentMethod,
        STATUS_LABELS[transaction.status] ?? transaction.status,
        transaction.amount,
        transaction.createdAt,
      ]),
    ];
    const blob = new Blob([serializeCsv(rows)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "parkos-super-admin-transactions.csv";
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-display font-black text-foreground">Giao Dịch Thanh Toán</h1>
          <p className="text-muted-foreground text-sm mt-0.5">{data?.total ?? 0} giao dịch thật · Trang {data?.page ?? 1}/{data?.pageCount || 1}</p>
        </div>
        <div className="flex gap-2">
          <button onClick={()=>setShowAnalytics(s=>!s)}
            className={`flex items-center gap-2 px-3 py-2 rounded-xl text-sm font-bold border transition-colors ${showAnalytics?"bg-primary text-white border-primary":"bg-card text-muted-foreground border-border hover:border-primary/40"}`}>
            <BarChart3 className="w-4 h-4" />Phân Tích
          </button>
          <button type="button" onClick={exportCurrentPage} disabled={filtered.length === 0} className="flex items-center gap-2 bg-secondary hover:bg-secondary/70 text-muted-foreground px-3 py-2 rounded-xl text-sm font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-50">
            <Download className="w-4 h-4" />Xuất File
          </button>
        </div>
      </div>

      {isLoading && <p role="status" className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">Đang tải giao dịch thật…</p>}
      {isError && <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">Không tải được giao dịch. Dữ liệu mẫu không được dùng thay thế.</p>}
      {!isLoading && !isError && txList.length === 0 && <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">Chưa có giao dịch trong phạm vi dữ liệu.</p>}

      {/* KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[
          {label:"Tổng Giao Dịch",     val:filtered.length.toLocaleString("vi"), sub:"giao dịch",   color:"text-primary",   bg:"bg-primary/10 border-primary/20"},
          {label:"Tổng Đã Xác Nhận",   val:formatCurrency(total),                sub:"chỉ giao dịch thành công", color:"text-yellow-400",bg:"bg-yellow-500/10 border-yellow-500/20"},
          {label:"Trung Bình/GD",      val:formatCurrency(avgTx),                sub:"mỗi GD",      color:"text-blue-400",  bg:"bg-blue-500/10 border-blue-500/20"},
          {label:"GD Cao Nhất",        val:formatCurrency(maxTx),                sub:"1 giao dịch", color:"text-violet-400",bg:"bg-violet-500/10 border-violet-500/20"},
        ].map(k=>(
          <div key={k.label} className={`border rounded-2xl p-4 ${k.bg}`}>
            <div className={`text-xl font-black ${k.color}`}>{k.val}</div>
            <div className="text-xs font-semibold text-foreground mt-0.5">{k.label}</div>
            <div className="text-[10px] text-muted-foreground">{k.sub}</div>
          </div>
        ))}
      </div>

      {/* Analytics */}
      <AnimatePresence>
        {showAnalytics && (
          <motion.div key="analytics" initial={{opacity:0,height:0}} animate={{opacity:1,height:"auto"}} exit={{opacity:0,height:0}} className="overflow-hidden">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-card border border-border rounded-2xl p-5">
              <div className="md:col-span-2">
                <h4 className="text-sm font-bold text-muted-foreground mb-3 flex items-center gap-2"><TrendingUp className="w-3.5 h-3.5"/>Doanh Thu Theo Giờ Hôm Nay</h4>
                <div className="h-44">
                  <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={hourlyChart} margin={{top:2,right:4,left:-28,bottom:0}}>
                      <XAxis dataKey="h" stroke="hsl(var(--muted-foreground))" fontSize={9} tickLine={false} axisLine={false} />
                      <Tooltip contentStyle={{backgroundColor:"hsl(var(--card))",borderColor:"hsl(var(--border))",borderRadius:8,fontSize:11}} formatter={(v:any)=>formatCurrency(v)} cursor={{fill:"hsl(var(--secondary))"}} />
                      <Bar dataKey="v" name="Doanh thu" fill="hsl(var(--primary))" radius={[4,4,0,0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
              <div>
                <h4 className="text-sm font-bold text-muted-foreground mb-3">Phân Bổ Hình Thức</h4>
                <div className="flex justify-center mb-3">
                  <PieChart width={130} height={130}>
                    <Pie data={paymentPie} cx={60} cy={60} innerRadius={38} outerRadius={58} paddingAngle={2} dataKey="value">
                      {paymentPie.map((d,i)=><Cell key={i} fill={d.color} />)}
                    </Pie>
                  </PieChart>
                </div>
                <div className="space-y-1.5">
                  {methodTotals.map(m=>{
                    const PayIcon = PAY_ICONS[m.method];
                    return (
                      <div key={m.method} className="flex items-center justify-between text-xs">
                        <div className="flex items-center gap-1.5">
                          <PayIcon className="w-3 h-3 text-muted-foreground"/>
                          <span className="text-muted-foreground">{PAY_LABELS[m.method]}</span>
                        </div>
                        <div className="text-right">
                          <span className="font-bold text-foreground">{formatCurrency(m.total)}</span>
                          <span className="text-muted-foreground ml-1">({m.count})</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Filters */}
      <form onSubmit={(e)=>{e.preventDefault();setFilters({page:1,pageSize:100,...(sessionSearch?{sessionId:Number(sessionSearch)}:{}),...(referenceSearch?{reference:referenceSearch}:{}),...(lotSearch?{lotId:Number(lotSearch)}:{}),...(statusSearch?{status:statusSearch as SearchTransactionsParams["status"]}:{}),...(fromSearch?{from:`${fromSearch}T00:00:00+07:00`}:{}),...(toSearch?{to:`${toSearch}T23:59:59.999+07:00`}:{})});}}
        className="grid gap-2 rounded-xl border border-border bg-card p-3 sm:grid-cols-2 lg:grid-cols-6">
        <input type="number" min="1" placeholder="Mã lượt" value={sessionSearch} onChange={e=>setSessionSearch(e.target.value)} className="rounded-lg border border-border bg-background px-3 py-2 text-sm"/>
        <input placeholder="Mã order/provider" value={referenceSearch} onChange={e=>setReferenceSearch(e.target.value)} className="rounded-lg border border-border bg-background px-3 py-2 text-sm"/>
        <input type="number" min="1" placeholder="Mã bãi" value={lotSearch} onChange={e=>setLotSearch(e.target.value)} className="rounded-lg border border-border bg-background px-3 py-2 text-sm"/>
        <select value={statusSearch} onChange={e=>setStatusSearch(e.target.value)} className="rounded-lg border border-border bg-background px-3 py-2 text-sm">
          <option value="">Mọi trạng thái</option><option value="succeeded">Đã thu</option><option value="pending">Đang chờ</option><option value="failed">Lỗi</option><option value="refunded">Hoàn tiền</option>
        </select>
        <input type="date" value={fromSearch} onChange={e=>setFromSearch(e.target.value)} className="rounded-lg border border-border bg-background px-3 py-2 text-sm"/>
        <div className="flex gap-2"><input type="date" value={toSearch} onChange={e=>setToSearch(e.target.value)} className="min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2 text-sm"/><button className="rounded-lg bg-primary px-3 text-xs font-bold text-white">Lọc</button></div>
      </form>
      <div className="flex gap-3 flex-wrap">
        <div className="relative flex-1 min-w-[180px]">
          <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Tìm biển số, bãi xe..."
            className="w-full pl-11 pr-4 py-2.5 bg-card border border-border rounded-xl text-sm focus:outline-none focus:border-primary/50 text-foreground placeholder:text-muted-foreground transition-all" />
        </div>
        <div className="flex gap-1.5">
          {["all","cash","qr","card","wallet"].map(m=>(
            <button key={m} onClick={()=>setFilterMethod(m)}
              className={`px-3 py-2 rounded-xl text-xs font-bold transition-all ${filterMethod===m?"bg-primary text-white":"bg-card border border-border text-muted-foreground hover:border-primary/40"}`}>
              {m==="all"?"Tất Cả":PAY_LABELS[m]}
            </button>
          ))}
        </div>
      </div>

      {/* Summary bar */}
      <div className="bg-card border border-border rounded-2xl px-5 py-3 flex items-center justify-between">
        <span className="text-sm font-bold text-foreground">{filtered.length} giao dịch</span>
        <span className="text-sm font-black text-yellow-400">{formatCurrency(total)} đã xác nhận</span>
      </div>

      {/* Accordion list */}
      <div className="space-y-2">
        {filtered.map(t => {
          const isOpen   = expandedId === t.id;
          const PayIcon  = PAY_ICONS[t.paymentMethod];
          const txTime   = format(new Date(t.createdAt), "HH:mm");
          const txDate   = format(new Date(t.createdAt), "dd/MM/yyyy");

          return (
            <div key={t.id} className={`border rounded-2xl overflow-hidden transition-all duration-200 ${isOpen?"border-primary/40 shadow-[0_0_20px_hsl(var(--primary)/0.07)]":"border-border"}`}>

              {/* ── Header row ── */}
              <button
                onClick={()=>setExpandedId(prev=>prev===t.id?null:t.id)}
                className={`w-full flex items-center gap-4 px-5 py-3.5 text-left hover:bg-secondary/20 transition-all ${isOpen?"bg-primary/5":""}`}
              >
                {/* Payment icon */}
                <div className={`w-10 h-10 rounded-xl flex items-center justify-center border shrink-0 ${PAY_COLORS[t.paymentMethod]}`}>
                  <PayIcon className="w-4 h-4"/>
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-black font-mono text-foreground">{t.plateNumber}</span>
                    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-bold border ${PAY_COLORS[t.paymentMethod]}`}>
                      <span className={`w-1.5 h-1.5 rounded-full ${PAY_DOT[t.paymentMethod]}`}/>{PAY_LABELS[t.paymentMethod]}
                    </span>
                    <span className={`inline-flex rounded-full border px-2 py-0.5 text-[9px] font-bold ${STATUS_COLORS[t.status] ?? STATUS_COLORS.pending}`}>
                      {STATUS_LABELS[t.status] ?? STATUS_LABELS.pending}
                    </span>
                    {t.reconciliationStatus === "paid_not_exited" && <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[9px] font-bold text-amber-300">Đã thu · chưa ra</span>}
                    {t.reconciliationStatus === "mismatch" && <span className="rounded-full bg-red-500/10 px-2 py-0.5 text-[9px] font-bold text-red-300">Lệch dữ liệu</span>}
                    {t.sessionStatus === "completed" && <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[9px] font-bold text-emerald-300">Đã ra bãi</span>}
                  </div>
                  <div className="flex items-center gap-2 text-xs text-muted-foreground mt-0.5">
                    <Building2 className="w-3 h-3"/>{t.lotName}
                    <span className="text-border">·</span>
                    <Receipt className="w-3 h-3"/>#{t.id} · Order {t.orderReference ?? "—"} · Ref {t.providerReference ?? "—"}
                    <span className="text-border">·</span>
                    <span>{txTime} · {txDate}</span>
                  </div>
                </div>

                <div className="text-right shrink-0">
                  <div className="text-lg font-black text-yellow-400">{formatCurrency(t.amount)}</div>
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

                      {/* Col 1: Full transaction details */}
                      <div className="space-y-3">
                        <h4 className="text-[10px] font-black text-muted-foreground uppercase tracking-wider">Chi Tiết Giao Dịch</h4>
                        <div className="space-y-1.5">
                          {[
                            {label:"Mã Giao Dịch",  val:`#${t.id}`,                         mono:true},
                            {label:"Mã Phiên Đỗ",   val:`#${t.sessionId}`,                  mono:true},
                            {label:"Biển Số Xe",    val:t.plateNumber,                       mono:true},
                            {label:"Bãi Đỗ Xe",    val:t.lotName,                           mono:false},
                            {label:"Hình Thức TT", val:PAY_LABELS[t.paymentMethod] || t.paymentMethod, mono:false},
                            {label:"Trạng Thái", val:STATUS_LABELS[t.status] || "Chưa đối soát", mono:false},
                          ].map(r=>(
                            <div key={r.label} className="flex items-center justify-between py-2 border-b border-border/30 last:border-0">
                              <span className="text-xs text-muted-foreground">{r.label}</span>
                              <span className={`text-sm font-bold text-foreground ${r.mono?"font-mono":""}`}>{r.val}</span>
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* Col 2: Amount + status + actions */}
                      <div className="space-y-4">
                        {/* Amount highlight */}
                        <div className="bg-yellow-500/10 border border-yellow-500/20 rounded-2xl p-4 flex items-center gap-3">
                          <div className="w-12 h-12 rounded-2xl bg-yellow-500/20 flex items-center justify-center">
                            <CreditCard className="w-6 h-6 text-yellow-400"/>
                          </div>
                          <div>
                            <div className="text-2xl font-black text-yellow-400">{formatCurrency(t.amount)}</div>
                            <div className="text-xs text-muted-foreground">{txTime} · {txDate}</div>
                          </div>
                        </div>

                        {/* Status */}
                        <div className={`flex items-center justify-between px-4 py-3 border rounded-xl ${STATUS_COLORS[t.status] ?? STATUS_COLORS.pending}`}>
                          <span className="text-xs text-muted-foreground">Trạng Thái</span>
                          <span className="flex items-center gap-1.5 text-xs font-bold">
                            <span className="w-2 h-2 rounded-full bg-current"/>
                            {STATUS_LABELS[t.status] ?? "Chưa đối soát"}
                          </span>
                        </div>

                        {/* Payment method badge */}
                        <div className={`inline-flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-bold border ${PAY_COLORS[t.paymentMethod]}`}>
                          <PayIcon className="w-3.5 h-3.5"/>
                          {PAY_LABELS[t.paymentMethod]} · {STATUS_LABELS[t.status] ?? "Chưa đối soát"}
                        </div>

                        {/* Actions */}
                        <div className="space-y-2">
                          <h4 className="text-[10px] font-black text-muted-foreground uppercase tracking-wider">Hành Động</h4>
                          <div className="grid grid-cols-2 gap-2">
                            <button className="py-2.5 bg-primary hover:bg-primary/90 text-white rounded-xl text-xs font-bold transition-colors flex items-center justify-center gap-1">
                              <Printer className="w-3.5 h-3.5"/>In Biên Lai
                            </button>
                            <button
                              disabled
                              title="Chỉ ghi nhận hoàn tiền sau khi nhận webhook đã xác minh từ cổng thanh toán."
                              className="py-2.5 bg-secondary text-muted-foreground rounded-xl text-xs font-bold opacity-60 cursor-not-allowed"
                            >
                              Đối Soát Hoàn Tiền
                            </button>
                          </div>
                        </div>
                      </div>
                      <div className="md:col-span-2">
                        <TransactionAnprEvidence transactionId={t.id} />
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
