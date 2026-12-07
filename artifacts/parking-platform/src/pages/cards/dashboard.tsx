import { Link } from "wouter";
import { RefreshCw } from "lucide-react";
import {
  Button, DataTable, LoadState, Page, Panel, SiteSelect, Stat, StatusBadge, fmtMoney, fmtNumber, useCardsRole, useLoad, useSiteChoice, useSites,
} from "./shared";

type Dashboard = {
  scope: "GLOBAL" | "PARTNER" | "SITE";
  cards: { total: number; byStatus: Record<string, number>; labels: Record<string, string> };
  stock: Array<{ locationType: string; label: string; status: string; total: number }>;
  activeAssignments: number;
  entitlements: Array<{ entitlementType: string; label: string; total: number }>;
  expiringIn7Days: { entitlements: number; assignments: number };
  openRequests: number; openIncidents: number;
  distributionInFlight: Record<string, number>;
  accessToday: { byDecision: Record<string, number>; labels: Record<string, string> };
  feesThisMonth: Array<{ feeType: string; label: string; amount: number }>;
  depositsHeld: { count: number; amount: number };
  byLot: Array<{ siteId: number; name: string; inStock: number; activeCards: number; blockedCards: number; openRequests: number; openIncidents: number; syncVersion: number | null; syncStatus: string | null; syncStatusLabel: string | null }>;
};
type Summary = { pendingReview: number; manualOverridesToday: number; topRefusalReasons: Array<{ reasonCode: string; reasonLabel: string; total: number }> };

const SCOPE_LABEL = { GLOBAL: "Toàn hệ thống", PARTNER: "Các bãi của đối tác", SITE: "Bãi đang chọn" };

/** Screens of the module that have no menu entry of their own in this portal (the menus follow the design tree exactly). */
const SHORTCUTS: Record<string, Array<{ label: string; path: string }>> = {
  super_admin: [
    { label: "Kiểm kê kho thẻ", path: "/inventory?tab=stocktake" }, { label: "Chờ nhận về kho", path: "/distribution?tab=receive" },
    { label: "Cấp thẻ mới", path: "/issuance?tab=issue" }, { label: "Thẻ cư dân, khách vãng lai", path: "/assignments?tab=RESIDENT" },
    { label: "Khóa và mở khóa thẻ", path: "/lifecycle?tab=locks" }, { label: "Ngoại lệ ra vào chờ xử lý", path: "/access?tab=review" },
    { label: "Đầu đọc thẻ tại làn", path: "/readers" },
  ],
  partner_admin: [
    { label: "Quyền gửi xe và ra vào", path: "/entitlements" }, { label: "Phí thẻ và tiền đặt cọc", path: "/finance" },
    { label: "Danh mục và chính sách thẻ", path: "/catalog" }, { label: "Lịch sử phân bổ", path: "/distribution?tab=history" },
    { label: "Thu hồi, khóa và hủy thẻ", path: "/lifecycle?tab=returns" }, { label: "Ngoại lệ ra vào chờ xử lý", path: "/access?tab=review" },
  ],
  lot_admin: [
    { label: "Nhận thẻ về bãi", path: "/distribution?tab=receive" }, { label: "Yêu cầu cấp phát thẻ", path: "/distribution?tab=requests" },
    { label: "Quyền gửi xe và ra vào", path: "/entitlements" }, { label: "Thẻ mất, thẻ hỏng", path: "/lifecycle?tab=lost" },
    { label: "Hủy thẻ", path: "/lifecycle?tab=cancel" }, { label: "Phí thẻ và tiền đặt cọc", path: "/finance" },
    { label: "Chính sách và hồ sơ quyền", path: "/catalog" }, { label: "Đồng bộ thiết bị", path: "/access?tab=sync" }, { label: "Đầu đọc thẻ tại làn", path: "/readers" },
  ],
};
const DISTRIBUTION_LABELS: Record<string, string> = { SUBMITTED: "Chờ duyệt", APPROVED: "Chờ xuất kho", IN_TRANSIT: "Đang vận chuyển", RECEIVED: "Đã nhận, chờ hoàn tất" };

