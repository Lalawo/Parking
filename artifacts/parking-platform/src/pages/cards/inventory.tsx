import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { ClipboardList, PackagePlus, Search, Upload } from "lucide-react";
import { askText } from "@/components/prompt-dialog";
import {
  api, Button, CardLink, DataTable, Feedback, Field, Hint, LoadState, Modal, Page, Pager, Panel, SelectInput, Stat, StatusBadge, Tabs, TextArea, TextInput,
  fmtDate, fmtDateTime, fmtNumber, labelsToOptions, qs, todayVn, useAction, useCardsRole, useLoad, useQueryParam, useSites,
} from "./shared";

/**
 * Card Inventory: the physical cards, the three warehouse levels (platform, partner, site), batch import,
 * stocktake and the stock ledger. A card sits in exactly one warehouse and is never tied to a customer here.
 */
export type CardRow = {
  id: number; cardCode: string; cardUid: string | null; uidMasked: string; cardSerial: string | null; status: string; statusLabel: string; statusReason: string | null;
  productId: number; productName: string; cardTypeName: string; credentialKind: string; warehouseId: number; warehouseName: string; warehouseType: string; warehouseTypeLabel: string;
  batchCode: string | null; issuedAt: string | null; lastUsedAt: string | null; updatedAt: string;
  holder: null | { assignmentId: number; targetType: string; targetTypeLabel: string; name: string; phone: string | null; lotId: number; validTo: string | null };
};
type CardList = { items: CardRow[]; total: number; page: number; pageSize: number; byStatus: Record<string, number>; statusLabels: Record<string, string> };
type Warehouse = { id: number; code: string; name: string; locationType: string; partnerId: number | null; lotId: number | null; typeLabel: string; byStatus: Record<string, number>; inStock: number; total: number; status: string };
type Warehouses = { items: Warehouse[]; requestTargets: Array<{ id: number; code: string; name: string; locationType: string; typeLabel: string }> };
type Master = { types: Array<{ id: number; name: string }>; products: Array<{ id: number; name: string; productCode: string; cardTypeName: string; technologyName: string; uidPattern: string | null; status: string; providerId: number | null }>; providers: Array<{ id: number; name: string }> };

