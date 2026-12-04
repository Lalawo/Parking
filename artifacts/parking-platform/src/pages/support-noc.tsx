import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { autoRefreshAllowed } from "@/lib/auto-refresh";
import { Activity, AlertTriangle, CheckCircle2, Clock3, RefreshCw, ShieldCheck } from "lucide-react";
import { getListLocalCoreOperationsQueryKey, useListLocalCoreOperations } from "@workspace/api-client-react";
import type { ListLocalCoreOperationsParams } from "@workspace/api-client-react";
import { PortalDataError } from "@/components/portal-data-error";
import { useAuthStore } from "@/store/auth-store";
import {
  isSupportAccessOverdue,
  SUPPORT_ACCESS_SLA_DEFAULT_MINUTES,
  SUPPORT_ACCESS_SLA_MAX_MINUTES,
  SUPPORT_ACCESS_SLA_MIN_MINUTES,
} from "@/lib/support-access-sla";

type Lot = { id: number; name: string; city: string };
type Grant = {
  id: number;
  requesterName: string;
  lotId: number;
  lotName: string;
  reason: string;
  status: string;
  expiresAt: string | null;
  approvedByName: string | null;
  approvedAt: string | null;
  rejectionReason: string | null;
  rejectedByName: string | null;
  rejectedAt: string | null;
  createdAt: string;
};
type Installation = { status: string };
type OverdueAlert = { id: number; message: string; details: string | null; createdAt: string };
type OverdueAlertDetails = { lotName?: string; requesterName?: string; waitingMinutes?: number; linkTo?: string };

