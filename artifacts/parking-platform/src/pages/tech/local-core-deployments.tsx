import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Check, Clock3, LoaderCircle, PackageCheck, RefreshCw, ShieldCheck } from "lucide-react";
import { type LocalCoreDeployment, type LocalCoreRelease, type LocalInstallation } from "@workspace/api-client-react";
import { useAuthStore } from "@/store/auth-store";
import { PortalDataError } from "@/components/portal-data-error";

const API = import.meta.env.VITE_API_BASE_URL ?? "";
const deploymentStateLabels: Record<string, string> = {
  requested: "Chờ phê duyệt",
  running: "Đang triển khai",
  rolling_back: "Đang rollback",
  completed: "Hoàn tất đã xác minh",
  failed: "Thất bại",
  stopped: "Đã dừng",
};
const stepLabels: Record<string, string> = {
  pending: "Chờ đến đợt",
  queued: "Đang chờ agent",
  installing: "Agent đang cài đặt",
  health_check: "Đang kiểm tra sức khỏe",
  rollback_health_check: "Đang kiểm tra sau rollback",
  healthy: "Đã xác nhận thành công",
  rollback_queued: "Đã xếp hàng rollback",
  rolling_back: "Agent đang rollback",
  rolled_back: "Đã rollback và xác minh",
  failed: "Thất bại",
  cancelled: "Đã hủy do đợt dừng",
};

function formatDate(value?: string | null) {
  return value ? new Date(value).toLocaleString("vi-VN") : "—";
}

async function request<T>(token: string, path: string, options: RequestInit = {}, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`${API}/api/local-core${path}`, {
    ...options,
    ...(signal ? { signal } : {}),
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers,
    },
    cache: "no-store",
  });
  const body = await response.json().catch(() => ({})) as { error?: string };
  if (!response.ok) throw new Error(body.error ?? "Không thể hoàn tất thao tác triển khai.");
  return body as T;
}

