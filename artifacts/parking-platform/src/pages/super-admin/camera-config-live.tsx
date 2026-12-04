import { useState } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import {
  getListLocalCameraAdapterCertificationsQueryKey,
  useListDevices,
  useListLocalCameraAdapterCertifications,
  useTestLocalCameraAdapter,
} from "@workspace/api-client-react";
import type {
  Device,
  LocalCameraAdapterCertification,
  LocalCameraAdapterTestResult,
} from "@workspace/api-client-react";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  CircleDot,
  LoaderCircle,
  RefreshCw,
  Settings2,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";

const STATUS: Record<string, string> = {
  online: "Đang hoạt động",
  offline: "Mất kết nối",
  error: "Lỗi",
  maintenance: "Đang bảo trì",
};

const CERTIFICATION_STATUS: Record<string, { label: string; className: string }> = {
  not_tested: { label: "Chưa chứng nhận", className: "border-border bg-muted text-muted-foreground" },
  metadata_failed: { label: "Metadata chưa xác minh", className: "border-destructive/30 bg-destructive/5 text-destructive" },
  awaiting_plate_event: { label: "Đã khớp metadata · chờ plate event", className: "border-amber-500/30 bg-amber-500/5 text-amber-700" },
  challenge_expired: { label: "Thử thách đã hết hạn", className: "border-amber-500/30 bg-amber-500/5 text-amber-700" },
  certified: { label: "Đã nhận plate event thật", className: "border-emerald-500/30 bg-emerald-500/5 text-emerald-700" },
};

function formatDate(value: string | null | undefined) {
  return value ? new Date(value).toLocaleString("vi-VN") : null;
}

