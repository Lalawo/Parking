import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Building2, Car, CircleDollarSign, Clock3, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useAuthStore } from "@/store/auth-store";
import { Link } from "wouter";

type Row = Record<string, unknown>;
type CustomerProfile = { id: number; name: string; email?: string | null; phone?: string | null; taxCode?: string | null };
type PortalData = {
  profile: CustomerProfile | null;
  vehicles: Row[];
  history: Row[];
  passes: Row[];
  payments: Row[];
};

const EMPTY: PortalData = { profile: null, vehicles: [], history: [], passes: [], payments: [] };
const API = `${import.meta.env.VITE_API_BASE_URL ?? ""}/api/customer-portal`;

function dateLabel(value: unknown) {
  if (!value) return "—";
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? String(value) : new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function money(value: unknown) {
  const amount = Number(value);
  return Number.isFinite(amount) ? new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND", maximumFractionDigits: 0 }).format(amount) : "—";
}

function downloadReceipt(payment: Row) {
  const details = [
    "PARKOS — BIÊN NHẬN THANH TOÁN",
    `Mã biên nhận: ${String(payment.providerPaymentId ?? payment.orderReference ?? payment.id)}`,
    `Ngày thanh toán: ${dateLabel(payment.createdAt)}`,
    `Số tiền: ${money(payment.amount)}`,
    `Trạng thái: ${String(payment.status)}`,
    `Phương thức: ${String(payment.paymentMethod)}`,
  ].join("\n");
  const url = URL.createObjectURL(new Blob([details], { type: "text/plain;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `parkos-receipt-${String(payment.id)}.txt`;
  anchor.click();
  URL.revokeObjectURL(url);
}

export default function CustomerPortal() {
  const { token, user } = useAuthStore();
  const isBusiness = user?.role === "business_customer_admin";
  const [data, setData] = useState<PortalData>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [plateNumber, setPlateNumber] = useState("");
  const [vehicleType, setVehicleType] = useState("car");
  const [brand, setBrand] = useState("");
  const [employeeName, setEmployeeName] = useState("");
  const [employeeCode, setEmployeeCode] = useState("");
  const [employeeEmail, setEmployeeEmail] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);

  const request = useCallback(async (path: string, init: RequestInit = {}) => {
    const response = await fetch(`${API}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...init.headers,
      },
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result?.error || "Không thể tải dữ liệu khách hàng.");
    return result;
  }, [token]);

  const refresh = useCallback(async () => {
    if (!token) return;
    setLoading(true); setError("");
    try {
      const [me, vehicles] = await Promise.all([request("/me"), request("/vehicles")]);
      const individualData = me.type === "individual"
        ? await Promise.all([request("/history"), request("/passes"), request("/payments")])
        : [{ history: [] }, { passes: [] }, { payments: [] }];
      setData({
        profile: me.profile,
        vehicles: vehicles.vehicles ?? [],
        history: individualData[0].history ?? [],
        passes: individualData[1].passes ?? [],
        payments: individualData[2].payments ?? [],
      });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Không thể tải hồ sơ.");
    } finally { setLoading(false); }
  }, [request, token]);

  useEffect(() => { void refresh(); }, [refresh]);

  const addVehicle = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    try {
      const path = editingId
        ? `${isBusiness ? "/business/vehicles" : "/vehicles"}/${editingId}`
        : isBusiness ? "/business/vehicles" : "/vehicles";
      const body = isBusiness
        ? { plateNumber, vehicleType, brand, employeeName, employeeCode, employeeEmail: employeeEmail || undefined }
        : { plateNumber, vehicleType, brand };
      await request(path, { method: editingId ? "PATCH" : "POST", body: JSON.stringify(body) });
      setPlateNumber(""); setBrand(""); setEmployeeName(""); setEmployeeCode(""); setEmployeeEmail("");
      setEditingId(null);
      setNotice(editingId ? "Đã cập nhật phương tiện và phân công." : "Đã lưu phương tiện và phân công.");
      await refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Không thể lưu phương tiện."); }
    finally { setBusy(false); }
  };

  const removeVehicle = async (id: unknown) => {
    if (!window.confirm("Gỡ phương tiện này khỏi hồ sơ?")) return;
    setError(""); setNotice("");
    try {
      await request(`${isBusiness ? "/business/vehicles" : "/vehicles"}/${Number(id)}`, { method: "DELETE" });
      setNotice("Đã gỡ phương tiện khỏi hồ sơ.");
      await refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Không thể gỡ phương tiện."); }
  };

  const editVehicle = (vehicle: Row) => {
    setEditingId(Number(vehicle.id));
    setPlateNumber(String(vehicle.plateNumber ?? ""));
    setVehicleType(String(vehicle.vehicleType ?? "car"));
    setBrand(String(vehicle.brand ?? ""));
    setEmployeeName(String(vehicle.employeeName ?? ""));
    setEmployeeCode(String(vehicle.employeeCode ?? ""));
    setEmployeeEmail(String(vehicle.employeeEmail ?? ""));
  };

  if (loading && !data.profile) return <div className="p-8 text-sm text-muted-foreground" role="status">Đang tải hồ sơ khách hàng…</div>;
  if (error && !data.profile) return (
    <section className="mx-auto max-w-3xl p-6">
      <div className="rounded-2xl border border-amber-500/30 bg-amber-500/5 p-6">
        <h1 className="text-xl font-bold">Chưa thể mở hồ sơ khách hàng</h1>
        <p className="mt-2 text-sm text-muted-foreground">{error}</p>
        <p className="mt-2 text-sm text-muted-foreground">Quản trị viên cần liên kết tài khoản này với hồ sơ đã xác minh.</p>
      </div>
    </section>
  );

  return (
    <main className="mx-auto max-w-7xl space-y-6 p-4 md:p-8">
      <header id="customer-overview" className="scroll-mt-24 flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm font-semibold uppercase tracking-wider text-primary">{isBusiness ? "Tài khoản doanh nghiệp" : "Tài khoản cá nhân"}</p>
          <h1 className="mt-1 text-3xl font-bold">{data.profile?.name ?? "Hồ sơ khách hàng"}</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {[data.profile?.email, data.profile?.phone, data.profile?.taxCode && `MST ${data.profile.taxCode}`].filter(Boolean).join(" · ") || "Thông tin hồ sơ đã liên kết"}
          </p>
        </div>
        <button onClick={() => void refresh()} disabled={loading} className="inline-flex h-10 items-center gap-2 rounded-lg border px-3 text-sm hover:bg-muted disabled:opacity-50">
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Làm mới
        </button>
      </header>

      {(error || notice) && <p role={error ? "alert" : "status"} className={`rounded-lg border p-3 text-sm ${error ? "border-destructive/40 text-destructive" : "border-emerald-500/30 text-emerald-600"}`}>{error || notice}</p>}

      <nav aria-label="Mục trong hồ sơ" className="flex flex-wrap gap-2 rounded-xl border bg-card p-2">
        <a href="#customer-overview" className="rounded-lg px-3 py-2 text-sm font-semibold hover:bg-muted">Tổng quan</a>
        <a href="#customer-vehicles" className="rounded-lg px-3 py-2 text-sm font-semibold hover:bg-muted">{isBusiness ? "Đội xe & phân công" : "Phương tiện"}</a>
        <Link href="/customer/cards" className="rounded-lg px-3 py-2 text-sm font-semibold text-primary hover:bg-muted" data-testid="link-customer-cards">{isBusiness ? "Thẻ của doanh nghiệp" : "Thẻ gửi xe"}</Link>
        {!isBusiness && <>
          <a href="#customer-passes" className="rounded-lg px-3 py-2 text-sm font-semibold hover:bg-muted">Vé tháng</a>
          <a href="#customer-payments" className="rounded-lg px-3 py-2 text-sm font-semibold hover:bg-muted">Thanh toán</a>
          <a href="#customer-history" className="rounded-lg px-3 py-2 text-sm font-semibold hover:bg-muted">Lịch sử gửi xe</a>
        </>}
      </nav>

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {(isBusiness ? [
          { label: "Phương tiện", value: data.vehicles.length, icon: Car },
          { label: "Nhân sự được phân công", value: data.vehicles.filter((row) => row.employeeName).length, icon: Building2 },
        ] : [
          { label: "Phương tiện", value: data.vehicles.length, icon: Car },
          { label: "Lượt gửi xe", value: data.history.length, icon: Clock3 },
          { label: "Vé tháng", value: data.passes.length, icon: Building2 },
          { label: "Thanh toán", value: data.payments.length, icon: CircleDollarSign },
        ]).map(({ label, value, icon: Icon }) => <div key={label} className="rounded-xl border bg-card p-4">
          <div className="flex items-center justify-between text-sm text-muted-foreground"><span>{label}</span><Icon className="h-4 w-4" /></div>
          <p className="mt-3 text-2xl font-bold">{value}</p>
        </div>)}
      </section>

      <section className="grid gap-6 xl:grid-cols-[minmax(0,1.4fr)_minmax(320px,0.8fr)]">
        <div id="customer-vehicles" className="scroll-mt-24 rounded-2xl border bg-card p-5">
          <div className="mb-4 flex items-center justify-between">
            <div><h2 className="text-lg font-semibold">{isBusiness ? "Đội xe & phân công nhân viên" : "Phương tiện của tôi"}</h2><p className="mt-1 text-sm text-muted-foreground">Chỉ hồ sơ được liên kết mới có thể xem hoặc chỉnh sửa.</p></div>
          </div>
          <form onSubmit={addVehicle} className="mb-5 grid gap-3 rounded-xl bg-muted/40 p-4 md:grid-cols-2">
            <input required value={plateNumber} onChange={(event) => setPlateNumber(event.target.value.toUpperCase())} placeholder="Biển số xe" aria-label="Biển số xe" className="h-10 rounded-lg border bg-background px-3 text-sm" />
            <select value={vehicleType} onChange={(event) => setVehicleType(event.target.value)} aria-label="Loại xe" className="h-10 rounded-lg border bg-background px-3 text-sm">
              <option value="car">Ô tô</option><option value="motorbike">Xe máy</option><option value="truck">Xe tải</option><option value="bus">Xe buýt</option><option value="bicycle">Xe đạp</option>
            </select>
            <input value={brand} onChange={(event) => setBrand(event.target.value)} placeholder="Hãng xe (không bắt buộc)" aria-label="Hãng xe" className="h-10 rounded-lg border bg-background px-3 text-sm" />
            {isBusiness && <>
              <input required value={employeeName} onChange={(event) => setEmployeeName(event.target.value)} placeholder="Nhân viên phụ trách" aria-label="Nhân viên phụ trách" className="h-10 rounded-lg border bg-background px-3 text-sm" />
              <input value={employeeCode} onChange={(event) => setEmployeeCode(event.target.value)} placeholder="Mã nhân viên" aria-label="Mã nhân viên" className="h-10 rounded-lg border bg-background px-3 text-sm" />
              <input type="email" value={employeeEmail} onChange={(event) => setEmployeeEmail(event.target.value)} placeholder="Email nhân viên" aria-label="Email nhân viên" className="h-10 rounded-lg border bg-background px-3 text-sm" />
            </>}
            <div className="flex gap-2">
              <button disabled={busy} className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50"><Plus className="h-4 w-4" /> {editingId ? "Lưu thay đổi" : "Thêm phương tiện"}</button>
              {editingId && <button type="button" onClick={() => { setEditingId(null); setPlateNumber(""); setBrand(""); setEmployeeName(""); setEmployeeCode(""); setEmployeeEmail(""); }} className="h-10 rounded-lg border px-3 text-sm">Hủy</button>}
            </div>
          </form>
          <div className="divide-y">
            {data.vehicles.map((vehicle) => <div key={String(vehicle.vehicleId ?? vehicle.id)} className="flex items-center justify-between gap-3 py-3">
              <div><p className="font-semibold">{String(vehicle.plateNumber)}</p><p className="text-sm text-muted-foreground">{[vehicle.vehicleType, vehicle.brand, vehicle.model].filter(Boolean).join(" · ")}</p>
                {isBusiness && <p className="mt-1 text-xs text-muted-foreground">Phụ trách: {String(vehicle.employeeName ?? "Chưa phân công")} {vehicle.employeeCode ? `· ${String(vehicle.employeeCode)}` : ""}</p>}
              </div>
              <div className="flex items-center gap-1">
                <button onClick={() => editVehicle(vehicle)} aria-label={`Sửa ${String(vehicle.plateNumber)}`} className="rounded-lg border px-2 py-1 text-xs hover:bg-muted">Sửa</button>
                <button onClick={() => void removeVehicle(vehicle.id)} aria-label={`Gỡ ${String(vehicle.plateNumber)}`} className="rounded-lg p-2 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"><Trash2 className="h-4 w-4" /></button>
              </div>
            </div>)}
            {!data.vehicles.length && <p className="py-6 text-center text-sm text-muted-foreground">Chưa có phương tiện được liên kết.</p>}
          </div>
        </div>

        {!isBusiness && <div className="space-y-6">
          <DataPanel id="customer-passes" title="Vé tháng & đăng ký" rows={data.passes} empty="Chưa có vé tháng." render={(row) => (
            <><p className="font-medium">{String(row.plateNumber)} · {String(row.ticketNumber)}</p><p className="text-xs text-muted-foreground">Hiệu lực: {dateLabel(row.startsAt)} – {dateLabel(row.expiresAt)} · {String(row.membershipStatus ?? row.status)}</p></>
          )} />
          <DataPanel id="customer-payments" title="Thanh toán & biên nhận" rows={data.payments} empty="Chưa có thanh toán." render={(row) => (
            <div className="flex items-start justify-between gap-3">
              <div><p className="font-medium">{money(row.amount)} · {String(row.status)}</p><p className="text-xs text-muted-foreground">Mã biên nhận {String(row.providerPaymentId ?? row.orderReference ?? `#${String(row.id)}`)} · {dateLabel(row.createdAt)} · {String(row.paymentMethod)}</p></div>
              {row.status === "succeeded" && <button onClick={() => downloadReceipt(row)} className="shrink-0 rounded-lg border px-3 py-2 text-xs hover:bg-muted">Tải biên nhận</button>}
            </div>
          )} />
        </div>}
      </section>

      {!isBusiness && <DataPanel id="customer-history" title="Lịch sử gửi xe" rows={data.history} empty="Chưa có lượt gửi xe được liên kết với hồ sơ." render={(row) => (
        <div className="grid gap-1 sm:grid-cols-2"><p className="font-medium">{String(row.plateNumber)} · {String(row.ticketNumber)}</p><p className="text-sm sm:text-right">{money(row.feeAmount)} · {String(row.paymentStatus)}</p><p className="text-xs text-muted-foreground">{dateLabel(row.entryTime)} – {dateLabel(row.exitTime)}</p><p className="text-xs text-muted-foreground sm:text-right">Bãi #{String(row.lotId)}</p></div>
      )} />}
    </main>
  );
}

function DataPanel({ id, title, rows, empty, render }: { id?: string; title: string; rows: Row[]; empty: string; render: (row: Row) => React.ReactNode }) {
  return <section id={id} className="scroll-mt-24 rounded-2xl border bg-card p-5"><h2 className="mb-3 text-lg font-semibold">{title}</h2>
    {rows.length ? <div className="divide-y">{rows.slice(0, 8).map((row) => <div key={String(row.id)} className="py-3">{render(row)}</div>)}</div> : <p className="py-5 text-sm text-muted-foreground">{empty}</p>}
  </section>;
}
