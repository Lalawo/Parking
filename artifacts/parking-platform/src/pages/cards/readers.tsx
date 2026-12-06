import { useState } from "react";
import {
  api, Button, DataTable, Feedback, Field, Hint, Modal, Page, SelectInput, SiteSelect, StatusBadge, TextArea, TextInput,
  fmtDateTime, laneLabel, useAction, useLoad, useSiteChoice, useSites, type CardSite,
} from "./shared";

/**
 * Card readers: which reader sits on which lane, its technology and wiring, so a read at a lane can be
 * traced to a device. Readers are linked to the shared device registry when the device already exists there.
 */
type Reader = {
  id: number; readerCode: string; name: string; lotId: number; lotName: string; laneKey: string | null; deviceId: number | null; readerType: string; vendor: string | null;
  model: string | null; protocol: string; configuration: Record<string, unknown>; status: string; lastSeenAt: string | null;
};
type Device = { id: number; deviceId: string; name: string; type: string; laneCode: string | null };
const READER_TYPES: Record<string, string> = { RFID: "RFID 125kHz / 13.56MHz", NFC: "NFC", QR: "Đầu đọc mã QR", UHF: "UHF tầm xa" };
const PROTOCOLS: Record<string, string> = { USB_HID: "USB (giả lập bàn phím)", WIEGAND: "Wiegand", RS485: "RS-485", TCP: "TCP/IP", HTTP: "HTTP (webhook)" };
const STATUS_LABELS: Record<string, string> = { active: "Đang hoạt động", inactive: "Ngừng dùng", maintenance: "Bảo trì" };
type Draft = { name: string; lotId: number | null; laneKey: string; deviceId: string; readerType: string; vendor: string; model: string; protocol: string; status: string; configuration: string };
const emptyDraft = (lotId: number | null): Draft => ({ name: "", lotId, laneKey: "", deviceId: "", readerType: "RFID", vendor: "", model: "", protocol: "USB_HID", status: "active", configuration: "{}" });

function ReaderModal({ reader, sites, defaultSite, onClose, onSaved }: { reader: Reader | "new" | null; sites: CardSite[]; defaultSite: number | null; onClose: () => void; onSaved: (message: string) => void }) {
  const editing = reader && reader !== "new" ? reader : null;
  const [draft, setDraft] = useState<Draft>(() => editing ? {
    name: editing.name, lotId: editing.lotId, laneKey: editing.laneKey ?? "", deviceId: editing.deviceId ? String(editing.deviceId) : "", readerType: editing.readerType,
    vendor: editing.vendor ?? "", model: editing.model ?? "", protocol: editing.protocol, status: editing.status, configuration: JSON.stringify(editing.configuration ?? {}, null, 2),
  } : emptyDraft(defaultSite ?? (sites.length === 1 ? sites[0].siteId : null)));
  const devices = useLoad<Device[]>(draft.lotId ? `/devices?lotId=${draft.lotId}` : null);
  const action = useAction();
  const site = sites.find((item) => item.siteId === draft.lotId) ?? null;
  const save = async () => {
    if (!draft.lotId) { action.setError("Chọn bãi xe."); return; }
    if (draft.name.trim().length < 2) { action.setError("Nhập tên đầu đọc."); return; }
    let configuration: Record<string, unknown> = {};
    try { configuration = draft.configuration.trim() ? JSON.parse(draft.configuration) : {}; } catch { action.setError("Cấu hình phải là JSON hợp lệ, ví dụ {\"bitFormat\": 26}."); return; }
    const body: Record<string, unknown> = {
      name: draft.name.trim(), readerType: draft.readerType, protocol: draft.protocol, status: draft.status, configuration,
      ...(draft.laneKey ? { laneKey: draft.laneKey } : {}), ...(draft.deviceId ? { deviceId: Number(draft.deviceId) } : {}),
      ...(draft.vendor.trim() ? { vendor: draft.vendor.trim() } : {}), ...(draft.model.trim() ? { model: draft.model.trim() } : {}),
    };
    const saved = editing
      ? await action.run(() => api<Reader>(`/cards/readers/${editing.id}`, { method: "PATCH", body }))
      : await action.run(() => api<Reader>("/cards/readers", { body: { ...body, lotId: draft.lotId } }));
    if (saved) { onSaved(editing ? `Đã cập nhật đầu đọc ${saved.readerCode}.` : `Đã thêm đầu đọc ${saved.readerCode}.`); onClose(); }
  };
  return <Modal open={reader !== null} onClose={onClose} size="lg" title={editing ? `Sửa đầu đọc ${editing.readerCode}` : "Thêm đầu đọc thẻ"}
    footer={<>
      <Button type="button" variant="outline" onClick={onClose}>Hủy</Button>
      <Button type="button" data-testid="button-save-reader" disabled={action.busy} onClick={() => void save()}>Lưu</Button>
    </>}>
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Tên đầu đọc" required><TextInput data-testid="input-reader-name" value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} placeholder="VD: Đầu đọc làn vào 1" /></Field>
        <Field label="Bãi xe" required><SiteSelect sites={sites} value={draft.lotId} disabled={Boolean(editing)} onChange={(lotId) => setDraft({ ...draft, lotId, laneKey: "", deviceId: "" })} testId="select-reader-site" /></Field>
        <Field label="Làn" hint="Đầu đọc tại quầy thì để trống.">
          <SelectInput testId="select-reader-lane" value={draft.laneKey} onChange={(laneKey) => setDraft({ ...draft, laneKey })} placeholder="Không gắn làn (quầy cấp thẻ)" options={(site?.lanes ?? []).map((lane) => ({ value: lane.key, label: lane.label }))} />
        </Field>
        <Field label="Thiết bị trong danh mục thiết bị" hint="Không bắt buộc. Liên kết để theo dõi trạng thái kết nối chung.">
          <SelectInput value={draft.deviceId} onChange={(deviceId) => setDraft({ ...draft, deviceId })} placeholder="Không liên kết"
            options={(Array.isArray(devices.data) ? devices.data : []).map((device) => ({ value: device.id, label: `${device.name} (${device.deviceId})` }))} />
        </Field>
        <Field label="Loại đầu đọc"><SelectInput value={draft.readerType} onChange={(readerType) => setDraft({ ...draft, readerType })} options={Object.entries(READER_TYPES).map(([value, label]) => ({ value, label }))} /></Field>
        <Field label="Giao thức"><SelectInput value={draft.protocol} onChange={(protocol) => setDraft({ ...draft, protocol })} options={Object.entries(PROTOCOLS).map(([value, label]) => ({ value, label }))} /></Field>
        <Field label="Hãng"><TextInput value={draft.vendor} onChange={(event) => setDraft({ ...draft, vendor: event.target.value })} /></Field>
        <Field label="Model"><TextInput value={draft.model} onChange={(event) => setDraft({ ...draft, model: event.target.value })} /></Field>
        <Field label="Trạng thái"><SelectInput value={draft.status} onChange={(status) => setDraft({ ...draft, status })} options={Object.entries(STATUS_LABELS).map(([value, label]) => ({ value, label }))} /></Field>
      </div>
      <Field label="Cấu hình (JSON)" hint="Thông số riêng của đầu đọc, ví dụ định dạng Wiegand, đảo byte UID, cổng TCP. Không ghi mật khẩu vào đây.">
        <TextArea rows={4} className="font-mono text-xs" value={draft.configuration} onChange={(event) => setDraft({ ...draft, configuration: event.target.value })} />
      </Field>
      <Feedback error={action.error} />
    </div>
  </Modal>;
}

