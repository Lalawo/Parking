import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { Activity, AlertTriangle, CheckCircle2, Clock3, Cpu, Database, RefreshCw, Wifi, WifiOff } from "lucide-react";
import {
  getGetLocalCoreVersionPolicyQueryKey,
  getGetLocalCoreVersionPolicyHistoryQueryKey,
  getGetLocalCoreVersionPolicyPreviewQueryKey,
  useGetLocalCoreVersionPolicyPreview,
  getGetLocalInstallationQueryKey,
  getListLocalInstallationsQueryKey,
  getGetLocalCoreHeartbeatRetentionStatusQueryKey,
  getListLocalCoreHeartbeatRetentionRunsQueryKey,
  getListLocalCoreHeartbeatRetentionThresholdChangesQueryKey,
  useGetLocalCoreHeartbeatRetentionStatus,
  useUpdateLocalCoreHeartbeatRetentionFailureThreshold,
  useListLocalCoreHeartbeatRetentionRuns,
  useListLocalCoreHeartbeatRetentionThresholdChanges,
  useGetLocalCoreVersionPolicy,
  useGetLocalCoreVersionPolicyHistory,
  useGetLocalInstallation,
  useListLocalInstallations,
  useUpdateLocalCoreVersionPolicy,
  type LocalInstallation,
} from "@workspace/api-client-react";

type InstallationStatus = LocalInstallation["status"];

const STATUS_LABEL: Record<InstallationStatus, string> = {
  online: "Đang kết nối",
  delayed: "Heartbeat chậm",
  offline: "Mất kết nối",
  never_seen: "Chưa từng kết nối",
};

const STATUS_STYLE: Record<InstallationStatus, string> = {
  online: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  delayed: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  offline: "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300",
  never_seen: "border-border bg-muted text-muted-foreground",
};

function formatDate(value: string | null | undefined) {
  return value ? new Date(value).toLocaleString("vi-VN") : "Chưa ghi nhận";
}

async function localInstallationApi<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = localStorage.getItem("parkos_token");
  const response = await fetch(path, {
    ...init,
    headers: {
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init.headers,
    },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload?.error ?? "Không thể quản lý credential.");
  return payload as T;
}

