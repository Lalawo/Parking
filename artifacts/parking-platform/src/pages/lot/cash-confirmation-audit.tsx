import { useEffect, useRef, useState, type FormEvent } from "react";
import { useListParkingLots } from "@workspace/api-client-react";
import { AlertCircle, Download, Search, ShieldCheck } from "lucide-react";
import { useAuthStore } from "@/store/auth-store";

type AuditEntry = {
  sessionId: number;
  lotId: number;
  lotName: string;
  transactionId: number;
  reasonCode: string;
  actorUserId: number | null;
  actorName: string;
  occurredAt: string;
};
type AuditPage = { items: AuditEntry[]; nextCursor: string | null; limit: number };
type AuditFilters = { lotId: string; transactionId: string; actorUserId: string; reasonCode: string };
type AuditActor = { id: number; name: string };
type AuditReason = { code: string; label: string };
type AuditRetryRequest = {
  cursor: string | null;
  navigation: "reset" | "next" | "previous";
  filters: AuditFilters;
};
const API = import.meta.env.VITE_API_BASE_URL ?? "";

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "—"
    : new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

export default function CashConfirmationAuditPage() {
  const token = useAuthStore((state) => state.token);
  const user = useAuthStore((state) => state.user);
  const [routePreset] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    const lotId = params.get("lotId") ?? "";
    const transactionId = params.get("transactionId") ?? "";
    const returnTo = params.get("returnTo") ?? "";
    return {
      lotId: /^\d+$/.test(lotId) && Number(lotId) > 0 ? lotId : "",
      transactionId: /^\d+$/.test(transactionId) && Number(transactionId) > 0 ? transactionId : "",
      returnTo: /^\/(?:lot|partner)\/transactions(?:\?[^#]*)?$/.test(returnTo) ? returnTo : "",
    };
  });
  const autoSearchStarted = useRef(false);
  const lotsQuery = useListParkingLots();
  const lots = (lotsQuery.data ?? []) as Array<{ id: number; name: string }>;
  const [lotId, setLotId] = useState(routePreset.lotId);
  const [transactionId, setTransactionId] = useState(routePreset.transactionId);
  const [actorUserId, setActorUserId] = useState("");
  const [reasonCode, setReasonCode] = useState("");
  const [reasons, setReasons] = useState<AuditReason[]>([]);
  const [reasonsLoading, setReasonsLoading] = useState(false);
  const [reasonsError, setReasonsError] = useState("");
  const [actors, setActors] = useState<AuditActor[]>([]);
  const [actorsLoading, setActorsLoading] = useState(false);
  const [actorsError, setActorsError] = useState("");
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [cursorStack, setCursorStack] = useState<Array<string | null>>([null]);
  const [activeFilters, setActiveFilters] = useState<AuditFilters | null>(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState("");
  const [retryRequest, setRetryRequest] = useState<AuditRetryRequest | null>(null);
  const reasonLabels = new Map(reasons.map((reason) => [reason.code, reason.label]));

  useEffect(() => {
    if (!lots.length || lotId) return;
    const preferred = user?.role === "lot_admin" && user.parkingLotId
      ? lots.find((lot) => lot.id === user.parkingLotId)
      : lots.length === 1 ? lots[0] : undefined;
    if (preferred) setLotId(String(preferred.id));
  }, [lotId, lots, user?.parkingLotId, user?.role]);

  useEffect(() => {
    let active = true;
    setActorUserId("");
    setActors([]);
    setActorsError("");
    if (!token || !lotId) return () => { active = false; };

    setActorsLoading(true);
    const loadActors = async () => {
      try {
        const params = new URLSearchParams({ lotId });
        const response = await fetch(`${API}/api/audit-logs/cash-payment-confirmations/actors?${params}`, {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        });
        const body = await response.json().catch(() => ({}));
        if (!response.ok || !Array.isArray(body)) throw new Error(body.error ?? "Không tải được danh sách nhân viên.");
        if (active) setActors(body as AuditActor[]);
      } catch (cause) {
        if (active) setActorsError(cause instanceof Error ? cause.message : "Không tải được danh sách nhân viên.");
      } finally {
        if (active) setActorsLoading(false);
      }
    };
    void loadActors();
    return () => { active = false; };
  }, [token, lotId]);

  useEffect(() => {
    let active = true;
    setReasons([]);
    setReasonsError("");
    if (!token) {
      setReasonsLoading(false);
      return () => { active = false; };
    }

    setReasonsLoading(true);
    const loadReasons = async () => {
      try {
        const response = await fetch(`${API}/api/audit-logs/cash-payment-confirmations/reasons`, {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        });
        const body: unknown = await response.json().catch(() => null);
        const validCatalog = Array.isArray(body) && body.every((entry) =>
          entry && typeof entry === "object"
          && "code" in entry && typeof entry.code === "string"
          && /^[a-z][a-z0-9_]{0,63}$/.test(entry.code)
          && "label" in entry && typeof entry.label === "string" && entry.label.trim().length > 0);
        if (!response.ok || !validCatalog) {
          const message = body && typeof body === "object" && "error" in body && typeof body.error === "string"
            ? body.error
            : "Danh mục lý do từ chối không hợp lệ.";
          throw new Error(message);
        }
        if (active) setReasons(body as AuditReason[]);
      } catch (cause) {
        if (active) setReasonsError(cause instanceof Error ? cause.message : "Không tải được danh mục lý do.");
      } finally {
        if (active) setReasonsLoading(false);
      }
    };
    void loadReasons();
    return () => { active = false; };
  }, [token]);

  const loadPage = async (
    cursor: string | null,
    navigation: "reset" | "next" | "previous",
    filters: AuditFilters | null = activeFilters,
  ) => {
    if (!token || !filters?.lotId) {
      setError("Chọn bãi xe trong phạm vi được cấp trước khi tra cứu.");
      setRetryRequest(null);
      return;
    }
    if (filters.transactionId && !/^\d+$/.test(filters.transactionId.trim())) {
      setError("Mã giao dịch chỉ được chứa chữ số.");
      setRetryRequest(null);
      return;
    }
    setLoading(true);
    setError("");
    setRetryRequest(null);
    if (navigation === "reset") {
      setEntries(null);
      setNextCursor(null);
      setCursorStack([null]);
    }
    try {
      const params = new URLSearchParams({ lotId: filters.lotId, limit: "50" });
      if (filters.transactionId.trim()) params.set("transactionId", filters.transactionId.trim());
      if (filters.actorUserId) params.set("actorUserId", filters.actorUserId);
      if (filters.reasonCode) params.set("reasonCode", filters.reasonCode);
      if (cursor) params.set("cursor", cursor);
      const response = await fetch(`${API}/api/audit-logs/cash-payment-confirmations?${params}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? "Không tải được nhật ký.");
      if (!Array.isArray(body.items) || (body.nextCursor !== null && typeof body.nextCursor !== "string")) {
        throw new Error("API trả về cấu trúc nhật ký không hợp lệ.");
      }
      const page = body as AuditPage;
      setEntries(page.items);
      setNextCursor(page.nextCursor);
      if (navigation === "next" && cursor) setCursorStack((stack) => [...stack, cursor]);
      if (navigation === "previous") setCursorStack((stack) => stack.length > 1 ? stack.slice(0, -1) : stack);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không tải được nhật ký.");
      setRetryRequest({ cursor, navigation, filters });
    } finally {
      setLoading(false);
    }
  };

  const search = (event: FormEvent) => {
    event.preventDefault();
    const filters = { lotId, transactionId, actorUserId, reasonCode };
    setActiveFilters(filters);
    void loadPage(null, "reset", filters);
  };

  useEffect(() => {
    if (autoSearchStarted.current || !routePreset.lotId || !routePreset.transactionId || !token || lotsQuery.isLoading) return;
    autoSearchStarted.current = true;
    if (lotsQuery.isError || !lots.some((lot) => String(lot.id) === routePreset.lotId)) {
      setError("Bãi trong liên kết không nằm trong phạm vi tài khoản hiện tại.");
      return;
    }
    const filters = {
      lotId: routePreset.lotId,
      transactionId: routePreset.transactionId,
      actorUserId: "",
      reasonCode: "",
    };
    setActiveFilters(filters);
    void loadPage(null, "reset", filters);
  }, [lots, lotsQuery.isError, lotsQuery.isLoading, routePreset.lotId, routePreset.transactionId, token]);

  const exportCsv = async () => {
    if (!token || !activeFilters?.lotId) return;
    if (activeFilters.transactionId && !/^\d+$/.test(activeFilters.transactionId.trim())) {
      setError("Mã giao dịch chỉ được chứa chữ số.");
      setRetryRequest(null);
      return;
    }
    setExporting(true);
    setError("");
    setRetryRequest(null);
    try {
      const params = new URLSearchParams({ lotId: activeFilters.lotId });
      if (activeFilters.transactionId.trim()) params.set("transactionId", activeFilters.transactionId.trim());
      if (activeFilters.actorUserId) params.set("actorUserId", activeFilters.actorUserId);
      if (activeFilters.reasonCode) params.set("reasonCode", activeFilters.reasonCode);
      const response = await fetch(`${API}/api/audit-logs/cash-payment-confirmations/export?${params}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error ?? "Không thể xuất nhật ký.");
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      const actorSuffix = activeFilters.actorUserId ? `-actor${activeFilters.actorUserId}` : "";
      const reasonSuffix = activeFilters.reasonCode ? `-${activeFilters.reasonCode}` : "";
      link.download = `cash-confirmation-audit-${activeFilters.lotId}${activeFilters.transactionId.trim() ? `-${activeFilters.transactionId.trim()}` : ""}${actorSuffix}${reasonSuffix}.csv`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không thể xuất nhật ký.");
    } finally {
      setExporting(false);
    }
  };

  const previousPage = cursorStack.length > 1 ? cursorStack[cursorStack.length - 2] : null;

  return (
    <main className="space-y-5" data-testid="cash-confirmation-audit">
      <header>
        <p className="text-xs font-semibold uppercase tracking-wider text-primary">
          {user?.role === "partner_admin" ? "Partner Admin" : "Site Admin"} · Thanh toán & đối soát
        </p>
        <h1 className="mt-1 text-2xl font-bold text-foreground">Nhật ký xác nhận tiền mặt bị từ chối</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
          Tra cứu lần xác nhận không thành công theo bãi, mã giao dịch và nhân viên. Nhật ký không chứa nội dung biên nhận.
        </p>
        {routePreset.returnTo && (
          <a href={routePreset.returnTo} data-testid="link-return-to-transaction"
            className="mt-3 inline-flex text-sm font-semibold text-primary underline underline-offset-4">
            Quay lại giao dịch
          </a>
        )}
      </header>

      <section className="rounded-xl border border-border bg-card p-4 sm:p-5">
        <form onSubmit={search} className="grid gap-3 md:grid-cols-2 xl:grid-cols-[minmax(190px,1fr)_minmax(170px,0.8fr)_minmax(190px,1fr)_minmax(190px,1fr)_auto] xl:items-end">
          <label className="block text-sm font-medium text-foreground">
            Bãi xe
            <select data-testid="select-cash-audit-lot" value={lotId} onChange={(event) => setLotId(event.target.value)} disabled={lotsQuery.isLoading || lotsQuery.isError}
              className="mt-1.5 min-h-10 w-full rounded-lg border border-border bg-background px-3 text-sm">
              <option value="">Chọn bãi xe</option>
              {lots.map((lot) => <option key={lot.id} value={lot.id}>{lot.name}</option>)}
            </select>
          </label>
          <label className="block text-sm font-medium text-foreground">
            Mã giao dịch (không bắt buộc)
            <input data-testid="input-cash-audit-transaction" inputMode="numeric" value={transactionId} onChange={(event) => setTransactionId(event.target.value)}
              placeholder="Ví dụ: 1042" className="mt-1.5 min-h-10 w-full rounded-lg border border-border bg-background px-3 text-sm" />
          </label>
          <label className="block text-sm font-medium text-foreground">
            Nhân viên thực hiện
            <select data-testid="select-cash-audit-actor" value={actorUserId} onChange={(event) => setActorUserId(event.target.value)}
              disabled={!lotId || actorsLoading || Boolean(actorsError)}
              className="mt-1.5 min-h-10 w-full rounded-lg border border-border bg-background px-3 text-sm disabled:opacity-60">
              <option value="">{actorsLoading ? "Đang tải nhân viên…" : "Tất cả nhân viên"}</option>
              {actors.map((actor) => <option key={actor.id} value={actor.id}>{actor.name} · #{actor.id}</option>)}
            </select>
          </label>
          <label className="block text-sm font-medium text-foreground">
            Mã lý do từ chối
            <select data-testid="select-cash-audit-reason" value={reasonCode} onChange={(event) => setReasonCode(event.target.value)}
              disabled={reasonsLoading || Boolean(reasonsError)}
              className="mt-1.5 min-h-10 w-full rounded-lg border border-border bg-background px-3 text-sm">
              <option value="">{reasonsLoading ? "Đang tải lý do…" : reasonsError ? "Danh mục lý do chưa tải" : "Tất cả lý do"}</option>
              {reasons.map((reason) => <option key={reason.code} value={reason.code}>{reason.label} · {reason.code}</option>)}
            </select>
          </label>
          <button type="submit" data-testid="button-cash-audit-search" disabled={loading || !lotId}
            className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50 xl:justify-self-start">
            <Search className="h-4 w-4" />{loading ? "Đang tra cứu…" : "Tra cứu"}
          </button>
        </form>
        {lotsQuery.isError && <p role="alert" className="mt-3 text-sm text-destructive">Không tải được danh sách bãi trong phạm vi tài khoản.</p>}
        {actorsError && <p role="alert" className="mt-3 text-sm text-destructive">Không tải được nhân viên của bãi đã chọn; hãy thử tải lại trang hoặc chọn lại bãi.</p>}
        {reasonsError && <p role="alert" className="mt-3 text-sm text-destructive">Không tải được danh mục lý do từ chối: {reasonsError}</p>}
        {error && <div role="alert" className="mt-3 flex flex-wrap items-center gap-2 text-sm text-destructive">
          <AlertCircle className="h-4 w-4" /><span>{error}</span>
          {retryRequest && <button type="button" data-testid="button-cash-audit-retry"
            onClick={() => void loadPage(retryRequest.cursor, retryRequest.navigation, retryRequest.filters)}
            disabled={loading}
            className="min-h-8 rounded-md border border-destructive/40 px-3 font-semibold text-destructive disabled:cursor-not-allowed disabled:opacity-50">
            {loading ? "Đang tải lại…" : "Thử tải lại"}
          </button>}
        </div>}
      </section>

      {entries !== null && (
        <section className="overflow-hidden rounded-xl border border-border bg-card">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
            <div>
              <h2 className="font-semibold text-foreground">Kết quả tra cứu</h2>
              <p className="text-xs text-muted-foreground">50 bản ghi mỗi trang · CSV tải toàn bộ kết quả khớp bộ lọc · chỉ quản lý được phân quyền</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-secondary px-2.5 py-1 text-xs font-semibold">{entries.length} lần thử · trang {cursorStack.length}</span>
              <button type="button" onClick={() => void exportCsv()} disabled={exporting || loading} data-testid="button-export-cash-confirmation-audit"
                className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-border px-3 py-1.5 text-sm font-semibold text-foreground disabled:cursor-not-allowed disabled:opacity-50">
                <Download className="h-4 w-4" />{exporting ? "Đang xuất…" : "Xuất CSV"}
              </button>
            </div>
          </div>
          {!entries.length ? (
            <div className="p-9 text-center">
              <ShieldCheck className="mx-auto h-8 w-8 text-muted-foreground/60" />
              <p className="mt-2 text-sm font-medium text-foreground">Không có lần xác nhận bị từ chối phù hợp</p>
              <p className="mt-1 text-xs text-muted-foreground">Thử mã giao dịch khác, chọn nhân viên khác hoặc bỏ bộ lọc giao dịch.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] text-left text-sm">
                <thead className="bg-muted/40 text-xs text-muted-foreground"><tr>
                  <th className="px-4 py-3">Thời điểm</th><th className="px-4 py-3">Bãi xe</th><th className="px-4 py-3">Phiên</th>
                  <th className="px-4 py-3">Giao dịch</th><th className="px-4 py-3">Lý do từ chối</th><th className="px-4 py-3">Người thực hiện</th>
                </tr></thead>
                <tbody>{entries.map((entry, index) => (
                  <tr key={`${entry.sessionId}-${entry.transactionId}-${entry.occurredAt}-${index}`} className="border-t border-border">
                    <td className="whitespace-nowrap px-4 py-3">{formatDate(entry.occurredAt)}</td>
                    <td className="px-4 py-3">{entry.lotName}</td>
                    <td className="px-4 py-3 font-mono">SES-{entry.sessionId}</td>
                    <td className="px-4 py-3 font-mono">TX-{entry.transactionId}</td>
                    <td className="px-4 py-3"><span className="font-medium">{reasonLabels.get(entry.reasonCode) ?? "Lý do khác"}</span><span className="mt-0.5 block text-xs text-muted-foreground">{entry.reasonCode}</span></td>
                    <td className="px-4 py-3"><span className="font-medium">{entry.actorName}</span><span className="mt-0.5 block text-xs text-muted-foreground">ID #{entry.actorUserId ?? "—"}</span></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
          {!!entries.length && <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3">
            <p className="text-xs text-muted-foreground">Sắp xếp theo thời điểm mới nhất; khi trùng thời điểm sẽ theo mã nhật ký.</p>
            <div className="flex gap-2">
              <button type="button" data-testid="button-cash-audit-previous" onClick={() => void loadPage(previousPage, "previous", activeFilters)}
                disabled={loading || cursorStack.length <= 1}
                className="min-h-9 rounded-lg border border-border px-3 text-sm font-medium text-foreground disabled:cursor-not-allowed disabled:opacity-45">
                Trang trước
              </button>
              <button type="button" data-testid="button-cash-audit-next" onClick={() => nextCursor && void loadPage(nextCursor, "next", activeFilters)}
                disabled={loading || !nextCursor}
                className="min-h-9 rounded-lg bg-primary px-3 text-sm font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-45">
                {loading ? "Đang tải…" : "Trang sau"}
              </button>
            </div>
          </div>}
        </section>
      )}
    </main>
  );
}