export default function SupportNocWorkspace() {
  const { user, token } = useAuthStore();
  const admin = user?.role === "super_admin";
  const [lots, setLots] = useState<Lot[]>([]);
  const [grants, setGrants] = useState<Grant[]>([]);
  const [overdueAlerts, setOverdueAlerts] = useState<OverdueAlert[]>([]);
  const [devices, setDevices] = useState<Array<{ status: string }>>([]);
  const [tickets, setTickets] = useState<Array<{ status: string }>>([]);
  const [installations, setInstallations] = useState<Installation[]>([]);
  const [visibleTransactions, setVisibleTransactions] = useState(0);
  const [lotId, setLotId] = useState("");
  const [eventLotId, setEventLotId] = useState("");
  const [eventSeverity, setEventSeverity] = useState<ListLocalCoreOperationsParams["severity"] | "">("");
  const [eventRange, setEventRange] = useState<NonNullable<ListLocalCoreOperationsParams["range"]>>("7d");
  const [reason, setReason] = useState("");
  const [rejectionReasons, setRejectionReasons] = useState<Record<number, string>>({});
  const [slaThresholdMinutes, setSlaThresholdMinutes] = useState(SUPPORT_ACCESS_SLA_DEFAULT_MINUTES);
  const [slaMinutesDraft, setSlaMinutesDraft] = useState(String(SUPPORT_ACCESS_SLA_DEFAULT_MINUTES));
  const [slaSaving, setSlaSaving] = useState(false);
  const slaDraftDirty = useRef(false);
  const [error, setError] = useState("");
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const [notice, setNotice] = useState("");
  const [clockNow, setClockNow] = useState(() => Date.now());
  const operationParams: ListLocalCoreOperationsParams = {
    ...(eventLotId ? { lotId: Number(eventLotId) } : {}),
    ...(eventSeverity ? { severity: eventSeverity } : {}),
    range: eventRange,
  };
  const operationsQuery = useListLocalCoreOperations(operationParams, {
    query: {
      enabled: Boolean(token) && !admin,
      queryKey: getListLocalCoreOperationsQueryKey(operationParams),
      refetchInterval: 300_000,
      refetchOnWindowFocus: true,
    },
  });

  const api = useCallback(async (path: string, init?: RequestInit) => {
    const response = await fetch(`/api${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...init?.headers },
      cache: "no-store",
    });
    const body = await response.json();
    if (!response.ok) {
      setErrorStatus(response.status);
      throw new Error(body.error ?? "Không thể tải dữ liệu Support/NOC.");
    }
    return body;
  }, [token]);

  const load = useCallback(async () => {
    if (!token) return;
    setError("");
    setErrorStatus(null);
    try {
      const [grantRows, deviceRows, ticketRows, installationRows, slaSettings, overdueAlertRows] = await Promise.all([
        api("/support-access"), admin ? Promise.resolve([]) : api("/devices"),
        admin ? Promise.resolve([]) : api("/support-tickets"),
        admin ? Promise.resolve([]) : api("/local-core/installations"),
        api("/support-access/sla"),
        api("/support-access/alerts"),
      ]);
      setSlaThresholdMinutes(slaSettings.overdueAfterMinutes);
      if (!slaDraftDirty.current) setSlaMinutesDraft(String(slaSettings.overdueAfterMinutes));
      setGrants(grantRows);
      setOverdueAlerts(overdueAlertRows);
      setDevices(deviceRows);
      setTickets(ticketRows);
      setInstallations(installationRows);
      const active = (grantRows as Grant[]).filter((grant) =>
        grant.status === "approved" && grant.expiresAt && Date.parse(grant.expiresAt) > Date.now(),
      );
      const transactionSets = await Promise.all(active.map((grant) => api(`/transactions?lotId=${grant.lotId}`)));
      setVisibleTransactions(transactionSets.reduce((total, rows) =>
        total + (Array.isArray(rows) ? rows.length : Array.isArray(rows?.data) ? rows.data.length : 0), 0));
      if (!admin) setLots(await api("/support-access/eligible-lots"));
    } catch (e) { setError(e instanceof Error ? e.message : "Không thể tải dữ liệu."); }
  }, [api, admin, token]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const timer = window.setInterval(() => setClockNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    const timer = window.setInterval(() => { if (!autoRefreshAllowed()) return;
      void api("/support-access/sla").then((settings) => {
        setSlaThresholdMinutes(settings.overdueAfterMinutes);
        if (!slaDraftDirty.current) setSlaMinutesDraft(String(settings.overdueAfterMinutes));
      }).catch((e) => {
        setError(e instanceof Error ? e.message : "Không thể làm mới ngưỡng SLA.");
      });
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [api]);
  useEffect(() => {
    const timer = window.setInterval(() => { if (!autoRefreshAllowed()) return;
      void api("/support-access/alerts").then(setOverdueAlerts).catch(() => {});
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [api]);

  const act = async (path: string, method: string, body?: object) => {
    try {
      await api(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
      setNotice("Đã cập nhật. Mọi yêu cầu và quyết định được ghi vào nhật ký kiểm toán.");
      setReason("");
      setRejectionReasons({});
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Không thể cập nhật."); }
  };

  const saveSlaThreshold = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const overdueAfterMinutes = Number(slaMinutesDraft);
    if (!Number.isSafeInteger(overdueAfterMinutes)
      || overdueAfterMinutes < SUPPORT_ACCESS_SLA_MIN_MINUTES
      || overdueAfterMinutes > SUPPORT_ACCESS_SLA_MAX_MINUTES) {
      setError(`Nhập số nguyên từ ${SUPPORT_ACCESS_SLA_MIN_MINUTES} đến ${SUPPORT_ACCESS_SLA_MAX_MINUTES} phút.`);
      return;
    }
    setSlaSaving(true);
    setError("");
    try {
      const settings = await api("/support-access/sla", {
        method: "PUT",
        body: JSON.stringify({ overdueAfterMinutes }),
      });
      setSlaThresholdMinutes(settings.overdueAfterMinutes);
      setSlaMinutesDraft(String(settings.overdueAfterMinutes));
      slaDraftDirty.current = false;
      setNotice(`Đã lưu ngưỡng SLA ${settings.overdueAfterMinutes} phút. Support/NOC và Super Admin cùng sử dụng giá trị này.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Không thể lưu ngưỡng SLA.");
    } finally {
      setSlaSaving(false);
    }
  };

  const offlineDevices = devices.filter((device) => ["offline", "error"].includes(device.status)).length;
   const activeGrants = grants.filter((grant) => grant.status === "approved" && grant.expiresAt && Date.parse(grant.expiresAt) > clockNow);
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <header>
        <p className="text-xs font-bold uppercase tracking-[.2em] text-cyan-500">Support & NOC</p>
        <h1 className="mt-1 text-3xl font-bold">Trung tâm hỗ trợ vận hành</h1>
        <p className="mt-2 max-w-3xl text-sm text-muted-foreground">
          {admin ? "Duyệt, từ chối có lý do và thu hồi quyền truy cập hỗ trợ tạm thời." : "Chỉ xem thiết bị, đồng bộ và sự cố trong tỉnh/thành được giao. Không thể thu tiền, hoàn phí hoặc điều khiển barie."}
        </p>
      </header>
      {error && <PortalDataError error={errorStatus ? { status: errorStatus } : null} message={error}
        onRetry={() => void load()} testId="support-noc-load-error" />}
      {notice && <div role="status" className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3 text-sm text-emerald-400">{notice}</div>}
      {overdueAlerts.length > 0 && <section className="rounded-2xl border border-amber-500/40 bg-amber-500/5 p-5" data-testid="section-overdue-support-access-alerts">
        <h2 className="flex items-center gap-2 font-semibold text-amber-700 dark:text-amber-300"><AlertTriangle className="h-5 w-5" />Yêu cầu truy cập quá hạn cần xử lý</h2>
        <div className="mt-3 space-y-2">{overdueAlerts.map((alert) => {
          const details = parseOverdueAlertDetails(alert.details);
          return <article key={alert.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/20 bg-background p-3" data-testid={`overdue-support-access-alert-${alert.id}`}>
            <div className="text-sm">
              <p className="font-medium">{details.lotName ?? "Bãi chưa xác định"} · {details.requesterName ?? "Người gửi chưa xác định"}</p>
              <p className="mt-1 text-xs text-muted-foreground">Đã chờ {details.waitingMinutes ?? "—"} phút · cảnh báo lúc {formatSupportAccessTime(alert.createdAt)}</p>
            </div>
            <a href={details.linkTo ?? "/support/operations-center"} className="rounded-lg border px-3 py-2 text-sm font-medium hover:bg-muted">Mở yêu cầu</a>
          </article>;
        })}</div>
      </section>}
      {!admin && <section className="grid gap-3 sm:grid-cols-3">
        <Metric icon={Activity} label="Thiết bị trong phạm vi" value={devices.length} />
        <Metric icon={AlertTriangle} label="Thiết bị lỗi / ngoại tuyến" value={offlineDevices} />
        <Metric icon={Clock3} label="Sự cố hỗ trợ" value={tickets.length} />
        <Metric icon={Activity} label="Local Installation" value={installations.length} />
        {activeGrants.length > 0 && <Metric icon={CheckCircle2} label="Giao dịch được cấp quyền đọc" value={visibleTransactions} />}
      </section>}
      {admin ? <section className="rounded-2xl border bg-card p-5" aria-labelledby="support-access-sla-title" data-testid="section-support-access-sla">
        <h2 id="support-access-sla-title" className="font-semibold">Ngưỡng quá hạn yêu cầu quyền hỗ trợ</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Mặc định {SUPPORT_ACCESS_SLA_DEFAULT_MINUTES} phút. Áp dụng chung cho Support/NOC và Super Admin; yêu cầu được tính quá hạn khi chạm ngưỡng.
        </p>
        <form onSubmit={(event) => void saveSlaThreshold(event)} className="mt-4 flex flex-wrap items-end gap-3">
          <label htmlFor="support-access-sla-minutes" className="text-sm font-medium">
            Ngưỡng chờ (phút)
            <input
              id="support-access-sla-minutes"
              data-testid="input-support-access-sla-minutes"
              type="number"
              min={SUPPORT_ACCESS_SLA_MIN_MINUTES}
              max={SUPPORT_ACCESS_SLA_MAX_MINUTES}
              step="1"
              required
              value={slaMinutesDraft}
              onChange={(event) => {
                slaDraftDirty.current = true;
                setSlaMinutesDraft(event.target.value);
              }}
              className="mt-1 block h-10 w-40 rounded-lg border bg-background px-3 text-sm"
            />
          </label>
          <button
            type="submit"
            data-testid="button-save-support-access-sla"
            disabled={slaSaving || !slaMinutesDraft}
            className="rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground disabled:opacity-50"
          >{slaSaving ? "Đang lưu…" : "Lưu ngưỡng"}</button>
        </form>
      </section> : <p className="rounded-xl border bg-card p-4 text-sm text-muted-foreground" data-testid="text-support-access-sla">
        Ngưỡng quá hạn yêu cầu đang áp dụng: <strong className="text-foreground">{slaThresholdMinutes} phút</strong>.
      </p>}
      {!admin && <section className="rounded-2xl border bg-card p-5" aria-labelledby="operations-history-title" data-testid="section-support-noc-operations">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-cyan-600">Local Core · Chỉ đọc</p>
            <h2 id="operations-history-title" className="mt-1 text-lg font-semibold">Lỗi đồng bộ và lịch sử cảnh báo</h2>
            <p className="mt-1 text-sm text-muted-foreground">Sự kiện từ các bãi trong tỉnh/thành được giao. Tự làm mới mỗi 30 giây.</p>
          </div>
          <button type="button" onClick={() => void operationsQuery.refetch()} disabled={operationsQuery.isFetching} className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm disabled:opacity-50" data-testid="button-refresh-operations">
            <RefreshCw className={`h-4 w-4 ${operationsQuery.isFetching ? "animate-spin" : ""}`} />Làm mới
          </button>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <label className="text-xs font-semibold text-muted-foreground">
            Bãi
            <select value={eventLotId} onChange={(event) => setEventLotId(event.target.value)} className="mt-1 block h-10 w-full rounded-lg border bg-background px-3 text-sm text-foreground" data-testid="select-operations-site">
              <option value="">Tất cả bãi được giao</option>
              {lots.map((lot) => <option key={lot.id} value={lot.id}>{lot.name} · {lot.city}</option>)}
            </select>
          </label>
          <label className="text-xs font-semibold text-muted-foreground">
            Mức độ
            <select value={eventSeverity} onChange={(event) => setEventSeverity(event.target.value as ListLocalCoreOperationsParams["severity"] | "")} className="mt-1 block h-10 w-full rounded-lg border bg-background px-3 text-sm text-foreground" data-testid="select-operations-severity">
              <option value="">Tất cả mức độ</option>
              <option value="critical">Nghiêm trọng</option>
              <option value="high">Cao</option>
              <option value="medium">Trung bình</option>
              <option value="low">Thấp</option>
            </select>
          </label>
          <label className="text-xs font-semibold text-muted-foreground">
            Khoảng thời gian
            <select value={eventRange} onChange={(event) => setEventRange(event.target.value as NonNullable<ListLocalCoreOperationsParams["range"]>)} className="mt-1 block h-10 w-full rounded-lg border bg-background px-3 text-sm text-foreground" data-testid="select-operations-range">
              <option value="24h">24 giờ qua</option>
              <option value="7d">7 ngày qua</option>
              <option value="30d">30 ngày qua</option>
              <option value="all">Toàn bộ lịch sử</option>
            </select>
          </label>
        </div>
        {operationsQuery.isError && <PortalDataError error={operationsQuery.error} message="Không tải được lịch sử vận hành."
          forbiddenMessage="Không có quyền xem lịch sử trong phạm vi tỉnh/thành được giao. Kiểm tra phạm vi hỗ trợ với quản trị viên."
          onRetry={() => void operationsQuery.refetch()} className="mt-4" testId="error-operations-history" />}
        {operationsQuery.isLoading ? <p className="mt-5 text-sm text-muted-foreground" role="status">Đang tải lịch sử vận hành…</p>
          : operationsQuery.isError ? null
            : !operationsQuery.data?.length ? <p className="mt-5 rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground" data-testid="empty-operations-history">Không có lỗi đồng bộ hoặc cảnh báo trong bộ lọc đã chọn.</p>
              : <div className="mt-4 overflow-x-auto rounded-xl border">
                <table className="w-full min-w-[860px] text-left text-sm">
                  <thead className="bg-muted/50 text-xs uppercase tracking-wide text-muted-foreground">
                    <tr><th className="p-3">Sự kiện</th><th className="p-3">Bãi / Node</th><th className="p-3">Mức độ</th><th className="p-3">Lần đầu</th><th className="p-3">Lần gần nhất</th><th className="p-3">Trạng thái hiện tại</th></tr>
                  </thead>
                  <tbody>
                    {operationsQuery.data.map((event) => <tr key={event.id} className="border-t align-top" data-testid={`row-operations-event-${event.id}`}>
                      <td className="p-3"><p className="font-medium">{operationEventLabel(event.eventType)}</p><p className="mt-1 max-w-sm text-xs text-muted-foreground">{event.message}</p></td>
                      <td className="p-3"><p className="font-medium">{event.lotName}</p><p className="mt-1 text-xs text-muted-foreground">{event.city} · {event.nodeName}</p></td>
                      <td className="p-3"><SeverityBadge severity={event.severity} /></td>
                      <td className="p-3 whitespace-nowrap text-xs">{formatOperationTime(event.firstSeenAt)}</td>
                      <td className="p-3 whitespace-nowrap text-xs">{formatOperationTime(event.lastSeenAt)}</td>
                      <td className="p-3"><StatusBadge status={event.status} /></td>
                    </tr>)}
                  </tbody>
                </table>
              </div>}
      </section>}
      {!admin && <section className="rounded-2xl border bg-card p-5">
        <h2 className="font-semibold">Yêu cầu xem giao dịch tạm thời</h2>
        <p className="mt-1 text-sm text-muted-foreground">Chỉ mở quyền đọc giao dịch cho một bãi, tối đa 4 giờ, sau khi Super Admin duyệt. Không cấp quyền thanh toán, hoàn tiền hay mở barie.</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_2fr_auto]">
          <select className="rounded-lg border bg-background px-3 py-2 text-sm" value={lotId} onChange={(e) => setLotId(e.target.value)}>
            <option value="">Chọn bãi trong phạm vi</option>{lots.map((lot) => <option key={lot.id} value={lot.id}>{lot.name} · {lot.city}</option>)}
          </select>
          <input className="rounded-lg border bg-background px-3 py-2 text-sm" minLength={10} maxLength={500} placeholder="Lý do cần kiểm tra (ít nhất 10 ký tự)" value={reason} onChange={(e) => setReason(e.target.value)} />
          <button disabled={!lotId || reason.trim().length < 10} onClick={() => void act("/support-access", "POST", { lotId: Number(lotId), reason })} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">Gửi duyệt</button>
        </div>
      </section>}
      <section className="rounded-2xl border bg-card p-5">
        <div className="mb-4 flex items-center gap-2"><ShieldCheck className="h-5 w-5 text-cyan-500" /><h2 className="font-semibold">{admin ? "Yêu cầu quyền tạm thời" : "Yêu cầu của tôi"}</h2></div>
        {grants.length === 0 ? <p className="text-sm text-muted-foreground">Chưa có yêu cầu.</p> : <div className="space-y-3">{grants.map((grant) => {
          const active = grant.status === "approved" && grant.expiresAt && Date.parse(grant.expiresAt) > clockNow;
          const waitingMs = clockNow - Date.parse(grant.createdAt);
          const overdue = grant.status === "requested" && isSupportAccessOverdue(waitingMs, slaThresholdMinutes);
          const waitingDuration = Number.isFinite(waitingMs) ? formatWaitingDuration(waitingMs) : null;
          return <article key={grant.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4">
            <div className="min-w-0 flex-1"><p className="font-medium">{grant.lotName} · {admin ? grant.requesterName : grant.reason}</p><p className="mt-1 text-xs text-muted-foreground">{admin ? grant.reason : `Trạng thái: ${grantStatusLabel(grant.status)}`} · {grant.expiresAt ? `Hết hạn ${new Date(grant.expiresAt).toLocaleString("vi-VN")}` : ""}</p>
              {grant.status === "requested" && waitingDuration !== null && <p className="mt-2 text-xs text-muted-foreground" data-testid={`text-support-access-waiting-${grant.id}`}>
                Đã chờ {waitingDuration}
              </p>}
              {overdue && <p className="mt-1 inline-flex rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-xs font-semibold text-amber-700 dark:text-amber-300" data-testid={`badge-support-access-overdue-${grant.id}`}>
                Quá hạn xử lý · SLA {slaThresholdMinutes} phút
              </p>}
              {grant.status === "rejected" && <>
                {grant.rejectionReason && <p className="mt-2 text-sm text-red-500" data-testid={`text-support-access-rejection-reason-${grant.id}`}>Lý do từ chối: {grant.rejectionReason}</p>}
                <p className="mt-2 text-xs text-muted-foreground" data-testid={`text-support-access-review-${grant.id}`}>
                  Người từ chối: {grant.rejectedByName ?? "Không xác định"} · {grant.rejectedAt ? formatSupportAccessTime(grant.rejectedAt) : "Thời điểm không có sẵn"}
                </p>
              </>}
              {["approved", "revoked", "expired"].includes(grant.status) && <p className="mt-2 text-xs text-muted-foreground" data-testid={`text-support-access-approval-${grant.id}`}>
                  Được duyệt bởi: {grant.approvedByName ?? "Không xác định"} · {grant.approvedAt ? formatSupportAccessTime(grant.approvedAt) : "Thời điểm không có sẵn"}
                </p>}
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 text-sm">
              <span data-testid={`status-support-access-${grant.id}`} className={active ? "text-emerald-500" : "text-muted-foreground"}>
                {active ? "Đang có hiệu lực" : grant.status === "approved" && grant.expiresAt && Date.parse(grant.expiresAt) <= clockNow ? "Đã hết hạn" : grantStatusLabel(grant.status)}
              </span>
              {admin && grant.status === "requested" && <button data-testid={`button-approve-support-access-${grant.id}`} onClick={() => void act(`/support-access/${grant.id}/approve`, "POST", { hours: 2 })} className="rounded-lg bg-primary px-3 py-2 text-primary-foreground">Duyệt 2 giờ</button>}
              {admin && grant.status === "requested" && <>
                <input
                  aria-label={`Lý do từ chối yêu cầu của ${grant.requesterName}`}
                  data-testid={`input-reject-support-access-${grant.id}`}
                  value={rejectionReasons[grant.id] ?? ""}
                  onChange={(event) => setRejectionReasons((current) => ({ ...current, [grant.id]: event.target.value }))}
                  minLength={10}
                  maxLength={500}
                  placeholder="Lý do từ chối (bắt buộc)"
                  className="w-52 rounded-lg border bg-background px-3 py-2"
                />
                <button
                  data-testid={`button-reject-support-access-${grant.id}`}
                  disabled={(rejectionReasons[grant.id] ?? "").trim().length < 10}
                  onClick={() => void act(`/support-access/${grant.id}/reject`, "POST", { reason: rejectionReasons[grant.id]?.trim() })}
                  className="rounded-lg border border-red-500/40 px-3 py-2 text-red-600 disabled:opacity-50"
                >Từ chối</button>
              </>}
              {admin && active && <button onClick={() => void act(`/support-access/${grant.id}/revoke`, "POST")} className="rounded-lg border px-3 py-2">Thu hồi</button>}
            </div>
          </article>;
        })}</div>}
      </section>
      {!admin && <section className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-4 text-sm text-amber-800 dark:text-amber-200">
        Chẩn đoán ở chế độ chỉ đọc. Quyền giao dịch chỉ xuất hiện sau khi được duyệt, có phạm vi bãi cụ thể và tự hết hạn.
      </section>}
    </div>
  );
}

function Metric({ icon: Icon, label, value }: { icon: typeof Activity; label: string; value: number }) {
  return <div className="rounded-2xl border bg-card p-4"><Icon className="h-5 w-5 text-cyan-500" /><p className="mt-3 text-2xl font-bold">{value}</p><p className="text-sm text-muted-foreground">{label}</p></div>;
}

function grantStatusLabel(status: string) {
  const labels: Record<string, string> = {
    requested: "Đang chờ duyệt",
    approved: "Đã duyệt",
    rejected: "Đã từ chối",
    revoked: "Đã thu hồi",
    expired: "Đã hết hạn",
  };
  return labels[status] ?? status;
}

function formatOperationTime(value: Date | string) {
  return new Date(value).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });
}

