import { useEffect, useMemo, useState } from "react";
import { ArrowRight, Send, Truck } from "lucide-react";
import { askText } from "@/components/prompt-dialog";
import {
  api, Button, CardLink, DataTable, Feedback, Field, Hint, LoadState, Modal, Page, Pager, SelectInput, StatusBadge, Tabs, TextArea, TextInput,
  fmtDate, fmtDateTime, fmtNumber, labelsToOptions, qs, useAction, useCardsRole, useLoad, useQueryParam,
} from "./shared";

/**
 * Card Distribution: moving cards between warehouse levels with a document that goes
 * DRAFT → SUBMITTED → APPROVED → IN_TRANSIT → RECEIVED → COMPLETED. A card only changes
 * warehouse when the receiving side confirms; shortages and damaged cards are recorded there.
 */
type Order = {
  id: number; orderCode: string; orderType: string; orderTypeLabel: string; fromWarehouseId: number; toWarehouseId: number; fromWarehouseName: string; toWarehouseName: string;
  productId: number | null; productName: string | null; requestedQuantity: number; shippedQuantity: number | null; receivedQuantity: number | null; status: string; statusLabel: string;
  deliveryDate: string | null; discrepancyNote: string | null; rejectionReason: string | null; notes: string | null; createdAt: string;
  approvedAt: string | null; shippedAt: string | null; receivedAt: string | null; completedAt: string | null; canSupply: boolean; canReceive: boolean;
};
type OrderDetail = Order & {
  fromWarehouse: { id: number; name: string; typeLabel: string }; toWarehouse: { id: number; name: string; typeLabel: string };
  items: Array<{ id: number; cardId: number; cardCode: string; uid: string; itemStatus: string; receivedNote: string | null; cardStatus: string; cardStatusLabel: string }>;
};
type WarehouseOption = { id: number; name: string; locationType: string; typeLabel: string; inStock?: number };
type Warehouses = { items: WarehouseOption[]; requestTargets: WarehouseOption[] };

const LEVEL: Record<string, number> = { PLATFORM: 0, PARTNER: 1, SITE: 2 };
const FLOW = ["DRAFT", "SUBMITTED", "APPROVED", "IN_TRANSIT", "RECEIVED", "COMPLETED"];
const ITEM_LABELS: Record<string, string> = { PENDING: "Chờ nhận", RECEIVED: "Đã nhận", MISSING: "Thiếu", DAMAGED: "Hỏng" };