function CardsTab({ warehouses, master }: { warehouses: Warehouse[]; master: Master | null }) {
  const { isAdmin } = useCardsRole();
  const { sites } = useSites();
  const [filters, setFilters] = useState({ q: "", status: "", warehouseId: "", productId: "", cardTypeId: "", lotId: "" });
  const [query, setQuery] = useState(filters);
  const [page, setPage] = useState(1);
  const list = useLoad<CardList>(`/cards${qs({ ...query, page, pageSize: 25 })}`);
  const action = useAction(list.reload);
  const apply = (patch: Partial<typeof filters>) => { const next = { ...filters, ...patch }; setFilters(next); setQuery(next); setPage(1); };
  const lock = async (card: CardRow) => {
    const reason = await askText(`Lý do tạm khóa thẻ ${card.cardCode} (tối thiểu 5 ký tự):`);
    if (!reason) return;
    await action.run(() => api(`/cards/${card.id}/lock`, { body: { reason } }), `Đã tạm khóa thẻ ${card.cardCode}. Thẻ bị từ chối tại cổng ngay; bãi đang ngoại tuyến nhận lệnh ở lần đồng bộ kế tiếp.`);
  };
  const byStatus = list.data?.byStatus ?? {};
  const statusOptions = [...labelsToOptions(list.data?.statusLabels), { value: "BLOCKED", label: "Khóa, mất hoặc hỏng" }];
  return <div className="space-y-4">
    <form className="grid gap-2 rounded-xl border bg-card p-3 sm:grid-cols-2 lg:grid-cols-6" onSubmit={(event) => { event.preventDefault(); setQuery(filters); setPage(1); }}>
      <div className="relative lg:col-span-2">
        <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
        <TextInput data-testid="input-card-search" className="pl-8" value={filters.q} onChange={(event) => setFilters({ ...filters, q: event.target.value })} placeholder="Mã thẻ, UID, serial, tên, biển số, căn hộ" />
      </div>
      <SelectInput testId="select-card-status" ariaLabel="Trạng thái" value={filters.status} onChange={(status) => apply({ status })} placeholder="Mọi trạng thái" options={statusOptions} />
      <SelectInput ariaLabel="Kho" value={filters.warehouseId} onChange={(warehouseId) => apply({ warehouseId })} placeholder="Mọi kho" options={warehouses.map((warehouse) => ({ value: warehouse.id, label: warehouse.name }))} />
      <SelectInput ariaLabel="Sản phẩm thẻ" value={filters.productId} onChange={(productId) => apply({ productId })} placeholder="Mọi sản phẩm" options={(master?.products ?? []).map((product) => ({ value: product.id, label: product.name }))} />
      <div className="flex gap-2">
        {sites.length > 1 && <SelectInput ariaLabel="Bãi xe" value={filters.lotId} onChange={(lotId) => apply({ lotId })} placeholder="Mọi bãi" options={sites.map((site) => ({ value: site.siteId, label: site.name }))} />}
        <Button type="submit" variant="outline">Tìm</Button>
      </div>
    </form>
    <div className="flex flex-wrap gap-2 text-xs">
      {Object.entries(list.data?.statusLabels ?? {}).filter(([key]) => byStatus[key]).map(([key, label]) => <button key={key} type="button" onClick={() => apply({ status: filters.status === key ? "" : key })}
        className={`rounded-full border px-2.5 py-1 ${filters.status === key ? "border-emerald-600 bg-emerald-50 font-semibold" : "bg-card"}`}>{label}: <strong>{fmtNumber(byStatus[key])}</strong></button>)}
    </div>
    <Feedback error={action.error || list.error} notice={action.notice} />
    <DataTable testId="table-cards" rows={list.data?.items ?? []} rowKey={(row) => row.id} loading={list.loading} minWidth={1180}
      empty="Không có thẻ nào khớp bộ lọc. Thẻ mới được đưa vào hệ thống bằng cách nhập lô ở tab Lô nhập." columns={[
        { header: "Mã thẻ", cell: (row) => <CardLink id={row.id} code={row.cardCode} /> },
        { header: "UID", cell: (row) => <span className="font-mono text-xs">{row.cardUid ?? row.uidMasked}</span> },
        { header: "Serial", cell: (row) => <span className="font-mono text-xs">{row.cardSerial ?? "—"}</span> },
        { header: "Loại thẻ", cell: (row) => <div><p>{row.cardTypeName}</p><p className="text-[11px] text-muted-foreground">{row.productName}</p></div> },
        { header: "Công nghệ", cell: (row) => row.credentialKind },
        { header: "Lô nhập", cell: (row) => <span className="font-mono text-xs">{row.batchCode ?? "—"}</span> },
        { header: "Kho hiện tại", cell: (row) => <div><p>{row.warehouseName}</p><p className="text-[11px] text-muted-foreground">{row.warehouseTypeLabel}</p></div> },
        { header: "Trạng thái", cell: (row) => <div><StatusBadge status={row.status} label={row.statusLabel} testId={`status-card-${row.id}`} />{row.statusReason && <p className="mt-0.5 max-w-[220px] truncate text-[11px] text-muted-foreground" title={row.statusReason}>{row.statusReason}</p>}</div> },
        { header: "Đang gán cho", cell: (row) => row.holder ? <div><p className="font-medium">{row.holder.name}</p><p className="text-[11px] text-muted-foreground">{row.holder.targetTypeLabel}{row.holder.validTo ? ` · đến ${fmtDate(row.holder.validTo)}` : ""}</p></div> : <span className="text-muted-foreground">Chưa gán</span> },
        { header: "Cập nhật", cell: (row) => <span className="text-xs text-muted-foreground">{fmtDateTime(row.updatedAt)}</span> },
        { header: "", className: "text-right", cell: (row) => isAdmin && ["ACTIVE", "ISSUED"].includes(row.status)
          ? <Button type="button" size="sm" variant="outline" disabled={action.busy} data-testid={`button-lock-${row.id}`} onClick={() => void lock(row)}>Khóa</Button> : null },
      ]} />
    <Pager page={page} pageSize={25} total={list.data?.total ?? 0} onPage={setPage} />
  </div>;
}