function formatWaitingDuration(waitingMs: number) {
  const minutes = Math.max(0, Math.floor(waitingMs / 60_000));
  if (minutes < 1) return "dưới 1 phút";
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return hours > 0
    ? `${hours} giờ${remainingMinutes > 0 ? ` ${remainingMinutes} phút` : ""}`
    : `${minutes} phút`;
}

function parseOverdueAlertDetails(raw: string | null): OverdueAlertDetails {
  if (!raw) return {};
  try { return JSON.parse(raw) as OverdueAlertDetails; } catch { return {}; }
}

function formatSupportAccessTime(value: Date | string) {
  return new Date(value).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });
}

function operationEventLabel(eventType: string) {
  const labels: Record<string, string> = {
    local_core_heartbeat_missed: "Mất heartbeat",
    local_core_version_unsupported: "Phiên bản Local Core không được hỗ trợ",
    local_core_sync_failure: "Lỗi đồng bộ",
  };
  return labels[eventType] ?? eventType.replaceAll("_", " ");
}

function SeverityBadge({ severity }: { severity: string }) {
  const labels: Record<string, string> = { critical: "Nghiêm trọng", high: "Cao", medium: "Trung bình", low: "Thấp" };
  const colors: Record<string, string> = {
    critical: "border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300",
    high: "border-orange-500/30 bg-orange-500/10 text-orange-700 dark:text-orange-300",
    medium: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
    low: "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  };
  return <span className={`inline-flex rounded-full border px-2 py-1 text-xs font-semibold ${colors[severity] ?? "border-border bg-muted text-muted-foreground"}`}>{labels[severity] ?? severity}</span>;
}

function StatusBadge({ status }: { status: string }) {
  const labels: Record<string, string> = {
    open: "Đang mở",
    acknowledged: "Đã xác nhận",
    resolved: "Đã xử lý",
    failed: "Thất bại",
    conflict: "Xung đột",
  };
  const active = status === "open" || status === "failed" || status === "conflict";
  return <span className={`inline-flex rounded-full border px-2 py-1 text-xs font-semibold ${active ? "border-destructive/30 bg-destructive/5 text-destructive" : "border-emerald-500/30 bg-emerald-500/5 text-emerald-700 dark:text-emerald-300"}`}>{labels[status] ?? status}</span>;
}