function CreateOrderModal({ open, onClose, onCreated, warehouses, products, canPush, initialType }: {
  open: boolean; onClose: () => void; onCreated: (code: string) => void; warehouses: Warehouses | null;
  products: Array<{ id: number; name: string; status: string }>; canPush: boolean; initialType: "ALLOCATION_REQUEST" | "DISTRIBUTION";
}) {
  const { isSuper } = useCardsRole();
  const mine = warehouses?.items ?? [];
  const all = useMemo(() => [...(warehouses?.items ?? []), ...(warehouses?.requestTargets ?? [])], [warehouses]);
  const [form, setForm] = useState<{ orderType: string; fromWarehouseId: string; toWarehouseId: string; productId: string; requestedQuantity: string; deliveryDate: string; notes: string }>(
    { orderType: isSuper ? "DISTRIBUTION" : initialType, fromWarehouseId: "", toWarehouseId: "", productId: "", requestedQuantity: "10", deliveryDate: "", notes: "" });
  const action = useAction();
  const isRequest = form.orderType === "ALLOCATION_REQUEST";
  const to = all.find((warehouse) => String(warehouse.id) === form.toWarehouseId);
  const from = all.find((warehouse) => String(warehouse.id) === form.fromWarehouseId);
  // A request is raised by the receiving level towards a higher level; a distribution is pushed from a warehouse the account manages.
  const toOptions = isRequest ? mine.filter((warehouse) => warehouse.locationType !== "PLATFORM") : all.filter((warehouse) => !from || (warehouse.id !== from.id && LEVEL[warehouse.locationType] !== LEVEL[from.locationType]));
  const fromOptions = isRequest ? all.filter((warehouse) => !to || LEVEL[warehouse.locationType] < LEVEL[to.locationType]) : mine;
  const onlyTo = isRequest && toOptions.length === 1 ? String(toOptions[0].id) : "";
  const onlyFrom = !isRequest && fromOptions.length === 1 ? String(fromOptions[0].id) : "";
  useEffect(() => {
    if (!open) return;
    setForm((previous) => {
      if (onlyTo && !previous.toWarehouseId) return { ...previous, toWarehouseId: onlyTo };
      if (onlyFrom && !previous.fromWarehouseId) return { ...previous, fromWarehouseId: onlyFrom };
      return previous;
    });
  }, [open, onlyTo, onlyFrom]);
  const submit = async (send: boolean) => {
    if (!form.fromWarehouseId || !form.toWarehouseId) { action.setError("Chọn kho xuất và kho nhận."); return; }
    if (!(Number(form.requestedQuantity) >= 1)) { action.setError("Nhập số lượng thẻ."); return; }
    const created = await action.run(() => api<{ orderCode: string }>("/cards/distribution", { body: {
      orderType: form.orderType, fromWarehouseId: Number(form.fromWarehouseId), toWarehouseId: Number(form.toWarehouseId), requestedQuantity: Number(form.requestedQuantity), submit: send,
      ...(form.productId ? { productId: Number(form.productId) } : {}), ...(form.deliveryDate ? { deliveryDate: form.deliveryDate } : {}), ...(form.notes.trim() ? { notes: form.notes.trim() } : {}),
    } }));
    if (created) { onCreated(created.orderCode); onClose(); }
  };
  return <Modal open={open} onClose={onClose} title={isRequest ? "Yêu cầu cấp phát thẻ" : "Tạo phiếu phân bổ thẻ"} size="lg"
    description="Mã phiếu được sinh tự động. Thẻ cụ thể được kho xuất chọn khi duyệt phiếu."
    footer={<>
      <Button type="button" variant="outline" onClick={onClose}>Hủy</Button>
      <Button type="button" variant="outline" disabled={action.busy} onClick={() => void submit(false)}>Lưu nháp</Button>
      <Button type="button" data-testid="button-submit-order" disabled={action.busy} onClick={() => void submit(true)}><Send className="mr-1.5 h-4 w-4" />Gửi phiếu</Button>
    </>}>
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Loại phiếu" required className="sm:col-span-2">
        <SelectInput testId="select-order-type" value={form.orderType} onChange={(orderType) => setForm({ ...form, orderType, fromWarehouseId: "", toWarehouseId: "" })} options={[
          ...(isSuper ? [] : [{ value: "ALLOCATION_REQUEST", label: "Yêu cầu cấp phát (kho của tôi xin thẻ từ kho cấp trên)" }]),
          ...(canPush ? [{ value: "DISTRIBUTION", label: "Phiếu phân bổ (xuất thẻ từ kho của tôi sang kho khác)" }] : []),
        ]} />
      </Field>
      <Field label="Kho xuất" required hint={isRequest ? "Kho cấp trên sẽ duyệt và chọn thẻ." : undefined}>
        <SelectInput testId="select-from-warehouse" value={form.fromWarehouseId} onChange={(fromWarehouseId) => setForm({ ...form, fromWarehouseId })} placeholder="Chọn kho xuất"
          options={fromOptions.map((warehouse) => ({ value: warehouse.id, label: `${warehouse.name} (${warehouse.typeLabel}${warehouse.inStock === undefined ? "" : `, còn ${warehouse.inStock}`})` }))} />
      </Field>
      <Field label="Kho nhận" required>
        <SelectInput testId="select-to-warehouse" value={form.toWarehouseId} onChange={(toWarehouseId) => setForm({ ...form, toWarehouseId })} placeholder="Chọn kho nhận"
          options={toOptions.map((warehouse) => ({ value: warehouse.id, label: `${warehouse.name} (${warehouse.typeLabel})` }))} />
      </Field>
      <Field label="Sản phẩm thẻ" hint="Bỏ trống: kho xuất được chọn bất kỳ sản phẩm nào.">
        <SelectInput testId="select-order-product" value={form.productId} onChange={(productId) => setForm({ ...form, productId })} placeholder="Mọi sản phẩm" options={products.filter((product) => product.status === "active").map((product) => ({ value: product.id, label: product.name }))} />
      </Field>
      <Field label="Số lượng" required><TextInput data-testid="input-order-quantity" type="number" min={1} max={5000} value={form.requestedQuantity} onChange={(event) => setForm({ ...form, requestedQuantity: event.target.value })} /></Field>
      <Field label="Ngày giao dự kiến"><TextInput type="date" value={form.deliveryDate} onChange={(event) => setForm({ ...form, deliveryDate: event.target.value })} /></Field>
      <Field label="Ghi chú"><TextInput value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} /></Field>
    </div>
    <Hint>Đường đi hợp lệ: kho nền tảng xuống kho đối tác hoặc kho bãi, kho đối tác xuống kho bãi của chính đối tác, và chiều trả ngược lên. Không chuyển ngang giữa hai đối tác hoặc hai bãi.</Hint>
    <Feedback error={action.error} />
  </Modal>;
}

