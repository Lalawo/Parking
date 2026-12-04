import { useState } from "react";
import { AlertTriangle, Eye, LoaderCircle, ShieldCheck, X } from "lucide-react";

type CleanupPreview = {
  target: { id: number; type: "partner" | "parkingLot"; name: string; status: string };
  transferTarget?: { id: number; name: string; partnerId: number; partnerName: string } | null;
  transferAssessment?: {
    source: { capacity: number; entry: number; exit: number; total: number; parkingMode: string };
    destination: { capacity: number; entry: number; exit: number; total: number; parkingMode: string };
    equipment: {
      source: { lpr_camera: number; barrier: number; sensor: number };
      destinationBefore: { lpr_camera: number; barrier: number; sensor: number };
      afterTransfer: { lpr_camera: number; barrier: number; sensor: number };
    };
    warnings: string[];
  } | null;
  action: "delete" | "deactivate" | "blocked";
  actionLabel: string;
  beforeCounts: Record<string, number>;
  afterCounts: Record<string, number>;
  linkedRecords: { category: string; count: number; handling: string }[];
  blockers: string[];
  previewToken: string;
  completed?: boolean;
};

const COUNT_LABELS: Record<string, string> = {
  record: "Hồ sơ đối tượng",
  parkingLots: "Bãi xe",
  sessions: "Phiên gửi xe",
  activeSessions: "Phiên đang hoạt động",
  lprLogs: "Log nhận diện biển số",
  parkingSlots: "Ô đỗ xe",
  zones: "Khu vực",
  pricingRules: "Bảng giá",
  syncReceipts: "Biên nhận đồng bộ",
  devices: "Thiết bị",
  cameras: "Camera",
  gates: "Cổng",
  gateways: "Gateway IoT",
  logs: "Log và cảnh báo",
  accounts: "Tài khoản",
  organizationUserLinks: "Phạm vi tài khoản đối tác",
  staff: "Nhân viên",
  contracts: "Hợp đồng",
  documents: "Tài liệu",
  contacts: "Liên hệ",
  siteRelationships: "Quan hệ đối tác–bãi",
  statusHistory: "Lịch sử trạng thái",
  tickets: "Vé",
  transactions: "Giao dịch",
  subscriptions: "Thuê bao",
  vehicles: "Hồ sơ xe",
  blacklistEntries: "Biển số trong danh sách hạn chế",
  transferAccounts: "Tài khoản được chuyển",
  transferStaff: "Nhân viên được chuyển",
  transferDevices: "Thiết bị được chuyển",
};

function apiErrorMessage(body: any, fallback: string) {
  return typeof body?.error === "string" ? body.error : fallback;
}