export default function SuperAdminCameraConfig() {
  const queryClient = useQueryClient();
  const query = useListDevices({});
  const certifications = useListLocalCameraAdapterCertifications({
    query: {
      queryKey: getListLocalCameraAdapterCertificationsQueryKey(),
      refetchInterval: 300_000,
      refetchOnWindowFocus: true,
    },
    request: { cache: "no-store" },
  });
  const [challengeByDevice, setChallengeByDevice] = useState<Record<number, LocalCameraAdapterTestResult>>({});
  const [copyMessage, setCopyMessage] = useState("");
  const testAdapter = useTestLocalCameraAdapter({
    mutation: {
      onSuccess: async (result) => {
        setChallengeByDevice((previous) => ({ ...previous, [result.deviceId]: result }));
        await queryClient.invalidateQueries({ queryKey: getListLocalCameraAdapterCertificationsQueryKey() });
      },
    },
  });
  const cameras = (query.data ?? []).filter((device) => device.type === "lpr_camera");
  const certificationByDevice = new Map((certifications.data ?? []).map((item) => [item.deviceId, item]));
  const online = cameras.filter((device) => device.status === "online").length;
  const unavailable = cameras.filter((device) => device.status !== "online").length;
  const ready = (certifications.data ?? []).filter((item) => item.laneReady).length;
  const runAdapterTest = (deviceId: number) => {
    setCopyMessage("");
    setChallengeByDevice((previous) => {
      const next = { ...previous };
      delete next[deviceId];
      return next;
    });
    testAdapter.mutate({ deviceId });
  };
  const copyCallbackDetails = async (result: LocalCameraAdapterTestResult | undefined) => {
    if (!result?.challengeToken || !result.callbackPath) return;
    const details = [
      `POST ${result.callbackPath}`,
      `Authorization: Bearer ${result.challengeToken}`,
      "JSON body: { deviceId, eventId, plateNumber, occurredAt }",
    ].join("\n");
    try {
      await navigator.clipboard.writeText(details);
      setCopyMessage("Đã sao chép hướng dẫn callback và token. Hãy nhập chúng trong cấu hình sự kiện ANPR của camera.");
    } catch {
      setCopyMessage("Không thể dùng clipboard; hãy sao chép thủ công callback và token đang hiển thị.");
    }
  };

  return (
    <main className="space-y-5" data-testid="super-admin-camera-config">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-primary">Thiết bị & Local</p>
          <h1 className="mt-1 flex items-center gap-2 text-2xl font-bold text-foreground"><Camera className="h-6 w-6 text-primary" />Cấu hình camera ANPR</h1>
          <p className="mt-1 text-sm text-muted-foreground">Xác minh API/ONVIF của camera thật và nhận một plate event thật trước khi lane được xem là sẵn sàng. RTSP chỉ dùng truyền video.</p>
        </div>
        <Link href="/super-admin/devices" className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground">
          <Settings2 className="h-4 w-4" /> Mở cấu hình thiết bị
        </Link>
      </header>

      {query.isError ? (
        <section role="alert" className="flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4">
          <AlertTriangle className="mt-0.5 h-4 w-4 text-amber-600" />
          <div><h2 className="font-semibold text-foreground">Không tải được danh sách camera</h2><p className="mt-1 text-sm text-muted-foreground">Không hiển thị camera mẫu thay thế. Hãy thử tải lại hoặc mở kho thiết bị.</p></div>
        </section>
      ) : (
        <>
          <section className="grid gap-3 sm:grid-cols-4" aria-label="Tình trạng camera">
            <article className="rounded-xl border border-border bg-card p-4"><p className="text-sm text-muted-foreground">Camera đã đăng ký</p><p className="mt-2 text-2xl font-bold">{query.isLoading ? "…" : cameras.length}</p></article>
            <article className="rounded-xl border border-border bg-card p-4"><p className="text-sm text-muted-foreground">Đang hoạt động</p><p className="mt-2 text-2xl font-bold">{query.isLoading ? "…" : online}</p></article>
            <article className="rounded-xl border border-border bg-card p-4"><p className="text-sm text-muted-foreground">Cần kiểm tra</p><p className="mt-2 text-2xl font-bold">{query.isLoading ? "…" : unavailable}</p></article>
            <article className="rounded-xl border border-border bg-card p-4"><p className="text-sm text-muted-foreground">Lane ANPR sẵn sàng</p><p className="mt-2 text-2xl font-bold">{certifications.isLoading ? "…" : ready}</p></article>
          </section>

          {query.isLoading ? (
            <p role="status" className="rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">Đang tải danh sách camera…</p>
          ) : cameras.length === 0 ? (
            <section className="rounded-2xl border border-border bg-card p-10 text-center">
              <Camera className="mx-auto h-9 w-9 text-muted-foreground/60" />
              <h2 className="mt-3 font-semibold text-foreground">Chưa có camera ANPR trong kho thiết bị</h2>
              <p className="mt-1 text-sm text-muted-foreground">Đăng ký camera tại kho thiết bị trước; camera đã đăng ký sẽ xuất hiện ở đây.</p>
              <Link href="/super-admin/devices" className="mt-4 inline-flex min-h-10 items-center rounded-lg border border-border px-4 text-sm font-semibold hover:bg-secondary">Đến kho thiết bị</Link>
            </section>
          ) : (
            <section className="overflow-hidden rounded-2xl border border-border bg-card">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1060px] text-left text-sm">
                  <thead className="bg-secondary/40 text-xs text-muted-foreground"><tr><th className="p-3">Camera</th><th>Bãi xe / làn</th><th>Model / serial</th><th>Kết nối</th><th>Thiết bị</th><th>Chứng nhận ANPR / lane</th><th>Thao tác</th></tr></thead>
                  <tbody>{cameras.map((camera) => (
                    <CameraCertificationRow
                      key={camera.id}
                      camera={camera}
                      certification={certificationByDevice.get(camera.id)}
                      challenge={challengeByDevice[camera.id]}
                      testing={testAdapter.isPending && testAdapter.variables?.deviceId === camera.id}
                      mutationError={testAdapter.isError && testAdapter.variables?.deviceId === camera.id
                        ? testAdapter.error instanceof Error ? testAdapter.error.message : "Không thể chạy thử adapter."
                        : null}
                      onTest={() => runAdapterTest(camera.id)}
                      onCopy={(result) => void copyCallbackDetails(result)}
                    />
                  ))}</tbody>
                </table>
              </div>
            </section>
          )}
          {certifications.isError && (
            <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
              Không tải được trạng thái chứng nhận ANPR. Lane sẽ không được đánh dấu sẵn sàng nếu chưa đọc được chứng nhận.
            </p>
          )}
          {certifications.isLoading && !query.isLoading && cameras.length > 0 && (
            <p role="status" className="text-sm text-muted-foreground">Đang tải chứng nhận adapter và trạng thái lane…</p>
          )}
          {copyMessage && <p role="status" className="text-sm text-muted-foreground">{copyMessage}</p>}
          <section className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
            <h2 className="font-semibold text-foreground">Điều kiện chứng nhận</h2>
            <p className="mt-1">Hồ sơ phải có hãng, model, serial, địa chỉ IPv4 riêng và lane/hướng. Metadata đọc trực tiếp phải khớp hồ sơ; sau đó camera cần POST một plate event thật tới Local Core kèm Bearer token trong 4 giờ.</p>
            <p className="mt-1">Adapter HTTP đọc JSON không xác thực tại <code>/api/device/info</code> với manufacturer, model và serialNumber; ONVIF dùng GetDeviceInformation. Nếu camera yêu cầu xác thực, kết quả sẽ không được chứng nhận. Không nhập địa chỉ RTSP làm API endpoint: RTSP chỉ truyền video.</p>
          </section>
        </>
      )}
    </main>
  );
}