function WarehousesTab({ warehouses, loading }: { warehouses: Warehouse[]; loading: boolean }) {
  const { base } = useCardsRole();
  return <div className="space-y-4">
    <Hint>Kho có ba cấp: kho nền tảng (Super Admin), kho đối tác và kho bãi. Thẻ chỉ đổi kho khi phiếu phân bổ được bên nhận xác nhận. Thẻ đã cấp vẫn thuộc kho bãi đã cấp nó.</Hint>
    <DataTable testId="table-warehouses" rows={warehouses} rowKey={(row) => row.id} loading={loading} minWidth={820} empty="Chưa có kho nào trong phạm vi." columns={[
      { header: "Kho", cell: (row) => <div><p className="font-medium">{row.name}</p><p className="font-mono text-[11px] text-muted-foreground">{row.code}</p></div> },
      { header: "Cấp kho", cell: (row) => row.typeLabel },
      { header: "Sẵn sàng cấp", cell: (row) => fmtNumber(row.inStock), className: "text-right" },
      { header: "Đã giữ chỗ", cell: (row) => fmtNumber(row.byStatus.RESERVED ?? 0), className: "text-right" },
      { header: "Đang dùng", cell: (row) => fmtNumber((row.byStatus.ACTIVE ?? 0) + (row.byStatus.ISSUED ?? 0)), className: "text-right" },
      { header: "Khóa/mất/hỏng", cell: (row) => fmtNumber((row.byStatus.SUSPENDED ?? 0) + (row.byStatus.LOST ?? 0) + (row.byStatus.DAMAGED ?? 0)), className: "text-right" },
      { header: "Tổng", cell: (row) => <strong>{fmtNumber(row.total)}</strong>, className: "text-right" },
      { header: "", className: "text-right", cell: (row) => <Button asChild size="sm" variant="outline"><Link href={`${base}/inventory?tab=balances&warehouse=${row.id}`}>Tồn kho</Link></Button> },
    ]} />
  </div>;
}

const LEVEL_LABELS: Record<string, string> = { PLATFORM: "Kho nền tảng", PARTNER: "Kho đối tác", SITE: "Kho bãi" };

/** Stock Balances: available, reserved, issued and other cards per warehouse and card product (card_stock_balances). */
function BalancesTab({ warehouses }: { warehouses: Warehouse[] }) {
  const [level, setLevel] = useQueryParam("level", "");
  const [warehouseId, setWarehouseId] = useQueryParam("warehouse", "");
  const stock = useLoad<{ items: Array<{ warehouseId: number; productId: number; productName: string; cardTypeName: string; status: string; total: number; statusLabel: string }> }>("/cards/stock");
  const levels = [...new Set(warehouses.map((warehouse) => warehouse.locationType))];
  const inLevel = useMemo(() => warehouses.filter((warehouse) => !level || warehouse.locationType === level), [warehouses, level]);
  const balances = useMemo(() => {
    const allowed = new Set(inLevel.filter((warehouse) => !warehouseId || String(warehouse.id) === warehouseId).map((warehouse) => warehouse.id));
    const grouped = new Map<string, { key: string; warehouseId: number; productName: string; cardTypeName: string; available: number; reserved: number; issued: number; other: number }>();
    for (const row of stock.data?.items ?? []) {
      if (!allowed.has(row.warehouseId)) continue;
      const key = `${row.warehouseId}:${row.productId}`;
      const entry = grouped.get(key) ?? { key, warehouseId: row.warehouseId, productName: row.productName, cardTypeName: row.cardTypeName, available: 0, reserved: 0, issued: 0, other: 0 };
      if (row.status === "IN_STOCK") entry.available += row.total;
      else if (row.status === "RESERVED") entry.reserved += row.total;
      else if (["ISSUED", "ACTIVE", "SUSPENDED"].includes(row.status)) entry.issued += row.total;
      else entry.other += row.total;
      grouped.set(key, entry);
    }
    return [...grouped.values()].sort((a, b) => a.warehouseId - b.warehouseId || a.productName.localeCompare(b.productName, "vi"));
  }, [stock.data, inLevel, warehouseId]);
  const sum = (key: "available" | "reserved" | "issued" | "other") => balances.reduce((total, row) => total + row[key], 0);
  const warehouseOf = (id: number) => warehouses.find((warehouse) => warehouse.id === id);
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center gap-2">
      {levels.length > 1 && <div className="w-52"><SelectInput testId="select-balance-level" ariaLabel="Cấp kho" value={level} onChange={(next) => { setWarehouseId(""); setLevel(next); }} placeholder="Mọi cấp kho"
        options={levels.map((value) => ({ value, label: LEVEL_LABELS[value] ?? value }))} /></div>}
      {inLevel.length > 1 && <div className="w-64"><SelectInput testId="select-balance-warehouse" ariaLabel="Kho" value={warehouseId} onChange={setWarehouseId} placeholder="Mọi kho"
        options={inLevel.map((warehouse) => ({ value: warehouse.id, label: `${warehouse.name} (${warehouse.typeLabel})` }))} /></div>}
    </div>
    <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Stat label="Sẵn sàng cấp" value={fmtNumber(sum("available"))} tone="good" />
      <Stat label="Đã giữ chỗ cho phiếu" value={fmtNumber(sum("reserved"))} />
      <Stat label="Đã cấp, đang dùng hoặc tạm khóa" value={fmtNumber(sum("issued"))} />
      <Stat label="Mất, hỏng, thu hồi, đã hủy" value={fmtNumber(sum("other"))} tone={sum("other") ? "warn" : undefined} />
    </section>
    <LoadState loading={false} error={stock.error} onRetry={stock.reload} />
    <DataTable testId="table-stock-balances" rows={balances} rowKey={(row) => row.key} loading={stock.loading} minWidth={860} empty="Chưa có thẻ trong kho theo bộ lọc này." columns={[
      { header: "Kho", cell: (row) => <div><p className="font-medium">{warehouseOf(row.warehouseId)?.name ?? `#${row.warehouseId}`}</p><p className="text-[11px] text-muted-foreground">{warehouseOf(row.warehouseId)?.typeLabel}</p></div> },
      { header: "Sản phẩm thẻ", cell: (row) => <div><p className="font-medium">{row.productName}</p><p className="text-[11px] text-muted-foreground">{row.cardTypeName}</p></div> },
      { header: "Sẵn sàng", cell: (row) => <strong>{fmtNumber(row.available)}</strong>, className: "text-right" },
      { header: "Giữ chỗ", cell: (row) => fmtNumber(row.reserved), className: "text-right" },
      { header: "Đã cấp", cell: (row) => fmtNumber(row.issued), className: "text-right" },
      { header: "Khác", cell: (row) => fmtNumber(row.other), className: "text-right" },
      { header: "Tổng", cell: (row) => fmtNumber(row.available + row.reserved + row.issued + row.other), className: "text-right" },
    ]} />
  </div>;
}