export function CleanupPreviewDialog({
  resource,
  id,
  name,
  onComplete,
}: {
  resource: "partners" | "parking-lots";
  id: number;
  name: string;
  onComplete: (result: CleanupPreview) => void;
}) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState<CleanupPreview | null>(null);
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");
  const [availableLots, setAvailableLots] = useState<{ id: number; name: string; partnerName?: string }[]>([]);
  const [replacementLotId, setReplacementLotId] = useState("");

  const fetchPreview = async (targetLotId?: number) => {
    setOpen(true);
    setLoading(true);
    setPreview(null);
    setConfirmation("");
    setError("");
    try {
      const token = localStorage.getItem("parkos_token") ?? "";
      if (resource === "parking-lots" && targetLotId === undefined) {
        const lotsResponse = await fetch("/api/parking-lots?status=active", { headers: { Authorization: `Bearer ${token}` } });
        if (lotsResponse.ok) {
          const lots = await lotsResponse.json();
          setAvailableLots(Array.isArray(lots) ? lots.filter((lot: any) => lot.id !== id) : []);
        }
      }
      const query = targetLotId === undefined ? "" : `?targetLotId=${targetLotId}`;
      const response = await fetch(`/api/${resource}/${id}/cleanup-preview${query}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(apiErrorMessage(body, "Không thể tải bản xem trước."));
      setPreview(body);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Không thể tải bản xem trước.");
    } finally {
      setLoading(false);
    }
  };

  const confirmCleanup = async () => {
    if (!preview || confirmation !== preview.target.name || preview.action === "blocked") return;
    setSaving(true);
    setError("");
    try {
      const response = await fetch(`/api/${resource}/${id}/cleanup`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${localStorage.getItem("parkos_token") ?? ""}`,
        },
        body: JSON.stringify({ confirmation, previewToken: preview.previewToken, ...(preview.transferTarget ? { targetLotId: preview.transferTarget.id } : {}) }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (body.preview) {
          setPreview(body.preview);
          setConfirmation("");
        }
        throw new Error(apiErrorMessage(body, "Không thể hoàn tất thao tác dọn."));
      }
      setPreview(body);
      onComplete(body);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Không thể hoàn tất thao tác dọn.");
    } finally {
      setSaving(false);
    }
  };

  const close = () => {
    if (saving) return;
    setOpen(false);
    setPreview(null);
    setConfirmation("");
    setError("");
    setReplacementLotId("");
  };

  return <>
    <button type="button" onClick={() => { setReplacementLotId(""); void fetchPreview(); }} className="rounded-lg border border-destructive/40 px-3 py-2 text-xs font-semibold text-destructive transition hover:bg-destructive/10">
      <Eye className="mr-1 inline h-3.5 w-3.5" /> Xem trước dọn
    </button>
    {open && <div className="fixed inset-0 z-[70] grid place-items-center bg-black/55 p-3 backdrop-blur-sm" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
      <section role="dialog" aria-modal="true" aria-labelledby="cleanup-preview-title" className="max-h-[90dvh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-border bg-card p-5 shadow-2xl">
        <header className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 id="cleanup-preview-title" className="text-lg font-bold text-foreground">Xem trước dọn dữ liệu</h2>
            <p className="mt-1 text-sm text-muted-foreground">{preview?.target.name ?? name}</p>
          </div>
          <button type="button" onClick={close} disabled={saving} aria-label="Đóng" className="rounded-lg p-1.5 text-muted-foreground hover:bg-secondary"><X className="h-4 w-4" /></button>
        </header>
        {loading ? <p className="flex items-center gap-2 py-8 text-sm text-muted-foreground"><LoaderCircle className="h-4 w-4 animate-spin" />Đang tính các bản ghi liên quan…</p> : null}
        {error && <p role="alert" className="mb-3 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
        {preview && <>
          <div className={`mb-4 rounded-xl border p-3 text-sm ${preview.action === "blocked" ? "border-destructive/30 bg-destructive/10" : "border-amber-500/30 bg-amber-500/10"}`}>
            <div className="flex items-center gap-2 font-semibold text-foreground">
              {preview.action === "blocked" ? <AlertTriangle className="h-4 w-4 text-destructive" /> : <ShieldCheck className="h-4 w-4 text-amber-600" />}
              Dự kiến: {preview.actionLabel}
            </div>
            {preview.action === "deactivate" && <p className="mt-1 text-xs text-muted-foreground">Bản ghi liên quan sẽ được giữ nguyên; hồ sơ chỉ chuyển sang trạng thái ngừng hoạt động.</p>}
          </div>
          {preview.blockers.length > 0 && <ul className="mb-4 list-disc space-y-1 pl-5 text-sm text-destructive">{preview.blockers.map((item) => <li key={item}>{item}</li>)}</ul>}
          {preview.transferAssessment && <section className="mb-4 rounded-xl border border-border bg-secondary/30 p-3" aria-label="Kiểm tra tương thích bãi đích">
            <h3 className="text-sm font-semibold">Đối chiếu bãi nguồn và bãi nhận</h3>
            <div className="mt-2 grid gap-2 text-xs text-muted-foreground sm:grid-cols-2">
              <p><strong className="text-foreground">Sức chứa:</strong> {preview.transferAssessment.source.capacity.toLocaleString("vi-VN")} → {preview.transferAssessment.destination.capacity.toLocaleString("vi-VN")} chỗ</p>
              <p><strong className="text-foreground">Làn vào/ra:</strong> {preview.transferAssessment.source.entry}/{preview.transferAssessment.source.exit} · {preview.transferAssessment.source.parkingMode} → {preview.transferAssessment.destination.entry}/{preview.transferAssessment.destination.exit} · {preview.transferAssessment.destination.parkingMode}</p>
              <p className="sm:col-span-2"><strong className="text-foreground">Thiết bị (nguồn + bãi nhận = sau chuyển):</strong> ANPR {preview.transferAssessment.equipment.source.lpr_camera} + {preview.transferAssessment.equipment.destinationBefore.lpr_camera} = {preview.transferAssessment.equipment.afterTransfer.lpr_camera} · Barrier {preview.transferAssessment.equipment.source.barrier} + {preview.transferAssessment.equipment.destinationBefore.barrier} = {preview.transferAssessment.equipment.afterTransfer.barrier} · Sensor {preview.transferAssessment.equipment.source.sensor} + {preview.transferAssessment.equipment.destinationBefore.sensor} = {preview.transferAssessment.equipment.afterTransfer.sensor}</p>
            </div>
            {preview.transferAssessment.warnings.length > 0
              ? <ul className="mt-3 space-y-1 text-xs text-amber-800 dark:text-amber-300">{preview.transferAssessment.warnings.map((warning) => <li key={warning} className="flex gap-2"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{warning}</li>)}</ul>
              : <p className="mt-3 text-xs text-emerald-700 dark:text-emerald-300">Không phát hiện chênh lệch sức chứa, số làn hoặc định mức thiết bị theo số làn.</p>}
            <p className="mt-2 text-xs text-muted-foreground">Cảnh báo không tự thay đổi cấu hình của bãi nhận.</p>
          </section>}
          {resource === "parking-lots" && preview.action === "deactivate" && !preview.completed && <>
            <label htmlFor={`replacement-lot-${id}`} className="mb-2 mt-4 block text-sm font-semibold">Chuyển tài khoản, nhân viên và thiết bị sang bãi đang hoạt động (không bắt buộc)</label>
            <select id={`replacement-lot-${id}`} value={replacementLotId} disabled={saving || loading} onChange={(event) => {
              const value = event.target.value;
              setReplacementLotId(value);
              void fetchPreview(value ? Number(value) : undefined);
            }} className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm">
              <option value="">Không chuyển liên kết</option>
              {availableLots.map((lot) => <option key={lot.id} value={lot.id}>{lot.name} · {lot.partnerName ?? "Đối tác"}</option>)}
            </select>
            <p className="mt-1 text-xs text-muted-foreground">Thiết bị gồm camera, cổng và gateway. Phiên gửi xe, vé và giao dịch vẫn gắn với bãi cũ; bãi đích và đối tác quản lý phải đang hoạt động.</p>
          </>}
          <div className="overflow-hidden rounded-xl border border-border">
            <div className="grid grid-cols-[1fr_auto_auto] gap-3 border-b border-border bg-secondary/50 px-3 py-2 text-xs font-bold">
              <span>Bản ghi ảnh hưởng</span><span>Trước</span><span>Sau</span>
            </div>
            {Object.entries(preview.beforeCounts).map(([key, before]) => <div key={key} className="grid grid-cols-[1fr_auto_auto] gap-3 border-b border-border/70 px-3 py-2.5 text-sm last:border-0">
              <span>{COUNT_LABELS[key] ?? key}</span><span className="text-right tabular-nums">{before.toLocaleString("vi-VN")}</span><span className="min-w-8 text-right font-semibold tabular-nums">{(preview.afterCounts[key] ?? 0).toLocaleString("vi-VN")}</span>
            </div>)}
          </div>
          {preview.linkedRecords.length > 0 && <div className="mt-4 space-y-2">
            <h3 className="text-sm font-semibold">Liên kết cần lưu ý</h3>
            {preview.linkedRecords.map((row) => <p key={row.category} className="rounded-lg bg-secondary/50 px-3 py-2 text-xs text-muted-foreground"><strong className="text-foreground">{row.count.toLocaleString("vi-VN")} {row.category}:</strong> {row.handling}</p>)}
          </div>}
          {preview.completed ? <p role="status" className="mt-4 rounded-lg bg-emerald-500/10 p-3 text-sm font-medium text-emerald-700 dark:text-emerald-300">Đã hoàn tất. Số lượng trước và sau được giữ trong bản xem trước này.</p> :
            preview.action !== "blocked" && <div className="mt-4">
              <label htmlFor={`cleanup-confirm-${resource}-${id}`} className="block text-sm font-semibold">Nhập chính xác tên để xác nhận: <span className="font-bold text-foreground">{preview.target.name}</span></label>
              <input id={`cleanup-confirm-${resource}-${id}`} value={confirmation} onChange={(event) => setConfirmation(event.target.value)} autoComplete="off" className="mt-2 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm" />
            </div>}
          <footer className="mt-5 flex justify-end gap-2">
            <button type="button" onClick={close} disabled={saving} className="rounded-lg border border-border px-4 py-2 text-sm">Đóng</button>
            {!preview.completed && <button type="button" onClick={() => void fetchPreview(replacementLotId ? Number(replacementLotId) : undefined)} disabled={saving || loading} className="rounded-lg border border-border px-4 py-2 text-sm">Cập nhật số liệu</button>}
            {!preview.completed && <button type="button" onClick={() => void confirmCleanup()} disabled={saving || preview.action === "blocked" || confirmation !== preview.target.name} className="rounded-lg bg-destructive px-4 py-2 text-sm font-semibold text-destructive-foreground disabled:cursor-not-allowed disabled:opacity-50">
              {saving ? "Đang xử lý…" : "Xác nhận dọn"}
            </button>}
          </footer>
        </>}
      </section>
    </div>}
  </>;
}