function StatusBadge({ status }: { status: InstallationStatus }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${STATUS_STYLE[status]}`} data-testid={`status-installation-${status}`}>
      {status === "online" ? <Wifi className="h-3.5 w-3.5" /> : status === "never_seen" ? <Clock3 className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
      {STATUS_LABEL[status]}
    </span>
  );
}

function VersionWarning({ installationId }: { installationId?: number }) {
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-xs font-semibold text-amber-700 dark:text-amber-300"
      data-testid={installationId ? `alert-local-version-${installationId}` : "alert-local-version-detail"}
    >
      <AlertTriangle className="h-3.5 w-3.5" />
      Cần nâng cấp
    </span>
  );
}

export default function SuperAdminLocalInstallations() {
  const queryClient = useQueryClient();
  const [partnerFilter, setPartnerFilter] = useState("all");
  const [lotFilter, setLotFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [versionFilter, setVersionFilter] = useState("all");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [minimumVersionDraft, setMinimumVersionDraft] = useState("");
  const [versionPolicyMessage, setVersionPolicyMessage] = useState("");
  const [versionHistoryPage, setVersionHistoryPage] = useState(1);
  const [retentionHistoryPage, setRetentionHistoryPage] = useState(1);
  const [thresholdHistoryPage, setThresholdHistoryPage] = useState(1);
  const [failureThresholdDraft, setFailureThresholdDraft] = useState("3");
  const [failureThresholdMessage, setFailureThresholdMessage] = useState("");
  const [failureThresholdError, setFailureThresholdError] = useState("");
  const [syncCredentialStatus, setSyncCredentialStatus] = useState<{ active: boolean; createdAt: string | null; lastUsedAt: string | null } | null>(null);
  const [issuedSyncToken, setIssuedSyncToken] = useState("");
  const [syncCredentialMessage, setSyncCredentialMessage] = useState("");
  const [syncCredentialBusy, setSyncCredentialBusy] = useState(false);
  const [syncCredentialError, setSyncCredentialError] = useState("");
  const selectedRetentionRunId = useMemo(() => {
    const value = new URLSearchParams(window.location.search).get("retentionRunId");
    const parsed = Number(value);
    return value && Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }, []);

  const versionPolicyQuery = useGetLocalCoreVersionPolicy();
  const heartbeatRetentionQuery = useGetLocalCoreHeartbeatRetentionStatus({
    query: {
      queryKey: getGetLocalCoreHeartbeatRetentionStatusQueryKey(),
      refetchInterval: 300_000,
    },
  });
  const retentionHistoryParams = useMemo(
    () => selectedRetentionRunId
      ? { page: 1, pageSize: 1, runId: selectedRetentionRunId }
      : { page: retentionHistoryPage, pageSize: 10 },
    [retentionHistoryPage, selectedRetentionRunId],
  );
  const retentionHistoryQuery = useListLocalCoreHeartbeatRetentionRuns(retentionHistoryParams, {
    query: {
      queryKey: getListLocalCoreHeartbeatRetentionRunsQueryKey(retentionHistoryParams),
      refetchInterval: 300_000,
    },
  });
  const thresholdHistoryParams = useMemo(() => ({ page: thresholdHistoryPage, pageSize: 10 }), [thresholdHistoryPage]);
  const thresholdHistoryQuery = useListLocalCoreHeartbeatRetentionThresholdChanges(thresholdHistoryParams, {
    query: {
      queryKey: getListLocalCoreHeartbeatRetentionThresholdChangesQueryKey(thresholdHistoryParams),
      refetchInterval: 300_000,
    },
  });
  const updateFailureThresholdMutation = useUpdateLocalCoreHeartbeatRetentionFailureThreshold();
  useEffect(() => {
    const value = heartbeatRetentionQuery.data?.failureAlertThreshold;
    if (value !== undefined) setFailureThresholdDraft(String(value));
  }, [heartbeatRetentionQuery.data?.failureAlertThreshold]);
  useEffect(() => {
    if (selectedRetentionRunId !== null && !retentionHistoryQuery.isLoading) {
      document.getElementById("heartbeat-retention-history")?.scrollIntoView({ block: "start" });
    }
  }, [retentionHistoryQuery.isLoading, selectedRetentionRunId]);

  async function saveFailureThreshold(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = Number(failureThresholdDraft);
    if (!Number.isInteger(value) || value < 1 || value > 10) {
      setFailureThresholdError("Nhập số nguyên từ 1 đến 10.");
      setFailureThresholdMessage("");
      return;
    }
    setFailureThresholdError("");
    setFailureThresholdMessage("");
    try {
      await updateFailureThresholdMutation.mutateAsync({ data: { failureAlertThreshold: value } });
      await queryClient.invalidateQueries({ queryKey: getGetLocalCoreHeartbeatRetentionStatusQueryKey() });
      setThresholdHistoryPage(1);
      await queryClient.invalidateQueries({ queryKey: getListLocalCoreHeartbeatRetentionThresholdChangesQueryKey() });
      setFailureThresholdMessage(`Đã lưu ngưỡng cảnh báo ${value} lượt liên tiếp.`);
    } catch {
      setFailureThresholdError("Không lưu được ngưỡng cảnh báo. Hãy thử lại.");
    }
  }
  const versionHistoryParams = useMemo(() => ({ page: versionHistoryPage, pageSize: 10 }), [versionHistoryPage]);
  const versionHistoryQuery = useGetLocalCoreVersionPolicyHistory(versionHistoryParams, {
    query: {
      queryKey: getGetLocalCoreVersionPolicyHistoryQueryKey(versionHistoryParams),
      refetchOnWindowFocus: true,
    },
  });
  const proposedMinimumVersion = minimumVersionDraft.trim();
  const validProposedMinimumVersion = /^v?\d+(?:\.\d+)*(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(proposedMinimumVersion);
  const versionPreviewQuery = useGetLocalCoreVersionPolicyPreview(
    { minimumSupportedVersion: proposedMinimumVersion },
    {
      query: {
        queryKey: getGetLocalCoreVersionPolicyPreviewQueryKey({ minimumSupportedVersion: proposedMinimumVersion }),
        enabled: validProposedMinimumVersion,
        staleTime: 5_000,
      },
    },
  );
  const updateVersionPolicy = useUpdateLocalCoreVersionPolicy();
  const allInstallationsQuery = useListLocalInstallations(undefined, {
    query: { queryKey: getListLocalInstallationsQueryKey(), staleTime: 120_000 },
  });
  const params = useMemo(() => ({
    partnerId: partnerFilter === "all" ? undefined : Number(partnerFilter),
    lotId: lotFilter === "all" ? undefined : Number(lotFilter),
    status: statusFilter === "all" ? undefined : statusFilter as InstallationStatus,
    softwareVersion: versionFilter === "all" || versionFilter === "not_reported" ? undefined : versionFilter,
    versionReported: versionFilter === "not_reported" ? "not_reported" as const : undefined,
  }), [partnerFilter, lotFilter, statusFilter, versionFilter]);
  const installationsQuery = useListLocalInstallations(params, {
    query: { queryKey: getListLocalInstallationsQueryKey(params), refetchInterval: 300_000 },
  });
  const detailQuery = useGetLocalInstallation(selectedId ?? 0, {
    query: { enabled: selectedId !== null, queryKey: getGetLocalInstallationQueryKey(selectedId ?? 0), refetchInterval: 300_000 },
  });
  useEffect(() => {
    setIssuedSyncToken("");
    setSyncCredentialError("");
    setSyncCredentialStatus(null);
    if (selectedId === null) return;
    void localInstallationApi<typeof syncCredentialStatus>(`/api/local-core/installations/${selectedId}/sync-credential`)
      .then(setSyncCredentialStatus)
      .catch((error) => setSyncCredentialError(error instanceof Error ? error.message : "Không tải được trạng thái credential."));
  }, [selectedId]);
  const issueSyncCredential = async () => {
    if (selectedId === null) return;
    setSyncCredentialBusy(true);
    setSyncCredentialError("");
    setSyncCredentialMessage("");
    try {
      const result = await localInstallationApi<{ token: string }>(`/api/local-core/installations/${selectedId}/sync-credential`, { method: "POST", body: "{}" });
      setIssuedSyncToken(result.token);
      setSyncCredentialMessage(`Token chỉ hiện lần này cho Local Installation #${selectedId}; token cũ đã bị thu hồi. Trên PC đúng bãi, chạy scripts\\set-sync-credential.ps1, xác nhận ID và dán token ở lời nhắc ẩn, rồi khởi động lại tác vụ. Nếu token bị mất hoặc PC ngoại tuyến, cấp token mới khi PC sẵn sàng và nhập lại.`);
      const status = await localInstallationApi<NonNullable<typeof syncCredentialStatus>>(`/api/local-core/installations/${selectedId}/sync-credential`);
      setSyncCredentialStatus(status);
    } catch (error) {
      setSyncCredentialError(error instanceof Error ? error.message : "Không thể cấp credential.");
    } finally {
      setSyncCredentialBusy(false);
    }
  };
  const revokeSyncCredential = async () => {
    if (selectedId === null) return;
    setSyncCredentialBusy(true);
    setSyncCredentialError("");
    try {
      await localInstallationApi(`/api/local-core/installations/${selectedId}/sync-credential/revoke`, { method: "POST", body: "{}" });
      setIssuedSyncToken("");
      setSyncCredentialMessage("Credential đã bị thu hồi. Sự kiện mới vẫn được giữ trong outbox cục bộ; cấp token mới khi PC trạm sẵn sàng, lưu bằng scripts\\set-sync-credential.ps1 rồi khởi động lại tác vụ.");
      setSyncCredentialStatus({ active: false, createdAt: null, lastUsedAt: null });
    } catch (error) {
      setSyncCredentialError(error instanceof Error ? error.message : "Không thể thu hồi credential.");
    } finally {
      setSyncCredentialBusy(false);
    }
  };

  const allInstallations = allInstallationsQuery.data ?? [];
  const installations = installationsQuery.data ?? [];
  const partners = useMemo(() => {
    const unique = new Map<number, string>();
    for (const item of allInstallations) unique.set(item.partnerId, item.partnerName);
    return [...unique.entries()].sort((a, b) => a[1].localeCompare(b[1], "vi"));
  }, [allInstallations]);
  const reportedVersions = useMemo(() => [...new Set(
    allInstallations
      .map((item) => item.softwareVersion)
      .filter((version): version is string => version !== null),
  )].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })), [allInstallations]);
  const lots = allInstallations.filter((item) => partnerFilter === "all" || String(item.partnerId) === partnerFilter);
  const detail = detailQuery.data;

  useEffect(() => {
    setMinimumVersionDraft(versionPolicyQuery.data?.minimumSupportedVersion ?? "");
  }, [versionPolicyQuery.data?.minimumSupportedVersion]);

  const saveVersionPolicy = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const minimumSupportedVersion = minimumVersionDraft.trim();
    if (!/^v?\d+(?:\.\d+)*(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(minimumSupportedVersion)) {
      setVersionPolicyMessage("Nhập phiên bản theo dạng số, ví dụ 1.2.3.");
      return;
    }
    setVersionPolicyMessage("");
    updateVersionPolicy.mutate({ data: { minimumSupportedVersion } }, {
      onSuccess: async () => {
        setVersionPolicyMessage("Đã lưu phiên bản tối thiểu được hỗ trợ.");
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: getGetLocalCoreVersionPolicyQueryKey() }),
          queryClient.invalidateQueries({ queryKey: ["/api/local-core/version-policy/history"] }),
          queryClient.invalidateQueries({ queryKey: getListLocalInstallationsQueryKey() }),
          ...(selectedId === null ? [] : [queryClient.invalidateQueries({ queryKey: getGetLocalInstallationQueryKey(selectedId) })]),
        ]);
      },
      onError: () => setVersionPolicyMessage("Không lưu được phiên bản tối thiểu. Vui lòng thử lại."),
    });
  };

  const summary = [
    { label: "Tổng cài đặt", value: installations.length, icon: Cpu, color: "text-primary" },
    { label: "Đang kết nối", value: installations.filter((item) => item.status === "online").length, icon: CheckCircle2, color: "text-emerald-600 dark:text-emerald-400" },
    { label: "Cần chú ý", value: installations.filter((item) => item.status === "delayed" || item.status === "offline").length, icon: AlertTriangle, color: "text-amber-600 dark:text-amber-400" },
    { label: "Lỗi đồng bộ", value: installations.reduce((total, item) => total + item.errorCount, 0), icon: Activity, color: "text-rose-600 dark:text-rose-400" },
    { label: "Cần nâng cấp", value: installations.filter((item) => item.upgradeRequired).length, icon: AlertTriangle, color: "text-amber-600 dark:text-amber-400" },
  ];

  return (
    <div className="space-y-6" data-testid="page-local-installations">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-primary">
            <Cpu className="h-4 w-4" /> Vận hành tại bãi
          </div>
          <h1 className="text-2xl font-bold tracking-tight">Local installations & đồng bộ</h1>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
            Theo dõi heartbeat, phiên bản, lần đồng bộ gần nhất và lỗi nhận được từ Local Core.
          </p>
        </div>
        <button
          type="button"
          data-testid="button-refresh-local-installations"
          onClick={() => {
            void installationsQuery.refetch();
            void allInstallationsQuery.refetch();
            if (selectedId !== null) void detailQuery.refetch();
            void heartbeatRetentionQuery.refetch();
            void retentionHistoryQuery.refetch();
            void thresholdHistoryQuery.refetch();
          }}
          className="inline-flex items-center gap-2 rounded-lg border border-border bg-card px-3.5 py-2 text-sm font-semibold hover:bg-muted"
        >
          <RefreshCw className={`h-4 w-4 ${installationsQuery.isFetching ? "animate-spin" : ""}`} />
          Làm mới
        </button>
        <Link href="/super-admin/device-catalog" className="inline-flex items-center gap-2 rounded-lg border border-border bg-card px-3.5 py-2 text-sm font-semibold hover:bg-muted">
          Tương thích firmware thiết bị
        </Link>
      </header>

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5" aria-label="Tổng quan trạng thái Local Core">
        {summary.map(({ label, value, icon: Icon, color }) => (
          <div key={label} className="rounded-xl border border-border bg-card p-4" data-testid={`card-local-summary-${label.replaceAll(" ", "-").toLowerCase()}`}>
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm text-muted-foreground">{label}</p>
              <Icon className={`h-4 w-4 ${color}`} />
            </div>
            <p className={`mt-2 text-2xl font-bold ${color}`}>{value}</p>
          </div>
        ))}
      </section>

      <section className="rounded-xl border border-border bg-card p-4" aria-labelledby="heartbeat-retention-title" data-testid="local-core-heartbeat-retention">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <Database className="mt-0.5 h-5 w-5 text-primary" />
            <div>
              <h2 id="heartbeat-retention-title" className="font-semibold">Lưu trữ lịch sử heartbeat</h2>
              <p className="mt-1 text-sm text-muted-foreground">Tự dọn dữ liệu heartbeat cũ; các sự kiện gần đây vẫn được giữ để điều tra sự cố.</p>
            </div>
          </div>
          <button type="button" onClick={() => void heartbeatRetentionQuery.refetch()} disabled={heartbeatRetentionQuery.isFetching}
            data-testid="button-refresh-heartbeat-retention"
            className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm font-semibold hover:bg-muted disabled:opacity-50">
            <RefreshCw className={`h-4 w-4 ${heartbeatRetentionQuery.isFetching ? "animate-spin" : ""}`} />
            Làm mới trạng thái
          </button>
        </div>
        {heartbeatRetentionQuery.isLoading ? (
          <p className="mt-4 text-sm text-muted-foreground" role="status">Đang tải trạng thái lưu heartbeat…</p>
        ) : heartbeatRetentionQuery.isError ? (
          <p className="mt-4 text-sm text-destructive" role="alert" data-testid="error-heartbeat-retention">
            Không tải được trạng thái dọn heartbeat. <button type="button" onClick={() => void heartbeatRetentionQuery.refetch()} className="font-semibold underline">Thử lại</button>
          </p>
        ) : (
          <>
            <dl className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4 text-sm">
              <div><dt className="text-muted-foreground">Thời hạn lưu</dt><dd className="mt-1 font-semibold" data-testid="text-heartbeat-retention-days">{heartbeatRetentionQuery.data?.retentionDays} ngày</dd></div>
              <div><dt className="text-muted-foreground">Lượt dọn hoàn tất gần nhất</dt><dd className="mt-1 font-medium" data-testid="text-heartbeat-retention-completed">{formatDate(heartbeatRetentionQuery.data?.lastCompletedAt)}</dd></div>
              <div><dt className="text-muted-foreground">Bắt đầu lượt gần nhất</dt><dd className="mt-1 font-medium" data-testid="text-heartbeat-retention-started">{formatDate(heartbeatRetentionQuery.data?.lastStartedAt)}</dd></div>
              <div><dt className="text-muted-foreground">Đã xóa ở lượt hoàn tất gần nhất</dt><dd className="mt-1 font-semibold" data-testid="text-heartbeat-retention-deleted">{heartbeatRetentionQuery.data?.lastDeletedRows ?? 0}</dd></div>
            </dl>
            <p className={`mt-3 text-sm ${heartbeatRetentionQuery.data?.status === "error" ? "text-destructive" : "text-muted-foreground"}`}
              role={heartbeatRetentionQuery.data?.status === "error" ? "alert" : "status"} data-testid="text-heartbeat-retention-status">
              Trạng thái: {heartbeatRetentionQuery.data?.status === "not_run" ? "Chưa chạy" :
                heartbeatRetentionQuery.data?.status === "running" ? "Đang dọn" :
                  heartbeatRetentionQuery.data?.status === "error" ? "Lỗi lượt dọn gần nhất" : "Đã hoàn tất"}
            </p>
            <form onSubmit={(event) => void saveFailureThreshold(event)} className="mt-4 flex flex-wrap items-end gap-3 rounded-lg border border-border p-3" data-testid="form-heartbeat-failure-threshold">
              <label htmlFor="heartbeat-failure-threshold" className="grid gap-1.5 text-sm font-medium">
                Cảnh báo sau số lượt lỗi liên tiếp
                <input
                  id="heartbeat-failure-threshold"
                  data-testid="input-heartbeat-failure-threshold"
                  type="number" min="1" max="10" step="1" required
                  value={failureThresholdDraft}
                  onChange={(event) => setFailureThresholdDraft(event.target.value)}
                  onInvalid={() => {
                    setFailureThresholdError("Nhập số nguyên từ 1 đến 10.");
                    setFailureThresholdMessage("");
                  }}
                  className="h-10 w-28 rounded-md border border-input bg-background px-3"
                />
              </label>
              <button type="submit" disabled={updateFailureThresholdMutation.isPending}
                className="h-10 rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50"
                data-testid="button-save-heartbeat-failure-threshold">
                {updateFailureThresholdMutation.isPending ? "Đang lưu…" : "Lưu ngưỡng"}
              </button>
              <p className="w-full text-xs text-muted-foreground">Giới hạn 1–10 lượt. Mặc định an toàn: 3 lượt.</p>
              {failureThresholdMessage && <p role="status" data-testid="text-heartbeat-failure-threshold-success" className="w-full text-sm text-emerald-700">{failureThresholdMessage}</p>}
              {failureThresholdError && <p role="alert" data-testid="error-heartbeat-failure-threshold" className="w-full text-sm text-destructive">{failureThresholdError}</p>}
            </form>
            {(heartbeatRetentionQuery.data?.consecutiveFailures ?? 0) >= (heartbeatRetentionQuery.data?.failureAlertThreshold ?? Number.POSITIVE_INFINITY) && (
              <div className="mt-3 flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-700 dark:text-rose-300"
                role="alert" data-testid="alert-heartbeat-retention-consecutive-failures">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <p>
                  Có {heartbeatRetentionQuery.data?.consecutiveFailures} lượt dọn heartbeat liên tiếp không thành công
                  (ngưỡng cảnh báo: {heartbeatRetentionQuery.data?.failureAlertThreshold} lượt).
                  Lỗi gần nhất: {formatDate(heartbeatRetentionQuery.data?.lastFailureAt)}.
                </p>
              </div>
            )}
            {heartbeatRetentionQuery.data?.schedulerStale && (
              <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-200"
                role="alert" data-testid="alert-heartbeat-retention-stale">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <p>
                  {heartbeatRetentionQuery.data.schedulerStaleReason === "never_completed"
                    ? "Chưa ghi nhận lượt dọn heartbeat hoàn tất nào."
                    : `Không có lượt dọn heartbeat hoàn tất trong ${heartbeatRetentionQuery.data.schedulerStaleAfterMinutes} phút.`}
                  {" "}Lịch scheduler có thể đã dừng; đây là cảnh báo không có lượt hoàn tất mới, khác với lỗi được ghi nhận ở trạng thái bên trên.
                </p>
              </div>
            )}
            {(heartbeatRetentionQuery.data?.recentRecoveryRuns ?? 0) >= (heartbeatRetentionQuery.data?.recoveryAlertThreshold ?? Number.POSITIVE_INFINITY) && (
              <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-200"
                role="alert" data-testid="alert-heartbeat-retention-recurring-recovery">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <p>
                  {heartbeatRetentionQuery.data?.recentRecoveryRuns} trong {heartbeatRetentionQuery.data?.recoveryWindowSize} lượt dọn hoàn tất gần đây đã khôi phục lượt bị gián đoạn
                  (ngưỡng cảnh báo: {heartbeatRetentionQuery.data?.recoveryAlertThreshold} lượt).
                  Lần khôi phục gần nhất: {formatDate(heartbeatRetentionQuery.data?.lastRecoveryAt)}.
                  {" "}Đây là dấu hiệu khôi phục thành công, không phải lỗi đang diễn ra; lỗi lượt dọn hiện tại được hiển thị riêng nếu có.
                </p>
              </div>
            )}
          </>
        )}
      </section>

      <section id="heartbeat-retention-history" className="scroll-mt-6 rounded-xl border border-border bg-card p-4" aria-labelledby="heartbeat-retention-history-title" data-testid="local-core-heartbeat-retention-history">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="heartbeat-retention-history-title" className="font-semibold">Lịch sử các lượt dọn heartbeat</h2>
            <p className="mt-1 text-sm text-muted-foreground">Lưu tối đa 5.000 lượt trong 90 ngày; lỗi hiển thị đã được làm an toàn.</p>
          </div>
          <button type="button" onClick={() => void retentionHistoryQuery.refetch()} disabled={retentionHistoryQuery.isFetching}
            className="rounded-lg border border-border px-3 py-2 text-sm font-semibold hover:bg-muted disabled:opacity-50">
            {retentionHistoryQuery.isFetching ? "Đang tải…" : "Làm mới lịch sử"}
          </button>
          {selectedRetentionRunId !== null && (
            <a href="/super-admin/local-installations#heartbeat-retention-history"
              className="rounded-lg border border-border px-3 py-2 text-sm font-semibold hover:bg-muted"
              data-testid="link-back-to-retention-history">
              Xem toàn bộ lịch sử
            </a>
          )}
        </div>
        {retentionHistoryQuery.isLoading ? (
          <p className="mt-4 text-sm text-muted-foreground" role="status">Đang tải lịch sử dọn…</p>
        ) : retentionHistoryQuery.isError ? (
          <p className="mt-4 text-sm text-destructive" role="alert">Không tải được lịch sử. <button type="button" onClick={() => void retentionHistoryQuery.refetch()} className="font-semibold underline">Thử lại</button></p>
        ) : selectedRetentionRunId !== null && retentionHistoryQuery.data?.items.length === 0 ? (
          <p className="mt-4 rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-800 dark:text-amber-200" role="status" data-testid="notice-retention-run-unavailable">
            Lượt dọn #{selectedRetentionRunId} không còn trong lịch sử lưu trữ (có thể đã hết hạn hoặc được dọn). Cảnh báo vẫn giữ phần tổng hợp, nhưng bản ghi chi tiết không còn khả dụng.
          </p>
        ) : retentionHistoryQuery.data?.items.length === 0 ? (
          <p className="mt-4 rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">Chưa có lượt dọn nào được ghi nhận.</p>
        ) : (
          <>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[700px] text-left text-sm">
                <thead className="border-b border-border text-xs text-muted-foreground">
                  <tr><th className="px-3 py-2 font-semibold">Bắt đầu</th><th className="px-3 py-2 font-semibold">Kết quả</th><th className="px-3 py-2 font-semibold">Đã xóa</th><th className="px-3 py-2 font-semibold">Hoàn tất</th><th className="px-3 py-2 font-semibold">Thông tin</th></tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {retentionHistoryQuery.data?.items.map((run) => (
                    <tr key={run.id}
                      className={run.id === selectedRetentionRunId ? "bg-primary/5 outline outline-1 outline-primary/30" : undefined}
                      aria-current={run.id === selectedRetentionRunId ? "true" : undefined}
                      data-testid={`row-heartbeat-retention-run-${run.id}`}>
                      <td className="whitespace-nowrap px-3 py-2">{formatDate(run.startedAt)}</td>
                      <td className={`px-3 py-2 font-medium ${run.status === "error" ? "text-destructive" : run.status === "completed" ? "text-emerald-700 dark:text-emerald-300" : "text-muted-foreground"}`}>
                        {run.status === "completed" ? "Hoàn tất" : run.status === "error" ? "Lỗi" : "Đang chạy"}
                      </td>
                      <td className="px-3 py-2">{run.deletedRows.toLocaleString("vi-VN")}</td>
                      <td className="whitespace-nowrap px-3 py-2">{formatDate(run.completedAt)}</td>
                      <td className="px-3 py-2 text-muted-foreground">
                        {run.status === "error" ? "Lượt dọn không thành công" :
                          run.recoveredAbandonedRuns > 0
                            ? `Đã khôi phục ${run.recoveredAbandonedRuns.toLocaleString("vi-VN")} lượt dọn bị gián đoạn trước đó`
                            : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!selectedRetentionRunId && <div className="mt-3 flex items-center justify-between gap-3 text-xs text-muted-foreground">
              <span>{retentionHistoryQuery.data?.total ?? 0} lượt · trang {retentionHistoryQuery.data?.page}</span>
              <div className="flex gap-2">
                <button type="button" onClick={() => setRetentionHistoryPage((page) => Math.max(1, page - 1))}
                  disabled={retentionHistoryPage <= 1 || retentionHistoryQuery.isFetching}
                  className="rounded border border-border px-2.5 py-1.5 font-semibold disabled:opacity-50">Trước</button>
                <button type="button" onClick={() => setRetentionHistoryPage((page) => page + 1)}
                  disabled={retentionHistoryPage * 10 >= (retentionHistoryQuery.data?.total ?? 0) || retentionHistoryQuery.isFetching}
                  className="rounded border border-border px-2.5 py-1.5 font-semibold disabled:opacity-50">Sau</button>
              </div>
            </div>}
          </>
        )}
      </section>

      <section className="rounded-xl border border-border bg-card p-4" aria-labelledby="heartbeat-threshold-history-title" data-testid="local-core-heartbeat-threshold-history">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="heartbeat-threshold-history-title" className="font-semibold">Lịch sử thay đổi ngưỡng cảnh báo</h2>
            <p className="mt-1 text-sm text-muted-foreground">Ghi nhận người thay đổi, giá trị trước và sau mỗi lần chỉnh sửa.</p>
          </div>
          <button type="button" onClick={() => void thresholdHistoryQuery.refetch()} disabled={thresholdHistoryQuery.isFetching}
            className="rounded-lg border border-border px-3 py-2 text-sm font-semibold hover:bg-muted disabled:opacity-50">
            {thresholdHistoryQuery.isFetching ? "Đang tải…" : "Làm mới lịch sử"}
          </button>
        </div>
        {thresholdHistoryQuery.isLoading ? (
          <p className="mt-4 text-sm text-muted-foreground" role="status">Đang tải lịch sử thay đổi…</p>
        ) : thresholdHistoryQuery.isError ? (
          <p className="mt-4 text-sm text-destructive" role="alert">Không tải được lịch sử thay đổi. <button type="button" onClick={() => void thresholdHistoryQuery.refetch()} className="font-semibold underline">Thử lại</button></p>
        ) : thresholdHistoryQuery.data?.items.length === 0 ? (
          <p className="mt-4 rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">Chưa có thay đổi ngưỡng cảnh báo nào được ghi nhận.</p>
        ) : (
          <>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[650px] text-left text-sm">
                <thead className="border-b border-border text-xs text-muted-foreground">
                  <tr><th className="px-3 py-2 font-semibold">Thời điểm</th><th className="px-3 py-2 font-semibold">Người thay đổi</th><th className="px-3 py-2 font-semibold">Ngưỡng trước</th><th className="px-3 py-2 font-semibold">Ngưỡng mới</th></tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {thresholdHistoryQuery.data?.items.map((change) => (
                    <tr key={change.id} data-testid={`row-heartbeat-threshold-change-${change.id}`}>
                      <td className="whitespace-nowrap px-3 py-2">{formatDate(change.changedAt)}</td>
                      <td className="px-3 py-2">{change.changedByName}</td>
                      <td className="px-3 py-2">{change.previousThreshold} lượt liên tiếp</td>
                      <td className="px-3 py-2 font-semibold">{change.newThreshold} lượt liên tiếp</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-3 flex items-center justify-between gap-3 text-xs text-muted-foreground">
              <span>{thresholdHistoryQuery.data?.total ?? 0} thay đổi · trang {thresholdHistoryQuery.data?.page}</span>
              <div className="flex gap-2">
                <button type="button" onClick={() => setThresholdHistoryPage((page) => Math.max(1, page - 1))}
                  disabled={thresholdHistoryPage <= 1 || thresholdHistoryQuery.isFetching}
                  className="rounded border border-border px-2.5 py-1.5 font-semibold disabled:opacity-50">Trước</button>
                <button type="button" onClick={() => setThresholdHistoryPage((page) => page + 1)}
                  disabled={thresholdHistoryPage * 10 >= (thresholdHistoryQuery.data?.total ?? 0) || thresholdHistoryQuery.isFetching}
                  className="rounded border border-border px-2.5 py-1.5 font-semibold disabled:opacity-50">Sau</button>
              </div>
            </div>
          </>
        )}
      </section>

      <section className="rounded-xl border border-border bg-card p-4" aria-labelledby="local-core-version-policy-title" data-testid="local-core-version-policy">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 id="local-core-version-policy-title" className="font-semibold">Phiên bản Local Core tối thiểu được hỗ trợ</h2>
            <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
              Installation có phiên bản thấp hơn sẽ được đánh dấu cần nâng cấp. Cấu hình này chỉ tạo cảnh báo, không điều khiển thiết bị.
            </p>
          </div>
          <form onSubmit={saveVersionPolicy} className="flex flex-wrap items-end gap-2">
            <label className="grid gap-1.5 text-xs font-semibold text-muted-foreground" htmlFor="input-minimum-local-core-version">
              Phiên bản tối thiểu
              <input
                id="input-minimum-local-core-version"
                data-testid="input-minimum-local-core-version"
                value={minimumVersionDraft}
                onChange={(event) => { setMinimumVersionDraft(event.target.value); setVersionPolicyMessage(""); }}
                placeholder="Ví dụ: 1.2.3"
                maxLength={100}
                required
                className="min-w-48 rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground"
              />
            </label>
            <button
              type="submit"
              data-testid="button-save-local-core-version-policy"
              disabled={updateVersionPolicy.isPending || versionPolicyQuery.isLoading || (validProposedMinimumVersion && (versionPreviewQuery.isFetching || versionPreviewQuery.isError))}
              className="inline-flex items-center gap-2 rounded-lg bg-primary px-3.5 py-2 text-sm font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-60"
            >
              {updateVersionPolicy.isPending && <RefreshCw className="h-4 w-4 animate-spin" />}
              {updateVersionPolicy.isPending ? "Đang lưu…" : "Lưu"}
            </button>
          </form>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm" aria-live="polite">
          {versionPolicyQuery.isLoading ? (
            <span className="text-muted-foreground">Đang tải cấu hình phiên bản…</span>
          ) : versionPolicyQuery.isError ? (
            <span className="text-destructive" role="alert" data-testid="error-local-core-version-policy">Không tải được cấu hình phiên bản.</span>
          ) : (
            <span className="text-muted-foreground" data-testid="text-current-minimum-local-core-version">
              Đang áp dụng: <strong className="font-mono text-foreground">{versionPolicyQuery.data?.minimumSupportedVersion ?? "Chưa cấu hình"}</strong>
            </span>
          )}
          {versionPolicyMessage && <span className={versionPolicyMessage.startsWith("Đã lưu") ? "text-emerald-700 dark:text-emerald-300" : "text-destructive"} data-testid="text-local-core-version-policy-message">{versionPolicyMessage}</span>}
        </div>
        <div className="mt-4 rounded-lg border border-border bg-muted/30 p-3" aria-live="polite" data-testid="local-core-version-preview">
          {!proposedMinimumVersion ? (
            <p className="text-sm text-muted-foreground">Nhập phiên bản dự kiến để xem các cài đặt sẽ bị đánh dấu trước khi lưu.</p>
          ) : !validProposedMinimumVersion ? (
            <p className="text-sm text-amber-700 dark:text-amber-300">Nhập phiên bản hợp lệ, ví dụ 1.2.3, để xem trước danh sách bị ảnh hưởng.</p>
          ) : versionPreviewQuery.isLoading || versionPreviewQuery.isFetching ? (
            <p className="text-sm text-muted-foreground" role="status">Đang tính các cài đặt bị ảnh hưởng…</p>
          ) : versionPreviewQuery.isError ? (
            <p className="text-sm text-destructive" role="alert" data-testid="error-local-core-version-preview">
              Không tải được bản xem trước.{" "}
              <button type="button" onClick={() => void versionPreviewQuery.refetch()} className="font-semibold underline">Thử lại</button>
              {" "}trước khi lưu chính sách.
            </p>
          ) : (
            <>
              <p className="text-sm font-semibold" data-testid="text-local-core-version-preview-count">
                {versionPreviewQuery.data?.flaggedCount ?? 0} Local Installation sẽ bị đánh dấu cần nâng cấp với mức tối thiểu {proposedMinimumVersion}.
              </p>
              {(versionPreviewQuery.data?.installations.length ?? 0) === 0 ? (
                <p className="mt-1 text-xs text-muted-foreground">Không có phiên bản đã báo cáo nào thấp hơn mức dự kiến.</p>
              ) : (
                <ul className="mt-2 max-h-44 space-y-1 overflow-y-auto text-xs text-muted-foreground" data-testid="list-local-core-version-preview-installations">
                  {versionPreviewQuery.data?.installations.map((installation) => (
                    <li key={installation.id} data-testid={`row-local-core-version-preview-${installation.id}`}>
                      <span className="font-semibold text-foreground">{installation.name}</span>
                      {" · "}{installation.partnerName} / {installation.lotName}
                      {" · "}<span className="font-mono">{installation.softwareVersion}</span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-2 text-xs text-muted-foreground">Đây chỉ là bản xem trước. Mức đang áp dụng sẽ giữ nguyên cho đến khi bạn lưu.</p>
            </>
          )}
        </div>
        <div className="mt-5 border-t border-border pt-4" data-testid="local-core-version-policy-history">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-semibold">Lịch sử thay đổi phiên bản tối thiểu</h3>
              <p className="mt-1 text-xs text-muted-foreground">Lưu phiên bản cũ/mới, người thay đổi và thời điểm. Không tạo mục mới nếu lưu lại cùng một giá trị.</p>
            </div>
            <button type="button" onClick={() => void versionHistoryQuery.refetch()} disabled={versionHistoryQuery.isFetching} className="rounded-lg border border-border px-3 py-2 text-xs font-semibold hover:bg-muted disabled:opacity-50">
              {versionHistoryQuery.isFetching ? "Đang tải…" : "Làm mới lịch sử"}
            </button>
          </div>
          {versionHistoryQuery.isLoading ? (
            <p className="mt-3 text-sm text-muted-foreground" role="status">Đang tải lịch sử…</p>
          ) : versionHistoryQuery.isError ? (
            <p className="mt-3 text-sm text-destructive" role="alert">Không tải được lịch sử thay đổi. <button type="button" onClick={() => void versionHistoryQuery.refetch()} className="font-semibold underline">Thử lại</button></p>
          ) : versionHistoryQuery.data?.items.length === 0 ? (
            <p className="mt-3 rounded-lg bg-muted/30 p-3 text-sm text-muted-foreground">Chưa có thay đổi phiên bản được ghi nhận.</p>
          ) : (
            <>
              <div className="mt-3 overflow-x-auto rounded-lg border border-border">
                <table className="w-full min-w-[560px] text-left text-sm">
                  <thead className="bg-muted/40 text-xs text-muted-foreground"><tr><th className="px-3 py-2 font-medium">Phiên bản trước</th><th className="px-3 py-2 font-medium">Phiên bản mới</th><th className="px-3 py-2 font-medium">Người thay đổi</th><th className="px-3 py-2 font-medium">Thời điểm</th></tr></thead>
                  <tbody>{versionHistoryQuery.data?.items.map((change) => <tr key={change.id} className="border-t border-border" data-testid={`row-local-core-version-policy-history-${change.id}`}>
                    <td className="px-3 py-2 font-mono text-xs">{change.previousMinimumVersion ?? "Chưa cấu hình"}</td>
                    <td className="px-3 py-2 font-mono text-xs font-semibold">{change.newMinimumVersion}</td>
                    <td className="px-3 py-2">{change.changedByName}{change.changedByUserId ? <span className="ml-1 text-xs text-muted-foreground">#{change.changedByUserId}</span> : null}</td>
                    <td className="px-3 py-2 text-xs text-muted-foreground">{formatDate(change.changedAt)}</td>
                  </tr>)}</tbody>
                </table>
              </div>
              <div className="mt-3 flex items-center justify-between gap-3 text-xs text-muted-foreground">
                <span>{versionHistoryQuery.data?.total ?? 0} thay đổi · Trang {versionHistoryPage}/{Math.max(1, versionHistoryQuery.data?.pageCount ?? 0)}</span>
                <div className="flex gap-2">
                  <button type="button" disabled={versionHistoryPage <= 1 || versionHistoryQuery.isFetching} onClick={() => setVersionHistoryPage((page) => Math.max(1, page - 1))} className="rounded-md border border-border px-3 py-1.5 disabled:opacity-40">Trước</button>
                  <button type="button" disabled={versionHistoryPage >= (versionHistoryQuery.data?.pageCount ?? 0) || versionHistoryQuery.isFetching} onClick={() => setVersionHistoryPage((page) => page + 1)} className="rounded-md border border-border px-3 py-1.5 disabled:opacity-40">Sau</button>
                </div>
              </div>
            </>
          )}
        </div>
      </section>

      <section className="rounded-xl border border-border bg-card p-4">
        <div className="mb-4 flex flex-wrap items-end gap-3">
          <label className="grid gap-1.5 text-xs font-semibold text-muted-foreground">
            Đối tác
            <select data-testid="select-local-installation-partner" value={partnerFilter} onChange={(event) => { setPartnerFilter(event.target.value); setLotFilter("all"); }} className="min-w-48 rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground">
              <option value="all">Tất cả đối tác</option>
              {partners.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <label className="grid gap-1.5 text-xs font-semibold text-muted-foreground">
            Bãi xe
            <select data-testid="select-local-installation-lot" value={lotFilter} onChange={(event) => setLotFilter(event.target.value)} className="min-w-48 rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground">
              <option value="all">Tất cả bãi xe</option>
              {lots.map((item) => <option key={item.lotId} value={item.lotId}>{item.lotName}</option>)}
            </select>
          </label>
          <label className="grid gap-1.5 text-xs font-semibold text-muted-foreground">
            Trạng thái
            <select data-testid="select-local-installation-status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className="min-w-48 rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground">
              <option value="all">Tất cả trạng thái</option>
              {(Object.keys(STATUS_LABEL) as InstallationStatus[]).map((status) => <option key={status} value={status}>{STATUS_LABEL[status]}</option>)}
            </select>
          </label>
          <label className="grid gap-1.5 text-xs font-semibold text-muted-foreground">
            Phiên bản đang chạy
            <select data-testid="select-local-installation-version" value={versionFilter} onChange={(event) => setVersionFilter(event.target.value)} className="min-w-48 rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground">
              <option value="all">Tất cả phiên bản</option>
              <option value="not_reported">Chưa báo cáo</option>
              {reportedVersions.map((version) => <option key={version} value={version}>{version}</option>)}
            </select>
          </label>
          <p className="ml-auto text-xs text-muted-foreground" data-testid="text-local-installation-count">
            {installations.length} cài đặt
          </p>
        </div>

        {installationsQuery.isLoading ? (
          <div className="flex min-h-36 items-center justify-center gap-2 text-sm text-muted-foreground" role="status">
            <RefreshCw className="h-4 w-4 animate-spin" /> Đang tải dữ liệu Local Core…
          </div>
        ) : installationsQuery.isError ? (
          <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm" role="alert" data-testid="error-local-installations">
            Không tải được danh sách Local installations.
            <button type="button" onClick={() => void installationsQuery.refetch()} className="ml-2 font-semibold underline">Thử lại</button>
          </div>
        ) : installations.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border px-4 py-12 text-center" data-testid="empty-local-installations">
            <Cpu className="mx-auto h-8 w-8 text-muted-foreground" />
            <p className="mt-3 font-semibold">{allInstallations.length === 0 && !allInstallationsQuery.isLoading && !allInstallationsQuery.isError ? "Chưa có Local installation" : "Không có cài đặt khớp bộ lọc"}</p>
            <p className="mt-1 text-sm text-muted-foreground">Danh sách chỉ hiển thị cài đặt đã được liên kết với bãi xe trong hệ thống.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-border text-xs uppercase tracking-wide text-muted-foreground">
                  <th className="px-3 py-3 font-semibold">Local installation</th>
                  <th className="px-3 py-3 font-semibold">Đối tác / bãi xe</th>
                  <th className="px-3 py-3 font-semibold">Trạng thái</th>
                  <th className="px-3 py-3 font-semibold">Heartbeat gần nhất</th>
                  <th className="px-3 py-3 text-right font-semibold">Lỗi đồng bộ</th>
                </tr>
              </thead>
              <tbody>
                {installations.map((item) => (
                  <tr key={item.id} className={`border-b border-border/70 last:border-0 ${selectedId === item.id ? "bg-primary/5" : "hover:bg-muted/40"}`} data-testid={`row-local-installation-${item.id}`}>
                    <td className="px-3 py-3">
                      <button type="button" data-testid={`button-open-local-installation-${item.id}`} onClick={() => setSelectedId(item.id)} className="text-left font-semibold text-foreground hover:text-primary">
                        {item.name}
                        <span className="mt-1 block text-xs font-normal text-muted-foreground">Phiên bản {item.softwareVersion ?? "Chưa báo cáo"}</span>
                        {item.upgradeRequired && <span className="mt-1 block"><VersionWarning installationId={item.id} /></span>}
                      </button>
                    </td>
                    <td className="px-3 py-3">
                      <span className="font-medium">{item.lotName}</span>
                      <span className="mt-1 block text-xs text-muted-foreground">{item.partnerName} · {item.city}</span>
                    </td>
                    <td className="px-3 py-3">
                      <div className="grid justify-items-start gap-1.5">
                        <StatusBadge status={item.status} />
                        {(item.heartbeatAlertStatus === "open" || item.heartbeatAlertStatus === "acknowledged") && (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-rose-600 dark:text-rose-400" data-testid={`alert-heartbeat-${item.id}`}>
                            <AlertTriangle className="h-3.5 w-3.5" /> Cảnh báo heartbeat
                          </span>
                        )}
                        {(item.versionAlertStatus === "open" || item.versionAlertStatus === "acknowledged") && (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-rose-600 dark:text-rose-400" data-testid={`alert-version-${item.id}`}>
                            <AlertTriangle className="h-3.5 w-3.5" /> Cảnh báo phiên bản không hỗ trợ
                          </span>
                        )}
                        {item.heartbeatAlertStatus === "resolved" && (
                          <span className="text-xs font-medium text-emerald-700 dark:text-emerald-300" data-testid={`alert-heartbeat-resolved-${item.id}`}>
                            Đã khôi phục
                          </span>
                        )}
                        {item.versionAlertStatus === "resolved" && (
                          <span className="text-xs font-medium text-emerald-700 dark:text-emerald-300" data-testid={`alert-version-resolved-${item.id}`}>
                            Phiên bản đã được hỗ trợ
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-muted-foreground">{formatDate(item.lastHeartbeatAt)}</td>
                    <td className={`px-3 py-3 text-right font-semibold ${item.errorCount > 0 ? "text-rose-600 dark:text-rose-400" : "text-muted-foreground"}`}>{item.errorCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {selectedId !== null && (
        <section className="rounded-xl border border-border bg-card p-5" aria-live="polite" data-testid={`detail-local-installation-${selectedId}`}>
          {detailQuery.isLoading ? (
            <div className="flex min-h-24 items-center gap-2 text-sm text-muted-foreground" role="status">
              <RefreshCw className="h-4 w-4 animate-spin" /> Đang tải chi tiết…
            </div>
          ) : detailQuery.isError || !detail ? (
            <div className="text-sm text-destructive" role="alert" data-testid="error-local-installation-detail">
              Không tải được chi tiết Local installation.
              <button type="button" onClick={() => void detailQuery.refetch()} className="ml-2 font-semibold underline">Thử lại</button>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-primary">Chi tiết Local installation</p>
                  <h2 className="mt-1 text-xl font-bold">{detail.name}</h2>
                  <p className="mt-1 text-sm text-muted-foreground">{detail.partnerName} · {detail.lotName} · {detail.city}</p>
                </div>
                <StatusBadge status={detail.status} />
              </div>
              <div className="mt-4 rounded-xl border border-border bg-muted/20 p-4" data-testid="panel-local-sync-credential">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="font-semibold">Credential đồng bộ riêng</h3>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {syncCredentialStatus?.active
                        ? `Đang hoạt động · cấp ${formatDate(syncCredentialStatus.createdAt)} · dùng gần nhất ${formatDate(syncCredentialStatus.lastUsedAt)}`
                        : "Chưa có credential hoạt động cho installation này."}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => void issueSyncCredential()} disabled={syncCredentialBusy}
                      className="rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50"
                      data-testid="button-issue-local-sync-credential">
                      {syncCredentialBusy ? "Đang xử lý…" : syncCredentialStatus?.active ? "Xoay token" : "Cấp token"}
                    </button>
                    {syncCredentialStatus?.active && (
                      <button type="button" onClick={() => void revokeSyncCredential()} disabled={syncCredentialBusy}
                        className="rounded-lg border border-destructive/40 px-3 py-2 text-sm font-semibold text-destructive disabled:opacity-50"
                        data-testid="button-revoke-local-sync-credential">Thu hồi</button>
                    )}
                  </div>
                </div>
                {syncCredentialError && <p className="mt-3 text-sm text-destructive" role="alert">{syncCredentialError}</p>}
                {syncCredentialMessage && <p className="mt-3 text-sm text-muted-foreground" role="status">{syncCredentialMessage}</p>}
                {issuedSyncToken && (
                  <div className="mt-3 space-y-2">
                    <label className="grid gap-1 text-xs font-semibold text-muted-foreground">
                      Token dùng một lần cho Local Installation #{selectedId} — chỉ dán vào lời nhắc bảo mật của scripts\set-sync-credential.ps1 trên PC trạm đúng bãi
                      <textarea readOnly value={issuedSyncToken} rows={2} className="w-full break-all rounded-lg border border-input bg-background p-2 font-mono text-xs text-foreground" />
                    </label>
                    <button type="button" onClick={() => void navigator.clipboard?.writeText(issuedSyncToken)}
                      className="rounded-lg border border-border px-3 py-2 text-xs font-semibold hover:bg-muted">Sao chép token</button>
                  </div>
                )}
              </div>
              <div className="grid gap-3 py-4 sm:grid-cols-2 xl:grid-cols-6">
                <div className="rounded-lg bg-muted/50 p-3">
                  <p className="text-xs text-muted-foreground">Heartbeat gần nhất</p>
                  <p className="mt-1 text-sm font-semibold" data-testid="text-local-heartbeat">{formatDate(detail.lastHeartbeatAt)}</p>
                </div>
                <div className={`rounded-lg p-3 ${detail.upgradeRequired ? "border border-amber-500/30 bg-amber-500/5" : "bg-muted/50"}`}>
                  <p className="text-xs text-muted-foreground">Phiên bản phần mềm</p>
                  <p className="mt-1 text-sm font-semibold" data-testid="text-local-software-version">{detail.softwareVersion ?? "Chưa được Local Core báo cáo"}</p>
                  {detail.upgradeRequired && (
                    <div className="mt-2">
                      <VersionWarning />
                      <p className="mt-1 text-xs text-muted-foreground">Phiên bản thấp hơn mức tối thiểu {versionPolicyQuery.data?.minimumSupportedVersion ?? "được hỗ trợ"}.</p>
                    </div>
                  )}
                </div>
                <div className="rounded-lg bg-muted/50 p-3">
                  <p className="text-xs text-muted-foreground">Đồng bộ gần nhất</p>
                  <p className="mt-1 text-sm font-semibold" data-testid="text-local-last-sync">{formatDate(detail.lastSyncAt)}</p>
                </div>
                <div className="rounded-lg bg-muted/50 p-3">
                  <p className="text-xs text-muted-foreground">Sự kiện đang có lỗi</p>
                  <p className="mt-1 text-sm font-semibold" data-testid="text-local-error-count">{detail.errorCount}</p>
                </div>
                <div className={`rounded-lg p-3 ${detail.heartbeatAlertStatus === "open" || detail.heartbeatAlertStatus === "acknowledged" ? "border border-rose-500/30 bg-rose-500/5" : "bg-muted/50"}`}>
                  <p className="text-xs text-muted-foreground">Cảnh báo heartbeat</p>
                  <p className={`mt-1 text-sm font-semibold ${detail.heartbeatAlertStatus === "open" || detail.heartbeatAlertStatus === "acknowledged" ? "text-rose-600 dark:text-rose-400" : detail.heartbeatAlertStatus === "resolved" ? "text-emerald-700 dark:text-emerald-300" : ""}`} data-testid="text-local-heartbeat-alert">
                    {detail.heartbeatAlertStatus === "open" ? "Đang mở" : detail.heartbeatAlertStatus === "acknowledged" ? "Đã xác nhận · đang xử lý" : detail.heartbeatAlertStatus === "resolved" ? "Đã khôi phục" : "Chưa phát sinh"}
                  </p>
                  {detail.heartbeatAlertStatus === "open" || detail.heartbeatAlertStatus === "acknowledged" ? (
                    <p className="mt-1 text-xs text-muted-foreground">Tự đóng khi heartbeat thật được nhận lại.</p>
                  ) : null}
                </div>
                <div className={`rounded-lg p-3 ${detail.versionAlertStatus === "open" || detail.versionAlertStatus === "acknowledged" ? "border border-rose-500/30 bg-rose-500/5" : "bg-muted/50"}`}>
                  <p className="text-xs text-muted-foreground">Cảnh báo phiên bản</p>
                  <p className={`mt-1 text-sm font-semibold ${detail.versionAlertStatus === "open" || detail.versionAlertStatus === "acknowledged" ? "text-rose-600 dark:text-rose-400" : detail.versionAlertStatus === "resolved" ? "text-emerald-700 dark:text-emerald-300" : ""}`} data-testid="text-local-version-alert">
                    {detail.versionAlertStatus === "open" ? "Đang mở" : detail.versionAlertStatus === "acknowledged" ? "Đã xác nhận · đang xử lý" : detail.versionAlertStatus === "resolved" ? "Đã khôi phục" : "Chưa phát sinh"}
                  </p>
                  {detail.versionAlertStatus === "open" || detail.versionAlertStatus === "acknowledged" ? (
                    <p className="mt-1 text-xs text-muted-foreground">Tự đóng khi Local Core báo phiên bản được hỗ trợ.</p>
                  ) : null}
                </div>
              </div>

              <div className="flex items-center justify-between gap-3">
                <h3 className="font-semibold">Sự kiện đồng bộ gần đây</h3>
                <span className="text-xs text-muted-foreground">Tối đa 40 sự kiện gần nhất</span>
              </div>
              {detail.recentEvents.length === 0 ? (
                <p className="mt-3 rounded-lg border border-dashed border-border p-5 text-center text-sm text-muted-foreground" data-testid="empty-local-sync-events">
                  Chưa nhận được sự kiện đồng bộ nào từ cài đặt này.
                </p>
              ) : (
                <div className="mt-3 divide-y divide-border rounded-lg border border-border">
                  {detail.recentEvents.map((event) => {
                    const hasError = event.status === "conflict" || event.status === "failed";
                    return (
                      <div key={event.eventId} className="flex flex-wrap items-start justify-between gap-3 p-3" data-testid={`row-local-sync-event-${event.eventId}`}>
                        <div className="min-w-0">
                          <p className="break-all font-mono text-xs">{event.eventId}</p>
                          <p className="mt-1 text-xs text-muted-foreground">{event.eventType === "vehicle_entry" ? "Xe vào" : event.eventType === "vehicle_exit" ? "Xe ra" : event.eventType} · Phiên {event.localSessionId}</p>
                          {event.reason && <p className="mt-1 text-sm text-rose-600 dark:text-rose-400">{event.reason}</p>}
                        </div>
                        <div className="ml-auto flex items-center gap-3 text-xs">
                          <span className={hasError ? "font-semibold text-rose-600 dark:text-rose-400" : "font-semibold text-emerald-700 dark:text-emerald-300"}>
                            {hasError ? "Xung đột / lỗi" : event.status === "accepted" ? "Đã xác nhận" : event.status === "duplicate" ? "Đã nhận trước đó" : event.status}
                          </span>
                          <span className="text-muted-foreground">{formatDate(event.receivedAt)}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="mt-6 flex items-center justify-between gap-3">
                <div>
                  <h3 className="font-semibold">Lịch sử phiên bản Local Core</h3>
                  <p className="mt-1 text-xs text-muted-foreground">Ghi nhận khi heartbeat hoặc đồng bộ báo phiên bản mới.</p>
                </div>
                <span className="text-xs text-muted-foreground">{detail.versionHistory.length} lần thay đổi</span>
              </div>
              {detail.versionHistory.length === 0 ? (
                <p className="mt-3 rounded-lg border border-dashed border-border p-5 text-center text-sm text-muted-foreground" data-testid="empty-local-version-history">
                  Chưa có phiên bản Local Core được ghi nhận.
                </p>
              ) : (
                <div className="mt-3 overflow-x-auto rounded-lg border border-border">
                  <table className="w-full min-w-[540px] border-collapse text-left text-sm" data-testid="table-local-version-history">
                    <thead>
                      <tr className="border-b border-border bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
                        <th className="px-3 py-3 font-semibold">Phiên bản trước</th>
                        <th className="px-3 py-3 font-semibold">Phiên bản mới</th>
                        <th className="px-3 py-3 font-semibold">Thời điểm báo cáo</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.versionHistory.map((change) => (
                        <tr key={change.id} className="border-b border-border/70 last:border-0" data-testid={`row-local-version-change-${change.id}`}>
                          <td className="px-3 py-3 font-mono text-xs text-muted-foreground">{change.oldVersion ?? "Chưa ghi nhận"}</td>
                          <td className="px-3 py-3 font-mono text-xs font-semibold text-foreground">{change.newVersion}</td>
                          <td className="px-3 py-3 text-muted-foreground">{formatDate(change.reportedAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}