function CameraCertificationRow({
  camera,
  certification,
  challenge,
  testing,
  mutationError,
  onTest,
  onCopy,
}: {
  camera: Device;
  certification: LocalCameraAdapterCertification | undefined;
  challenge: LocalCameraAdapterTestResult | undefined;
  testing: boolean;
  mutationError: string | null;
  onTest: () => void;
  onCopy: (result: LocalCameraAdapterTestResult | undefined) => void;
}) {
  const certStatus = CERTIFICATION_STATUS[certification?.status ?? "not_tested"] ?? CERTIFICATION_STATUS.not_tested;
  const metadata = challenge?.metadata ?? certification?.metadata;
  const hasProfile = Boolean(camera.vendor?.trim() && camera.model?.trim() && camera.serialNumber?.trim() &&
    camera.ipAddress?.trim() && camera.laneCode?.trim() && ["entry", "exit"].includes(camera.laneDirection ?? ""));
  const laneReady = Boolean(certification?.laneReady);
  return (
    <tr className="border-t border-border" data-testid={`row-camera-anpr-${camera.id}`}>
      <td className="p-3"><span className="font-semibold text-foreground">{camera.name}</span><span className="block font-mono text-xs text-muted-foreground">{camera.deviceId}</span></td>
      <td>{camera.lotName}<span className="block text-xs text-muted-foreground">{camera.laneCode || "Chưa gán làn"} · {camera.laneDirection === "entry" ? "Vào" : camera.laneDirection === "exit" ? "Ra" : "Chưa gán hướng"}</span></td>
      <td>{[camera.vendor, camera.model].filter(Boolean).join(" · ") || "Chưa có model"}<span className="block font-mono text-xs text-muted-foreground">{camera.serialNumber || "Chưa có serial"}</span></td>
      <td>{camera.connectionType || "Chưa cấu hình"}<span className="block text-xs text-muted-foreground">{camera.protocol || "Chưa chọn giao thức"} · {camera.ipAddress || "Chưa có IP"}{camera.port ? `:${camera.port}` : ""}</span></td>
      <td><span className="inline-flex items-center gap-1.5"><CircleDot className={`h-3.5 w-3.5 ${camera.status === "online" ? "text-emerald-500" : "text-amber-500"}`} />{STATUS[camera.status] ?? camera.status}</span></td>
      <td className="max-w-[330px] py-3 pr-3">
        <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-1 text-xs font-semibold ${certStatus.className}`}>
          {laneReady ? <ShieldCheck className="h-3.5 w-3.5" /> : <ShieldAlert className="h-3.5 w-3.5" />}
          {laneReady ? "Lane sẵn sàng" : certStatus.label}
        </span>
        {certification?.metadataVerifiedAt && <span className="mt-1 block text-xs text-muted-foreground">Metadata: {formatDate(certification.metadataVerifiedAt)}</span>}
        {certification?.plateEventReceivedAt && <span className="block text-xs text-muted-foreground">Plate event: {formatDate(certification.plateEventReceivedAt)}</span>}
        {certificationsMetadataName(certification?.adapterName) && <span className="block text-xs text-muted-foreground">Adapter: {certificationsMetadataName(certification?.adapterName)}</span>}
        {metadata && (
          <span className="mt-1 block text-xs text-muted-foreground">
            Đọc từ thiết bị: {[metadata.manufacturer, metadata.model, metadata.serialNumber].filter((value) => typeof value === "string").join(" · ")}
          </span>
        )}
        {challenge?.message && <p className="mt-1 text-xs text-muted-foreground">{challenge.message}</p>}
        {mutationError && <p role="alert" className="mt-1 text-xs text-destructive">{mutationError}</p>}
        {challenge?.challengeToken && challenge.callbackPath && (
          <div className="mt-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-2 text-xs">
            <p className="font-semibold text-foreground">Cấu hình webhook ANPR trên camera trước khi hết hạn {formatDate(challenge.challengeExpiresAt)}.</p>
            <p className="mt-1 text-muted-foreground">Gửi POST tới Local Core tại bãi:</p>
            <code className="mt-1 block break-all rounded bg-background p-1">{challenge.callbackPath}</code>
            <p className="mt-1 text-muted-foreground">Header:</p>
            <code className="block break-all rounded bg-background p-1">Authorization: Bearer {challenge.challengeToken}</code>
            <p className="mt-1 text-muted-foreground">JSON gồm deviceId, eventId (UUID), plateNumber do camera nhận diện và occurredAt (ISO-8601).</p>
            <button type="button" onClick={() => onCopy(challenge)} className="mt-2 rounded-md border border-border px-2 py-1 font-semibold text-foreground hover:bg-secondary">Sao chép callback và token</button>
          </div>
        )}
      </td>
      <td className="p-3 align-top">
        <button
          type="button"
          onClick={onTest}
          disabled={testing || !hasProfile || (camera.protocol ?? "").toUpperCase() === "RTSP"}
          className="inline-flex min-h-9 items-center gap-2 whitespace-nowrap rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50"
          data-testid={`button-test-camera-adapter-${camera.id}`}
          title={!hasProfile ? "Cần model, serial, IP, lane và hướng lane" : (camera.protocol ?? "").toUpperCase() === "RTSP" ? "RTSP chỉ truyền video, không chứng nhận ANPR" : "Đọc metadata camera thật"}
        >
          {testing ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : challenge?.status === "awaiting_plate_event" ? <RefreshCw className="h-3.5 w-3.5" /> : certification?.laneReady ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Camera className="h-3.5 w-3.5" />}
          {testing ? "Đang thử…" : certification?.laneReady ? "Thử lại" : "Kiểm tra adapter"}
        </button>
        <Link href="/super-admin/devices" className="mt-2 block text-xs font-semibold text-primary hover:underline">Sửa hồ sơ thiết bị</Link>
      </td>
    </tr>
  );
}

function certificationsMetadataName(adapterName: string | null | undefined) {
  if (adapterName === "onvif-device-information") return "ONVIF GetDeviceInformation";
  if (adapterName === "http-device-metadata-v1") return "HTTP camera metadata API";
  return null;
}
