import { useEffect, useMemo, useState } from "react";
import { Link, useSearch } from "wouter";
import { PackagePlus, Pencil, Rocket, Trash2 } from "lucide-react";
import { Button, Feedback, Field, Hint, Modal, Page, Panel, SelectInput, TextInput, api, useAction, useLoad } from "@/pages/cards/shared";

/**
 * Kho thiết bị: devices bought are declared here with their Device Type, before any lot. Step 5 of Site & Parking Lot
 * Deployment offers each one on the requirement lines of the same Device Type; choosing it installs it in the lot and
 * wires it to the lane. API: /api/platform-admin/site-deployment/stock.
 */
const STOCK = "/platform-admin/site-deployment/stock";

type StockItem = {
  id: number; deviceTypeRecordId: number | null; deviceTypeCode: string; deviceTypeName: string; deviceCategory: string | null; name: string;
  vendor: string | null; model: string | null; serialNumber: string | null; macAddress: string | null; ipAddress: string | null; port: number | null;
  protocol: string | null; firmwareVersion: string | null; note: string | null; status: "in_stock" | "installed";
  installedLotId: number | null; installedAt: string | null; createdAt: string;
};
type DeviceType = { id: number; code: string; name: string; status: string; archivedAt: string | null; attributes: { category?: string } };
type Lot = { id: number; name: string };

const EMPTY = { deviceTypeRecordId: "", name: "", vendor: "", model: "", serialNumber: "", macAddress: "", ipAddress: "", port: "", protocol: "", firmwareVersion: "", note: "" };
const needsSerial = (category: string | undefined) => category === "Edge computer" || category === "Gateway";

export default function DeviceStockPage() {
  const search = useSearch();
  const [status, setStatus] = useState("in_stock");
  const [typeFilter, setTypeFilter] = useState("");
  const stock = useLoad<StockItem[]>(`${STOCK}?status=${status === "all" ? "" : status}`);
  const types = useLoad<DeviceType[]>("/platform-admin/master-data/modules/device-type");
  const lots = useLoad<Lot[]>("/platform-admin/site-deployment/lots");
  const [editing, setEditing] = useState<StockItem | "new" | null>(null);
  useEffect(() => { if (new URLSearchParams(search).get("create") === "1") setEditing("new"); }, [search]);
  const action = useAction(stock.reload);
  const activeTypes = (types.data ?? []).filter((type) => !type.archivedAt && type.status !== "inactive");
  const rows = (stock.data ?? []).filter((item) => !typeFilter || item.deviceTypeCode === typeFilter);
  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of stock.data ?? []) if (item.status === "in_stock") map.set(item.deviceTypeName, (map.get(item.deviceTypeName) ?? 0) + 1);
    return [...map.entries()];
  }, [stock.data]);
  const lotName = (id: number | null) => (lots.data ?? []).find((lot) => lot.id === id)?.name ?? (id ? `Bãi #${id}` : "");
  return <Page eyebrow="Super Admin · Thiết bị" title="Kho thiết bị" testId="page-device-stock"
    description="Khai báo thiết bị khi mua về: loại thiết bị, hãng, model, serial, IP. Chưa cần chọn bãi. Khi triển khai bãi (bước 5), thiết bị trong kho hiện ở đúng dòng cùng loại; chọn là lắp vào bãi và tự nối vào làn."
    actions={<div className="flex flex-wrap gap-2">
      <Link href="/super-admin/site-deployment?step=5"><Button type="button" variant="outline"><Rocket className="mr-1 h-4 w-4" />Gán vào bãi (bước 5)</Button></Link>
      <Button type="button" onClick={() => setEditing("new")} data-testid="button-stock-create"><PackagePlus className="mr-1 h-4 w-4" />Khai báo thiết bị</Button>
    </div>}>
    {counts.length > 0 && <div className="flex flex-wrap gap-2" data-testid="stock-counts">
      {counts.map(([name, count]) => <span key={name} className="rounded-full border px-3 py-1 text-xs"><b>{count}</b> {name}</span>)}
    </div>}
    <Panel title="Danh sách" actions={<div className="flex flex-wrap gap-2">
      <SelectInput value={status} onChange={setStatus} options={[{ value: "in_stock", label: "Trong kho" }, { value: "installed", label: "Đã lắp" }, { value: "all", label: "Tất cả" }]} />
      <SelectInput value={typeFilter} onChange={setTypeFilter} placeholder="Mọi loại" options={activeTypes.map((type) => ({ value: type.code, label: type.name }))} />
    </div>}>
      <Feedback error={stock.error || action.error} notice={action.notice} />
      {!stock.loading && !rows.length && <Hint>Chưa có thiết bị nào. Bấm “Khai báo thiết bị” khi nhận hàng.</Hint>}
      {rows.length > 0 && <div className="overflow-x-auto">
        <table className="w-full text-sm" data-testid="table-device-stock">
          <thead><tr className="border-b text-left text-xs text-muted-foreground">
            <th className="p-2">Thiết bị</th><th className="p-2">Loại</th><th className="p-2">Hãng / model</th><th className="p-2">Serial</th><th className="p-2">IP</th><th className="p-2">Trạng thái</th><th className="p-2" />
          </tr></thead>
          <tbody>{rows.map((item) => <tr key={item.id} className="border-b last:border-0" data-testid={`row-stock-${item.id}`}>
            <td className="p-2 font-medium">{item.name}</td>
            <td className="p-2">{item.deviceTypeName}</td>
            <td className="p-2">{[item.vendor, item.model].filter(Boolean).join(" · ") || "—"}</td>
            <td className="p-2">{item.serialNumber ?? "—"}</td>
            <td className="p-2">{item.ipAddress ?? "—"}{item.port ? `:${item.port}` : ""}</td>
            <td className="p-2">{item.status === "in_stock" ? <span className="text-amber-700">Trong kho</span>
              : <span className="text-emerald-700">Đã lắp · {lotName(item.installedLotId)}</span>}</td>
            <td className="p-2 text-right">{item.status === "in_stock" && <span className="inline-flex gap-1">
              <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(item)} aria-label="Sửa"><Pencil className="h-3.5 w-3.5" /></Button>
              <Button type="button" size="sm" variant="ghost" aria-label="Xóa" disabled={action.busy}
                onClick={() => action.run(() => api(`${STOCK}/${item.id}`, { method: "DELETE" }), "Đã xóa khỏi kho.")}><Trash2 className="h-3.5 w-3.5" /></Button>
            </span>}</td>
          </tr>)}</tbody>
        </table>
      </div>}
    </Panel>
    <StockForm item={editing} types={activeTypes} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); stock.reload(); }} />
  </Page>;
}