type BatchResult = { batch: { batchCode: string }; createdCount: number; skipped: Array<{ uid: string; reason: string }>; sample: string[] };
function BatchesTab({ warehouses, master, onImported }: { warehouses: Warehouse[]; master: Master | null; onImported: () => void }) {
  const { isSuper, isPartner } = useCardsRole();
  const list = useLoad<{ items: Array<{ id: number; batchCode: string; productName: string; warehouseName: string; providerName: string | null; quantity: number; receivedQuantity: number; receivedDate: string | null; status: string; notes: string | null }>; total: number }>("/cards/batches");
  const canImport = isSuper || isPartner;
  const importTargets = warehouses.filter((warehouse) => isSuper ? warehouse.locationType === "PLATFORM" : warehouse.locationType === "PARTNER");
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ productId: "", warehouseId: "", providerId: "", receivedDate: todayVn(), notes: "", mode: "RANGE", prefix: "", start: "1", quantity: "10", padLength: "6", lines: "" });
  const [result, setResult] = useState<BatchResult | null>(null);
  const [skipped, setSkipped] = useState<Array<{ uid: string; reason: string }>>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const action = useAction(() => { list.reload(); onImported(); });
  const product = master?.products.find((item) => String(item.id) === form.productId);
  useEffect(() => { if (!form.warehouseId && importTargets[0]) setForm((previous) => ({ ...previous, warehouseId: String(importTargets[0].id) })); }, [importTargets, form.warehouseId]);
  const preview = form.mode === "RANGE" && form.quantity
    ? `${form.prefix}${String(Number(form.start || 0)).padStart(Number(form.padLength || 0), "0")} … ${form.prefix}${String(Number(form.start || 0) + Number(form.quantity) - 1).padStart(Number(form.padLength || 0), "0")}`
    : "";
  const readFile = async (file: File | undefined) => {
    if (!file) return;
    const content = await file.text();
    setForm((previous) => ({ ...previous, mode: "LIST", lines: content.replace(/^﻿/, "") }));
  };
  const submit = async () => {
    if (!form.productId) { action.setError("Chọn sản phẩm thẻ."); return; }
    setSkipped([]);
    const body: Record<string, unknown> = {
      productId: Number(form.productId), mode: form.mode, ...(form.warehouseId ? { warehouseId: Number(form.warehouseId) } : {}),
      ...(form.providerId ? { providerId: Number(form.providerId) } : {}), ...(form.receivedDate ? { receivedDate: form.receivedDate } : {}), ...(form.notes.trim() ? { notes: form.notes.trim() } : {}),
    };
    if (form.mode === "RANGE") Object.assign(body, { prefix: form.prefix.trim(), start: Number(form.start), quantity: Number(form.quantity), padLength: Number(form.padLength || 0) });
    else body.lines = form.lines;
    try {
      const created = await action.run(async () => {
        try { return await api<BatchResult>("/cards/batches", { body }); }
        catch (cause) {
          const details = (cause as { details?: { skipped?: Array<{ uid: string; reason: string }> } }).details;
          if (details?.skipped) setSkipped(details.skipped);
          throw cause;
        }
      }, (value) => `Đã nhập lô ${value.batch.batchCode}: ${value.createdCount} thẻ mới${value.skipped.length ? `, bỏ qua ${value.skipped.length} dòng` : ""}.`);
      if (created) { setResult(created); setSkipped(created.skipped); setOpen(false); }
    } catch { /* handled by useAction */ }
  };
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="max-w-3xl text-sm text-muted-foreground">Thẻ vào hệ thống theo lô: mỗi UID chỉ tồn tại một lần trên toàn hệ thống, kể cả sau khi thẻ bị hủy. Nhập lại UID đã có sẽ bị bỏ qua và không tạo lô rỗng.</p>
      {canImport && <Button type="button" data-testid="button-open-import" onClick={() => { setOpen(true); action.setError(""); setSkipped([]); }}><PackagePlus className="mr-1.5 h-4 w-4" />Nhập lô thẻ</Button>}
    </div>
    {!canImport && <Hint>Nhập thẻ vào hệ thống do Super Admin (kho nền tảng) hoặc Đối tác (kho đối tác) thực hiện. Bãi nhận thẻ qua phiếu phân bổ ở mục Phân bổ thẻ.</Hint>}
    {!open && <Feedback error={action.error} notice={action.notice} />}
    {!open && skipped.length > 0 && <Panel title={`Dòng bị bỏ qua (${skipped.length})`} testId="panel-skipped">
      <ul className="max-h-48 space-y-0.5 overflow-y-auto text-xs">{skipped.map((row, index) => <li key={index}><span className="font-mono">{row.uid}</span>: {row.reason}</li>)}</ul>
    </Panel>}
    {result && !open && <p className="text-xs text-muted-foreground">Một số mã vừa tạo: <span className="font-mono">{result.sample.join(", ")}</span></p>}
    <DataTable testId="table-batches" rows={list.data?.items ?? []} rowKey={(row) => row.id} loading={list.loading} minWidth={900} empty="Chưa có lô thẻ nào." columns={[
      { header: "Mã lô", cell: (row) => <span className="font-mono text-xs font-semibold">{row.batchCode}</span> },
      { header: "Sản phẩm thẻ", cell: (row) => row.productName },
      { header: "Kho nhập", cell: (row) => row.warehouseName },
      { header: "Nhà cung cấp", cell: (row) => row.providerName ?? "—" },
      { header: "Khai báo", cell: (row) => fmtNumber(row.quantity), className: "text-right" },
      { header: "Thực nhập", cell: (row) => fmtNumber(row.receivedQuantity), className: "text-right" },
      { header: "Ngày nhận", cell: (row) => fmtDate(row.receivedDate) },
      { header: "Ghi chú", cell: (row) => <span className="text-xs text-muted-foreground">{row.notes ?? "—"}</span> },
    ]} />
    <Modal open={open} onClose={() => setOpen(false)} title="Nhập lô thẻ vào kho" size="lg"
      description="Tạo một thẻ, một dải số liên tiếp hoặc dán danh sách UID. UID phải đúng định dạng của sản phẩm thẻ."
      footer={<><Button type="button" variant="outline" onClick={() => setOpen(false)}>Hủy</Button><Button type="button" data-testid="button-submit-import" disabled={action.busy} onClick={() => void submit()}>{action.busy ? "Đang nhập…" : "Nhập kho"}</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Sản phẩm thẻ" required hint={product?.uidPattern ? `Định dạng UID: ${product.uidPattern}` : undefined}>
          <SelectInput testId="select-import-product" value={form.productId} onChange={(productId) => setForm({ ...form, productId, providerId: String(master?.products.find((item) => String(item.id) === productId)?.providerId ?? "") })}
            placeholder="Chọn sản phẩm thẻ" options={(master?.products ?? []).filter((item) => item.status === "active").map((item) => ({ value: item.id, label: `${item.name} · ${item.technologyName}` }))} />
        </Field>
        <Field label="Kho nhập" required>
          <SelectInput value={form.warehouseId} onChange={(warehouseId) => setForm({ ...form, warehouseId })} options={importTargets.map((warehouse) => ({ value: warehouse.id, label: warehouse.name }))} />
        </Field>
        <Field label="Nhà cung cấp"><SelectInput value={form.providerId} onChange={(providerId) => setForm({ ...form, providerId })} placeholder="Theo sản phẩm" options={(master?.providers ?? []).map((provider) => ({ value: provider.id, label: provider.name }))} /></Field>
        <Field label="Ngày nhận"><TextInput type="date" value={form.receivedDate} onChange={(event) => setForm({ ...form, receivedDate: event.target.value })} /></Field>
        <Field label="Cách nhập" required className="sm:col-span-2">
          <SelectInput testId="select-import-mode" value={form.mode} onChange={(mode) => setForm({ ...form, mode })} options={[{ value: "RANGE", label: "Dải số liên tiếp (tiền tố + số chạy)" }, { value: "LIST", label: "Danh sách UID (dán, quét đầu đọc hoặc tệp CSV)" }]} />
        </Field>
      </div>
      {form.mode === "RANGE"
        ? <div className="grid gap-3 sm:grid-cols-4">
          <Field label="Tiền tố"><TextInput data-testid="input-import-prefix" value={form.prefix} onChange={(event) => setForm({ ...form, prefix: event.target.value.toUpperCase() })} placeholder="VD: RES" /></Field>
          <Field label="Số bắt đầu" required><TextInput data-testid="input-import-start" type="number" min={0} value={form.start} onChange={(event) => setForm({ ...form, start: event.target.value })} /></Field>
          <Field label="Số lượng" required hint="Tối đa 500 thẻ mỗi lần."><TextInput data-testid="input-import-quantity" type="number" min={1} max={500} value={form.quantity} onChange={(event) => setForm({ ...form, quantity: event.target.value })} /></Field>
          <Field label="Độ dài số"><TextInput type="number" min={0} max={16} value={form.padLength} onChange={(event) => setForm({ ...form, padLength: event.target.value })} /></Field>
          {preview && <p className="text-xs text-muted-foreground sm:col-span-4">Sẽ tạo: <span className="font-mono">{preview}</span></p>}
        </div>
        : <Field label="Danh sách UID" required hint="Mỗi dòng một thẻ: UID, hoặc UID và số serial cách nhau bằng dấu phẩy. Một dòng là tạo thẻ đơn lẻ.">
          <TextArea data-testid="input-import-lines" rows={7} className="font-mono" value={form.lines} onChange={(event) => setForm({ ...form, lines: event.target.value })} placeholder={"04A1B2C3D4,SN-0001\n04A1B2C3D5,SN-0002"} />
          <span className="mt-1 flex items-center gap-2">
            <input ref={fileRef} type="file" accept=".csv,.txt,text/csv,text/plain" className="hidden" onChange={(event) => { void readFile(event.target.files?.[0]); event.target.value = ""; }} />
            <Button type="button" size="sm" variant="outline" onClick={() => fileRef.current?.click()}><Upload className="mr-1.5 h-3.5 w-3.5" />Chọn tệp CSV</Button>
            <span className="text-[11px] text-muted-foreground">Từ Excel: Lưu thành CSV rồi chọn tệp. Cột 1 là UID, cột 2 là serial.</span>
          </span>
        </Field>}
      <Field label="Ghi chú"><TextInput value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} /></Field>
      <Feedback error={action.error} />
      {skipped.length > 0 && <ul className="max-h-36 space-y-0.5 overflow-y-auto rounded-md border p-2 text-xs" data-testid="list-import-skipped">{skipped.map((row, index) => <li key={index}><span className="font-mono">{row.uid}</span>: {row.reason}</li>)}</ul>}
    </Modal>
  </div>;
}

