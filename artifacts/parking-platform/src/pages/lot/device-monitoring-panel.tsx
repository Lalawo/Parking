import { useGetDeviceMonitoring, getGetDeviceMonitoringQueryKey } from "@workspace/api-client-react";
import { Activity, AlertTriangle, Camera, CircleHelp, LoaderCircle, RefreshCw, Wifi } from "lucide-react";
import { useAuthStore } from "@/store/auth-store";

const statusLabels: Record<string, string> = {
  online: "Đang hoạt động",
  offline: "Mất kết nối",
  error: "Lỗi thiết bị",
  maintenance: "Đang bảo trì",
};

const typeLabels: Record<string, string> = {
  lpr_camera: "Camera nhận diện biển số",
  barrier: "Barrier",
  ticket_machine: "Máy trạm / máy phát vé",
  qr_scanner: "Máy trạm / đầu đọc QR",
  sensor: "Cảm biến",
};

function formatDate(value?: string | null) {
  if (!value) return "Chưa có dữ liệu";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Thời gian không hợp lệ" : date.toLocaleString("vi-VN");
}

function errorMessage(error: unknown) {
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") {
    return error.message;
  }
  return "Không thể tải dữ liệu giám sát. Vui lòng thử lại.";
}

export default function DeviceMonitoringPanel() {
  const user = useAuthStore((state) => state.user);
  const lotId = user?.parkingLotId ?? 0;
  const enabled = user?.role === "lot_admin" && lotId > 0;
  const queryKey = getGetDeviceMonitoringQueryKey({ lotId });
  const monitoringQuery = useGetDeviceMonitoring(
    { lotId },
    {
      query: {
        enabled,
        queryKey,
        refetchInterval: 300_000,
        refetchOnMount: "always",
      },
    },
  );
  const monitoring = monitoringQuery.data;
  const devices = monitoring?.devices ?? [];
  const workstations = monitoring?.workstations ?? [];
  const onlineCount = devices.filter((device) => device.status === "online").length;
  const attentionCount = devices.length - onlineCount;
  const workstationEventCount = workstations.reduce((sum, workstation) => sum + workstation.eventCount24h, 0);

  if (!enabled) {
    return (
      <div className="rounded-2xl border border-border bg-card p-6 text-sm text-muted-foreground" data-testid="notice-device-monitoring-unavailable">
        Giám sát thiết bị chỉ khả dụng với tài khoản Site Admin được gán bãi xe.
      </div>
    );
  }

  if (monitoringQuery.isLoading) {
    return (
      <div className="flex min-h-40 items-center justify-center gap-2 rounded-2xl border border-border bg-card text-sm text-muted-foreground" data-testid="status-device-monitoring-loading">
        <LoaderCircle className="h-4 w-4 animate-spin" /> Đang tải dữ liệu thiết bị của bãi...
      </div>
    );
  }

  if (monitoringQuery.isError) {
    return (
      <div className="rounded-2xl border border-destructive/30 bg-destructive/5 p-5" role="alert" data-testid="status-device-monitoring-error">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 text-destructive" />
          <div className="min-w-0 flex-1">
            <h3 className="font-bold text-foreground">Không tải được dữ liệu giám sát</h3>
            <p className="mt-1 break-words text-sm text-muted-foreground">{errorMessage(monitoringQuery.error)}</p>
          </div>
          <button
            type="button"
            onClick={() => void monitoringQuery.refetch()}
            className="inline-flex shrink-0 items-center gap-2 rounded-lg border border-border px-3 py-2 text-xs font-semibold text-foreground hover:bg-secondary"
            data-testid="button-retry-device-monitoring"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Thử lại
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5" data-testid="panel-device-monitoring">
      <div className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <div>
          <h2 className="text-lg font-black text-foreground">Tình trạng thiết bị tại bãi</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Đọc từ hồ sơ thiết bị và nhật ký đã ghi nhận. Tự làm mới mỗi 30 giây.
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground" data-testid="text-monitoring-observed-at">
            Cập nhật lúc: {formatDate(monitoring?.observedAt)}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void monitoringQuery.refetch()}
          disabled={monitoringQuery.isFetching}
          className="inline-flex items-center justify-center gap-2 self-start rounded-xl border border-border px-3 py-2 text-xs font-semibold text-foreground hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-60 sm:self-auto"
          data-testid="button-refresh-device-monitoring"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${monitoringQuery.isFetching ? "animate-spin" : ""}`} />
          Làm mới
        </button>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: "Thiết bị đã đăng ký", value: devices.length, icon: Camera },
          { label: "Đang hoạt động", value: onlineCount, icon: Wifi },
          { label: "Cần chú ý", value: attentionCount, icon: AlertTriangle },
          { label: "Sự kiện máy trạm · 24 giờ", value: workstationEventCount, icon: Activity },
        ].map(({ label, value, icon: Icon }) => (
          <div key={label} className="rounded-2xl border border-border bg-card p-4" data-testid={`metric-device-${label}`}>
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Icon className="h-4 w-4" /> {label}
            </div>
            <div className="mt-2 text-2xl font-black text-foreground">{value.toLocaleString("vi-VN")}</div>
          </div>
        ))}
      </div>

      <section className="overflow-hidden rounded-2xl border border-border bg-card" aria-labelledby="device-inventory-title">
        <div className="border-b border-border px-4 py-4 sm:px-5">
          <h3 id="device-inventory-title" className="font-bold text-foreground">Danh sách thiết bị</h3>
          <p className="mt-1 text-xs text-muted-foreground">Trạng thái và lần hoạt động gần nhất theo dữ liệu đã lưu.</p>
        </div>
        {devices.length === 0 ? (
          <div className="flex items-center gap-2 p-5 text-sm text-muted-foreground" data-testid="empty-device-inventory">
            <CircleHelp className="h-4 w-4" /> Bãi xe chưa có thiết bị được đăng ký.
          </div>
        ) : (
          <div className="divide-y divide-border">
            {devices.map((device) => (
              <div key={device.id} className="grid gap-2 px-4 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:px-5" data-testid={`row-device-${device.id}`}>
                <div className="min-w-0">
                  <div className="truncate font-semibold text-foreground">{device.name}</div>
                  <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    <span>{typeLabels[device.type] ?? device.type}</span>
                    <span>Mã: {device.deviceId}</span>
                    {device.ipAddress && <span className="font-mono">{device.ipAddress}</span>}
                    {device.firmwareVersion && <span>Firmware {device.firmwareVersion}</span>}
                  </div>
                  <div className="mt-1 text-[11px] text-muted-foreground">Hoạt động gần nhất: {formatDate(device.lastOnline)}</div>
                </div>
                <span
                  className={`inline-flex w-fit items-center rounded-full border px-2.5 py-1 text-xs font-semibold ${
                    device.status === "online"
                      ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-600"
                      : "border-amber-500/25 bg-amber-500/10 text-amber-700"
                  }`}
                  data-testid={`status-device-${device.id}`}
                >
                  {statusLabels[device.status] ?? device.status}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="overflow-hidden rounded-2xl border border-border bg-card" aria-labelledby="workstation-activity-title">
        <div className="border-b border-border px-4 py-4 sm:px-5">
          <h3 id="workstation-activity-title" className="font-bold text-foreground">Hoạt động máy trạm</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            Thống kê sự kiện thiết bị thực tế trong 24 giờ, từ {formatDate(monitoring?.windowStart)}.
          </p>
        </div>
        {workstations.length === 0 ? (
          <div className="flex items-center gap-2 p-5 text-sm text-muted-foreground" data-testid="empty-workstation-activity">
            <CircleHelp className="h-4 w-4" /> Chưa có máy trạm hoặc đầu đọc QR được đăng ký tại bãi.
          </div>
        ) : (
          <div className="divide-y divide-border">
            {workstations.map((workstation) => (
              <div key={workstation.deviceId} className="flex flex-col gap-2 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5" data-testid={`row-workstation-${workstation.deviceId}`}>
                <div className="min-w-0">
                  <div className="font-semibold text-foreground">{workstation.deviceName}</div>
                  <div className="mt-1 text-xs text-muted-foreground">
                    {typeLabels[workstation.deviceType]} · Mã: {workstation.deviceCode}
                  </div>
                  <div className="mt-1 text-xs text-muted-foreground">
                    Sự kiện mới nhất: {workstation.lastEventType ?? "Chưa ghi nhận"}
                    {workstation.lastEventLevel ? ` · ${workstation.lastEventLevel}` : ""}
                    {workstation.lastEventAt ? ` · ${formatDate(workstation.lastEventAt)}` : ""}
                  </div>
                </div>
                <div className="shrink-0 text-left sm:text-right">
                  <div className="text-xl font-black text-foreground">{workstation.eventCount24h.toLocaleString("vi-VN")}</div>
                  <div className="text-[11px] text-muted-foreground">sự kiện trong 24 giờ</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
