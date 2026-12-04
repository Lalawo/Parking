import { useMemo, useState } from "react";
import { Building2, MapPin, RefreshCw, Search, Wifi, WifiOff } from "lucide-react";
import { Link } from "wouter";
import {
  getListLocalInstallationsQueryKey,
  useListLocalInstallations,
  type LocalInstallation,
} from "@workspace/api-client-react";
import { PortalDataError } from "@/components/portal-data-error";

const STATUS_LABEL: Record<LocalInstallation["status"], string> = {
  online: "Đang kết nối",
  delayed: "Heartbeat chậm",
  offline: "Mất kết nối",
  never_seen: "Chưa từng kết nối",
};

const dateTime = (value?: string | null) => value
  ? new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium", timeStyle: "short", hour12: false }).format(new Date(value))
  : "Chưa ghi nhận";

export default function TechnicalPartnersLive() {
  const [search, setSearch] = useState("");
  const query = useListLocalInstallations(undefined, {
    query: {
      queryKey: getListLocalInstallationsQueryKey(undefined),
      refetchInterval: 300_000,
      refetchOnWindowFocus: true,
    },
  });
  const installations = query.data ?? [];
  const filtered = useMemo(() => {
    const normalized = search.trim().toLocaleLowerCase("vi");
    if (!normalized) return installations;
    return installations.filter((installation) =>
      `${installation.partnerName} ${installation.name} ${installation.lotName} ${installation.city}`
        .toLocaleLowerCase("vi")
        .includes(normalized),
    );
  }, [installations, search]);
  const partnerGroups = useMemo(() => {
    const groups = new Map<string, LocalInstallation[]>();
    for (const installation of filtered) {
      const name = installation.partnerName || "Chưa liên kết đối tác";
      groups.set(name, [...(groups.get(name) ?? []), installation]);
    }
    return [...groups.entries()].sort(([left], [right]) => left.localeCompare(right, "vi"));
  }, [filtered]);
  const onlineCount = installations.filter((installation) => installation.status === "online").length;
  const attentionCount = installations.filter((installation) =>
    installation.status === "delayed" || installation.status === "offline",
  ).length;

  return (
    <main className="space-y-5" data-testid="technical-partners-live">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-primary">Technical Administration · Partner scope</p>
          <h1 className="mt-1 text-2xl font-bold">Đối tác và bãi được phân công</h1>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
            Danh sách chỉ tổng hợp đối tác và bãi gắn với Local Installation được giao cho tài khoản kỹ thuật. Phạm vi do máy chủ xác định; màn hình này không tạo hay sửa hồ sơ đối tác.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void query.refetch()}
          disabled={query.isFetching}
          data-testid="button-refresh-technical-partners"
          className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm font-medium disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${query.isFetching ? "animate-spin" : ""}`} />
          Làm mới
        </button>
      </header>

      {query.isError && (
        <PortalDataError
          error={query.error}
          message="Không tải được các đối tác và bãi thuộc phạm vi kỹ thuật."
          forbiddenMessage="Tài khoản chưa được phân công xem Local Installation nào. Hãy kiểm tra phạm vi với Super Admin."
          onRetry={() => void query.refetch()}
        />
      )}

      <section className="grid gap-3 sm:grid-cols-3" aria-label="Tóm tắt phạm vi đối tác">
        {[
          { label: "Đối tác trong phạm vi", value: new Set(installations.map((item) => item.partnerName || "Chưa liên kết đối tác")).size },
          { label: "Bãi được phân công", value: installations.length },
          { label: "Bãi cần chú ý", value: attentionCount },
        ].map(({ label, value }) => (
          <article key={label} className="rounded-xl border border-border bg-card p-4">
            <p className="text-sm text-muted-foreground">{label}</p>
            <p className="mt-2 text-2xl font-bold tabular-nums">{query.isLoading ? "…" : value}</p>
          </article>
        ))}
      </section>

      <section className="overflow-hidden rounded-2xl border border-border bg-card">
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <label className="relative min-w-56 flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              aria-label="Tìm đối tác và bãi được phân công"
              data-testid="input-search-technical-partners"
              placeholder="Tìm đối tác, Local Core, bãi hoặc tỉnh/thành"
              className="min-h-10 w-full rounded-lg border border-input bg-background pl-9 pr-3 text-sm"
            />
          </label>
          <span className="text-xs text-muted-foreground">
            {query.isLoading ? "Đang tải…" : `${filtered.length} / ${installations.length} bãi được phân công`}
          </span>
        </div>

        {query.isLoading ? (
          <p role="status" className="p-8 text-center text-sm text-muted-foreground">Đang tải phạm vi được phân công…</p>
        ) : installations.length === 0 ? (
          <div role="status" className="p-10 text-center">
            <Building2 className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden="true" />
            <h2 className="mt-3 font-semibold">Chưa có Local Installation được phân công</h2>
            <p className="mt-1 text-sm text-muted-foreground">Đối tác và bãi sẽ xuất hiện sau khi Super Admin cấp phạm vi cài đặt cho tài khoản này.</p>
          </div>
        ) : filtered.length === 0 ? (
          <p role="status" className="p-8 text-center text-sm text-muted-foreground">Không có đối tác hoặc bãi khớp với nội dung tìm kiếm.</p>
        ) : (
          <div className="divide-y divide-border">
            {partnerGroups.map(([partnerName, rows]) => (
              <section key={partnerName} className="p-4 sm:p-5" data-testid={`technical-partner-${rows[0].partnerId ?? "unlinked"}`}>
                <header className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="flex items-center gap-2 font-semibold">
                    <Building2 className="h-4 w-4 text-primary" aria-hidden="true" />
                    {partnerName}
                  </h2>
                  <span className="text-xs text-muted-foreground">{rows.length} Local Installation được giao</span>
                </header>
                <div className="mt-3 grid gap-3 lg:grid-cols-2">
                  {rows.map((installation) => (
                    <article key={installation.id} className="rounded-xl border border-border bg-background p-4" data-testid={`technical-partner-installation-${installation.id}`}>
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <p className="font-semibold">{installation.name}</p>
                          <p className="mt-1 flex items-center gap-1 text-sm text-muted-foreground">
                            <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                            {installation.lotName} · {installation.city}
                          </p>
                        </div>
                        <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${installation.status === "online" ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700" : installation.status === "delayed" || installation.status === "offline" ? "border-amber-500/30 bg-amber-500/10 text-amber-800" : "border-border bg-muted text-muted-foreground"}`}>
                          {installation.status === "online" ? <Wifi className="h-3 w-3" aria-hidden="true" /> : <WifiOff className="h-3 w-3" aria-hidden="true" />}
                          {STATUS_LABEL[installation.status]}
                        </span>
                      </div>
                      <dl className="mt-4 grid gap-3 text-xs sm:grid-cols-3">
                        <div><dt className="text-muted-foreground">Heartbeat</dt><dd className="mt-1 font-medium">{dateTime(installation.lastHeartbeatAt)}</dd></div>
                        <div><dt className="text-muted-foreground">Đồng bộ</dt><dd className="mt-1 font-medium">{dateTime(installation.lastSyncAt)}</dd></div>
                        <div><dt className="text-muted-foreground">Phiên bản</dt><dd className="mt-1 font-medium">{installation.softwareVersion || "Chưa báo phiên bản"}</dd></div>
                      </dl>
                      <Link href="/tech/installations" className="mt-4 inline-flex min-h-9 items-center text-sm font-semibold text-primary underline underline-offset-4">
                        Mở giám sát Local Core
                      </Link>
                    </article>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </section>
      {!query.isError && installations.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {onlineCount} bãi đang kết nối · {attentionCount} bãi cần theo dõi. Không hiển thị hồ sơ đối tác nằm ngoài các Local Installation được giao.
        </p>
      )}
    </main>
  );
}