type StocktakeReport = {
  warehouse: { name: string }; scannedCount: number; expectedCount: number; matchedCount: number;
  missing: Array<{ id: number; cardCode: string; uid: string; statusLabel: string }>;
  unexpected: Array<{ uid: string; cardCode: string | null; statusLabel: string; location: string | null }>;
};
function StocktakeTab({ warehouses }: { warehouses: Warehouse[] }) {
  const [warehouseId, setWarehouseId] = useState("");
  const [lines, setLines] = useState("");
  const [report, setReport] = useState<StocktakeReport | null>(null);
  const action = useAction();
  useEffect(() => { if (!warehouseId && warehouses.length === 1) setWarehouseId(String(warehouses[0].id)); }, [warehouses, warehouseId]);
  const run = async () => {
    if (!warehouseId) { action.setError("Chọn kho cần kiểm kê."); return; }
    const result = await action.run(() => api<StocktakeReport>("/cards/stocktake", { body: { warehouseId: Number(warehouseId), lines } }));
    if (result) setReport(result);
  };
  return <div className="grid gap-5 lg:grid-cols-[minmax(0,420px)_1fr]">
    <Panel title="Kiểm kê kho thẻ" description="Quét lần lượt các thẻ đang có trong kho bằng đầu đọc (mỗi lần quét xuống một dòng), rồi đối chiếu với sổ.">
      <div className="space-y-3">
        <Field label="Kho" required><SelectInput testId="select-stocktake-warehouse" value={warehouseId} onChange={setWarehouseId} placeholder="Chọn kho" options={warehouses.map((warehouse) => ({ value: warehouse.id, label: `${warehouse.name} (${warehouse.inStock} sẵn sàng)` }))} /></Field>
        <Field label="UID đã quét" hint="Mỗi dòng một UID, serial hoặc mã thẻ. Tối đa 5.000 thẻ một lần.">
          <TextArea data-testid="input-stocktake-lines" rows={10} className="font-mono" value={lines} onChange={(event) => setLines(event.target.value)} />
        </Field>
        <Feedback error={action.error} />
        <Button type="button" data-testid="button-run-stocktake" disabled={action.busy} onClick={() => void run()}><ClipboardList className="mr-1.5 h-4 w-4" />{action.busy ? "Đang đối chiếu…" : "Đối chiếu"}</Button>
      </div>
    </Panel>
    <Panel title="Kết quả đối chiếu" testId="panel-stocktake-result" description="Kiểm kê không tự đổi trạng thái thẻ. Thẻ thiếu cần được báo mất trong hồ sơ thẻ sau khi xác minh.">
      {!report ? <p className="text-sm text-muted-foreground">Chưa có kết quả.</p> : <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-sm">
          <div className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">Sổ ghi</p><p className="text-xl font-black">{report.expectedCount}</p></div>
          <div className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">Đã quét</p><p className="text-xl font-black">{report.scannedCount}</p></div>
          <div className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">Khớp</p><p className="text-xl font-black text-emerald-700">{report.matchedCount}</p></div>
          <div className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">Chênh lệch</p><p className={`text-xl font-black ${report.missing.length + report.unexpected.length ? "text-red-600" : ""}`}>{report.missing.length + report.unexpected.length}</p></div>
        </div>
        <div>
          <p className="mb-1 text-sm font-semibold">Có trong sổ nhưng không quét thấy ({report.missing.length})</p>
          {report.missing.length ? <ul className="space-y-0.5 text-sm">{report.missing.map((card) => <li key={card.id}><CardLink id={card.id} code={card.cardCode} /> <span className="font-mono text-xs text-muted-foreground">{card.uid}</span> · {card.statusLabel}</li>)}</ul> : <p className="text-sm text-muted-foreground">Không có.</p>}
        </div>
        <div>
          <p className="mb-1 text-sm font-semibold">Quét thấy nhưng không thuộc kho này ({report.unexpected.length})</p>
          {report.unexpected.length ? <ul className="space-y-0.5 text-sm">{report.unexpected.map((row) => <li key={row.uid}><span className="font-mono text-xs">{row.uid}</span> · {row.cardCode ? `${row.cardCode}, ${row.statusLabel}, đang ở ${row.location}` : row.statusLabel}</li>)}</ul> : <p className="text-sm text-muted-foreground">Không có.</p>}
        </div>
      </div>}
    </Panel>
  </div>;
}

