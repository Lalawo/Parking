import { useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import {
  Activity, AlertTriangle, ArrowDownUp, Bell, Building2, Camera, CarFront,
  CheckCircle2, ChevronLeft, ChevronRight, CircleDollarSign, Clock3, Cpu, Eye,
  Map, Radio, RefreshCw, Search, ShieldAlert, Ticket, WifiOff,
} from "lucide-react";
import {
  getListDevicesQueryKey, getListLocalInstallationsQueryKey, getListParkingLotsQueryKey,
  getListParkingSessionsQueryKey, getListPartnersQueryKey, getListSupportTicketsQueryKey,
  getListTransactionsQueryKey, getSearchTransactionsQueryKey, useSearchTransactions,
  getGetAnprEventQueryKey, getListAnprEventsQueryKey, useGetAnprEvent, useListAnprEvents,
  getGetSupportTicketQueryKey, getListSupportTicketAgentsQueryKey,
  useCreateSupportTicket, useGetSupportTicket, useListSupportTicketAgents, useUpdateSupportTicket,
  useListDevices, useListParkingLots, useListParkingSessions, useListPartners,
  useListSupportTickets, useListTransactions, useListLocalInstallations,
} from "@workspace/api-client-react";
import { useAuthStore } from "@/store/auth-store";
import type { ListParkingSessionsParams, SupportTicketInput, SupportTicketPriority, SupportTicketStatus, SupportTicketUpdate } from "@workspace/api-client-react";
import { TransactionAnprEvidence } from "@/components/transaction-anpr-evidence";
import StaffOperationsCockpit from "@/pages/staff/operations-cockpit";

/** Every vehicle still inside, however long ago it entered: the unfiltered list stops at the newest sessions. */
const ACTIVE_SESSION_PARAMS = { status: "active", limit: 1000 } as ListParkingSessionsParams;

type PortalRole = "super_admin" | "partner_admin" | "lot_admin" | "staff" | "technical_admin";
type SessionRow = { id: number; lotId: number; lotName?: string; plateNumber: string; entryTime: string; status: string };
type TransactionRow = { id: number; lotId?: number | null; status: string; amount?: number | string; createdAt: string };
type DeviceRow = { id: number; lotId: number; name: string; status: string; lotName?: string };
type LotRow = { id: number; name: string; city?: string; capacity?: number; vehiclesInside?: number; partnerId?: number };
type TicketRow = { id: number; ticketNumber: string; subject: string; status: SupportTicketStatus; priority: SupportTicketPriority; updatedAt: string; sourceType: "device" | "local_core" | "capacity" | "transaction" | null; sourceId: string | null; sourceLabel: string | null; sourceLotId: number | null; assignedToName: string | null; slaDueAt: string };
type InstallRow = { id: number; lotId?: number; name?: string; lotName?: string; status: string; lastHeartbeatAt?: string | null; lastSyncAt?: string | null; errorCount?: number };
type AnprStatus = "matched" | "unmatched" | "low_confidence";
type AlertSourceType = "device" | "local_core" | "capacity" | "transaction";
type IncidentWarning = { sourceType: AlertSourceType; sourceId: string; title: string; detail: string; priority: SupportTicketPriority; subject: string };

function defaultDateTimeInput(date: Date) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function asIso(value: string) {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function imageSrc(imageUrl: string) {
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/|\/)/i.test(imageUrl)) return imageUrl;
  const base = import.meta.env.BASE_URL.endsWith("/") ? import.meta.env.BASE_URL : `${import.meta.env.BASE_URL}/`;
  return `${base}${imageUrl.replace(/^\.?\//, "")}`;
}

function anprStatusLabel(status: AnprStatus) {
  if (status === "matched") return "Đã khớp phiên";
  if (status === "unmatched") return "Chưa khớp phiên";
  return "Độ tin cậy thấp";
}

const ROLE_LABEL: Record<PortalRole, string> = {
  super_admin: "Quản trị toàn hệ thống",
  partner_admin: "Quản trị đối tác",
  lot_admin: "Quản trị bãi xe",
  staff: "Nhân viên vận hành",
  technical_admin: "Quản trị kỹ thuật",
};

const ROLE_CONTEXT: Record<PortalRole, string> = {
  super_admin: "Toàn mạng lưới · lọc theo đối tác và bãi xe, theo dõi thanh toán, thiết bị và đồng bộ.",
  partner_admin: "Danh mục bãi thuộc đối tác · theo dõi phiên, giao dịch và tình trạng sức chứa.",
  lot_admin: "Bãi xe trong phạm vi được cấp · theo dõi phiên, giao dịch, thiết bị và sức chứa.",
  staff: "Theo dõi hoạt động trong ca · ưu tiên phiên đang gửi, sự kiện ANPR và yêu cầu cần xử lý.",
  technical_admin: "Phạm vi triển khai kỹ thuật · tập trung vào ANPR, thiết bị và đồng bộ Local Core.",
};

function CountCard({ title, value, icon: Icon, tone = "default" }: {
  title: string; value: number | string; icon: typeof Activity; tone?: "default" | "warning" | "danger";
}) {
  const iconTone = tone === "danger" ? "text-destructive" : tone === "warning" ? "text-amber-600" : "text-primary";
  return <div className="flex min-h-[76px] items-center justify-between gap-3 rounded-xl border border-border bg-card px-3 py-2.5">
    <div className="min-w-0">
      <p className="text-[11px] font-medium leading-4 text-muted-foreground">{title}</p>
      <p className="mt-1 text-2xl font-bold leading-none tracking-tight tabular-nums">{value}</p>
    </div>
    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted/70"><Icon className={`h-4 w-4 ${iconTone}`} /></span>
  </div>;
}

function State({ loading, error, empty }: { loading?: boolean; error?: boolean; empty?: boolean }) {
  if (loading) return <p className="py-4 text-sm text-muted-foreground" role="status">Đang tải dữ liệu…</p>;
  if (error) return <p className="py-4 text-sm text-destructive" role="alert">Không tải được dữ liệu. Hãy thử tải lại.</p>;
  if (empty) return <p className="py-4 text-sm text-muted-foreground">Chưa có dữ liệu phù hợp trong phạm vi được cấp.</p>;
  return null;
}