function OrderModal({ orderId, onClose, onChanged }: { orderId: number | null; onClose: () => void; onChanged: () => void }) {
  const detail = useLoad<OrderDetail>(orderId ? `/cards/distribution/${orderId}` : null);
  const action = useAction(() => { detail.reload(); onChanged(); });
  const [pick, setPick] = useState({ quantity: "", lines: "" });
  const [deliveryDate, setDeliveryDate] = useState("");
  const [marks, setMarks] = useState<Record<number, "MISSING" | "DAMAGED">>({});
  const [note, setNote] = useState("");
  const order = detail.data;
  useEffect(() => { setPick({ quantity: "", lines: "" }); setMarks({}); setNote(""); setDeliveryDate(""); action.setError(""); action.setNotice(""); }, [orderId]); // eslint-disable-line react-hooks/exhaustive-deps
  const post = (path: string, body: unknown, success: string) => action.run(() => api(`/cards/distribution/${orderId}/${path}`, { body: body ?? {} }), success);
  const withReason = async (path: string, prompt: string, success: string) => {
    const reason = await askText(prompt);
    if (reason) await post(path, { reason }, success);
  };
  const missing = Object.entries(marks).filter(([, mark]) => mark === "MISSING").map(([id]) => Number(id));
  const damaged = Object.entries(marks).filter(([, mark]) => mark === "DAMAGED").map(([id]) => Number(id));
  const step = order ? FLOW.indexOf(order.status) : -1;

  return <Modal open={orderId !== null} onClose={onClose} size="xl" title={order ? `${order.orderTypeLabel} ${order.orderCode}` : "Phiếu phân bổ"}
    description={order ? `${order.fromWarehouse.name} (${order.fromWarehouse.typeLabel}) sang ${order.toWarehouse.name} (${order.toWarehouse.typeLabel})` : undefined}>
    <LoadState loading={detail.loading && !order} error={detail.error} onRetry={detail.reload} />
    {order && <div className="space-y-4" data-testid="order-detail">
      <ol className="flex flex-wrap items-center gap-1 text-xs">
        {FLOW.map((status, index) => <li key={status} className="flex items-center gap-1">
          <span className={`rounded-full px-2 py-1 font-semibold ${step === index ? "bg-emerald-600 text-white" : step > index ? "bg-emerald-100 text-emerald-800" : "bg-muted text-muted-foreground"}`}>
            {{ DRAFT: "Nháp", SUBMITTED: "Chờ duyệt", APPROVED: "Đã duyệt", IN_TRANSIT: "Đang vận chuyển", RECEIVED: "Đã nhận", COMPLETED: "Hoàn tất" }[status]}
          </span>
          {index < FLOW.length - 1 && <ArrowRight className="h-3 w-3 text-muted-foreground" />}
        </li>)}
        {step < 0 && <li><StatusBadge status={order.status} label={order.statusLabel} /></li>}
      </ol>
      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
        <div><dt className="text-xs text-muted-foreground">Sản phẩm thẻ</dt><dd className="font-medium">{order.productName ?? "Mọi sản phẩm"}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Yêu cầu / xuất / thực nhận</dt><dd className="font-medium">{order.requestedQuantity} / {order.shippedQuantity ?? "—"} / {order.receivedQuantity ?? "—"}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Ngày giao</dt><dd className="font-medium">{fmtDate(order.deliveryDate)}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Tạo lúc</dt><dd>{fmtDateTime(order.createdAt)}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Duyệt / xuất kho</dt><dd>{fmtDateTime(order.approvedAt)} / {fmtDateTime(order.shippedAt)}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Nhận / hoàn tất</dt><dd>{fmtDateTime(order.receivedAt)} / {fmtDateTime(order.completedAt)}</dd></div>
        {order.notes && <div className="sm:col-span-3"><dt className="text-xs text-muted-foreground">Ghi chú</dt><dd className="whitespace-pre-line">{order.notes}</dd></div>}
        {order.discrepancyNote && <div className="sm:col-span-3"><dt className="text-xs text-muted-foreground">Chênh lệch khi nhận</dt><dd className="font-medium text-red-700">{order.discrepancyNote}</dd></div>}
        {order.rejectionReason && <div className="sm:col-span-3"><dt className="text-xs text-muted-foreground">Lý do từ chối/hủy</dt><dd className="font-medium text-red-700">{order.rejectionReason}</dd></div>}
      </dl>
      <Feedback error={action.error} notice={action.notice} />

      {order.status === "DRAFT" && (order.canSupply || order.canReceive) && <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={action.busy} onClick={() => void post("submit", {}, "Đã gửi phiếu, chờ kho xuất duyệt.")}>Gửi duyệt</Button>
        <Button type="button" variant="outline" disabled={action.busy} onClick={() => void withReason("cancel", "Lý do hủy phiếu (tối thiểu 5 ký tự):", "Đã hủy phiếu.")}>Hủy phiếu</Button>
      </div>}

      {order.status === "SUBMITTED" && order.canSupply && <div className="space-y-3 rounded-xl border p-4">
        <p className="text-sm font-semibold">Duyệt và chọn thẻ xuất kho</p>
        <div className="grid gap-3 sm:grid-cols-[180px_1fr]">
          <Field label="Số lượng duyệt" hint="Hệ thống tự lấy thẻ Trong kho theo thứ tự."><TextInput data-testid="input-approve-quantity" type="number" min={1} value={pick.quantity} placeholder={String(order.requestedQuantity)} onChange={(event) => setPick({ ...pick, quantity: event.target.value })} /></Field>
          <Field label="Hoặc chọn thẻ cụ thể" hint="Dán hoặc quét UID, serial hay mã thẻ, mỗi dòng một thẻ. Có danh sách thì bỏ qua số lượng.">
            <TextArea data-testid="input-approve-lines" rows={3} className="font-mono" value={pick.lines} onChange={(event) => setPick({ ...pick, lines: event.target.value })} />
          </Field>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" data-testid="button-approve-order" disabled={action.busy}
            onClick={() => void post("approve", { ...(pick.lines.trim() ? { lines: pick.lines } : pick.quantity ? { quantity: Number(pick.quantity) } : {}) }, "Đã duyệt. Thẻ được giữ chỗ cho phiếu này.")}>Duyệt phiếu</Button>
          <Button type="button" variant="outline" disabled={action.busy} onClick={() => void withReason("reject", "Lý do từ chối (tối thiểu 5 ký tự):", "Đã từ chối phiếu.")}>Từ chối</Button>
        </div>
      </div>}
      {order.status === "SUBMITTED" && !order.canSupply && order.canReceive && <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm text-muted-foreground">Đang chờ kho xuất duyệt.</p>
        <Button type="button" size="sm" variant="outline" disabled={action.busy} onClick={() => void withReason("cancel", "Lý do hủy yêu cầu (tối thiểu 5 ký tự):", "Đã hủy yêu cầu.")}>Hủy yêu cầu</Button>
      </div>}

      {order.status === "APPROVED" && order.canSupply && <div className="flex flex-wrap items-end gap-2 rounded-xl border p-4">
        <Field label="Ngày chuyển"><TextInput type="date" value={deliveryDate} onChange={(event) => setDeliveryDate(event.target.value)} /></Field>
        <Button type="button" data-testid="button-ship-order" disabled={action.busy} onClick={() => void post("ship", deliveryDate ? { deliveryDate } : {}, "Đã xác nhận xuất kho. Thẻ đổi kho khi bên nhận xác nhận.")}><Truck className="mr-1.5 h-4 w-4" />Xác nhận xuất kho</Button>
        <Button type="button" variant="outline" disabled={action.busy} onClick={() => void withReason("cancel", "Lý do hủy phiếu (tối thiểu 5 ký tự):", "Đã hủy phiếu và trả thẻ về trạng thái Trong kho.")}>Hủy phiếu</Button>
      </div>}
      {order.status === "APPROVED" && !order.canSupply && <p className="text-sm text-muted-foreground">Đã duyệt, đang chờ kho xuất giao thẻ.</p>}

      {order.status === "IN_TRANSIT" && order.canReceive && <div className="space-y-3 rounded-xl border p-4">
        <p className="text-sm font-semibold">Xác nhận nhận thẻ</p>
        <p className="text-xs text-muted-foreground">Đánh dấu thẻ thiếu hoặc hỏng ở bảng dưới. Thẻ thiếu được ghi mất tại kho xuất, thẻ hỏng vào kho nhận với trạng thái Hỏng.</p>
        {(missing.length > 0 || damaged.length > 0) && <Field label="Lý do chênh lệch" required><TextInput data-testid="input-receive-note" value={note} onChange={(event) => setNote(event.target.value)} placeholder="VD: Thiếu 1 thẻ trong hộp" /></Field>}
        <Button type="button" data-testid="button-receive-order" disabled={action.busy}
          onClick={() => void post("receive", { missingCardIds: missing, damagedCardIds: damaged, ...(note.trim() ? { note: note.trim() } : {}) }, "Đã xác nhận nhận thẻ. Thẻ đã vào kho nhận.")}>
          Xác nhận đã nhận {order.items.length - missing.length - damaged.length}/{order.items.length} thẻ
        </Button>
      </div>}
      {order.status === "IN_TRANSIT" && !order.canReceive && <p className="text-sm text-muted-foreground">Đang vận chuyển, chờ kho nhận xác nhận.</p>}

      {order.status === "RECEIVED" && (order.canSupply || order.canReceive) && <Button type="button" data-testid="button-complete-order" disabled={action.busy} onClick={() => void post("complete", {}, "Đã hoàn tất phiếu.")}>Hoàn tất phiếu</Button>}

      <DataTable rows={order.items} rowKey={(row) => row.id} minWidth={720} empty="Chưa chọn thẻ. Thẻ được chọn khi kho xuất duyệt phiếu." columns={[
        { header: "Mã thẻ", cell: (row) => <CardLink id={row.cardId} code={row.cardCode} /> },
        { header: "UID", cell: (row) => <span className="font-mono text-xs">{row.uid}</span> },
        { header: "Kết quả nhận", cell: (row) => <StatusBadge status={row.itemStatus === "PENDING" ? "PENDING" : row.itemStatus === "RECEIVED" ? "RECEIVED" : row.itemStatus === "MISSING" ? "MISSING" : "DAMAGED"} label={ITEM_LABELS[row.itemStatus] ?? row.itemStatus} /> },
        { header: "Trạng thái thẻ", cell: (row) => <StatusBadge status={row.cardStatus} label={row.cardStatusLabel} /> },
        ...(order.status === "IN_TRANSIT" && order.canReceive ? [{ header: "Đánh dấu", cell: (row: OrderDetail["items"][number]) => <SelectInput ariaLabel={`Kết quả nhận ${row.cardCode}`} testId={`select-receive-${row.cardId}`} value={marks[row.cardId] ?? ""}
          onChange={(value) => setMarks((previous) => { const next = { ...previous }; if (value) next[row.cardId] = value as "MISSING" | "DAMAGED"; else delete next[row.cardId]; return next; })}
          placeholder="Đủ, còn tốt" options={[{ value: "MISSING", label: "Thiếu" }, { value: "DAMAGED", label: "Hỏng" }]} className="h-8 w-36" /> }] : []),
        { header: "Ghi chú", cell: (row) => <span className="text-xs text-muted-foreground">{row.receivedNote ?? "—"}</span> },
      ]} />
    </div>}
  </Modal>;
}

