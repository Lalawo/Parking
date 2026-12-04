import { getGetTransactionEvidenceQueryKey, useGetTransactionEvidence, type TransactionEvidence } from "@workspace/api-client-react";
import { useState } from "react";
import { AlertTriangle, Camera, Download, RefreshCw } from "lucide-react";

function eventDirection(eventType: string) {
  const value = eventType.toLowerCase();
  if (value.includes("entry") || value === "in" || value.includes("vao")) return "Xe vào";
  if (value.includes("exit") || value === "out" || value.includes("ra")) return "Xe ra";
  return eventType;
}

function imageSrc(imageUrl: string) {
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/|\/)/i.test(imageUrl)) return imageUrl;
  const base = import.meta.env.BASE_URL.endsWith("/") ? import.meta.env.BASE_URL : `${import.meta.env.BASE_URL}/`;
  return `${base}${imageUrl.replace(/^\.?\//, "")}`;
}

function normalizePlate(value: string) {
  return value.toLocaleUpperCase("vi").replace(/[^A-Z0-9]/g, "");
}

function latestEvent(events: Array<{ id: number; eventType: string; processedAt: string; plateNumber: string }>, direction: "entry" | "exit") {
  const isDirection = (eventType: string) => {
    const value = eventType.toLowerCase();
    return direction === "entry"
      ? value.includes("entry") || value === "in" || value.includes("vao")
      : value.includes("exit") || value === "out" || value.includes("ra");
  };
  return [...events].filter((event) => isDirection(event.eventType))
    .sort((a, b) => new Date(b.processedAt).getTime() - new Date(a.processedAt).getTime() || b.id - a.id)[0];
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character] ?? character);
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Ảnh ANPR không đọc được."));
    reader.onerror = () => reject(new Error("Ảnh ANPR không đọc được."));
    reader.readAsDataURL(blob);
  });
}

async function embedImage(imageUrl: string) {
  if (/^data:image\/(?:png|jpeg|webp|gif);base64,/i.test(imageUrl)) return imageUrl;
  if (/^data:/i.test(imageUrl)) throw new Error("Định dạng ảnh ANPR không được hỗ trợ trong hồ sơ.");
  const resolved = new URL(imageSrc(imageUrl), window.location.href);
  if (resolved.origin !== window.location.origin) throw new Error("Ảnh ANPR không thể tải an toàn trong hồ sơ.");
  const response = await fetch(resolved.toString(), { credentials: "include", cache: "no-store" });
  if (!response.ok) throw new Error(`Không tải được ảnh ANPR (HTTP ${response.status}).`);
  const image = await response.blob();
  if (!["image/png", "image/jpeg", "image/webp", "image/gif"].includes(image.type.toLowerCase())) throw new Error("Đường dẫn ảnh ANPR không trả về định dạng hình ảnh được hỗ trợ.");
  return blobToDataUrl(image);
}

function formatDate(value: string | null) {
  return value ? new Date(value).toLocaleString("vi-VN") : "Chưa ghi nhận";
}

function paymentStatusLabel(status: string) {
  return ({ pending: "Đang chờ", succeeded: "Thành công", failed: "Thất bại", refunded: "Đã hoàn tiền" } as Record<string, string>)[status] ?? status;
}

function paymentMethodLabel(method: string) {
  return ({ cash: "Tiền mặt", qr: "QR", card: "Thẻ", wallet: "Ví điện tử" } as Record<string, string>)[method] ?? method;
}