function LedgerTab({ warehouses }: { warehouses: Warehouse[] }) {
  const [filters, setFilters] = useState({ q: "", type: "", warehouseId: "" });
  const [query, setQuery] = useState(filters);
  const [page, setPage] = useState(1);
  const list = useLoad<{ items: Array<{ id: number; cardId: number; cardCode: string; typeLabel: string; fromName: string | null; toName: string | null; referenceCode: string | null; note: string | null; actorName: string; createdAt: string }>; total: number; typeLabels: Record<string, string> }>(
    `/cards/stock-transactions${qs({ ...query, page, pageSize: 25 })}`);
  const apply = (patch: Partial<typeof filters>) => { const next = { ...filters, ...patch }; setFilters(next); setQuery(next); setPage(1); };
  return <div className="space-y-4">
    <form className="grid gap-2 rounded-xl border bg-card p-3 sm:grid-cols-4" onSubmit={(event) => { event.preventDefault(); setQuery(filters); setPage(1); }}>
      <TextInput value={filters.q} onChange={(event) => setFilters({ ...filters, q: event.target.value })} placeholder="Mã thẻ hoặc mã chứng từ" />
      <SelectInput ariaLabel="Loại giao dịch" value={filters.type} onChange={(type) => apply({ type })} placeholder="Mọi loại giao dịch" options={labelsToOptions(list.data?.typeLabels)} />
      <SelectInput ariaLabel="Kho" value={filters.warehouseId} onChange={(warehouseId) => apply({ warehouseId })} placeholder="Mọi kho" options={warehouses.map((warehouse) => ({ value: warehouse.id, label: warehouse.name }))} />
      <Button type="submit" variant="outline">Tìm</Button>
    </form>
    <LoadState loading={false} error={list.error} onRetry={list.reload} />
    <DataTable testId="table-ledger" rows={list.data?.items ?? []} rowKey={(row) => row.id} loading={list.loading} minWidth={980} empty="Chưa có giao dịch kho nào." columns={[
      { header: "Thời điểm", cell: (row) => <span className="text-xs">{fmtDateTime(row.createdAt)}</span> },
      { header: "Thẻ", cell: (row) => <CardLink id={row.cardId} code={row.cardCode} /> },
      { header: "Giao dịch", cell: (row) => <span className="font-medium">{row.typeLabel}</span> },
      { header: "Từ kho", cell: (row) => row.fromName ?? "—" },
      { header: "Đến kho", cell: (row) => row.toName ?? "—" },
      { header: "Chứng từ", cell: (row) => <span className="font-mono text-xs">{row.referenceCode ?? "—"}</span> },
      { header: "Người thực hiện", cell: (row) => row.actorName },
      { header: "Ghi chú", cell: (row) => <span className="text-xs text-muted-foreground">{row.note ?? "—"}</span> },
    ]} />
    <Pager page={page} pageSize={25} total={list.data?.total ?? 0} onPage={setPage} />
  </div>;
}