function StockForm({ item, types, onClose, onSaved }: { item: StockItem | "new" | null; types: DeviceType[]; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState(EMPTY);
  const action = useAction();
  useEffect(() => {
    if (!item) return;
    action.setError("");
    setForm(item === "new" ? EMPTY : {
      deviceTypeRecordId: String(item.deviceTypeRecordId ?? ""), name: item.name, vendor: item.vendor ?? "", model: item.model ?? "", serialNumber: item.serialNumber ?? "",
      macAddress: item.macAddress ?? "", ipAddress: item.ipAddress ?? "", port: item.port ? String(item.port) : "", protocol: item.protocol ?? "",
      firmwareVersion: item.firmwareVersion ?? "", note: item.note ?? "",
    });
  }, [item]);
  const set = (key: keyof typeof form) => (value: string) => setForm((previous) => ({ ...previous, [key]: value }));
  const type = types.find((candidate) => String(candidate.id) === form.deviceTypeRecordId);
  const serialRequired = needsSerial(type?.attributes.category);
  const valid = Boolean(type) && (!serialRequired || form.serialNumber.trim());
  const save = () => action.run(async () => {
    const body = { ...form, deviceTypeRecordId: Number(form.deviceTypeRecordId), port: form.port ? Number(form.port) : null };
    if (item === "new") await api(STOCK, { body });
    else if (item) await api(`${STOCK}/${item.id}`, { method: "PATCH", body });
    onSaved();
  });
  return <Modal open={Boolean(item)} onClose={onClose} size="lg" title={item === "new" ? "Khai báo thiết bị vào kho" : "Sửa thiết bị trong kho"}
    description="Loại thiết bị là thứ Parking Model (phần C) yêu cầu, nên thiết bị sẽ hiện đúng dòng khi gán vào bãi."
    footer={<><Button type="button" variant="outline" onClick={onClose}>Hủy</Button>
      <Button type="button" disabled={!valid || action.busy} onClick={save} data-testid="button-stock-save">{item === "new" ? "Khai báo" : "Lưu"}</Button></>}>
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Loại thiết bị (Device Type)" required>
        <SelectInput testId="select-stock-type" value={form.deviceTypeRecordId} placeholder="— Chọn —" onChange={set("deviceTypeRecordId")}
          options={types.map((candidate) => ({ value: candidate.id, label: `${candidate.name} · ${candidate.code}` }))} />
      </Field>
      <Field label="Tên" hint="Để trống: tên loại + serial."><TextInput data-testid="input-stock-name" value={form.name} onChange={(event) => set("name")(event.target.value)} /></Field>
      <Field label="Hãng"><TextInput data-testid="input-stock-vendor" value={form.vendor} onChange={(event) => set("vendor")(event.target.value)} placeholder="Hikvision, Dahua, ZKTeco…" /></Field>
      <Field label="Model"><TextInput value={form.model} onChange={(event) => set("model")(event.target.value)} /></Field>
      <Field label="Số serial" required={serialRequired}><TextInput data-testid="input-stock-serial" value={form.serialNumber} onChange={(event) => set("serialNumber")(event.target.value)} /></Field>
      <Field label="Địa chỉ MAC"><TextInput value={form.macAddress} onChange={(event) => set("macAddress")(event.target.value)} /></Field>
      <Field label="Địa chỉ IP" hint="IP đặt sẵn trước khi mang ra bãi, nếu có."><TextInput data-testid="input-stock-ip" value={form.ipAddress} onChange={(event) => set("ipAddress")(event.target.value)} placeholder="192.168.1.64" /></Field>
      <Field label="Cổng"><TextInput type="number" value={form.port} onChange={(event) => set("port")(event.target.value)} /></Field>
      <Field label="Giao thức"><TextInput value={form.protocol} onChange={(event) => set("protocol")(event.target.value)} placeholder="ONVIF, RTSP, TCP…" /></Field>
      <Field label="Firmware"><TextInput value={form.firmwareVersion} onChange={(event) => set("firmwareVersion")(event.target.value)} /></Field>
      <Field label="Ghi chú" className="sm:col-span-2"><TextInput value={form.note} onChange={(event) => set("note")(event.target.value)} placeholder="Nhà cung cấp, ngày mua, bảo hành…" /></Field>
    </div>
    <div className="mt-3"><Feedback error={action.error} /></div>
  </Modal>;
}
