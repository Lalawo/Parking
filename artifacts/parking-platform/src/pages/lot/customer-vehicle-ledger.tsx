import { useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "wouter";
import { AlertCircle, CarFront, Clock3, LoaderCircle, Search, UserRound } from "lucide-react";
import { useGetSiteAdminCustomerLedger } from "@workspace/api-client-react";

const tabs = [
  { key: "customers", label: "Khách hàng" },
  { key: "vehicles", label: "Phương tiện" },
  { key: "history", label: "Lịch sử gửi" },
] as const;
type LedgerTab = typeof tabs[number]["key"];
const tabForPath = (path: string): LedgerTab => path === "/lot/vehicles" ? "vehicles" : path === "/lot/vehicle-history" ? "history" : "customers";
const money = (value: number | null) => value == null ? "—" : `${new Intl.NumberFormat("vi-VN").format(value)} ₫`;
const dateTime = (value: string | null) => value ? new Date(value).toLocaleString("vi-VN") : "—";

export default function CustomerVehicleLedger() {
  const [path] = useLocation();
  const query = useGetSiteAdminCustomerLedger();
  const [search, setSearch] = useState("");
  const [activeTab, setActiveTab] = useState<LedgerTab>(() => tabForPath(path));
  const [customerId, setCustomerId] = useState<number | null>(null);
  const [vehicleId, setVehicleId] = useState<number | null>(null);
  const [sessionId, setSessionId] = useState<number | null>(null);

  useEffect(() => {
    setActiveTab(tabForPath(path));
    const params = new URLSearchParams(window.location.search);
    setCustomerId(Number(params.get("customerId")) || null);
    setVehicleId(Number(params.get("vehicleId")) || null);
    setSessionId(Number(params.get("sessionId")) || null);
  }, [path]);

  const data = query.data;
  const normalizedSearch = search.trim().toLocaleLowerCase("vi");
  const customers = useMemo(() => (data?.customers ?? []).filter((item) =>
    !normalizedSearch || [item.name, item.phone, item.email, `KH-${item.id}`].some((value) => value?.toLocaleLowerCase("vi").includes(normalizedSearch))),
  [data?.customers, normalizedSearch]);
  const vehicles = useMemo(() => (data?.vehicles ?? []).filter((item) =>
    !normalizedSearch || [item.plateNumber, item.brand, item.model, item.legacyOwnerName].some((value) => value?.toLocaleLowerCase("vi").includes(normalizedSearch))),
  [data?.vehicles, normalizedSearch]);
  const sessions = useMemo(() => (data?.sessions ?? []).filter((item) =>
    !normalizedSearch || [item.plateNumber, String(item.id), item.status].some((value) => value.toLocaleLowerCase("vi").includes(normalizedSearch))),
  [data?.sessions, normalizedSearch]);

  const selectedCustomer = data?.customers.find((item) => item.id === customerId);
  const selectedVehicle = data?.vehicles.find((item) => item.id === vehicleId);
  const selectedSession = data?.sessions.find((item) => item.id === sessionId);
  const customerVehicles = selectedCustomer ? data?.vehicles.filter((item) => selectedCustomer.vehicleIds.includes(item.id)) ?? [] : [];
  const vehicleSessions = selectedVehicle ? data?.sessions.filter((item) => item.vehicleId === selectedVehicle.id) ?? [] : [];

  return <main className="space-y-5" data-testid="site-admin-customer-vehicle-ledger">
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wider text-primary">Hồ sơ bãi xe</p>
        <h1 className="mt-1 text-2xl font-bold">Khách hàng, phương tiện & lịch sử</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">Tra cứu hồ sơ khách, phương tiện và lịch sử gửi xe trong cùng một màn hình; dữ liệu chỉ thuộc bãi được phân quyền.</p>
      </div>
      <label className="relative w-full max-w-sm">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Tìm mã, biển số hoặc tên..." className="h-10 w-full rounded-lg border border-border bg-background pl-9 pr-3 text-sm outline-none focus:ring-2 focus:ring-ring" aria-label="Tìm hồ sơ" />
      </label>
    </header>

    <nav aria-label="Nội dung hồ sơ" className="flex flex-wrap gap-2 border-b border-border pb-3">
      {tabs.map((tab) => <button key={tab.key} type="button" aria-pressed={activeTab === tab.key} onClick={() => setActiveTab(tab.key)} className={`rounded-lg px-3 py-2 text-sm font-medium ${activeTab === tab.key ? "bg-primary text-primary-foreground" : "bg-muted text-foreground hover:bg-muted/70"}`}>{tab.label}</button>)}
      {data && <span className="ml-auto self-center text-xs text-muted-foreground">Bãi #{data.lotId} · {data.customers.length} khách · {data.vehicles.length} xe · {data.sessions.length} lượt gần nhất</span>}
    </nav>

    {query.isLoading ? <div role="status" className="flex items-center gap-2 rounded-xl border border-border bg-card p-8 text-sm text-muted-foreground"><LoaderCircle className="h-4 w-4 animate-spin" />Đang tải dữ liệu hồ sơ...</div>
      : query.isError ? <div role="alert" className="flex gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-5"><AlertCircle className="mt-0.5 h-5 w-5 text-destructive" /><div><p className="font-semibold">Không tải được hồ sơ liên kết</p><p className="mt-1 text-sm text-muted-foreground">Dữ liệu không được thay bằng mẫu. Hãy thử tải lại hoặc kiểm tra quyền bãi.</p><button type="button" onClick={() => void query.refetch()} className="mt-3 rounded-md border border-border px-3 py-1.5 text-sm">Thử lại</button></div></div>
      : !data ? null : <>
        <section className="grid gap-4 xl:grid-cols-[minmax(0,1.4fr)_minmax(300px,0.8fr)]">
          <div className="overflow-hidden rounded-xl border border-border bg-card">
            {activeTab === "customers" ? <>
              <div className="border-b border-border px-4 py-3"><h2 className="font-semibold">Hồ sơ khách hàng đã định danh</h2><p className="mt-1 text-xs text-muted-foreground">Chỉ khách có customerId được lưu rõ ràng mới xuất hiện tại đây.</p></div>
              {customers.length ? <div className="divide-y divide-border">{customers.map((customer) => <button key={customer.id} type="button" onClick={() => { setCustomerId(customer.id); setVehicleId(null); setSessionId(null); }} className={`flex min-h-16 w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-muted/40 ${customerId === customer.id ? "bg-primary/5" : ""}`}><span className="flex items-center gap-3"><UserRound className="h-4 w-4 text-primary" /><span><b className="block">{customer.name || `Khách KH-${customer.id}`}</b><span className="text-xs text-muted-foreground">KH-{customer.id} · {customer.phone || "Chưa có điện thoại"}</span></span></span><span className="text-xs text-muted-foreground">{customer.vehicleIds.length} xe · {customer.ticketIds.length} vé</span></button>)}</div> : <p className="p-8 text-center text-sm text-muted-foreground">{data.customers.length ? "Không tìm thấy khách phù hợp." : "Bãi chưa có hồ sơ khách hàng đã liên kết."}</p>}
            </> : activeTab === "vehicles" ? <>
              <div className="border-b border-border px-4 py-3"><h2 className="font-semibold">Phương tiện trong dữ liệu bãi</h2><p className="mt-1 text-xs text-muted-foreground">Chủ xe cũ chỉ hiển thị như thông tin lưu trên xe, không tự tạo hồ sơ khách.</p></div>
              {vehicles.length ? <div className="divide-y divide-border">{vehicles.map((vehicle) => <button key={vehicle.id} type="button" onClick={() => { setVehicleId(vehicle.id); setCustomerId(null); setSessionId(null); }} className={`flex min-h-16 w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-muted/40 ${vehicleId === vehicle.id ? "bg-primary/5" : ""}`}><span className="flex items-center gap-3"><CarFront className="h-4 w-4 text-primary" /><span><b className="block font-mono">{vehicle.plateNumber}</b><span className="text-xs text-muted-foreground">XE-{vehicle.id} · {vehicle.vehicleType} · {vehicle.brand || "Chưa có hãng"}</span></span></span><span className={`text-xs ${vehicle.isBlacklisted ? "text-destructive" : "text-muted-foreground"}`}>{vehicle.isBlacklisted ? "Cảnh báo" : vehicle.customerId ? `KH-${vehicle.customerId}` : "Chưa liên kết khách"}</span></button>)}</div> : <p className="p-8 text-center text-sm text-muted-foreground">{data.vehicles.length ? "Không tìm thấy xe phù hợp." : "Chưa có xe liên quan đến lượt hoặc vé của bãi."}</p>}
            </> : <>
              <div className="border-b border-border px-4 py-3"><h2 className="font-semibold">Lượt xe gần đây</h2><p className="mt-1 text-xs text-muted-foreground">Tối đa 500 lượt mới nhất; lượt chưa liên kết vẫn giữ trạng thái chưa định danh.</p></div>
              {sessions.length ? <div className="divide-y divide-border">{sessions.map((session) => <button key={session.id} type="button" onClick={() => { setSessionId(session.id); setVehicleId(null); setCustomerId(null); }} className={`flex min-h-16 w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-muted/40 ${sessionId === session.id ? "bg-primary/5" : ""}`}><span className="flex items-center gap-3"><Clock3 className="h-4 w-4 text-primary" /><span><b className="block font-mono">{session.plateNumber}</b><span className="text-xs text-muted-foreground">Lượt #{session.id} · {dateTime(session.entryTime)}</span></span></span><span className="text-right text-xs text-muted-foreground">{session.status === "active" ? "Đang gửi" : "Đã kết thúc"}<span className="block">{money(session.fee)}</span></span></button>)}</div> : <p className="p-8 text-center text-sm text-muted-foreground">{data.sessions.length ? "Không tìm thấy lượt phù hợp." : "Bãi chưa ghi nhận lượt gửi xe."}</p>}
            </>}
          </div>

          <aside className="rounded-xl border border-border bg-card p-4">
            {activeTab === "customers" && selectedCustomer && <div>
              <p className="text-xs uppercase tracking-wide text-muted-foreground">Hồ sơ khách · KH-{selectedCustomer.id}</p>
              <h2 className="mt-1 text-lg font-bold">{selectedCustomer.name || "Chưa có tên"}</h2>
              <dl className="mt-4 space-y-2 text-sm">
                <div><dt className="text-muted-foreground">Loại hồ sơ</dt><dd>{selectedCustomer.customerKind === "identified" ? "Đã định danh" : "Ẩn danh"}</dd></div>
                <div><dt className="text-muted-foreground">Điện thoại</dt><dd>{selectedCustomer.phone || "Chưa có"}</dd></div>
                <div><dt className="text-muted-foreground">Email</dt><dd>{selectedCustomer.email || "Chưa có"}</dd></div>
              </dl>
              <h3 className="mt-5 font-semibold">Phương tiện liên kết</h3>
              {customerVehicles.length ? <ul className="mt-2 space-y-2">{customerVehicles.map((vehicle) => <li key={vehicle.id}><Link href={`/lot/vehicles?vehicleId=${vehicle.id}`} className="text-sm font-mono text-primary underline-offset-4 hover:underline">{vehicle.plateNumber} · XE-{vehicle.id}</Link></li>)}</ul> : <p className="mt-2 text-sm text-muted-foreground">Chưa liên kết phương tiện.</p>}
            </div>}
            {activeTab === "vehicles" && selectedVehicle && <div>
              <p className="text-xs uppercase tracking-wide text-muted-foreground">Phương tiện · XE-{selectedVehicle.id}</p>
              <h2 className="mt-1 text-xl font-bold font-mono">{selectedVehicle.plateNumber}</h2>
              <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
                <div><dt className="text-muted-foreground">Loại xe</dt><dd>{selectedVehicle.vehicleType}</dd></div>
                <div><dt className="text-muted-foreground">Hãng / mẫu</dt><dd>{[selectedVehicle.brand, selectedVehicle.model].filter(Boolean).join(" ") || "Chưa có"}</dd></div>
                <div><dt className="text-muted-foreground">Chủ xe cũ</dt><dd>{selectedVehicle.legacyOwnerName || "Chưa ghi nhận"}</dd></div>
                <div><dt className="text-muted-foreground">Trạng thái</dt><dd>{selectedVehicle.isBlacklisted ? "Có cảnh báo" : "Bình thường"}</dd></div>
              </dl>
              <h3 className="mt-5 font-semibold">Liên kết định danh</h3>
              {selectedVehicle.customerId ? <Link href={`/lot/customers?customerId=${selectedVehicle.customerId}`} className="mt-2 inline-block text-sm text-primary underline-offset-4 hover:underline">Mở khách KH-{selectedVehicle.customerId}</Link> : <p className="mt-2 text-sm text-muted-foreground">Chưa có customerId; không gán chủ xe từ tên/biển số.</p>}
              <h3 className="mt-5 font-semibold">Lịch sử theo xe</h3>
              {vehicleSessions.length ? <ul className="mt-2 space-y-2">{vehicleSessions.slice(0, 8).map((session) => <li key={session.id}><Link href={`/lot/vehicle-history?sessionId=${session.id}`} className="text-sm text-primary underline-offset-4 hover:underline">Lượt #{session.id} · {dateTime(session.entryTime)}</Link></li>)}</ul> : <p className="mt-2 text-sm text-muted-foreground">Chưa có lượt được liên kết với xe này.</p>}
            </div>}
            {activeTab === "history" && selectedSession && <div>
              <p className="text-xs uppercase tracking-wide text-muted-foreground">Lượt gửi · #{selectedSession.id}</p>
              <h2 className="mt-1 text-xl font-bold font-mono">{selectedSession.plateNumber}</h2>
              <dl className="mt-4 space-y-2 text-sm">
                <div><dt className="text-muted-foreground">Vào bãi</dt><dd>{dateTime(selectedSession.entryTime)}</dd></div>
                <div><dt className="text-muted-foreground">Ra bãi</dt><dd>{dateTime(selectedSession.exitTime)}</dd></div>
                <div><dt className="text-muted-foreground">Trạng thái / phí</dt><dd>{selectedSession.status === "active" ? "Đang gửi" : "Đã kết thúc"} · {money(selectedSession.fee)}</dd></div>
                <div><dt className="text-muted-foreground">Khu vực</dt><dd>{selectedSession.zone || "Chưa ghi nhận"}</dd></div>
              </dl>
              {selectedSession.vehicleId ? <Link href={`/lot/vehicles?vehicleId=${selectedSession.vehicleId}`} className="mt-4 inline-block text-sm text-primary underline-offset-4 hover:underline">Mở xe XE-{selectedSession.vehicleId}</Link> : <p className="mt-4 text-sm text-muted-foreground">Lượt này chưa khớp hồ sơ xe đã đăng ký; không suy đoán khách hàng.</p>}
              {selectedSession.customerId && <Link href={`/lot/customers?customerId=${selectedSession.customerId}`} className="mt-2 block text-sm text-primary underline-offset-4 hover:underline">Mở khách KH-{selectedSession.customerId}</Link>}
            </div>}
            {!((activeTab === "customers" && selectedCustomer)
              || (activeTab === "vehicles" && selectedVehicle)
              || (activeTab === "history" && selectedSession))
              && <div className="flex min-h-48 flex-col items-center justify-center text-center">
                <div className="rounded-full bg-muted p-3"><Search className="h-5 w-5 text-muted-foreground" /></div>
                <h2 className="mt-3 font-semibold">Chọn một hồ sơ</h2>
                <p className="mt-1 max-w-xs text-sm text-muted-foreground">Chi tiết và liên kết cùng mã định danh sẽ hiển thị tại đây.</p>
              </div>}
          </aside>
        </section>
        <p className="text-xs text-muted-foreground">{data.linkPolicy}</p>
      </>}
  </main>;
}