/**
 * The page follows the Card Distribution menu: open allocation requests, open distribution orders, shipments waiting
 * for this account to confirm receipt, and the closed history. Each tab is a filter on the same document list.
 */
const TAB_FILTERS: Record<string, { orderType?: string; stage?: string; direction?: string; status?: string }> = {
  requests: { orderType: "ALLOCATION_REQUEST", stage: "open" },
  orders: { orderType: "DISTRIBUTION", stage: "open" },
  receive: { direction: "in", status: "IN_TRANSIT" },
  history: { stage: "closed" },
};
const OPEN_STATUSES = ["DRAFT", "SUBMITTED", "APPROVED", "IN_TRANSIT", "RECEIVED"];
const CLOSED_STATUSES = ["COMPLETED", "REJECTED", "CANCELLED"];
const EMPTY_TEXT: Record<string, string> = {
  requests: "Chưa có yêu cầu cấp phát nào đang mở. Kho cấp dưới gửi yêu cầu để xin thẻ từ kho cấp trên.",
  orders: "Chưa có phiếu phân bổ nào đang chạy.",
  receive: "Không có lô thẻ nào đang trên đường về kho của bạn.",
  history: "Chưa có phiếu nào đã hoàn tất, bị từ chối hoặc bị hủy.",
};

export default function CardDistributionPage() {
  const { isSuper, isPartner, isSite, isAdmin } = useCardsRole();
  const [rawTab, setTab] = useQueryParam("tab", "requests");
  const tab = TAB_FILTERS[rawTab] ? rawTab : "requests";
  const [status, setStatus] = useQueryParam("status", "");
  const [direction, setDirection] = useQueryParam("direction", "");
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState<"ALLOCATION_REQUEST" | "DISTRIBUTION" | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const [notice, setNotice] = useState("");
  const filter = TAB_FILTERS[tab];
  const allowedStatuses = tab === "history" ? CLOSED_STATUSES : tab === "receive" ? [] : OPEN_STATUSES;
  const statusFilter = filter.status ?? (allowedStatuses.includes(status) ? status : "");
  const list = useLoad<{ items: Order[]; total: number; statusLabels: Record<string, string>; tabCounts: { requests: number; orders: number; receive: number } }>(
    `/cards/distribution${qs({ orderType: filter.orderType, stage: filter.stage, direction: filter.direction ?? direction, status: statusFilter, page, pageSize: 25 })}`);
  const warehouses = useLoad<Warehouses>("/cards/warehouses");
  const master = useLoad<{ products: Array<{ id: number; name: string; status: string }> }>("/cards/master");
  const waiting = (list.data?.items ?? []).filter((order) => (order.status === "SUBMITTED" && order.canSupply) || (order.status === "IN_TRANSIT" && order.canReceive)).length;
  const counts = list.data?.tabCounts;
  const createType = isSuper || tab === "orders" ? "DISTRIBUTION" : "ALLOCATION_REQUEST";
  const createLabel = createType === "DISTRIBUTION" ? (isPartner ? "Phân bổ thẻ cho bãi" : "Tạo phiếu phân bổ") : "Yêu cầu cấp phát thẻ";
  const changeTab = (next: string) => { setStatus(""); setTab(next); setPage(1); };
  return <Page testId="page-cards-distribution" title="Phân bổ thẻ"
    description="Chuyển thẻ từ kho cấp trên xuống kho cấp dưới: kho nền tảng, kho đối tác, kho bãi. Vị trí kho của từng thẻ chỉ đổi khi bên nhận xác nhận đã nhận."
    actions={isAdmin && <Button type="button" data-testid="button-new-order" onClick={() => setCreating(createType)}><Send className="mr-1.5 h-4 w-4" />{createLabel}</Button>}>
    <Tabs tabs={[
      { key: "requests", label: "Yêu cầu cấp phát", count: counts?.requests },
      { key: "orders", label: isSite ? "Phiếu phân bổ" : "Phiếu phân bổ đang chạy", count: counts?.orders },
      { key: "receive", label: "Chờ nhận về kho", count: counts?.receive },
      { key: "history", label: "Lịch sử phân bổ" },
    ]} value={tab} onChange={changeTab} />
    <div className="flex flex-wrap items-center gap-3">
      {allowedStatuses.length > 0 && <div className="w-56"><SelectInput testId="select-order-status" ariaLabel="Trạng thái phiếu" value={statusFilter} onChange={(next) => { setStatus(next); setPage(1); }} placeholder="Mọi trạng thái"
        options={allowedStatuses.map((value) => ({ value, label: list.data?.statusLabels[value] ?? value }))} /></div>}
      {!isSuper && tab !== "receive" && <div className="w-56"><SelectInput testId="select-order-direction" ariaLabel="Chiều phiếu" value={direction} onChange={(next) => { setDirection(next); setPage(1); }} placeholder="Mọi chiều"
        options={[{ value: "in", label: "Về kho của tôi" }, { value: "out", label: "Xuất từ kho của tôi" }]} /></div>}
      {waiting > 0 && <p className="text-sm font-semibold text-amber-700" data-testid="text-orders-waiting">{waiting} phiếu đang chờ bạn xử lý</p>}
    </div>
    {notice && <p role="status" className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">{notice}</p>}
    <LoadState loading={false} error={list.error} onRetry={list.reload} />
    <DataTable testId="table-orders" rows={list.data?.items ?? []} rowKey={(row) => row.id} loading={list.loading} minWidth={1080}
      empty={EMPTY_TEXT[tab]} columns={[
        { header: "Mã phiếu", cell: (row) => <button type="button" data-testid={`link-order-${row.id}`} onClick={() => setOpenId(row.id)} className="font-mono text-xs font-semibold text-emerald-800 hover:underline">{row.orderCode}</button> },
        { header: "Loại", cell: (row) => row.orderTypeLabel },
        { header: "Kho xuất", cell: (row) => row.fromWarehouseName },
        { header: "Kho nhận", cell: (row) => row.toWarehouseName },
        { header: "Sản phẩm", cell: (row) => row.productName ?? "Mọi sản phẩm" },
        { header: "Yêu cầu", cell: (row) => fmtNumber(row.requestedQuantity), className: "text-right" },
        { header: "Xuất", cell: (row) => row.shippedQuantity ?? "—", className: "text-right" },
        { header: "Nhận", cell: (row) => row.receivedQuantity ?? "—", className: "text-right" },
        { header: "Trạng thái", cell: (row) => <StatusBadge status={row.status} label={row.statusLabel} testId={`status-order-${row.id}`} /> },
        { header: tab === "history" ? "Kết thúc lúc" : "Tạo lúc", cell: (row) => <span className="text-xs text-muted-foreground">{fmtDateTime(tab === "history" ? row.completedAt ?? row.createdAt : row.createdAt)}</span> },
        { header: "", className: "text-right", cell: (row) => <Button type="button" size="sm" variant="outline" onClick={() => setOpenId(row.id)}>
          {(row.status === "SUBMITTED" && row.canSupply) ? "Duyệt" : (row.status === "APPROVED" && row.canSupply) ? "Xuất kho" : (row.status === "IN_TRANSIT" && row.canReceive) ? "Nhận thẻ" : "Chi tiết"}
        </Button> },
      ]} />
    <Pager page={page} pageSize={25} total={list.data?.total ?? 0} onPage={setPage} />
    {creating && <CreateOrderModal key={creating} open onClose={() => setCreating(null)} initialType={creating} warehouses={warehouses.data} products={master.data?.products ?? []} canPush={isSuper || isPartner || isAdmin}
      onCreated={(code) => { setNotice(`Đã tạo phiếu ${code}.`); list.reload(); }} />}
    <OrderModal orderId={openId} onClose={() => setOpenId(null)} onChanged={() => { list.reload(); warehouses.reload(); }} />
  </Page>;
}