function buildDossierHtml(data: TransactionEvidence, embeddedImages: Map<number, string>) {
  const eventRows = data.anprEvents.map((event) => {
    const image = embeddedImages.get(event.id);
    return `<article class="event">
      <h2>${escapeHtml(eventDirection(event.eventType))} — ${escapeHtml(event.plateNumber)}</h2>
      ${image ? `<img src="${image}" alt="Ảnh ANPR ${escapeHtml(event.plateNumber)}">` : `<p class="empty">Sự kiện này không có ảnh ANPR.</p>`}
      <dl><dt>Camera</dt><dd>${escapeHtml(event.cameraName)}</dd><dt>Thời gian</dt><dd>${escapeHtml(formatDate(event.processedAt))}</dd><dt>Biển số nhận diện</dt><dd>${escapeHtml(event.plateNumber)}</dd><dt>Độ tin cậy</dt><dd>${event.confidence.toFixed(1)}%</dd></dl>
    </article>`;
  }).join("");
  const session = data.session;
  const hasAnyImage = data.anprEvents.some((event) => Boolean(embeddedImages.get(event.id)));
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Hồ sơ đối soát giao dịch #${data.transaction.id}</title>
  <style>
  body{font:15px/1.5 Arial,sans-serif;color:#17212b;max-width:1000px;margin:32px auto;padding:0 20px}
  h1{font-size:25px;margin:0 0 8px}h2{font-size:17px;margin:0 0 12px}
  .subtle{color:#586878}.summary,.session,.event{border:1px solid #d8e0e7;border-radius:10px;padding:18px;margin:18px 0}
  dl{display:grid;grid-template-columns:180px 1fr;gap:7px 12px;margin:14px 0 0}dt{color:#586878}dd{margin:0;font-weight:600}
  .events{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:14px}.event{margin:0}
  img{display:block;max-width:100%;max-height:360px;object-fit:contain;background:#eef2f5;border-radius:6px}
  .empty{padding:22px;background:#f3f5f7;color:#586878;text-align:center;border-radius:6px}
  .notice{padding:14px;border:1px dashed #9aa9b7;border-radius:8px;color:#586878}
  @media print{body{margin:0 auto}.summary,.session,.event{break-inside:avoid}}
  </style></head><body>
    <h1>Hồ sơ đối soát giao dịch #${data.transaction.id}</h1>
    <p class="subtle">Tạo lúc ${escapeHtml(new Date().toLocaleString("vi-VN"))} · Ảnh được nhúng trong tệp này; không chứa liên kết chia sẻ công khai.</p>
    <section class="summary"><h2>Giao dịch</h2><dl>
      <dt>Mã giao dịch</dt><dd>#${data.transaction.id}</dd>
      <dt>Số tiền</dt><dd>${new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND" }).format(data.transaction.amount)}</dd>
      <dt>Trạng thái thanh toán</dt><dd>${escapeHtml(paymentStatusLabel(data.transaction.status))}</dd>
      <dt>Phương thức thanh toán</dt><dd>${escapeHtml(paymentMethodLabel(data.transaction.paymentMethod))}</dd>
      <dt>Thời điểm giao dịch</dt><dd>${escapeHtml(formatDate(data.transaction.createdAt))}</dd>
    </dl></section>
    <section class="session"><h2>Phiên gửi xe</h2>${session ? `<dl>
      <dt>Mã phiên</dt><dd>#${session.id}</dd><dt>Biển số trong phiên</dt><dd>${escapeHtml(session.plateNumber)}</dd>
      <dt>Loại xe</dt><dd>${escapeHtml(session.vehicleType)}</dd><dt>Trạng thái phiên</dt><dd>${escapeHtml(session.status)}</dd>
      <dt>Thời gian vào</dt><dd>${escapeHtml(formatDate(session.entryTime))}</dd><dt>Thời gian ra</dt><dd>${escapeHtml(formatDate(session.exitTime))}</dd>
    </dl>` : `<p class="empty">Giao dịch chưa liên kết với phiên gửi xe.</p>`}</section>
    <h2>Ảnh và sự kiện ANPR</h2>
    ${!hasAnyImage ? `<p class="notice">${data.anprEvents.length ? "Các sự kiện trong phiên không có ảnh ANPR." : "Phiên này không có sự kiện/ảnh ANPR được ghi nhận."}</p>` : ""}
    ${data.anprEvents.length ? `<div class="events">${eventRows}</div>` : ""}
  </body></html>`;
}

export function TransactionAnprEvidence({ transactionId }: { transactionId: number }) {
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const evidenceQ = useGetTransactionEvidence(transactionId, {
    query: {
      queryKey: getGetTransactionEvidenceQueryKey(transactionId),
      enabled: Number.isSafeInteger(transactionId) && transactionId > 0,
    },
  });
  const events = evidenceQ.data?.anprEvents ?? [];
  const entryEvent = latestEvent(events, "entry");
  const exitEvent = latestEvent(events, "exit");
  const plateMismatch = Boolean(entryEvent && exitEvent && normalizePlate(entryEvent.plateNumber) !== normalizePlate(exitEvent.plateNumber));
  const mismatchIds = new Set(plateMismatch ? [entryEvent!.id, exitEvent!.id] : []);
  const lowConfidenceEvents = events.filter((event) => event.confidence < (evidenceQ.data?.confidenceThreshold ?? Number.NEGATIVE_INFINITY));
  const lowConfidenceIds = new Set(lowConfidenceEvents.map((event) => event.id));

  async function downloadDossier() {
    if (!evidenceQ.data || exporting) return;
    setExporting(true);
    setExportError("");
    try {
      const images = await Promise.all(evidenceQ.data.anprEvents.map(async (event) => {
        if (!event.imageUrl) return [event.id, ""] as const;
        return [event.id, await embedImage(event.imageUrl)] as const;
      }));
      const html = buildDossierHtml(evidenceQ.data, new Map(images.filter(([, image]) => image)));
      const file = new Blob([html], { type: "text/html;charset=utf-8" });
      const href = URL.createObjectURL(file);
      const anchor = document.createElement("a");
      anchor.href = href;
      anchor.download = `parkos-ho-so-doi-soat-${transactionId}.html`;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(href), 1000);
    } catch (error) {
      setExportError(error instanceof Error ? `Không thể tải hồ sơ đối soát: ${error.message} Vui lòng kiểm tra quyền truy cập ảnh và kết nối, rồi thử lại.` : "Không thể tải hồ sơ đối soát. Vui lòng thử lại.");
    } finally {
      setExporting(false);
    }
  }

  return (
    <section className="rounded-xl border border-border bg-background p-4" aria-label={`Phiên và ảnh ANPR giao dịch ${transactionId}`} data-testid={`transaction-evidence-${transactionId}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Camera className="h-4 w-4 text-primary" />
          <h4 className="text-sm font-semibold">Phiên gửi xe & ảnh ANPR</h4>
        </div>
        <button type="button" onClick={() => void downloadDossier()} disabled={evidenceQ.isLoading || evidenceQ.isError || !evidenceQ.data || exporting} className="inline-flex h-9 items-center gap-2 rounded-lg border border-border px-3 text-xs font-semibold hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50" data-testid={`transaction-dossier-download-${transactionId}`}>
          {exporting ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
          {exporting ? "Đang tạo hồ sơ…" : "Tải hồ sơ đối soát"}
        </button>
      </div>
      {exportError && <p role="alert" className="mt-3 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{exportError}</p>}
      {evidenceQ.isLoading ? (
        <p className="mt-3 flex items-center gap-2 text-sm text-muted-foreground" role="status"><RefreshCw className="h-4 w-4 animate-spin" />Đang tải phiên và ảnh nhận diện…</p>
      ) : evidenceQ.isError || !evidenceQ.data ? (
        <p className="mt-3 text-sm text-destructive" role="alert">Không thể tải dữ liệu để tạo hồ sơ đối soát. <button type="button" onClick={() => void evidenceQ.refetch()} className="font-semibold underline">Thử lại</button></p>
      ) : (
        <>
          {(plateMismatch || lowConfidenceEvents.length > 0) && <div className="mt-3 space-y-2" aria-label="Cảnh báo đối chiếu ANPR">
            {plateMismatch && <div role="alert" data-testid={`transaction-evidence-plate-mismatch-${transactionId}`} className="flex gap-2 rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <p><strong>Biển số vào/ra không khớp.</strong> Vào: {entryEvent!.plateNumber} · Ra: {exitEvent!.plateNumber}. Cảnh báo không tự sửa dữ liệu nhận diện.</p>
            </div>}
            {lowConfidenceEvents.length > 0 && <div role="alert" data-testid={`transaction-evidence-low-confidence-${transactionId}`} className="flex gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <p><strong>{lowConfidenceEvents.length} sự kiện dưới ngưỡng tin cậy {evidenceQ.data.confidenceThreshold}%.</strong> Kiểm tra ảnh và biển số trước khi đối soát.</p>
            </div>}
          </div>}
          {evidenceQ.data.session ? (
            <dl className="mt-3 grid gap-x-5 gap-y-2 text-xs sm:grid-cols-2 xl:grid-cols-4">
              <div><dt className="text-muted-foreground">Phiên</dt><dd className="mt-0.5 font-semibold">#{evidenceQ.data.session.id}</dd></div>
              <div><dt className="text-muted-foreground">Biển số / loại xe</dt><dd className="mt-0.5 font-semibold">{evidenceQ.data.session.plateNumber} · {evidenceQ.data.session.vehicleType}</dd></div>
              <div><dt className="text-muted-foreground">Giờ vào</dt><dd className="mt-0.5">{new Date(evidenceQ.data.session.entryTime).toLocaleString("vi-VN")}</dd></div>
              <div><dt className="text-muted-foreground">Giờ ra</dt><dd className="mt-0.5">{evidenceQ.data.session.exitTime ? new Date(evidenceQ.data.session.exitTime).toLocaleString("vi-VN") : "Chưa ghi nhận"}</dd></div>
            </dl>
          ) : (
            <p className="mt-3 rounded-lg bg-muted/50 p-3 text-sm text-muted-foreground">Giao dịch chưa liên kết với phiên gửi xe.</p>
          )}
          {evidenceQ.data.anprEvents.length === 0 ? (
            <p className="mt-3 rounded-lg border border-dashed border-border p-3 text-sm text-muted-foreground" data-testid={`transaction-evidence-empty-${transactionId}`}>
              Phiên này chưa có ảnh ANPR. Thông tin giao dịch vẫn được giữ nguyên ở trên.
            </p>
          ) : (
            <div className="mt-4 grid gap-3 sm:grid-cols-2" data-testid={`transaction-evidence-events-${transactionId}`}>
              {evidenceQ.data.anprEvents.map((event) => (
                <figure key={event.id} className={`overflow-hidden rounded-lg border bg-card ${mismatchIds.has(event.id) ? "border-red-400 ring-1 ring-red-300" : lowConfidenceIds.has(event.id) ? "border-amber-400 ring-1 ring-amber-300" : "border-border"}`} data-testid={`transaction-evidence-event-${event.id}`}>
                  {event.imageUrl ? (
                    <img src={imageSrc(event.imageUrl)} alt={`Ảnh ANPR ${eventDirection(event.eventType)} · ${event.plateNumber}`} loading="lazy" className="aspect-video w-full bg-muted object-cover" />
                  ) : (
                    <div className="flex aspect-video items-center justify-center gap-2 bg-muted text-xs text-muted-foreground"><Camera className="h-4 w-4" />Sự kiện không có ảnh</div>
                  )}
                  <figcaption className="grid gap-1 p-3 text-xs sm:grid-cols-2">
                    <span className="font-semibold">{eventDirection(event.eventType)} · {event.plateNumber}</span>
                    <span className="text-muted-foreground sm:text-right">{event.confidence.toFixed(1)}% tin cậy</span>
                    <span className="text-muted-foreground">{event.cameraName}</span>
                    <time className="text-muted-foreground sm:text-right">{new Date(event.processedAt).toLocaleString("vi-VN")}</time>
                  </figcaption>
                </figure>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