export default function CardInventoryPage() {
  const { base, isAdmin, isSite, isSuper } = useCardsRole();
  const [tab, setTab] = useQueryParam("tab", "cards");
  const warehouses = useLoad<Warehouses>("/cards/warehouses");
  const master = useLoad<Master>("/cards/master");
  const items = warehouses.data?.items ?? [];
  // Same order as the Card Inventory folder of the menu: batches, card list, warehouses, stock balances, stock ledger.
  const tabs = [
    { key: "batches", label: "Lô thẻ" }, { key: "cards", label: "Danh sách thẻ" }, { key: "warehouses", label: "Kho thẻ" }, { key: "balances", label: "Tồn kho" },
    ...(isAdmin ? [{ key: "ledger", label: "Giao dịch kho" }, { key: "stocktake", label: "Kiểm kê" }] : []),
  ];
  return <Page testId="page-cards-inventory" title={isSite ? "Kho thẻ của bãi" : "Kho thẻ"}
    description="Thẻ vật lý chưa cấp và đã cấp, theo từng kho. Kho thẻ tách khỏi việc cấp thẻ và gán thẻ: thẻ trong kho chưa thuộc về khách hàng hay xe nào."
    actions={isAdmin && <span className="flex flex-wrap gap-2">
      {isSite && <Button asChild variant="outline"><Link href={`${base}/distribution?tab=receive`}>Nhận thẻ về bãi</Link></Button>}
      <Button asChild variant="outline"><Link href={`${base}/distribution${isSuper ? "?tab=orders" : ""}`}>{isSite ? "Yêu cầu cấp phát thẻ" : "Phân bổ thẻ"}</Link></Button>
    </span>}>
    <Tabs tabs={tabs} value={tab} onChange={setTab} />
    <LoadState loading={false} error={warehouses.error} onRetry={warehouses.reload} />
    {tab === "cards" && <CardsTab warehouses={items} master={master.data} />}
    {tab === "warehouses" && <WarehousesTab warehouses={items} loading={warehouses.loading} />}
    {tab === "balances" && <BalancesTab warehouses={items} />}
    {tab === "batches" && <BatchesTab warehouses={items} master={master.data} onImported={warehouses.reload} />}
    {tab === "stocktake" && isAdmin && <StocktakeTab warehouses={items} />}
    {tab === "ledger" && isAdmin && <LedgerTab warehouses={items} />}
  </Page>;
}