export default function CardReadersPage() {
  const { sites } = useSites();
  const [siteId, setSiteId] = useSiteChoice(sites);
  const list = useLoad<{ items: Reader[] }>(`/cards/readers${siteId ? `?lotId=${siteId}` : ""}`);
  const [editing, setEditing] = useState<Reader | "new" | null>(null);
  const [notice, setNotice] = useState("");
  return <Page testId="page-cards-readers" title="Đầu đọc thẻ" description="Đầu đọc RFID, NFC, QR, UHF tại từng làn và quầy cấp thẻ. Mỗi lượt quẹt thẻ ghi lại đầu đọc đã đọc để truy vết."
    actions={<>
      {sites.length > 1 && <div className="w-64"><SiteSelect sites={sites} value={siteId} onChange={setSiteId} allowAll testId="select-readers-site" /></div>}
      <Button type="button" data-testid="button-new-reader" onClick={() => setEditing("new")}>Thêm đầu đọc</Button>
    </>}>
    <Hint>Đầu đọc chỉ đọc mã thẻ. Quyết định mở barrier luôn do Parking Access Engine đưa ra (trên máy chủ hoặc trên Local Core khi mất kết nối), không do đầu đọc.</Hint>
    <Feedback error={list.error} notice={notice} />
    <DataTable testId="table-readers" rows={list.data?.items ?? []} rowKey={(row) => row.id} loading={list.loading} minWidth={1000} empty="Chưa khai báo đầu đọc nào." columns={[
      { header: "Mã", cell: (row) => <span className="font-mono text-xs font-semibold">{row.readerCode}</span> },
      { header: "Tên", cell: (row) => <div><p className="font-medium">{row.name}</p><p className="text-[11px] text-muted-foreground">{[row.vendor, row.model].filter(Boolean).join(" ") || "Chưa ghi hãng, model"}</p></div> },
      { header: "Bãi / làn", cell: (row) => <div><p>{row.laneKey ? laneLabel(row.laneKey) : "Quầy (không gắn làn)"}</p><p className="text-[11px] text-muted-foreground">{row.lotName}</p></div> },
      { header: "Loại / giao thức", cell: (row) => <span className="text-xs">{READER_TYPES[row.readerType] ?? row.readerType} · {PROTOCOLS[row.protocol] ?? row.protocol}</span> },
      { header: "Trạng thái", cell: (row) => <StatusBadge status={row.status} label={STATUS_LABELS[row.status] ?? row.status} /> },
      { header: "Lần đọc gần nhất", cell: (row) => <span className="text-xs">{fmtDateTime(row.lastSeenAt)}</span> },
      { header: "", className: "text-right", cell: (row) => <Button type="button" size="sm" variant="outline" data-testid={`button-edit-reader-${row.id}`} onClick={() => setEditing(row)}>Sửa</Button> },
    ]} />
    {editing && <ReaderModal key={editing === "new" ? "new" : editing.id} reader={editing} sites={sites} defaultSite={siteId} onClose={() => setEditing(null)} onSaved={(message) => { setNotice(message); list.reload(); }} />}
  </Page>;
}