export default function CardDashboardPage() {
  const { base, isSite, role } = useCardsRole();
  const shortcuts = SHORTCUTS[role] ?? [];
  const { sites } = useSites();
  const [siteId, setSiteId] = useSiteChoice(sites);
  const query = siteId ? `?lotId=${siteId}` : "";
  const dashboard = useLoad<Dashboard>(`/cards/dashboard${query}`);
  const summary = useLoad<Summary>(`/cards/access/summary${query}`);
  const data = dashboard.data;
  const status = data?.cards.byStatus ?? {};
  const blocked = (status.SUSPENDED ?? 0) + (status.LOST ?? 0) + (status.DAMAGED ?? 0);
  const access = data?.accessToday.byDecision ?? {};
  const inFlight = Object.entries(data?.distributionInFlight ?? {});

  return <Page testId="page-cards-dashboard" title="Tổng quan thẻ"
    description="Thẻ vật lý, lần gán, quyền gửi xe và lượt quẹt thẻ trong phạm vi tài khoản. Số liệu lấy trực tiếp từ sổ thẻ dùng chung của nền tảng."
    actions={<>
      {!isSite && <div className="w-64"><SiteSelect sites={sites} value={siteId} onChange={setSiteId} allowAll /></div>}
      <Button type="button" variant="outline" onClick={() => { dashboard.reload(); summary.reload(); }}><RefreshCw className="mr-1.5 h-4 w-4" />Làm mới</Button>
    </>}>
    <LoadState loading={dashboard.loading && !data} error={dashboard.error} onRetry={dashboard.reload} />
    {data && <>
      <p className="text-xs text-muted-foreground">Phạm vi: <strong>{siteId ? "Bãi đang chọn" : SCOPE_LABEL[data.scope]}</strong></p>
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Tổng số thẻ" value={fmtNumber(data.cards.total)} href={`${base}/inventory`} />
        <Stat label="Trong kho, sẵn sàng cấp" value={fmtNumber(status.IN_STOCK ?? 0)} href={`${base}/inventory`} />
        <Stat label="Đang sử dụng" value={fmtNumber(status.ACTIVE ?? 0)} tone="good" hint={`${fmtNumber(data.activeAssignments)} lần gán đang hiệu lực`} href={`${base}/assignments`} />
        <Stat label="Tạm khóa, mất, hỏng" value={fmtNumber(blocked)} tone={blocked ? "bad" : undefined} href={`${base}/lifecycle`} />
        <Stat label="Yêu cầu cấp thẻ đang mở" value={fmtNumber(data.openRequests)} tone={data.openRequests ? "warn" : undefined} href={`${base}/issuance?tab=requests`} />
        <Stat label="Báo mất, báo hỏng chờ xác nhận" value={fmtNumber(data.openIncidents)} tone={data.openIncidents ? "warn" : undefined} href={`${base}/lifecycle`} />
        <Stat label="Quyền hết hạn trong 7 ngày" value={fmtNumber(data.expiringIn7Days.entitlements)} tone={data.expiringIn7Days.entitlements ? "warn" : undefined}
          hint={`${fmtNumber(data.expiringIn7Days.assignments)} lần gán sắp hết hạn`} href={`${base}/entitlements`} />
        <Stat label="Lượt chờ nhân viên xác nhận" value={fmtNumber(summary.data?.pendingReview ?? 0)} tone={summary.data?.pendingReview ? "warn" : undefined} href={`${base}/access?tab=review`} />
      </section>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Thẻ theo trạng thái" description="Trạng thái vật lý của thẻ, khác với trạng thái quyền gửi xe.">
          <ul className="space-y-2 text-sm">
            {Object.entries(data.cards.labels).map(([key, label]) => <li key={key} className="flex items-center justify-between gap-3">
              <StatusBadge status={key} label={label} />
              <span className="font-semibold tabular-nums">{fmtNumber(status[key] ?? 0)}</span>
            </li>)}
          </ul>
        </Panel>
        <Panel title="Lượt quẹt thẻ hôm nay" description="Mỗi lượt đều có quyết định và mã lý do do bộ máy quyết định ra vào trả về."
          actions={<Button asChild size="sm" variant="outline"><Link href={`${base}/access`}>Xem sự kiện</Link></Button>}>
          <div className="grid grid-cols-2 gap-3">
            {Object.entries(data.accessToday.labels).map(([key, label]) => <div key={key} className="rounded-lg border p-3">
              <StatusBadge status={key} label={label} />
              <p className="mt-1 text-xl font-black tabular-nums">{fmtNumber(access[key] ?? 0)}</p>
            </div>)}
          </div>
          {Boolean(summary.data?.topRefusalReasons.length) && <div className="mt-4">
            <p className="mb-1.5 text-xs font-semibold text-muted-foreground">Lý do từ chối nhiều nhất hôm nay</p>
            <ul className="space-y-1 text-sm">
              {summary.data!.topRefusalReasons.slice(0, 5).map((reason) => <li key={reason.reasonCode} className="flex justify-between gap-3">
                <span>{reason.reasonLabel} <span className="font-mono text-[10px] text-muted-foreground">{reason.reasonCode}</span></span>
                <span className="font-semibold tabular-nums">{reason.total}</span>
              </li>)}
            </ul>
          </div>}
        </Panel>
        <Panel title="Tồn kho theo cấp kho" description="Kho nền tảng, kho đối tác, kho bãi. Một thẻ chỉ nằm ở một kho tại một thời điểm."
          actions={<Button asChild size="sm" variant="outline"><Link href={`${base}/inventory?tab=warehouses`}>Xem kho</Link></Button>}>
          {data.stock.length
            ? <ul className="space-y-1.5 text-sm">{data.stock.map((row) => <li key={`${row.locationType}-${row.status}`} className="flex items-center justify-between gap-3">
              <span>{row.label} · <StatusBadge status={row.status} label={data.cards.labels[row.status]} /></span><span className="font-semibold tabular-nums">{fmtNumber(row.total)}</span>
            </li>)}</ul>
            : <p className="text-sm text-muted-foreground">Chưa có thẻ nào trong kho. Nhập lô thẻ ở mục Kho thẻ.</p>}
          {inFlight.length > 0 && <p className="mt-3 text-xs text-muted-foreground">Phiếu phân bổ đang chạy: {inFlight.map(([key, total]) => `${DISTRIBUTION_LABELS[key] ?? key} ${total}`).join(" · ")}</p>}
        </Panel>
        <Panel title="Quyền gửi xe đang hiệu lực" description="Thẻ chỉ mở barrier khi có lần gán và quyền gửi xe còn hiệu lực."
          actions={<Button asChild size="sm" variant="outline"><Link href={`${base}/entitlements`}>Xem quyền</Link></Button>}>
          {data.entitlements.length
            ? <ul className="space-y-1.5 text-sm">{data.entitlements.map((row) => <li key={row.entitlementType} className="flex justify-between gap-3"><span>{row.label}</span><span className="font-semibold tabular-nums">{fmtNumber(row.total)}</span></li>)}</ul>
            : <p className="text-sm text-muted-foreground">Chưa có quyền gửi xe nào đang hiệu lực.</p>}
          <div className="mt-4 grid grid-cols-2 gap-3 border-t pt-3 text-sm">
            <div><p className="text-xs text-muted-foreground">Tiền cọc đang giữ</p><p className="font-bold">{fmtMoney(data.depositsHeld.amount)} <span className="text-xs font-normal text-muted-foreground">({data.depositsHeld.count} thẻ)</span></p></div>
            <div><p className="text-xs text-muted-foreground">Phí thẻ tháng này</p><p className="font-bold">{fmtMoney(data.feesThisMonth.reduce((sum, row) => sum + row.amount, 0))}</p></div>
          </div>
        </Panel>
      </div>

      {shortcuts.length > 0 && <Panel title="Màn hình khác của module thẻ" description="Các màn hình mở từ bên trong trang nghiệp vụ, không có mục riêng trên menu." testId="panel-card-shortcuts">
        <div className="flex flex-wrap gap-2">
          {shortcuts.map((shortcut) => <Button key={shortcut.path} asChild size="sm" variant="outline"><Link href={`${base}${shortcut.path}`}>{shortcut.label}</Link></Button>)}
        </div>
      </Panel>}

      {data.byLot.length > 1 && <Panel title="Theo bãi xe" description="Phiên bản gói đồng bộ là bản quyền thẻ gần nhất đã tạo cho Local Core của bãi.">
        <DataTable rows={data.byLot} rowKey={(row) => row.siteId} minWidth={820} columns={[
          { header: "Bãi xe", cell: (row) => <span className="font-medium">{row.name}</span> },
          { header: "Trong kho", cell: (row) => fmtNumber(row.inStock), className: "text-right" },
          { header: "Đang dùng", cell: (row) => fmtNumber(row.activeCards), className: "text-right" },
          { header: "Khóa/mất/hỏng", cell: (row) => fmtNumber(row.blockedCards), className: "text-right" },
          { header: "Yêu cầu mở", cell: (row) => fmtNumber(row.openRequests), className: "text-right" },
          { header: "Sự cố mở", cell: (row) => fmtNumber(row.openIncidents), className: "text-right" },
          { header: "Gói đồng bộ", cell: (row) => row.syncVersion ? <span>v{row.syncVersion} <StatusBadge status={row.syncStatus} label={row.syncStatusLabel} /></span> : <span className="text-muted-foreground">Chưa tạo</span> },
        ]} />
      </Panel>}
    </>}
  </Page>;
}