function SharedOperationsCenter() {
  const queryClient = useQueryClient();
  const { user } = useAuthStore();
  const role = (user?.role ?? "staff") as PortalRole;
  const superAdmin = role === "super_admin";
  const canSeeNetwork = role === "super_admin" || role === "partner_admin" || role === "lot_admin";
  const canSeePayments = canSeeNetwork;
  const canSeeSessions = role !== "technical_admin";
  const canSeeDevices = role === "super_admin" || role === "partner_admin" || role === "lot_admin" || role === "technical_admin";
  const canSeeSync = role === "super_admin" || role === "partner_admin" || role === "lot_admin" || role === "technical_admin";
  const canSeePartnerFilters = superAdmin;
  const [search, setSearch] = useState("");
  const [activePanel, setActivePanel] = useState<"overview" | "activity">("overview");
  const [transactionIdFilter, setTransactionIdFilter] = useState("");
  const [transactionStatusFilter, setTransactionStatusFilter] = useState<"" | "pending" | "succeeded" | "failed" | "refunded">("");
  const [transactionLotFilter, setTransactionLotFilter] = useState("");
  const [transactionFrom, setTransactionFrom] = useState("");
  const [transactionTo, setTransactionTo] = useState("");
  const [transactionAnomalyFilter, setTransactionAnomalyFilter] = useState<"all" | "review">("all");
  const [transactionPage, setTransactionPage] = useState(1);
  const [partnerFilter, setPartnerFilter] = useState("");
  const [lotFilter, setLotFilter] = useState("");
  const [anprFrom, setAnprFrom] = useState(() => defaultDateTimeInput(new Date(Date.now() - 24 * 60 * 60 * 1000)));
  const [anprTo, setAnprTo] = useState(() => defaultDateTimeInput(new Date()));
  const [anprLotFilter, setAnprLotFilter] = useState("");
  const [anprCameraFilter, setAnprCameraFilter] = useState("");
  const [anprPlateFilter, setAnprPlateFilter] = useState("");
  const [anprStatusFilter, setAnprStatusFilter] = useState("");
  const [anprPage, setAnprPage] = useState(1);
  const [selectedAnprEventId, setSelectedAnprEventId] = useState<number | null>(null);
  const [selectedTransactionId, setSelectedTransactionId] = useState<number | null>(null);
  const [selectedIncidentId, setSelectedIncidentId] = useState<number | null>(null);
  const [incidentStatus, setIncidentStatus] = useState<SupportTicketStatus>("open");
  const [incidentPriority, setIncidentPriority] = useState<SupportTicketPriority>("normal");
  const [incidentAssignee, setIncidentAssignee] = useState("");
  const [incidentNote, setIncidentNote] = useState("");
  const [incidentNotice, setIncidentNotice] = useState("");
  const [incidentError, setIncidentError] = useState("");
  const handlePanelTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const nextPanel = activePanel === "overview" ? "activity" : "overview";
    setActivePanel(nextPanel);
    document.getElementById(`operations-tab-${nextPanel}`)?.focus();
  };

  const sessionsQ = useListParkingSessions(ACTIVE_SESSION_PARAMS, { query: { queryKey: getListParkingSessionsQueryKey(ACTIVE_SESSION_PARAMS), enabled: canSeeSessions, refetchInterval: 300_000 } });
  const txQ = useListTransactions(undefined, { query: { queryKey: getListTransactionsQueryKey(), enabled: canSeePayments, refetchInterval: 300_000 } });
  const transactionSearchParams = useMemo(() => ({
    transactionId: transactionIdFilter && Number(transactionIdFilter) > 0 ? Number(transactionIdFilter) : undefined,
    status: transactionStatusFilter || undefined,
    partnerId: superAdmin && partnerFilter ? Number(partnerFilter) : undefined,
    lotId: transactionLotFilter ? Number(transactionLotFilter) : (lotFilter ? Number(lotFilter) : undefined),
    from: asIso(transactionFrom),
    to: asIso(transactionTo),
    anomaly: transactionAnomalyFilter,
    page: transactionPage,
    pageSize: 25,
  }), [transactionIdFilter, transactionStatusFilter, superAdmin, partnerFilter, lotFilter, transactionLotFilter, transactionFrom, transactionTo, transactionAnomalyFilter, transactionPage]);
  const transactionSearchQ = useSearchTransactions(transactionSearchParams, {
    query: { queryKey: getSearchTransactionsQueryKey(transactionSearchParams), enabled: canSeePayments, refetchInterval: 300_000 },
  });
  const devicesQ = useListDevices(undefined, { query: { queryKey: getListDevicesQueryKey(), enabled: canSeeDevices, refetchInterval: 300_000 } });
  const lotsQ = useListParkingLots(undefined, { query: { queryKey: getListParkingLotsQueryKey(), enabled: canSeeNetwork || role === "staff", refetchInterval: 300_000 } });
  const partnersQ = useListPartners({ query: { queryKey: getListPartnersQueryKey(), enabled: canSeePartnerFilters } });
  const ticketsQ = useListSupportTickets(undefined, { query: { queryKey: getListSupportTicketsQueryKey(), enabled: true, refetchInterval: 300_000 } });
  const createIncident = useCreateSupportTicket();
  const agentsQ = useListSupportTicketAgents({ query: { queryKey: getListSupportTicketAgentsQueryKey(), enabled: superAdmin } });
  const incidentDetailQ = useGetSupportTicket(selectedIncidentId ?? 0, { query: { queryKey: getGetSupportTicketQueryKey(selectedIncidentId ?? 0), enabled: selectedIncidentId !== null } });
  const updateIncident = useUpdateSupportTicket();
  const installsQ = useListLocalInstallations(undefined, { query: { queryKey: getListLocalInstallationsQueryKey(), enabled: canSeeSync, refetchInterval: 300_000 } });

  const sessions = (sessionsQ.data ?? []) as SessionRow[];
  const transactions = (txQ.data ?? []) as TransactionRow[];
  const devices = (devicesQ.data ?? []) as DeviceRow[];
  const lots = (lotsQ.data ?? []) as LotRow[];
  const tickets = (ticketsQ.data ?? []) as TicketRow[];
  const installs = (installsQ.data ?? []) as InstallRow[];
  const partners = partnersQ.data ?? [];
  const anprParams = useMemo(() => ({
    from: asIso(anprFrom),
    to: asIso(anprTo),
    lotId: anprLotFilter ? Number(anprLotFilter) : undefined,
    cameraId: anprCameraFilter ? Number(anprCameraFilter) : undefined,
    plateNumber: anprPlateFilter.trim() || undefined,
    recognitionStatus: anprStatusFilter ? anprStatusFilter as AnprStatus : undefined,
    page: anprPage,
    pageSize: 25,
  }), [anprFrom, anprTo, anprLotFilter, anprCameraFilter, anprPlateFilter, anprStatusFilter, anprPage]);
  const canSeeAnpr = role === "super_admin" || role === "partner_admin" || role === "lot_admin" || role === "staff" || role === "technical_admin";
  const anprEventsQ = useListAnprEvents(anprParams, {
    query: { queryKey: getListAnprEventsQueryKey(anprParams), enabled: canSeeAnpr, refetchInterval: 300_000 },
  });
  const selectedAnprEventQ = useGetAnprEvent(selectedAnprEventId ?? 0, {
    query: {
      queryKey: getGetAnprEventQueryKey(selectedAnprEventId ?? 0),
      enabled: selectedAnprEventId !== null && canSeeAnpr,
      refetchInterval: 300_000,
    },
  });
  const anprLots = role === "technical_admin"
    ? installs.filter((item): item is InstallRow & { lotId: number } => typeof item.lotId === "number").map((item) => ({ id: item.lotId, name: item.lotName ?? `Bãi #${item.lotId}` }))
    : lots;
  const anprCameras = anprEventsQ.data?.cameras ?? [];
  const chosenLots = lots.filter((lot) => (!partnerFilter || String(lot.partnerId) === partnerFilter) && (!lotFilter || String(lot.id) === lotFilter));
  const scopedLotIds = useMemo(() => new Set(chosenLots.map((lot) => lot.id)), [chosenLots]);
  const inScope = (lotId?: number | null) => !canSeePartnerFilters || (!partnerFilter && !lotFilter) || (lotId != null && scopedLotIds.has(lotId));
  const activeSessions = sessions.filter((row) => row.status === "active" && inScope(row.lotId));
  const abnormalTransactions = transactions.filter((row) => row.status === "failed" && inScope(row.lotId));
  const offlineDevices = devices.filter((row) => ["offline", "error"].includes(row.status) && inScope(row.lotId));
  const capacityWarnings = chosenLots.filter((lot) => Number(lot.capacity) > 0 && Number(lot.vehiclesInside ?? 0) / Number(lot.capacity) >= 0.9);
  const syncWarnings = installs.filter((row) => ["offline", "error", "needs_attention", "degraded"].includes(row.status));
  const orderedInstallations = [...installs].sort((a, b) =>
    new Date(b.lastHeartbeatAt ?? 0).getTime() - new Date(a.lastHeartbeatAt ?? 0).getTime());
  const openTickets = tickets.filter((ticket) => !["resolved", "closed"].includes(ticket.status));
  const incidentWarnings: IncidentWarning[] = [
    ...abnormalTransactions.map((row) => ({ sourceType: "transaction" as const, sourceId: String(row.id), title: "Giao dịch thất bại", detail: `Giao dịch #${row.id}`, priority: "high" as const, subject: `Rà soát giao dịch thất bại #${row.id}` })),
    ...offlineDevices.map((row) => ({ sourceType: "device" as const, sourceId: String(row.id), title: `Thiết bị ${row.status}`, detail: row.name, priority: "high" as const, subject: `Xử lý thiết bị ${row.name} ${row.status}` })),
    ...capacityWarnings.map((row) => ({ sourceType: "capacity" as const, sourceId: String(row.id), title: "Cảnh báo sức chứa", detail: `${row.name} · ${Math.round(Number(row.vehiclesInside ?? 0) / Number(row.capacity) * 100)}%`, priority: "urgent" as const, subject: `Điều phối sức chứa tại ${row.name}` })),
    ...syncWarnings.map((row) => ({ sourceType: "local_core" as const, sourceId: String(row.id), title: "Cảnh báo Local Core / đồng bộ", detail: `${row.lotName || `Installation #${row.id}`} · ${row.status}`, priority: "urgent" as const, subject: `Kiểm tra Local Core tại ${row.lotName || `installation #${row.id}`}` })),
  ];
  const incidentTicket = incidentDetailQ.data?.ticket;
  const incidentEvents = incidentDetailQ.data?.events ?? [];
  const linkIncident = (warning: IncidentWarning) => {
    const existing = tickets.find((row) => row.sourceType === warning.sourceType && row.sourceId === warning.sourceId);
    if (existing) {
      setSelectedIncidentId(existing.id);
      setIncidentError("");
      return;
    }
    setIncidentError("");
    setIncidentNotice("");
    const data: SupportTicketInput = {
      subject: warning.subject,
      description: `${warning.title}: ${warning.detail}. Sự cố được liên kết từ cảnh báo đang hoạt động trong Trung tâm vận hành.`,
      category: `incident:${warning.sourceType}`,
      priority: warning.priority,
      sourceType: warning.sourceType,
      sourceId: warning.sourceId,
    };
    createIncident.mutate({ data }, {
      onSuccess: async (ticket) => {
        setSelectedIncidentId(ticket.id);
        setIncidentNotice(`Đã liên kết sự cố ${ticket.ticketNumber}.`);
        await queryClient.invalidateQueries({ queryKey: getListSupportTicketsQueryKey() });
      },
      onError: (error) => setIncidentError(error instanceof Error ? error.message : "Không tạo hoặc liên kết được sự cố."),
    });
  };
  useEffect(() => {
    if (!incidentTicket) return;
    setIncidentStatus(incidentTicket.status);
    setIncidentPriority(incidentTicket.priority);
    setIncidentAssignee(incidentTicket.assignedTo === null ? "" : String(incidentTicket.assignedTo));
    setIncidentNote("");
  }, [incidentTicket?.id, incidentTicket?.status, incidentTicket?.priority, incidentTicket?.assignedTo]);
  const saveIncident = () => {
    if (!incidentTicket) return;
    const data: SupportTicketUpdate = {
      status: incidentStatus,
      priority: incidentPriority,
      assignedTo: incidentAssignee ? Number(incidentAssignee) : null,
      ...(incidentNote.trim() ? { note: incidentNote.trim() } : {}),
    };
    setIncidentError("");
    setIncidentNotice("");
    updateIncident.mutate({ id: incidentTicket.id, data }, {
      onSuccess: async () => {
        setIncidentNotice("Đã lưu điều phối, trạng thái và lịch sử sự cố.");
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: getListSupportTicketsQueryKey() }),
          queryClient.invalidateQueries({ queryKey: getGetSupportTicketQueryKey(incidentTicket.id) }),
        ]);
      },
      onError: (error) => setIncidentError(error instanceof Error ? error.message : "Không cập nhật được sự cố."),
    });
  };
  const searchableActive = activeSessions.filter((row) => !search || `${row.plateNumber} ${row.lotName ?? ""}`.toLocaleLowerCase("vi").includes(search.toLocaleLowerCase("vi")));

  const enabledQueries = [
    ...(canSeeSessions ? [sessionsQ] : []),
    ...(canSeePayments ? [txQ, transactionSearchQ] : []),
    ...(canSeeDevices ? [devicesQ] : []),
    ...(canSeeNetwork || role === "staff" ? [lotsQ] : []),
    ...(canSeePartnerFilters ? [partnersQ] : []),
    ticketsQ,
    ...(superAdmin ? [agentsQ] : []),
    ...(canSeeSync ? [installsQ] : []),
    ...(canSeeAnpr ? [anprEventsQ] : []),
    ...(selectedIncidentId !== null ? [incidentDetailQ] : []),
    ...(selectedAnprEventId !== null ? [selectedAnprEventQ] : []),
  ];
  const loadError = enabledQueries.some((query) => query.isError);
  const loadPending = enabledQueries.some((query) => query.isLoading);
  const incidentSourcesPending = ticketsQ.isLoading || (canSeePayments && txQ.isLoading) ||
    (canSeeDevices && devicesQ.isLoading) || (canSeeNetwork && lotsQ.isLoading) || (canSeeSync && installsQ.isLoading);
  const incidentSourcesError = ticketsQ.isError || (canSeePayments && txQ.isError) ||
    (canSeeDevices && devicesQ.isError) || (canSeeNetwork && lotsQ.isError) || (canSeeSync && installsQ.isError);

  return <main className="space-y-4 pb-8" data-testid="page-operations-center">
    <header className="rounded-2xl border border-border bg-card p-4 shadow-sm sm:p-5">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.12em] text-primary"><Activity className="h-4 w-4" />{ROLE_LABEL[role]}</p>
          <h1 className="mt-1 text-xl font-bold tracking-tight sm:text-2xl">Trung tâm vận hành</h1>
          <p className="mt-1 max-w-3xl text-sm leading-5 text-muted-foreground">{ROLE_CONTEXT[role]}</p>
        </div>
        <span className="inline-flex w-fit shrink-0 items-center gap-2 rounded-full border border-emerald-700/15 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-800"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-600" />Tự làm mới · 30–60 giây</span>
      </div>
      {canSeePartnerFilters && <div className="mt-4 grid gap-2 rounded-xl border border-border bg-muted/20 p-3 sm:grid-cols-2">
        <label className="grid gap-1 text-xs font-medium text-muted-foreground">Đối tác<select value={partnerFilter} onChange={(e) => { setPartnerFilter(e.target.value); setLotFilter(""); }} className="h-9 rounded-lg border border-input bg-background px-3 text-sm text-foreground" aria-label="Lọc theo đối tác">
          <option value="">Toàn mạng lưới</option>{partners.map((partner) => <option key={partner.id} value={String(partner.id)}>{partner.companyName}</option>)}</select></label>
        <label className="grid gap-1 text-xs font-medium text-muted-foreground">Bãi giữ xe<select value={lotFilter} onChange={(e) => setLotFilter(e.target.value)} className="h-9 rounded-lg border border-input bg-background px-3 text-sm text-foreground" aria-label="Lọc theo bãi xe">
          <option value="">Tất cả bãi trong phạm vi</option>{chosenLots.map((lot) => <option key={lot.id} value={String(lot.id)}>{lot.name}{lot.city ? ` · ${lot.city}` : ""}</option>)}</select></label>
      </div>}
      {canSeePartnerFilters && partnersQ.isError && <p className="mt-3 text-sm text-destructive" role="alert">Không tải được danh sách đối tác. <button type="button" onClick={() => void partnersQ.refetch()} className="font-semibold underline">Thử lại</button></p>}
    </header>

    {loadError && <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive" role="alert">Một số nguồn dữ liệu chưa tải được. Các mục lỗi được đánh dấu riêng; số liệu không được thay bằng dữ liệu mẫu.</div>}
    <section className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-4" aria-label={`Chỉ số vận hành · ${ROLE_LABEL[role]}`}>
      {canSeeSessions && <CountCard title="Phiên gửi xe đang hoạt động" value={sessionsQ.isLoading ? "—" : activeSessions.length} icon={CarFront} />}
      {canSeePayments && <CountCard title="Giao dịch cần kiểm tra" value={transactionSearchQ.isLoading ? "—" : transactionSearchQ.data?.needsReviewTotal ?? 0} icon={CircleDollarSign} tone={(transactionSearchQ.data?.needsReviewTotal ?? 0) > 0 ? "warning" : "default"} />}
      {canSeeDevices && <CountCard title="Thiết bị mất kết nối / lỗi" value={devicesQ.isLoading ? "—" : offlineDevices.length} icon={WifiOff} tone={offlineDevices.length ? "danger" : "default"} />}
      {canSeeNetwork && <CountCard title="Bãi gần đầy (≥90%)" value={lotsQ.isLoading ? "—" : capacityWarnings.length} icon={AlertTriangle} tone={capacityWarnings.length ? "warning" : "default"} />}
      {canSeeSync && <CountCard title="Cảnh báo đồng bộ / Local Core" value={installsQ.isLoading ? "—" : syncWarnings.length} icon={RefreshCw} tone={syncWarnings.length ? "warning" : "default"} />}
      <CountCard title="Sự cố đang mở" value={ticketsQ.isLoading ? "—" : openTickets.length} icon={ShieldAlert} tone={openTickets.length ? "warning" : "default"} />
    </section>

    <div role="tablist" aria-label="Các trang trong Trung tâm vận hành" className="flex w-full gap-1 rounded-xl border border-border bg-muted/30 p-1 sm:w-fit">
      <button type="button" role="tab" id="operations-tab-overview" aria-selected={activePanel === "overview"} aria-controls="operations-panel-overview" onKeyDown={handlePanelTabKeyDown} onClick={() => setActivePanel("overview")} className={`min-h-10 flex-1 rounded-lg px-4 text-sm font-semibold transition sm:flex-none ${activePanel === "overview" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>
        Tổng quan
      </button>
      <button type="button" role="tab" id="operations-tab-activity" aria-selected={activePanel === "activity"} aria-controls="operations-panel-activity" onKeyDown={handlePanelTabKeyDown} onClick={() => setActivePanel("activity")} className={`min-h-10 flex-1 rounded-lg px-4 text-sm font-semibold transition sm:flex-none ${activePanel === "activity" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>
        Sự kiện & đồng bộ
      </button>
    </div>

    <div role="tabpanel" id="operations-panel-activity" aria-labelledby="operations-tab-activity" hidden={activePanel !== "activity"} className="space-y-4">
    {canSeeAnpr && <section className="rounded-2xl border border-border bg-card p-3 sm:p-4" data-testid="operations-anpr-events">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-semibold"><Camera className="h-4 w-4 text-primary" />Sự kiện ANPR trực tiếp</h2>
          <p className="mt-1 text-xs text-muted-foreground">Tra cứu log nhận diện đã lưu, tự làm mới mỗi 30 giây · phạm vi theo quyền tài khoản.</p>
        </div>
        <button type="button" onClick={() => void anprEventsQ.refetch()} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-xs font-semibold hover:bg-muted" data-testid="button-refresh-anpr-events">
          <RefreshCw className={`h-3.5 w-3.5 ${anprEventsQ.isFetching ? "animate-spin" : ""}`} />Làm mới
        </button>
      </div>
      <details className="group mt-3">
        <summary className="flex cursor-pointer list-none items-center justify-between rounded-lg border border-border bg-muted/20 px-3 py-2.5 text-xs font-semibold marker:hidden hover:bg-muted/40">
          <span>Bộ lọc ANPR</span><span className="text-muted-foreground group-open:hidden">Mở bộ lọc</span><span className="hidden text-muted-foreground group-open:inline">Thu gọn</span>
        </summary>
        <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6">
        <label className="grid gap-1 text-xs font-medium text-muted-foreground">Từ ngày giờ<input aria-label="ANPR từ ngày giờ" type="datetime-local" value={anprFrom} onChange={(event) => { setAnprFrom(event.target.value); setAnprPage(1); }} className="h-10 rounded-lg border border-input bg-background px-2 text-sm text-foreground" /></label>
        <label className="grid gap-1 text-xs font-medium text-muted-foreground">Đến ngày giờ<input aria-label="ANPR đến ngày giờ" type="datetime-local" value={anprTo} onChange={(event) => { setAnprTo(event.target.value); setAnprPage(1); }} className="h-10 rounded-lg border border-input bg-background px-2 text-sm text-foreground" /></label>
        <label className="grid gap-1 text-xs font-medium text-muted-foreground">Bãi xe<select value={anprLotFilter} onChange={(event) => { setAnprLotFilter(event.target.value); setAnprCameraFilter(""); setAnprPage(1); }} className="h-10 rounded-lg border border-input bg-background px-3 text-sm text-foreground">
          <option value="">Tất cả bãi được cấp</option>{anprLots.map((lot) => <option key={lot.id} value={lot.id}>{lot.name}</option>)}
        </select></label>
        <label className="grid gap-1 text-xs font-medium text-muted-foreground">Camera<select value={anprCameraFilter} onChange={(event) => { setAnprCameraFilter(event.target.value); setAnprPage(1); }} className="h-10 rounded-lg border border-input bg-background px-3 text-sm text-foreground">
          <option value="">Tất cả camera</option>{anprCameras.map((camera) => <option key={camera.id} value={camera.id}>{camera.name} · #{camera.id}</option>)}
        </select></label>
        <label className="grid gap-1 text-xs font-medium text-muted-foreground">Biển số<input value={anprPlateFilter} onChange={(event) => { setAnprPlateFilter(event.target.value); setAnprPage(1); }} placeholder="Nhập một phần biển số" maxLength={20} className="h-10 rounded-lg border border-input bg-background px-3 text-sm text-foreground" /></label>
        <label className="grid gap-1 text-xs font-medium text-muted-foreground">Trạng thái nhận diện<select value={anprStatusFilter} onChange={(event) => { setAnprStatusFilter(event.target.value); setAnprPage(1); }} className="h-10 rounded-lg border border-input bg-background px-3 text-sm text-foreground">
          <option value="">Tất cả trạng thái</option><option value="matched">Đã khớp phiên</option><option value="unmatched">Chưa khớp phiên</option><option value="low_confidence">Độ tin cậy thấp (&lt;80%)</option>
        </select></label>
        </div>
      </details>
      {anprEventsQ.isLoading ? <State loading /> : anprEventsQ.isError ? (
        <div className="mt-3 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive" role="alert" data-testid="error-anpr-events">
          Không tải được sự kiện ANPR. <button type="button" onClick={() => void anprEventsQ.refetch()} className="font-semibold underline">Thử lại</button>
        </div>
      ) : anprEventsQ.data?.items.length === 0 ? (
        <p className="mt-3 rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground" data-testid="empty-anpr-events">Không có sự kiện ANPR trong khoảng thời gian và phạm vi đã chọn.</p>
      ) : (
        <>
          <div className="mt-3 max-h-[440px] divide-y divide-border overflow-y-auto rounded-lg border border-border xl:hidden">
            {anprEventsQ.data?.items.map((event) => (
              <article key={event.id} className="flex items-center gap-3 p-3" data-testid={`row-anpr-event-${event.id}`}>
                {event.imageUrl ? <img src={imageSrc(event.imageUrl)} alt={`Ảnh nhận diện biển số ${event.plateNumber}`} loading="lazy" className="h-12 w-16 shrink-0 rounded-md border border-border bg-muted object-cover" /> : <span className="flex h-12 w-16 shrink-0 items-center justify-center rounded-md border border-border bg-muted text-[10px] text-muted-foreground">Chưa có ảnh</span>}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                    <span className="font-semibold">{event.plateNumber}</span>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${event.recognitionStatus === "matched" ? "bg-emerald-500/10 text-emerald-700" : event.recognitionStatus === "low_confidence" ? "bg-amber-500/10 text-amber-700" : "bg-rose-500/10 text-rose-700"}`}>{anprStatusLabel(event.recognitionStatus)}</span>
                  </div>
                  <p className="mt-0.5 truncate text-xs text-muted-foreground">{event.lotName} · {event.cameraName}</p>
                  <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                    <span>{new Date(event.processedAt).toLocaleString("vi-VN")} · {event.confidence}%</span>
                    <button type="button" onClick={() => setSelectedAnprEventId(event.id)} className="shrink-0 font-semibold text-primary">Chi tiết</button>
                  </div>
                </div>
              </article>
            ))}
          </div>
          <div className="mt-3 hidden max-h-[440px] overflow-auto rounded-lg border border-border xl:block">
            <table className="w-full min-w-[820px] text-left text-sm">
              <thead className="sticky top-0 z-10 bg-card"><tr className="border-b text-xs text-muted-foreground"><th className="px-2 pb-2 pt-2 font-medium">Ảnh nhận diện</th><th className="pb-2 pt-2 font-medium">Thời điểm</th><th className="pb-2 pt-2 font-medium">Biển số</th><th className="pb-2 pt-2 font-medium">Bãi / camera</th><th className="pb-2 pt-2 font-medium">Độ tin cậy</th><th className="pb-2 pt-2 font-medium">Trạng thái</th><th className="pr-2 pb-2 pt-2 font-medium">Chi tiết</th></tr></thead>
              <tbody>{anprEventsQ.data?.items.map((event) => (
                <tr key={event.id} className="border-b last:border-0 hover:bg-muted/30" data-testid={`row-anpr-event-${event.id}`}>
                   <td className="py-2">{event.imageUrl ? <img src={imageSrc(event.imageUrl)} alt={`Ảnh nhận diện biển số ${event.plateNumber}`} loading="lazy" className="h-12 w-20 rounded-md border border-border bg-muted object-cover" /> : <span className="text-xs text-muted-foreground">Chưa có ảnh</span>}</td>
                  <td className="py-3 text-xs text-muted-foreground">{new Date(event.processedAt).toLocaleString("vi-VN")}</td>
                  <td className="py-3 font-semibold">{event.plateNumber}</td>
                  <td className="py-3"><span>{event.lotName}</span><span className="block text-xs text-muted-foreground">{event.cameraName} · {event.partnerName}</span></td>
                  <td className="py-3">{event.confidence}%</td>
                  <td className="py-3"><span className={`rounded-full px-2 py-1 text-xs font-semibold ${event.recognitionStatus === "matched" ? "bg-emerald-500/10 text-emerald-700" : event.recognitionStatus === "low_confidence" ? "bg-amber-500/10 text-amber-700" : "bg-rose-500/10 text-rose-700"}`}>{anprStatusLabel(event.recognitionStatus)}</span></td>
                  <td className="py-3"><button type="button" onClick={() => setSelectedAnprEventId(event.id)} className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"><Eye className="h-3.5 w-3.5" />Mở</button></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>{anprEventsQ.data?.total ?? 0} sự kiện · Trang {anprEventsQ.data?.page ?? 1}/{Math.max(1, anprEventsQ.data?.pageCount ?? 0)}</span>
            <div className="flex gap-2">
              <button type="button" disabled={anprPage <= 1 || anprEventsQ.isFetching} onClick={() => setAnprPage((page) => Math.max(1, page - 1))} className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 disabled:opacity-40"><ChevronLeft className="h-3.5 w-3.5" />Trước</button>
              <button type="button" disabled={anprPage >= (anprEventsQ.data?.pageCount ?? 0) || anprEventsQ.isFetching} onClick={() => setAnprPage((page) => page + 1)} className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 disabled:opacity-40">Sau<ChevronRight className="h-3.5 w-3.5" /></button>
            </div>
          </div>
        </>
      )}
      {selectedAnprEventId !== null && <div className="mt-4 rounded-xl border border-primary/20 bg-primary/5 p-4" data-testid={`detail-anpr-event-${selectedAnprEventId}`}>
        <div className="flex items-start justify-between gap-3"><div><h3 className="font-semibold">Chi tiết sự kiện ANPR</h3><p className="mt-1 text-xs text-muted-foreground">Sự kiện #{selectedAnprEventId}</p></div><button type="button" onClick={() => setSelectedAnprEventId(null)} className="text-xs font-semibold text-primary hover:underline">Đóng</button></div>
        {selectedAnprEventQ.isLoading ? <State loading /> : selectedAnprEventQ.isError || !selectedAnprEventQ.data ? (
          <p className="mt-3 text-sm text-destructive" role="alert" data-testid="error-anpr-event-detail">Không tải được chi tiết sự kiện. <button type="button" onClick={() => void selectedAnprEventQ.refetch()} className="font-semibold underline">Thử lại</button></p>
        ) : <>
          <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2 xl:grid-cols-4">
            <div><dt className="text-xs text-muted-foreground">Biển số</dt><dd className="mt-1 font-semibold">{selectedAnprEventQ.data.plateNumber}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Đối tác / bãi xe</dt><dd className="mt-1">{selectedAnprEventQ.data.partnerName} · {selectedAnprEventQ.data.lotName}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Camera / loại sự kiện</dt><dd className="mt-1">{selectedAnprEventQ.data.cameraName} · {selectedAnprEventQ.data.eventType}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Khớp phiên / độ tin cậy</dt><dd className="mt-1">{selectedAnprEventQ.data.sessionId ? `Phiên #${selectedAnprEventQ.data.sessionId}` : "Chưa khớp phiên"} · {selectedAnprEventQ.data.confidence}%</dd></div>
            <div><dt className="text-xs text-muted-foreground">Thời điểm nhận diện</dt><dd className="mt-1">{new Date(selectedAnprEventQ.data.processedAt).toLocaleString("vi-VN")}</dd></div>
          </dl>
          {selectedAnprEventQ.data.imageUrl && <figure className="mt-4 max-w-2xl">
            <img src={imageSrc(selectedAnprEventQ.data.imageUrl)} alt={`Ảnh nhận diện biển số ${selectedAnprEventQ.data.plateNumber}`} className="w-full rounded-xl border border-border" />
            <figcaption className="mt-1 text-xs text-muted-foreground">Ảnh ANPR mô phỏng · không phải dữ liệu camera thực</figcaption>
          </figure>}
        </>}
      </div>}
    </section>}

    {canSeeSync && <section className="rounded-2xl border border-border bg-card p-3 sm:p-4" data-testid="operations-local-core-health">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-semibold"><Cpu className="h-4 w-4 text-primary" />Local Core · heartbeat & đồng bộ</h2>
          <p className="mt-1 text-xs text-muted-foreground">Thời điểm nhận từ installation được phân quyền; dữ liệu demo không được tính là telemetry thực.</p>
        </div>
        <button type="button" onClick={() => void installsQ.refetch()} disabled={installsQ.isFetching} className="inline-flex h-9 items-center gap-2 rounded-lg border border-border px-3 text-xs font-semibold hover:bg-muted disabled:opacity-50">
          <RefreshCw className={`h-3.5 w-3.5 ${installsQ.isFetching ? "animate-spin" : ""}`} />Làm mới
        </button>
      </div>
      {installsQ.isLoading ? <State loading /> : installsQ.isError ? <div className="mt-3 text-sm text-destructive" role="alert">Không tải được trạng thái Local Core. <button type="button" onClick={() => void installsQ.refetch()} className="font-semibold underline">Thử lại</button></div> :
        orderedInstallations.length === 0 ? <State empty /> : <div className="mt-3 max-h-80 overflow-auto rounded-lg border border-border">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="sticky top-0 bg-muted/95 text-xs text-muted-foreground"><tr><th className="px-3 py-2 font-medium">Bãi xe / installation</th><th className="px-3 py-2 font-medium">Trạng thái</th><th className="px-3 py-2 font-medium">Heartbeat nhận lúc</th><th className="px-3 py-2 font-medium">Batch nhận lúc</th><th className="px-3 py-2 font-medium">Lỗi sync</th></tr></thead>
            <tbody>{orderedInstallations.map((installation) => {
              const isDemo = installation.name?.startsWith("[DEV DEMO]");
              const statusLabel = ({ online: "Đang kết nối", delayed: "Heartbeat trễ", offline: "Mất kết nối", never_seen: "Chưa có telemetry", error: "Có lỗi", needs_attention: "Cần kiểm tra", degraded: "Suy giảm" } as Record<string, string>)[installation.status] ?? installation.status;
              return <tr key={installation.id} className="border-t border-border">
                <td className="px-3 py-2.5"><span className="font-medium">{installation.lotName ?? `Bãi #${installation.lotId ?? "—"}`}</span><span className="block text-xs text-muted-foreground">{installation.name ?? `Installation #${installation.id}`}{isDemo ? " · demo, chưa xác thực telemetry" : ""}</span></td>
                <td className="px-3 py-2.5"><span className={`rounded-full px-2 py-1 text-xs font-semibold ${installation.status === "online" ? "bg-emerald-500/10 text-emerald-700" : ["offline", "error"].includes(installation.status) ? "bg-destructive/10 text-destructive" : "bg-amber-500/10 text-amber-700"}`}>{statusLabel}</span></td>
                <td className="px-3 py-2.5 text-xs text-muted-foreground">{installation.lastHeartbeatAt ? new Date(installation.lastHeartbeatAt).toLocaleString("vi-VN") : "Chưa nhận"}</td>
                <td className="px-3 py-2.5 text-xs text-muted-foreground">{installation.lastSyncAt ? new Date(installation.lastSyncAt).toLocaleString("vi-VN") : "Chưa nhận"}</td>
                <td className="px-3 py-2.5 text-xs">{installation.errorCount ?? 0}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>}
    </section>}

    {canSeePayments && <section className="rounded-2xl border border-border bg-card p-3 sm:p-4" data-testid="operations-transactions">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div><h2 className="flex items-center gap-2 font-semibold"><CircleDollarSign className="h-4 w-4 text-primary" />Tra cứu giao dịch</h2><p className="mt-1 text-xs text-muted-foreground">Các khoản cần rà soát và giao dịch trong phạm vi tài khoản.</p></div>
        <button type="button" onClick={() => void transactionSearchQ.refetch()} disabled={transactionSearchQ.isFetching} className="inline-flex h-9 items-center gap-2 rounded-lg border border-border px-3 text-xs font-semibold hover:bg-muted disabled:opacity-50"><RefreshCw className={`h-3.5 w-3.5 ${transactionSearchQ.isFetching ? "animate-spin" : ""}`} />Làm mới</button>
      </div>
      <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6">
        <label className="grid gap-1 text-xs font-medium text-muted-foreground">Mã giao dịch<input value={transactionIdFilter} onChange={(e) => { setTransactionIdFilter(e.target.value.replace(/\D/g, "")); setTransactionPage(1); }} placeholder="Tìm theo mã" inputMode="numeric" className="h-9 rounded-lg border border-input bg-background px-3 text-sm text-foreground" /></label>
        <label className="grid gap-1 text-xs font-medium text-muted-foreground">Trạng thái<select value={transactionStatusFilter} onChange={(e) => { setTransactionStatusFilter(e.target.value as typeof transactionStatusFilter); setTransactionPage(1); }} className="h-9 rounded-lg border border-input bg-background px-3 text-sm text-foreground"><option value="">Tất cả</option><option value="pending">Đang chờ</option><option value="succeeded">Thành công</option><option value="failed">Thất bại</option><option value="refunded">Đã hoàn tiền</option></select></label>
        <label className="grid gap-1 text-xs font-medium text-muted-foreground">Bãi xe<select value={transactionLotFilter || (superAdmin ? lotFilter : "")} onChange={(e) => { setTransactionLotFilter(e.target.value); setTransactionPage(1); }} className="h-9 rounded-lg border border-input bg-background px-3 text-sm text-foreground"><option value="">Tất cả bãi được cấp</option>{(superAdmin ? chosenLots : lots).map((lot) => <option key={lot.id} value={lot.id}>{lot.name}</option>)}</select></label>
        <label className="grid gap-1 text-xs font-medium text-muted-foreground">Từ ngày giờ<input type="datetime-local" value={transactionFrom} onChange={(e) => { setTransactionFrom(e.target.value); setTransactionPage(1); }} className="h-9 rounded-lg border border-input bg-background px-2 text-sm text-foreground" /></label>
        <label className="grid gap-1 text-xs font-medium text-muted-foreground">Đến ngày giờ<input type="datetime-local" value={transactionTo} onChange={(e) => { setTransactionTo(e.target.value); setTransactionPage(1); }} className="h-9 rounded-lg border border-input bg-background px-2 text-sm text-foreground" /></label>
        <label className="grid gap-1 text-xs font-medium text-muted-foreground">Rà soát<select value={transactionAnomalyFilter} onChange={(e) => { setTransactionAnomalyFilter(e.target.value as "all" | "review"); setTransactionPage(1); }} className="h-9 rounded-lg border border-input bg-background px-3 text-sm text-foreground"><option value="all">Tất cả</option><option value="review">Cần rà soát</option></select></label>
      </div>
      {transactionSearchQ.isLoading ? <State loading /> : transactionSearchQ.isError ? <div className="mt-3 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive" role="alert">Không tải được giao dịch. <button type="button" onClick={() => void transactionSearchQ.refetch()} className="font-semibold underline">Thử lại</button></div> :
        transactionSearchQ.data?.items.length === 0 ? <State empty /> : <div className="mt-3 max-h-[440px] overflow-auto rounded-lg border border-border">
          <table className="w-full min-w-[920px] text-left text-sm">
            <thead className="sticky top-0 z-10 bg-card"><tr className="border-b text-xs text-muted-foreground"><th className="px-3 py-2 font-medium">Mã</th><th className="py-2 font-medium">Đối tác / bãi xe</th><th className="py-2 font-medium">Biển số</th><th className="py-2 font-medium">Số tiền</th><th className="py-2 font-medium">Trạng thái</th><th className="py-2 font-medium">Rà soát</th><th className="py-2 font-medium">Thời gian</th></tr></thead>
            <tbody>{transactionSearchQ.data?.items.map((row) => <tr key={row.id} className="border-b last:border-0"><td className="px-3 py-2 font-semibold"><button type="button" onClick={() => setSelectedTransactionId(selectedTransactionId === row.id ? null : row.id)} aria-expanded={selectedTransactionId === row.id} aria-controls={`operations-transaction-evidence-${row.id}`} className="text-primary underline-offset-2 hover:underline">#{row.id}</button></td><td className="py-2">{row.partnerName}<span className="block text-xs text-muted-foreground">{row.lotName}</span></td><td className="py-2">{row.plateNumber}</td><td className="py-2">{Number(row.amount).toLocaleString("vi-VN")} ₫</td><td className="py-2">{({ pending: "Đang chờ", succeeded: "Thành công", failed: "Thất bại", refunded: "Đã hoàn tiền" } as const)[row.status]}</td><td className="py-2">{row.needsReview ? <span className="text-xs font-semibold text-amber-700" title={row.reviewReason ?? undefined}>{row.reviewReason}</span> : <span className="text-xs text-muted-foreground">—</span>}</td><td className="py-2 text-xs text-muted-foreground">{new Date(row.createdAt).toLocaleString("vi-VN")}</td></tr>)}</tbody>
          </table>
          <div className="flex items-center justify-between gap-3 p-2 text-xs text-muted-foreground"><span>{transactionSearchQ.data?.total ?? 0} giao dịch · {transactionSearchQ.data?.needsReviewTotal ?? 0} cần rà soát · Trang {transactionSearchQ.data?.page ?? 1}/{Math.max(1, transactionSearchQ.data?.pageCount ?? 0)}</span><div className="flex gap-2"><button type="button" disabled={transactionPage <= 1 || transactionSearchQ.isFetching} onClick={() => setTransactionPage((page) => Math.max(1, page - 1))} className="rounded-md border border-border px-3 py-1.5 disabled:opacity-40">Trước</button><button type="button" disabled={transactionPage >= (transactionSearchQ.data?.pageCount ?? 0) || transactionSearchQ.isFetching} onClick={() => setTransactionPage((page) => page + 1)} className="rounded-md border border-border px-3 py-1.5 disabled:opacity-40">Sau</button></div></div>
          {selectedTransactionId !== null && <div id={`operations-transaction-evidence-${selectedTransactionId}`} className="p-3"><div className="mb-2 flex justify-end"><button type="button" onClick={() => setSelectedTransactionId(null)} className="text-xs font-semibold text-primary hover:underline">Đóng chi tiết</button></div><TransactionAnprEvidence transactionId={selectedTransactionId} /></div>}
        </div>}
    </section>}
    </div>

    <div role="tabpanel" id="operations-panel-overview" aria-labelledby="operations-tab-overview" hidden={activePanel !== "overview"} className="space-y-4">
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.5fr)_minmax(340px,0.9fr)]">
      {canSeeSessions && <section className="rounded-2xl border border-border bg-card p-3 sm:p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div><h2 className="flex items-center gap-2 font-semibold"><CarFront className="h-4 w-4 text-primary" />Xe đang trong bãi</h2><p className="mt-1 text-xs text-muted-foreground">Phiên đang hoạt động trong phạm vi quyền hiện tại</p></div>
          <label className="relative block w-full sm:max-w-xs"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Tìm biển số hoặc bãi..." className="h-10 w-full rounded-lg border border-input bg-background pl-9 pr-3 text-sm" aria-label="Tìm phiên gửi xe" /></label>
        </div>
        <State loading={sessionsQ.isLoading} error={sessionsQ.isError} empty={!sessionsQ.isLoading && searchableActive.length === 0} />
        {!sessionsQ.isLoading && !sessionsQ.isError && searchableActive.length > 0 && <>
          <div className="mt-3 max-h-80 divide-y divide-border overflow-y-auto rounded-lg border border-border xl:hidden">
            {searchableActive.slice(0, 8).map((row) => <article key={row.id} className="space-y-1.5 p-3">
              <div className="flex items-center justify-between gap-2"><span className="font-semibold">{row.plateNumber}</span><span className="rounded-full bg-emerald-50 px-2 py-1 text-[10px] font-medium text-emerald-700">Đang gửi</span></div>
              <p className="truncate text-xs text-muted-foreground">{row.lotName || `Bãi #${row.lotId}`}</p>
              <p className="text-[11px] text-muted-foreground">Vào lúc {new Date(row.entryTime).toLocaleString("vi-VN")}</p>
            </article>)}
          </div>
          <div className="mt-4 hidden overflow-x-auto xl:block"><table className="w-full min-w-[520px] text-left text-sm">
          <thead><tr className="border-b text-xs text-muted-foreground"><th className="pb-2 font-medium">Biển số</th><th className="pb-2 font-medium">Bãi xe</th><th className="pb-2 font-medium">Giờ vào</th><th className="pb-2 font-medium">Trạng thái</th></tr></thead>
          <tbody>{searchableActive.slice(0, 8).map((row) => <tr key={row.id} className="border-b last:border-0"><td className="py-3 font-semibold">{row.plateNumber}</td><td className="py-3">{row.lotName || `Bãi #${row.lotId}`}</td><td className="py-3 text-muted-foreground">{new Date(row.entryTime).toLocaleString("vi-VN")}</td><td className="py-3"><span className="rounded-full bg-emerald-50 px-2 py-1 text-xs font-medium text-emerald-700">Đang gửi</span></td></tr>)}</tbody>
          </table></div>
        </>}
      </section>}

      <section className="rounded-2xl border border-border bg-card p-3 sm:p-4">
        <h2 className="flex items-center gap-2 font-semibold"><Bell className="h-4 w-4 text-primary" />Điều phối cảnh báo & sự cố</h2>
        <p className="mt-1 text-xs text-muted-foreground">Tạo hoặc mở sự cố gắn với nguồn cảnh báo thật; lịch sử, người phụ trách và SLA được lưu qua API.</p>
        {loadPending && <State loading />}
        {!loadPending && !loadError && openTickets.length === 0 && offlineDevices.length === 0 && syncWarnings.length === 0 && abnormalTransactions.length === 0 && capacityWarnings.length === 0 &&
          <div className="mt-4 rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground"><CheckCircle2 className="mb-2 h-5 w-5 text-emerald-600" />Không có cảnh báo trong các nguồn dữ liệu đã tải.</div>}
        {!loadPending && loadError && <p className="mt-4 rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">Không thể xác nhận đầy đủ cảnh báo vì một số nguồn dữ liệu gặp lỗi.</p>}
        <div className="mt-3 grid min-w-0 items-start gap-3 2xl:grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)]">
          <div className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Cảnh báo đang hoạt động</h3>
            {incidentWarnings.length === 0 ? incidentSourcesPending ? <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground" role="status">Đang tải các nguồn cảnh báo…</p> : incidentSourcesError ? <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground" role="alert">Không thể xác nhận cảnh báo do lỗi nguồn dữ liệu.</p> : <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">Không có cảnh báo cần điều phối.</p> :
              incidentWarnings.map((warning) => {
                const linked = tickets.find((row) => row.sourceType === warning.sourceType && row.sourceId === warning.sourceId);
                return <div key={`${warning.sourceType}-${warning.sourceId}`} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-muted/20 p-3" data-testid={`incident-source-${warning.sourceType}-${warning.sourceId}`}>
                  <div className="min-w-0"><p className="text-sm font-semibold">{warning.title}</p><p className="text-xs text-muted-foreground">{warning.detail}</p></div>
                  <button type="button" disabled={createIncident.isPending} onClick={() => linkIncident(warning)} className="shrink-0 rounded-lg border border-primary/30 px-3 py-2 text-xs font-bold text-primary hover:bg-primary/5 disabled:opacity-50">
                    {linked ? `Mở ${linked.ticketNumber}` : createIncident.isPending ? "Đang liên kết…" : "Tạo sự cố"}
                  </button>
                </div>;
              })}
            <h3 className="pt-2 text-xs font-bold uppercase tracking-wide text-muted-foreground">Sự cố có thể truy cập</h3>
            {ticketsQ.isLoading ? <p role="status" className="text-sm text-muted-foreground">Đang tải sự cố…</p> : ticketsQ.isError ? <p role="alert" className="text-sm text-destructive">Không tải được danh sách sự cố. <button type="button" onClick={() => void ticketsQ.refetch()} className="font-semibold underline">Thử lại</button></p> : tickets.length === 0 ? <p className="text-sm text-muted-foreground">Chưa có sự cố trong phạm vi tài khoản.</p> :
              tickets.slice(0, 8).map((ticket) => <button type="button" key={ticket.id} onClick={() => { setSelectedIncidentId(ticket.id); setIncidentError(""); setIncidentNotice(""); }} className={`flex w-full items-center justify-between gap-3 rounded-lg border p-3 text-left ${selectedIncidentId === ticket.id ? "border-primary/40 bg-primary/5" : "border-border bg-background hover:bg-muted/30"}`}>
                <span className="min-w-0"><strong className="text-xs">{ticket.ticketNumber} · {ticket.subject}</strong><span className="block truncate text-xs text-muted-foreground">{ticket.sourceLabel ?? "Không liên kết nguồn"} · {ticket.assignedToName ?? "Chưa phân công"}</span></span>
                <span className="shrink-0 text-[11px] font-semibold">{ticket.status} · {ticket.priority}</span>
              </button>)}
          </div>
          <div className="rounded-xl border border-border bg-background p-4">
            {!selectedIncidentId ? <div className="py-8 text-center text-sm text-muted-foreground">Chọn sự cố để xem lịch sử và điều phối.</div> :
              incidentDetailQ.isLoading ? <State loading /> : incidentDetailQ.isError || !incidentTicket ? <div className="text-sm text-destructive" role="alert">Không tải được sự cố trong phạm vi này. <button type="button" onClick={() => void incidentDetailQ.refetch()} className="font-semibold underline">Thử lại</button></div> :
                <>
                  <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-mono text-xs font-bold text-primary">{incidentTicket.ticketNumber}</p><h3 className="mt-1 font-semibold">{incidentTicket.subject}</h3><p className="mt-1 text-xs text-muted-foreground">{incidentTicket.sourceLabel ?? "Ticket hỗ trợ"} · {incidentTicket.sourceLotId ? `Bãi #${incidentTicket.sourceLotId}` : "Không gắn bãi"}</p></div><button type="button" onClick={() => setSelectedIncidentId(null)} className="text-xs text-muted-foreground hover:text-foreground">Đóng</button></div>
                  <p className="mt-3 rounded-lg bg-muted/40 p-3 text-xs leading-5">{incidentTicket.description}</p>
                  <p className={`mt-3 text-xs font-semibold ${new Date(incidentTicket.slaDueAt).getTime() < Date.now() && !["resolved", "closed"].includes(incidentTicket.status) ? "text-destructive" : "text-muted-foreground"}`}>SLA đến hạn: {new Date(incidentTicket.slaDueAt).toLocaleString("vi-VN")}{new Date(incidentTicket.slaDueAt).getTime() < Date.now() && !["resolved", "closed"].includes(incidentTicket.status) ? " · Quá hạn" : ""}</p>
                  {superAdmin ? <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    <label className="grid gap-1 text-xs font-medium text-muted-foreground">Trạng thái<select value={incidentStatus} onChange={(e) => setIncidentStatus(e.target.value as SupportTicketStatus)} className="h-9 rounded-lg border border-input bg-background px-2 text-sm text-foreground"><option value="open">Mới</option><option value="in_progress">Đang xử lý</option><option value="waiting">Chờ phản hồi</option><option value="resolved">Đã giải quyết</option><option value="closed">Đã đóng</option></select></label>
                    <label className="grid gap-1 text-xs font-medium text-muted-foreground">Ưu tiên<select value={incidentPriority} onChange={(e) => setIncidentPriority(e.target.value as SupportTicketPriority)} className="h-9 rounded-lg border border-input bg-background px-2 text-sm text-foreground"><option value="urgent">Khẩn cấp</option><option value="high">Cao</option><option value="normal">Thông thường</option><option value="low">Thấp</option></select></label>
                    <label className="grid gap-1 text-xs font-medium text-muted-foreground sm:col-span-2">Người phụ trách<select value={incidentAssignee} onChange={(e) => setIncidentAssignee(e.target.value)} disabled={agentsQ.isLoading || agentsQ.isError} className="h-9 rounded-lg border border-input bg-background px-2 text-sm text-foreground"><option value="">Chưa phân công</option>{(agentsQ.data ?? []).map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}</select>
                      {agentsQ.isLoading && <span role="status" className="text-xs">Đang tải danh sách phụ trách…</span>}
                      {agentsQ.isError && <span className="text-xs text-destructive" role="alert">Không tải được danh sách phụ trách. <button type="button" onClick={() => void agentsQ.refetch()} className="font-semibold underline">Thử lại</button></span>}
                    </label>
                    <label className="grid gap-1 text-xs font-medium text-muted-foreground sm:col-span-2">Ghi chú xử lý<textarea value={incidentNote} maxLength={2000} onChange={(e) => setIncidentNote(e.target.value)} rows={2} placeholder="Ghi nhận bước xử lý, kết quả hoặc nội dung bàn giao" className="rounded-lg border border-input bg-background p-2 text-sm text-foreground" /></label>
                    <button type="button" disabled={updateIncident.isPending || agentsQ.isError} onClick={saveIncident} className="rounded-lg bg-primary px-3 py-2 text-xs font-bold text-primary-foreground disabled:opacity-50 sm:col-span-2">{updateIncident.isPending ? "Đang lưu…" : "Lưu điều phối"}</button>
                  </div> : <p className="mt-4 rounded-lg bg-muted/40 p-3 text-xs text-muted-foreground">Bạn có quyền xem sự cố trong phạm vi được cấp. Chỉ Super Admin được phân công hoặc cập nhật trạng thái và mức ưu tiên.</p>}
                  {incidentNotice && <p role="status" className="mt-3 text-xs font-semibold text-emerald-700">{incidentNotice}</p>}
                  {incidentError && <p role="alert" className="mt-3 text-xs font-semibold text-destructive">{incidentError}</p>}
                  <div className="mt-5 border-t border-border pt-4"><h4 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Lịch sử xử lý</h4><ol className="mt-3 max-h-48 space-y-3 overflow-y-auto">{incidentEvents.map((event) => <li key={event.id} className="border-l-2 border-primary/30 pl-3 text-xs"><p className="font-semibold">{event.actorName} · {event.action}</p>{(event.fromValue || event.toValue) && <p className="text-muted-foreground">{event.fromValue ?? "—"} → {event.toValue ?? "—"}</p>}{event.note && <p className="mt-1 text-muted-foreground">{event.note}</p>}<time className="mt-1 block text-[10px] text-muted-foreground">{new Date(event.createdAt).toLocaleString("vi-VN")}</time></li>)}</ol></div>
                </>}
          </div>
        </div>
        {incidentError && !selectedIncidentId && <p role="alert" className="mt-3 text-sm text-destructive">{incidentError}</p>}
        {incidentNotice && <p role="status" className="mt-3 text-sm font-semibold text-emerald-700">{incidentNotice}</p>}
      </section>
    </div>

    <section className="rounded-2xl border border-border bg-card p-3 sm:p-4">
      <div className="flex items-start justify-between gap-3"><div><h2 className="font-semibold">Công cụ vận hành</h2><p className="mt-1 text-xs text-muted-foreground">Đi tới màn hình xử lý chi tiết đã được phân quyền</p></div><Clock3 className="h-4 w-4 text-muted-foreground" /></div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          ...(role === "super_admin" ? [{ label: "Tra cứu giao dịch toàn mạng lưới", href: "/super-admin/transactions", icon: CircleDollarSign }, { label: "Điều phối & cảnh báo hệ thống", href: "/super-admin/monitoring", icon: Bell }, { label: "Quản lý sự cố / ticket", href: "/super-admin/support-tickets", icon: ShieldAlert }, { label: "Đồng bộ Local Core", href: "/super-admin/local-installations", icon: RefreshCw }, { label: "Thiết bị & ANPR", href: "/super-admin/cameras-live", icon: Camera }] : []),
          ...(role === "partner_admin" ? [{ label: "Báo cáo giao dịch", href: "/reports", icon: CircleDollarSign }, { label: "Bãi xe trong phạm vi", href: "/partner/parking-lots", icon: Building2 }] : []),
          ...(role === "lot_admin" ? [{ label: "Giám sát xe vào/ra", href: "/lot/live-parking", icon: ArrowDownUp }, { label: "Làn vào", href: "/lot/entry", icon: CarFront }, { label: "Làn ra & thanh toán", href: "/lot/exit", icon: CircleDollarSign }, { label: "Sơ đồ & sức chứa", href: "/lot/parking-map", icon: Map }] : []),
          ...(role === "staff" ? [{ label: "Ghi nhận xe vào", href: "/staff/entry", icon: CarFront }, { label: "Ghi nhận xe ra", href: "/staff/exit", icon: ArrowDownUp }] : []),
          ...(role === "technical_admin" ? [{ label: "Thiết bị & ANPR", href: "/tech/devices", icon: Camera }, { label: "Tình trạng thiết bị", href: "/tech/monitoring", icon: Radio }, { label: "Đồng bộ & triển khai", href: "/tech/installations", icon: Cpu }] : []),
          ...(role !== "super_admin" ? [{ label: "Báo sự cố / theo dõi ticket", href: "/support/requests", icon: ShieldAlert }] : []),
        ].map(({ label, href, icon: Icon }) => <Link key={href + label} href={href} className="flex min-h-16 items-center gap-3 rounded-xl border border-border p-3 text-sm font-medium transition hover:border-primary/40 hover:bg-muted/30"><Icon className="h-4 w-4 shrink-0 text-primary" /><span>{label}</span><span className="ml-auto text-muted-foreground">→</span></Link>)}
      </div>
      <p className="mt-4 text-xs text-muted-foreground">Incident được xử lý qua ticket hỗ trợ hiện có. Trung tâm này chỉ hiển thị sự kiện ANPR đã lưu, không tạo dữ liệu mô phỏng.</p>
    </section>
    </div>
  </main>;
}

export default function OperationsCenter() {
  const role = useAuthStore((state) => state.user?.role);
  if (role === "staff") return <StaffOperationsCockpit />;
  return <SharedOperationsCenter />;
}