export default function LocalCoreDeployments() {
  const token = useAuthStore((state) => state.token);
  const user = useAuthStore((state) => state.user);
  const isAdmin = user?.role === "super_admin";
  const canRequest = isAdmin || user?.role === "technical_admin";
  const [kind, setKind] = useState<"update" | "rollback">("update");
  const [targetVersion, setTargetVersion] = useState("");
  const [selectedInstallations, setSelectedInstallations] = useState<number[]>([]);
  const [batchSize, setBatchSize] = useState(1);
  const [reason, setReason] = useState("");
  const [releaseForm, setReleaseForm] = useState({ version: "", downloadUrl: "", sha256: "", signature: "" });
  const [busyAction, setBusyAction] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const installationsQuery = useQuery({
    queryKey: ["/api/local-core/installations"],
    enabled: Boolean(token),
    refetchInterval: 300_000,
    refetchOnWindowFocus: true,
    queryFn: ({ signal }) => request<LocalInstallation[]>(token!, "/installations", {}, signal),
  });
  const releasesQuery = useQuery({
    queryKey: ["/api/local-core/releases"],
    enabled: Boolean(token),
    refetchInterval: 300_000,
    queryFn: ({ signal }) => request<LocalCoreRelease[]>(token!, "/releases", {}, signal),
  });
  const deploymentsQuery = useQuery({
    queryKey: ["/api/local-core/deployments"],
    enabled: Boolean(token),
    refetchInterval: 300_000,
    refetchOnWindowFocus: true,
    queryFn: ({ signal }) => request<LocalCoreDeployment[]>(token!, "/deployments", {}, signal),
  });
  const realInstallations = (installationsQuery.data ?? []).filter((item) =>
    !item.name.startsWith("[DEV DEMO]") && item.status === "online" && Boolean(item.lastHeartbeatAt),
  );
  const releases = releasesQuery.data ?? [];
  const chosenRelease = releases.find((release) => release.version === targetVersion);
  const eligibleSelections = useMemo(() => new Set(realInstallations.map(({ id }) => id)), [realInstallations]);
  const deployments = deploymentsQuery.data ?? [];

  const refresh = async () => {
    setError("");
    await Promise.all([installationsQuery.refetch(), releasesQuery.refetch(), deploymentsQuery.refetch()]);
  };
  const submitRelease = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!token) return;
    setBusyAction("release");
    setError("");
    setMessage("");
    try {
      const registered = await request<LocalCoreRelease>(token, "/releases", {
        method: "POST",
        body: JSON.stringify(releaseForm),
      });
      setMessage(`Đã xác thực và đăng ký gói Local Core ${registered.version}.`);
      setReleaseForm({ version: "", downloadUrl: "", sha256: "", signature: "" });
      await releasesQuery.refetch();
    } catch (reasonValue) {
      setError(reasonValue instanceof Error ? reasonValue.message : "Không thể đăng ký gói.");
    } finally {
      setBusyAction("");
    }
  };
  const submitDeployment = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!token || !chosenRelease || !selectedInstallations.length) return;
    setBusyAction("deployment");
    setError("");
    setMessage("");
    try {
      const created = await request<LocalCoreDeployment>(token, "/deployments", {
        method: "POST",
        body: JSON.stringify({ kind, targetVersion, installationIds: selectedInstallations, batchSize, reason }),
      });
      setMessage(`Đã lưu đề nghị ${created.id}. Chưa gửi lệnh xuống trạm; cần một Super Admin khác phê duyệt.`);
      setSelectedInstallations([]);
      setReason("");
      await deploymentsQuery.refetch();
    } catch (reasonValue) {
      setError(reasonValue instanceof Error ? reasonValue.message : "Không thể tạo đề nghị triển khai.");
    } finally {
      setBusyAction("");
    }
  };
  const approve = async (deploymentId: number) => {
    if (!token) return;
    setBusyAction(`approve-${deploymentId}`);
    setError("");
    setMessage("");
    try {
      await request(token, `/deployments/${deploymentId}/approve`, { method: "POST" });
      setMessage(`Đợt ${deploymentId} đã được phê duyệt và đợt đầu đã xếp hàng. Chỉ agent tại trạm mới xác nhận hoàn tất.`);
      await deploymentsQuery.refetch();
    } catch (reasonValue) {
      setError(reasonValue instanceof Error ? reasonValue.message : "Không thể phê duyệt đợt.");
    } finally {
      setBusyAction("");
    }
  };

  return <section className="space-y-4 rounded-2xl border border-border bg-card p-4 sm:p-5" data-testid="local-core-deployments">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-primary"><PackageCheck className="h-4 w-4" /> Bản phát hành Local Core</p>
        <h2 className="mt-1 text-lg font-bold">Triển khai và rollback có phê duyệt</h2>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">Chỉ gói được ký bằng khóa tin cậy mới được gửi. Mỗi đợt cần phê duyệt độc lập; hoàn tất chỉ sau khi agent báo phiên bản, heartbeat và đồng bộ thực tế.</p>
      </div>
      <button type="button" onClick={() => void refresh()} disabled={installationsQuery.isFetching || releasesQuery.isFetching || deploymentsQuery.isFetching}
        className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-border px-3 text-xs font-semibold hover:bg-muted disabled:opacity-50" data-testid="button-refresh-local-core-deployments">
        <RefreshCw className={`h-3.5 w-3.5 ${deploymentsQuery.isFetching ? "animate-spin" : ""}`} /> Làm mới
      </button>
    </header>

    <div role="note" className="flex gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-xs text-muted-foreground">
      <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
      <p>Gói phải có chữ ký Ed25519 hợp lệ và SHA-256 khớp. Mỗi trạm cần cấu hình agent, khóa công khai tin cậy và lệnh cài đặt được quản trị viên cho phép. Nếu không có gói rollback đã ký của phiên bản hiện tại, hệ thống từ chối tạo đề nghị.</p>
    </div>

    {error && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}
    {message && <p role="status" className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3 text-sm text-emerald-800 dark:text-emerald-300" data-testid="local-core-deployment-message">{message}</p>}
    {(deploymentsQuery.isError || releasesQuery.isError || installationsQuery.isError) && <PortalDataError
      error={deploymentsQuery.error ?? releasesQuery.error ?? installationsQuery.error}
      message="Không tải được thông tin triển khai."
      forbiddenMessage="Không có quyền xem các lần triển khai hoặc gói phát hành trong phạm vi được giao."
      onRetry={() => { void deploymentsQuery.refetch(); void releasesQuery.refetch(); void installationsQuery.refetch(); }} />}

    {isAdmin && <form onSubmit={submitRelease} className="space-y-3 rounded-xl border border-border p-3" data-testid="form-register-local-core-release">
      <h3 className="text-sm font-semibold">Đăng ký gói đã ký</h3>
      <div className="grid gap-2 sm:grid-cols-2">
        <input required value={releaseForm.version} onChange={(event) => setReleaseForm({ ...releaseForm, version: event.target.value })} placeholder="Phiên bản, ví dụ 2.4.1" aria-label="Phiên bản gói" className="h-10 rounded-lg border border-input bg-background px-3 text-sm" />
        <input required type="url" value={releaseForm.downloadUrl} onChange={(event) => setReleaseForm({ ...releaseForm, downloadUrl: event.target.value })} placeholder="https://... URL tải gói HTTPS" aria-label="URL gói" className="h-10 rounded-lg border border-input bg-background px-3 text-sm" />
        <input required pattern="[a-fA-F0-9]{64}" value={releaseForm.sha256} onChange={(event) => setReleaseForm({ ...releaseForm, sha256: event.target.value })} placeholder="SHA-256 (64 ký tự hex)" aria-label="SHA-256 gói" className="h-10 rounded-lg border border-input bg-background px-3 font-mono text-xs" />
        <input required value={releaseForm.signature} onChange={(event) => setReleaseForm({ ...releaseForm, signature: event.target.value })} placeholder="Chữ ký Ed25519 dạng Base64" aria-label="Chữ ký gói" className="h-10 rounded-lg border border-input bg-background px-3 font-mono text-xs" />
      </div>
      <button type="submit" disabled={busyAction !== ""} className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-border px-3 text-sm font-semibold disabled:opacity-50">
        {busyAction === "release" ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />} Xác minh và đăng ký
      </button>
    </form>}

    {canRequest && <form onSubmit={submitDeployment} className="space-y-3 rounded-xl border border-border p-3" data-testid="form-create-local-core-deployment">
      <h3 className="text-sm font-semibold">Đề nghị một đợt cập nhật hoặc rollback</h3>
      <div className="grid gap-2 sm:grid-cols-[150px_minmax(180px,1fr)_120px]">
        <select value={kind} onChange={(event) => setKind(event.target.value as "update" | "rollback")} aria-label="Loại triển khai" className="h-10 rounded-lg border border-input bg-background px-3 text-sm">
          <option value="update">Cập nhật</option><option value="rollback">Rollback</option>
        </select>
        <select value={targetVersion} onChange={(event) => setTargetVersion(event.target.value)} required aria-label="Phiên bản đích" className="h-10 rounded-lg border border-input bg-background px-3 text-sm">
          <option value="">Chọn gói đã xác thực</option>{releases.map((release) => <option key={release.id} value={release.version}>{release.version}</option>)}
        </select>
        <label className="flex items-center gap-2 text-xs text-muted-foreground">Cỡ đợt
          <input type="number" min={1} max={20} value={batchSize} onChange={(event) => setBatchSize(Number(event.target.value))} className="h-10 w-16 rounded-lg border border-input bg-background px-2 text-sm text-foreground" />
        </label>
      </div>
      <fieldset className="space-y-2">
        <legend className="text-xs font-semibold text-muted-foreground">Chọn Local Installation đang kết nối</legend>
        {realInstallations.length ? <div className="grid gap-2 sm:grid-cols-2">
          {realInstallations.map((installation) => <label key={installation.id} className="flex cursor-pointer items-start gap-2 rounded-lg border border-border p-2.5 text-sm">
            <input type="checkbox" checked={selectedInstallations.includes(installation.id)} onChange={(event) => setSelectedInstallations((current) =>
              event.target.checked ? [...current, installation.id] : current.filter((id) => id !== installation.id),
            )} className="mt-1" />
            <span><span className="font-semibold">{installation.name}</span><span className="block text-xs text-muted-foreground">{installation.lotName} · v{installation.softwareVersion ?? "chưa rõ"} · heartbeat {formatDate(installation.lastHeartbeatAt)}</span></span>
          </label>)}
        </div> : <p className="rounded-lg bg-muted/40 p-3 text-xs text-muted-foreground">{installationsQuery.isLoading ? "Đang tìm cài đặt…" : "Chưa có cài đặt thật đang online trong phạm vi được giao."}</p>}
      </fieldset>
      <textarea required minLength={5} maxLength={1000} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Lý do, kế hoạch thời gian và tác động dự kiến" aria-label="Lý do triển khai" className="min-h-20 w-full rounded-lg border border-input bg-background p-3 text-sm" />
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={!chosenRelease || !selectedInstallations.length || busyAction !== "" || selectedInstallations.some((id) => !eligibleSelections.has(id))}
          className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50">
          {busyAction === "deployment" ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <PackageCheck className="h-4 w-4" />} Lưu đề nghị chờ duyệt
        </button>
        {!releases.length && <span className="text-xs text-muted-foreground">Chưa có gói ký hợp lệ. Chỉ Super Admin có thể đăng ký gói.</span>}
      </div>
    </form>}

    <div className="space-y-3" aria-label="Lịch sử triển khai Local Core">
      <h3 className="flex items-center gap-2 text-sm font-semibold"><Clock3 className="h-4 w-4" /> Lịch sử và phê duyệt</h3>
      {deploymentsQuery.isLoading ? <p className="text-sm text-muted-foreground">Đang tải lịch sử…</p>
        : deployments.length === 0 ? <p className="rounded-lg border border-dashed border-border p-4 text-center text-sm text-muted-foreground">Chưa có đề nghị triển khai.</p>
          : deployments.map((deployment) => <article key={deployment.id} className="space-y-3 rounded-xl border border-border p-3" data-testid={`local-core-deployment-${deployment.id}`}>
            <header className="flex flex-wrap items-start justify-between gap-2">
              <div><p className="text-xs text-muted-foreground">Đợt #{deployment.id} · {deployment.kind === "rollback" ? "Rollback" : "Cập nhật"} v{deployment.targetVersion} · tạo {formatDate(deployment.createdAt)}</p>
                <p className="mt-1 font-semibold">{deployment.reason}</p>
                <p className="mt-1 text-xs text-muted-foreground">Người đề nghị #{deployment.requestedByUserId} · Người duyệt {deployment.approvedByUserId ? `#${deployment.approvedByUserId}` : "chưa duyệt"}</p>
              </div>
              <span className="rounded-full border border-border bg-muted px-2.5 py-1 text-xs font-semibold">{deploymentStateLabels[deployment.status] ?? deployment.status}</span>
            </header>
            {deployment.status === "requested" && isAdmin && deployment.requestedByUserId !== user?.id && <button type="button" onClick={() => void approve(deployment.id)} disabled={busyAction !== ""}
              className="inline-flex min-h-9 items-center gap-2 rounded-lg bg-primary px-3 text-sm font-semibold text-primary-foreground disabled:opacity-50" data-testid={`button-approve-local-core-${deployment.id}`}>
              {busyAction === `approve-${deployment.id}` ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Phê duyệt độc lập
            </button>}
            <ul className="grid gap-2 sm:grid-cols-2">
              {deployment.installations.map((item) => <li key={item.id} className="rounded-lg bg-muted/40 p-2.5 text-xs" data-testid={`local-core-deployment-step-${item.id}`}>
                <p className="font-semibold">{item.installationName} · {item.lotName}</p>
                <p className="mt-1 text-muted-foreground">Đợt {item.wave} · {stepLabels[item.status] ?? item.status} · v{item.currentVersion ?? "?"} → v{item.status === "rolled_back" && deployment.kind === "update" ? item.previousVersion : deployment.targetVersion}</p>
                {item.claimedAt && <p className="mt-1 text-muted-foreground">Agent bắt đầu: {formatDate(item.claimedAt)}</p>}
                {item.lastError && <p className="mt-1 flex gap-1 text-destructive"><AlertTriangle className="h-3.5 w-3.5 shrink-0" />{item.lastError}</p>}
              </li>)}
            </ul>
            <details className="rounded-lg border border-border/70 p-2.5">
              <summary className="cursor-pointer text-xs font-semibold">Nhật ký kiểm toán ({deployment.events.length})</summary>
              <ol className="mt-2 space-y-2 text-xs text-muted-foreground">
                {deployment.events.map((event) => <li key={event.id} className="border-l-2 border-border pl-2">
                  <span className="font-semibold text-foreground">{event.eventType.replaceAll("_", " ")}</span> · {event.actorType} · {formatDate(event.occurredAt)}
                  {event.actorUserId && ` · người dùng #${event.actorUserId}`}
                  {event.installationId && ` · Local #${event.installationId}`}
                </li>)}
              </ol>
            </details>
            {deployment.status === "running" || deployment.status === "rolling_back" ? <p className="flex items-center gap-2 text-xs text-muted-foreground"><LoaderCircle className="h-3.5 w-3.5 animate-spin" />Chờ agent xác nhận kết quả. Trang sẽ tự cập nhật.</p> : null}
          </article>)}
    </div>
  </section>;
}
