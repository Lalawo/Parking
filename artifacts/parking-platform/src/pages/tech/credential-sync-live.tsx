import { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { KeyRound, RefreshCw, ShieldCheck } from "lucide-react";
import { getListLocalInstallationsQueryKey, useListLocalInstallations } from "@workspace/api-client-react";
import { useAuthStore } from "@/store/auth-store";
import { PortalDataError } from "@/components/portal-data-error";

const API = import.meta.env.VITE_API_BASE_URL ?? "";
type CredentialStatus = { active: boolean; createdAt: string | null; lastUsedAt: string | null };
const dateTime = (value: string | null) => value
  ? new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium", timeStyle: "short", hour12: false }).format(new Date(value))
  : "Chưa ghi nhận";

export default function TechnicalCredentialSync() {
  const token = useAuthStore((state) => state.token);
  const installationsQuery = useListLocalInstallations(undefined, {
    query: { queryKey: getListLocalInstallationsQueryKey(undefined), refetchOnWindowFocus: true },
  });
  const installations = installationsQuery.data ?? [];
  const idsKey = useMemo(() => installations.map(({ id }) => id).sort((a, b) => a - b).join(","), [installations]);
  const [statuses, setStatuses] = useState<Record<number, CredentialStatus>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    if (!token || !idsKey) {
      setStatuses({});
      setLoading(false);
      setError("");
      return () => { active = false; };
    }
    setLoading(true);
    setError("");
    void Promise.all(idsKey.split(",").map(async (rawId) => {
      const id = Number(rawId);
      const response = await fetch(`${API}/api/local-core/installations/${id}/sync-credential`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? `Không tải được trạng thái credential của installation #${id}.`);
      return [id, body as CredentialStatus] as const;
    })).then((entries) => {
      if (active) setStatuses(Object.fromEntries(entries));
    }).catch((cause) => {
      if (active) setError(cause instanceof Error ? cause.message : "Không tải được trạng thái credential.");
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [token, idsKey, reload]);

  const refresh = () => {
    void installationsQuery.refetch();
    setReload((value) => value + 1);
  };

  return <main className="space-y-5" data-testid="technical-credential-sync">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wider text-primary">Local Admin &amp; Setup · Local Core</p>
        <h1 className="mt-1 text-2xl font-bold">Trạng thái credential đồng bộ</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">Chỉ xem credential còn hoạt động và lần sử dụng gần nhất trong các installation được giao. Token bí mật không bao giờ hiển thị ở đây.</p>
      </div>
      <button type="button" onClick={refresh} disabled={loading || installationsQuery.isFetching} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm font-medium disabled:opacity-50" data-testid="button-refresh-credential-status">
        <RefreshCw className={`h-4 w-4 ${loading || installationsQuery.isFetching ? "animate-spin" : ""}`} />Tải lại
      </button>
    </header>

    <section role="note" className="flex gap-3 rounded-xl border border-sky-500/25 bg-sky-500/5 p-4 text-sm text-muted-foreground">
      <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-sky-700" />
      <p>Super Admin cấp hoặc thu hồi token. Local Admin kiểm tra trạng thái, sau đó lưu token trên đúng máy trạm bằng Windows DPAPI qua <code>scripts\set-sync-credential.ps1</code>. Không dán token vào chat, cấu hình thường hoặc nhật ký.</p>
    </section>

    {installationsQuery.isError && <PortalDataError error={installationsQuery.error} message="Không tải được các Local Installation được giao." onRetry={() => void installationsQuery.refetch()} />}
    {error && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}
    {installationsQuery.isLoading || loading ? <p role="status" className="rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">Đang tải trạng thái credential…</p>
      : installations.length === 0 ? <p role="status" className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">Tài khoản chưa được gán Local Installation nào.</p>
        : <section className="space-y-3" aria-label="Credential theo Local Installation">
          {installations.map((installation) => {
            const status = statuses[installation.id];
            return <article key={installation.id} className="rounded-xl border border-border bg-card p-4" data-testid={`credential-status-${installation.id}`}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-semibold">{installation.name}</p>
                  <p className="mt-1 text-sm text-muted-foreground">{installation.partnerName} · {installation.lotName} · {installation.city}</p>
                </div>
                <span className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold ${status?.active ? "bg-emerald-500/10 text-emerald-700" : "bg-amber-500/10 text-amber-800"}`}>
                  <KeyRound className="h-3.5 w-3.5" />{status ? status.active ? "Credential đang hoạt động" : "Chưa có credential hoạt động" : error ? "Không tải được" : "Đang tải"}
                </span>
              </div>
              <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
                <div><dt className="text-muted-foreground">Cấp lúc</dt><dd className="mt-1">{dateTime(status?.createdAt ?? null)}</dd></div>
                <div><dt className="text-muted-foreground">Cloud dùng lần cuối</dt><dd className="mt-1">{dateTime(status?.lastUsedAt ?? null)}</dd></div>
              </dl>
            </article>;
          })}
        </section>}
    <Link href="/tech/installations" className="inline-flex min-h-10 items-center rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground">Mở Local Installation và lịch sử</Link>
  </main>;
}
