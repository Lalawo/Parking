import { useState } from "react";
import { Link } from "wouter";
import { CheckCircle2, RefreshCw, ScanLine, XCircle } from "lucide-react";
import {
  api, Button, CardLink, DataTable, Feedback, Field, Hint, LoadState, Modal, Page, Pager, Panel, SelectInput, SiteSelect, Stat, StatusBadge, Tabs, TextArea, TextInput,
  fmtDateTime, fmtNumber, labelsToOptions, laneLabel, qs, useAction, useCardsRole, useLoad, useQueryParam, useSiteChoice, useSites, type CardSite,
} from "./shared";

/**
 * Card Access Monitoring: every read at a lane with the engine's decision and reason, the refused and pending
 * reads an operator still has to settle, manual overrides, and the offline snapshots delivered to Local Core.
 */
export type AccessEventRow = {
  id: number; eventId: string; occurredAt: string; lotName: string; lane: string | null; direction: string; directionLabel: string; credentialType: string; credentialLabel: string;
  credentialHint: string | null; cardId: number | null; cardCode: string | null; plateNumber: string | null; anprConfidence: number | null; source: string; sourceLabel: string;
  decision: string; decisionLabel: string; reasonCode: string; reasonLabel: string; operatorName: string | null; reviewable: boolean;
};
type EventList = {
  items: AccessEventRow[]; total: number; page: number; pageSize: number; byDecision: Record<string, number>;
  shift: { openedAt: string; open: boolean } | null;
  labels: { decisions: Record<string, string>; reasons: Record<string, string>; directions: Record<string, string>; sources: Record<string, string> };
};
type EventDetail = AccessEventRow & {
  message: string; policyVersion: string | null; receivedAt: string; imageReference: string | null;
  checks: Array<{ key: string; ok: boolean; detail: string }>;
  decisions: Array<{ id: number; decision: string; decisionLabel: string; reasonLabel: string; reasonText: string | null; policyVersion: string | null; entitlementCode: string | null; decidedBy: string | null; overrideReason: string | null; createdAt: string; manual: boolean }>;
  card: { id: number; cardCode: string; status: string } | null;
};
export type EventPreset = "all" | "denied" | "review" | "overrides" | "shift";
const PRESET_DECISION: Record<EventPreset, string> = { all: "", denied: "DENIED", review: "REVIEW", overrides: "MANUAL_OVERRIDE", shift: "" };

export function EventDetailModal({ eventId, onClose, onResolved }: { eventId: string | null; onClose: () => void; onResolved: () => void }) {
  const detail = useLoad<EventDetail>(eventId ? `/cards/access/events/${eventId}` : null);
  const [reason, setReason] = useState("");
  const action = useAction(() => { detail.reload(); onResolved(); });
  const data = detail.data;
  const resolve = async (decision: "MANUAL_OVERRIDE" | "DENIED") => {
    if (reason.trim().length < 3) { action.setError("Nhập lý do, tối thiểu 3 ký tự."); return; }
    const done = await action.run(() => api(`/cards/access/events/${eventId}/resolve`, { body: { decision, reason: reason.trim() } }),
      decision === "MANUAL_OVERRIDE" ? "Đã cho xe qua thủ công. Quyết định được ghi kèm tên và lý do của bạn." : "Đã xác nhận từ chối.");
    if (done) setReason("");
  };
  return <Modal open={eventId !== null} onClose={() => { setReason(""); action.setError(""); action.setNotice(""); onClose(); }} size="lg" title="Chi tiết lượt xác thực"
    description={data ? `${data.lotName} · ${laneLabel(data.lane)} · ${data.directionLabel} · ${fmtDateTime(data.occurredAt)}` : undefined}>
    <LoadState loading={detail.loading && !data} error={detail.error} onRetry={detail.reload} />
    {data && <div className="space-y-4" data-testid="access-event-detail">
      <div className="flex flex-wrap items-center gap-3">
        <StatusBadge status={data.decision} label={data.decisionLabel} testId="status-event-detail" />
        <span className="text-sm font-semibold">{data.reasonLabel}</span>
        {data.policyVersion && <span className="text-xs text-muted-foreground">Chính sách {data.policyVersion}</span>}
      </div>
      <dl className="grid gap-3 text-sm sm:grid-cols-3">
        <div><dt className="text-xs text-muted-foreground">Phương tiện nhận diện</dt><dd className="font-medium">{data.credentialLabel} {data.credentialHint && <span className="font-mono text-xs">{data.credentialHint}</span>}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Thẻ</dt><dd>{data.card ? <CardLink id={data.card.id} code={data.card.cardCode} /> : "Không nhận ra thẻ"}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Biển số đọc được</dt><dd className="font-mono">{data.plateNumber ?? "—"}{data.anprConfidence !== null ? ` (${data.anprConfidence}%)` : ""}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Nguồn</dt><dd>{data.sourceLabel}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Người vận hành</dt><dd>{data.operatorName ?? "—"}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Mã sự kiện</dt><dd className="break-all font-mono text-[11px]">{data.eventId}</dd></div>
      </dl>
      <Panel title="Các bước kiểm tra của Parking Access Engine">
        <ul className="space-y-1.5 text-sm" data-testid="list-event-checks">
          {data.checks.map((check, index) => <li key={`${check.key}-${index}`} className="flex items-start gap-2">
            {check.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />}
            <span>{check.detail}</span>
          </li>)}
          {!data.checks.length && <li className="text-muted-foreground">Không có chi tiết kiểm tra (sự kiện từ Local Core ngoại tuyến).</li>}
        </ul>
      </Panel>
      <Panel title="Các quyết định đã ghi">
        <ul className="space-y-2 text-sm">
          {data.decisions.map((row) => <li key={row.id} className="border-b pb-1.5 last:border-0">
            <p><StatusBadge status={row.decision} label={row.decisionLabel} /> <span className="ml-1">{row.reasonLabel}</span> <span className="text-xs text-muted-foreground">{fmtDateTime(row.createdAt)}</span></p>
            <p className="text-xs text-muted-foreground">{row.manual ? `Nhân viên ${row.decidedBy ?? ""}${row.overrideReason ? `: ${row.overrideReason}` : ""}` : `Hệ thống${row.entitlementCode ? `, theo quyền ${row.entitlementCode}` : ""}`}</p>
          </li>)}
        </ul>
      </Panel>
      {data.reviewable && <div className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-4">
        <p className="text-sm font-semibold text-amber-900">Lượt này đang chờ nhân viên xử lý</p>
        <p className="text-xs text-amber-900">Cho qua thủ công chỉ khi đã kiểm tra trực tiếp (giấy tờ xe, xác nhận của quản lý). Quyết định được ghi kèm tên và lý do của bạn và hiện trong báo cáo cho qua thủ công.</p>
        <Field label="Lý do" required><TextArea data-testid="input-resolve-reason" rows={2} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="VD: Đã kiểm tra đăng ký xe, cư dân quên gia hạn, quản lý ca đồng ý" /></Field>
        <div className="flex flex-wrap gap-2">
          <Button type="button" data-testid="button-override" disabled={action.busy} onClick={() => void resolve("MANUAL_OVERRIDE")}>Cho qua thủ công</Button>
          <Button type="button" variant="outline" data-testid="button-confirm-deny" disabled={action.busy} onClick={() => void resolve("DENIED")}>Xác nhận từ chối</Button>
        </div>
      </div>}
      <Feedback error={action.error} notice={action.notice} />
    </div>}
  </Modal>;
}

/** The access event log with its filters; used by the monitoring page and by the lane operator's screens. */
export function EventsPanel({ sites, preset = "all", pageSize = 25 }: { sites: CardSite[]; preset?: EventPreset; pageSize?: number }) {
  const [siteId, setSiteId] = useSiteChoice(sites);
  const [filters, setFilters] = useState({ laneKey: "", direction: "", source: "", reasonCode: "", from: "", to: "", q: "" });
  const [query, setQuery] = useState(filters);
  const [page, setPage] = useState(1);
  const [eventId, setEventId] = useState<string | null>(null);
  const list = useLoad<EventList>(`/cards/access/events${qs({ ...query, lotId: siteId, decision: PRESET_DECISION[preset], scope: preset === "shift" ? "MY_SHIFT" : "", page, pageSize })}`);
  const apply = (patch: Partial<typeof filters>) => { const next = { ...filters, ...patch }; setFilters(next); setQuery(next); setPage(1); };
  const site = sites.find((item) => item.siteId === siteId) ?? null;
  const labels = list.data?.labels;
  const by = list.data?.byDecision ?? {};
  return <div className="space-y-4">
    {preset === "shift" && list.data?.shift && <Hint>{list.data.shift.open
      ? `Các lượt bạn đã xử lý từ khi mở ca lúc ${fmtDateTime(list.data.shift.openedAt)}.`
      : "Bạn chưa mở ca thu ngân. Danh sách hiển thị các lượt bạn đã xử lý từ đầu ngày hôm nay."}</Hint>}
    {preset === "review" && <Hint tone="warn">Lượt bị từ chối hoặc chờ xác nhận trong phạm vi của bạn. Mở một lượt để xem engine đã kiểm tra những gì, rồi cho qua thủ công có lý do hoặc xác nhận từ chối.</Hint>}
    <form className="flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); setQuery(filters); setPage(1); }}>
      {sites.length > 1 && <div className="w-56"><SiteSelect sites={sites} value={siteId} onChange={(next) => { setSiteId(next); apply({ laneKey: "" }); }} allowAll testId="select-event-site" /></div>}
      {site && site.lanes.length > 0 && <div className="w-36"><SelectInput ariaLabel="Làn" value={filters.laneKey} onChange={(laneKey) => apply({ laneKey })} placeholder="Mọi làn" options={site.lanes.map((lane) => ({ value: lane.key, label: lane.label }))} /></div>}
      <div className="w-32"><SelectInput ariaLabel="Chiều" value={filters.direction} onChange={(direction) => apply({ direction })} placeholder="Mọi chiều" options={labelsToOptions(labels?.directions)} /></div>
      <div className="w-36"><SelectInput ariaLabel="Nguồn" value={filters.source} onChange={(source) => apply({ source })} placeholder="Mọi nguồn" options={labelsToOptions(labels?.sources)} /></div>
      {preset !== "overrides" && <div className="w-56"><SelectInput ariaLabel="Lý do" value={filters.reasonCode} onChange={(reasonCode) => apply({ reasonCode })} placeholder="Mọi lý do" options={labelsToOptions(labels?.reasons)} /></div>}
      {preset !== "shift" && <>
        <TextInput className="w-36" type="date" aria-label="Từ ngày" value={filters.from} onChange={(event) => apply({ from: event.target.value })} />
        <TextInput className="w-36" type="date" aria-label="Đến ngày" value={filters.to} onChange={(event) => apply({ to: event.target.value })} />
      </>}
      <TextInput className="w-52" data-testid="input-event-search" value={filters.q} onChange={(event) => setFilters({ ...filters, q: event.target.value })} placeholder="Mã thẻ, biển số, mã sự kiện" />
      <Button type="submit" variant="outline">Tìm</Button>
      <Button type="button" variant="ghost" aria-label="Làm mới" onClick={list.reload}><RefreshCw className="h-4 w-4" /></Button>
    </form>
    {preset === "all" || preset === "shift"
      ? <p className="text-xs text-muted-foreground">Cho phép {fmtNumber(by.GRANTED ?? 0)} · Từ chối {fmtNumber(by.DENIED ?? 0)} · Chờ xác nhận {fmtNumber(by.PENDING_REVIEW ?? 0)} · Cho qua thủ công {fmtNumber(by.MANUAL_OVERRIDE ?? 0)}</p>
      : null}
    <Feedback error={list.error} />
    <DataTable testId="table-access-events" rows={list.data?.items ?? []} rowKey={(row) => row.id} loading={list.loading} minWidth={1180}
      empty={preset === "review" ? "Không còn lượt nào chờ xử lý." : "Chưa có lượt xác thực nào trong bộ lọc này."} columns={[
        { header: "Thời điểm", cell: (row) => <span className="whitespace-nowrap text-xs">{fmtDateTime(row.occurredAt)}</span> },
        { header: "Bãi / làn", cell: (row) => <div><p>{laneLabel(row.lane)} · {row.directionLabel}</p><p className="text-[11px] text-muted-foreground">{row.lotName}</p></div> },
        { header: "Nhận diện", cell: (row) => <div>{row.cardId ? <CardLink id={row.cardId} code={row.cardCode} /> : <span className="text-xs">{row.credentialLabel} {row.credentialHint && <span className="font-mono">{row.credentialHint}</span>}</span>}
          <p className="font-mono text-[11px] text-muted-foreground">{row.plateNumber ?? ""}</p></div> },
        { header: "Kết quả", cell: (row) => <div><StatusBadge status={row.decision} label={row.decisionLabel} testId={`status-event-${row.id}`} /><p className="mt-0.5 text-[11px] text-muted-foreground">{row.reasonLabel}</p></div> },
        { header: "Nguồn", cell: (row) => <div><p className="text-xs">{row.sourceLabel}</p><p className="text-[11px] text-muted-foreground">{row.operatorName ?? ""}</p></div> },
        { header: "", className: "text-right", cell: (row) => <Button type="button" size="sm" variant={row.reviewable ? "default" : "outline"} data-testid={`button-open-event-${row.id}`} onClick={() => setEventId(row.eventId)}>{row.reviewable ? "Xử lý" : "Chi tiết"}</Button> },
      ]} />
    <Pager page={page} pageSize={pageSize} total={list.data?.total ?? 0} onPage={setPage} />
    <EventDetailModal eventId={eventId} onClose={() => setEventId(null)} onResolved={list.reload} />
  </div>;
}

// ───────────── Device synchronisation (offline snapshots for Local Core) ─────────────

type SyncItem = {
  siteId: number; siteName: string; pendingDelivery: boolean; offlineGraceHours: number;
  latest: null | { version: number; status: string; statusLabel: string; generatedAt: string; validUntil: string; deliveredAt: string | null; acknowledgedAt: string | null; credentialCount: number; revokedCount: number; expired: boolean; ackDetail: unknown };
  lastAcknowledged: null | { version: number; acknowledgedAt: string; credentialCount: number };
  localCore: null | { name: string; softwareVersion: string | null; lastHeartbeatAt: string | null; lastSyncAt: string | null; offlineAccessMode: string; online: boolean; heartbeatAgeMinutes: number | null };
};
type SyncJob = { id: number; version: number; status: string; statusLabel: string; snapshotHash: string; credentialCount: number; revokedCount: number; generatedAt: string; generatedByName: string; validUntil: string; deliveredAt: string | null; acknowledgedAt: string | null };
type Snapshot = {
  hash: string; credentialCount: number; revokedCount: number; truncated: boolean;
  policy: { offlineGraceHours: number; denyOnPlateMismatch: boolean; requirePlateMatch: boolean; policyVersion: string };
  credentials: Array<{ fingerprint: string; cardCode: string; credentialKind: string; assignment: { targetType: string; validFrom: string; validTo: string | null } | null; entitlements: Array<{ code: string; type: string; validTo: string | null; plates: string[] }> }>;
  revoked: Array<{ fingerprint: string; cardCode: string; status: string; changedAt: string }>;
};
const OFFLINE_MODE_LABELS: Record<string, string> = { deny_all: "Ngoại tuyến: từ chối toàn bộ", cached_valid_passes: "Ngoại tuyến: theo gói đồng bộ còn hạn" };

function SyncSiteModal({ site, onClose }: { site: SyncItem | null; onClose: () => void }) {
  const [view, setView] = useState("jobs");
  const jobs = useLoad<{ items: SyncJob[] }>(site ? `/cards/sync/jobs?lotId=${site.siteId}` : null);
  const snapshot = useLoad<Snapshot>(site && view === "snapshot" ? `/cards/sync/${site.siteId}/snapshot` : null);
  return <Modal open={site !== null} onClose={onClose} size="xl" title={site ? `Đồng bộ thẻ: ${site.siteName}` : "Đồng bộ thẻ"}
    description="Gói đồng bộ chỉ chứa mã băm của thẻ (không chứa UID gốc), quyền và danh sách thẻ bị thu hồi của riêng bãi này, có phiên bản và hạn dùng ngoại tuyến.">
    <Tabs tabs={[{ key: "jobs", label: "Các phiên bản" }, { key: "snapshot", label: "Nội dung gói hiện tại" }]} value={view} onChange={setView} />
    {view === "jobs" && <DataTable testId="table-sync-jobs" rows={jobs.data?.items ?? []} rowKey={(row) => row.id} loading={jobs.loading} minWidth={900} empty="Chưa có gói đồng bộ nào." columns={[
      { header: "Phiên bản", cell: (row) => <span className="font-mono">v{row.version}</span> },
      { header: "Trạng thái", cell: (row) => <StatusBadge status={row.status} label={row.statusLabel} /> },
      { header: "Thẻ / thu hồi", cell: (row) => `${row.credentialCount} / ${row.revokedCount}` },
      { header: "Tạo lúc", cell: (row) => <div className="text-xs"><p>{fmtDateTime(row.generatedAt)}</p><p className="text-muted-foreground">{row.generatedByName}</p></div> },
      { header: "Hạn dùng ngoại tuyến", cell: (row) => <span className="text-xs">{fmtDateTime(row.validUntil)}</span> },
      { header: "Local Core tải / áp dụng", cell: (row) => <span className="text-xs">{fmtDateTime(row.deliveredAt)} / {fmtDateTime(row.acknowledgedAt)}</span> },
      { header: "Mã băm", cell: (row) => <span className="font-mono text-[11px]">{row.snapshotHash}</span> },
    ]} />}
    {view === "snapshot" && <div className="space-y-3">
      <LoadState loading={snapshot.loading} error={snapshot.error} onRetry={snapshot.reload} />
      {snapshot.data && <>
        <p className="text-sm">Chính sách <strong>{snapshot.data.policy.policyVersion}</strong> · dùng ngoại tuyến tối đa <strong>{snapshot.data.policy.offlineGraceHours} giờ</strong> · {snapshot.data.policy.requirePlateMatch ? "bắt buộc khớp biển số" : "không bắt buộc khớp biển số"} · mã băm <span className="font-mono text-xs">{snapshot.data.hash.slice(0, 16)}</span></p>
        {snapshot.data.truncated && <Hint>Chỉ hiển thị 200 dòng đầu mỗi danh sách.</Hint>}
        <div className="grid gap-4 lg:grid-cols-2">
          <Panel title={`Thẻ được phép (${snapshot.data.credentialCount})`}>
            <ul className="max-h-72 space-y-1.5 overflow-y-auto text-xs">
              {snapshot.data.credentials.map((item) => <li key={item.fingerprint} className="border-b pb-1 last:border-0">
                <span className="font-mono font-semibold">{item.cardCode}</span> <span className="font-mono text-muted-foreground">{item.fingerprint}</span>
                <p className="text-muted-foreground">{item.entitlements.map((ent) => `${ent.code}${ent.plates.length ? ` (${ent.plates.join(", ")})` : ""}`).join("; ") || "Chưa có quyền"}</p>
              </li>)}
            </ul>
          </Panel>
          <Panel title={`Thẻ bị thu hồi, khóa (${snapshot.data.revokedCount})`}>
            <ul className="max-h-72 space-y-1.5 overflow-y-auto text-xs">
              {snapshot.data.revoked.map((item) => <li key={item.fingerprint}><span className="font-mono font-semibold">{item.cardCode}</span> · {item.status} · {fmtDateTime(item.changedAt)}</li>)}
            </ul>
          </Panel>
        </div>
      </>}
    </div>}
  </Modal>;
}

export function SyncPanel({ sites }: { sites: CardSite[] }) {
  const { isAdmin, role, base } = useCardsRole();
  const [siteId, setSiteId] = useSiteChoice(sites);
  const status = useLoad<{ items: SyncItem[] }>(`/cards/sync/status${qs({ lotId: siteId })}`);
  const [open, setOpen] = useState<SyncItem | null>(null);
  const action = useAction(status.reload);
  // Readers are configured on their own page (Super Admin and Site Admin device menus, Technical Admin lane setup).
  const readersLink = ["super_admin", "lot_admin", "technical_admin"].includes(role);
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      {sites.length > 1 ? <div className="w-64"><SiteSelect sites={sites} value={siteId} onChange={setSiteId} allowAll testId="select-sync-site" /></div> : <span />}
      <span className="flex flex-wrap gap-2">
        {readersLink && <Button asChild variant="outline"><Link href={`${base}/readers`} data-testid="link-sync-readers"><ScanLine className="mr-1.5 h-4 w-4" />Đầu đọc thẻ tại làn</Link></Button>}
        <Button type="button" variant="outline" onClick={status.reload}><RefreshCw className="mr-1.5 h-4 w-4" />Làm mới</Button>
      </span>
    </div>
    <Hint>Mỗi lần thẻ bị khóa, báo mất, thu hồi hay quyền thay đổi, hệ thống tạo gói mới cho bãi liên quan. Thẻ bị khóa chỉ được coi là đã chặn tại bãi ngoại tuyến khi Local Core xác nhận đã áp dụng phiên bản chứa thay đổi đó.</Hint>
    <Feedback error={action.error || status.error} notice={action.notice} />
    <DataTable testId="table-sync-status" rows={status.data?.items ?? []} rowKey={(row) => row.siteId} loading={status.loading} minWidth={1150} empty="Không có bãi nào trong phạm vi." columns={[
      { header: "Bãi xe", cell: (row) => <span className="font-medium">{row.siteName}</span> },
      { header: "Gói mới nhất", cell: (row) => row.latest ? <div><p><span className="font-mono">v{row.latest.version}</span> <StatusBadge status={row.latest.status} label={row.latest.statusLabel} /></p>
        <p className="text-[11px] text-muted-foreground">{row.latest.credentialCount} thẻ · {row.latest.revokedCount} thu hồi · tạo {fmtDateTime(row.latest.generatedAt)}</p></div> : <span className="text-muted-foreground">Chưa có</span> },
      { header: "Đã áp dụng tại bãi", cell: (row) => row.lastAcknowledged ? <div className="text-xs"><p className="font-mono">v{row.lastAcknowledged.version}</p><p className="text-muted-foreground">{fmtDateTime(row.lastAcknowledged.acknowledgedAt)}</p></div> : <span className="text-xs text-muted-foreground">Chưa có</span> },
      { header: "Hạn ngoại tuyến", cell: (row) => row.latest ? <span className={`text-xs ${row.latest.expired ? "text-red-600" : ""}`}>{fmtDateTime(row.latest.validUntil)}{row.latest.expired ? " (đã hết hạn)" : ""}</span> : "—" },
      { header: "Local Core", cell: (row) => row.localCore ? <div className="text-xs"><p><StatusBadge status={row.localCore.online ? "OK" : "MISSING"} label={row.localCore.online ? "Đang kết nối" : "Mất kết nối"} /></p>
        <p className="text-muted-foreground">Nhịp gần nhất {row.localCore.heartbeatAgeMinutes === null ? "chưa có" : `${row.localCore.heartbeatAgeMinutes} phút trước`}</p>
        <p className="text-muted-foreground">{OFFLINE_MODE_LABELS[row.localCore.offlineAccessMode] ?? row.localCore.offlineAccessMode}</p></div> : <span className="text-xs text-muted-foreground">Chưa lắp Local Core</span> },
      { header: "Chờ giao", cell: (row) => row.pendingDelivery ? <StatusBadge status="PENDING" label="Có thay đổi chưa áp dụng" /> : <span className="text-xs text-muted-foreground">Không</span> },
      { header: "", className: "text-right", cell: (row) => <span className="flex justify-end gap-1.5">
        <Button type="button" size="sm" variant="outline" data-testid={`button-sync-detail-${row.siteId}`} onClick={() => setOpen(row)}>Chi tiết</Button>
        {isAdmin && <Button type="button" size="sm" data-testid={`button-sync-generate-${row.siteId}`} disabled={action.busy}
          onClick={() => void action.run(() => api<{ version: number }>(`/cards/sync/${row.siteId}/generate`, { body: {} }), (result) => `Đã tạo gói v${result.version} cho ${row.siteName}.`)}>Tạo gói mới</Button>}
      </span> },
    ]} />
    <SyncSiteModal site={open} onClose={() => setOpen(null)} />
  </div>;
}

type Summary = { date: string; today: Record<string, number>; pendingReview: number; manualOverridesToday: number; topRefusalReasons: Array<{ reasonCode: string; reasonLabel: string; total: number }> };

export default function CardAccessPage() {
  const { isAdmin } = useCardsRole();
  const { sites } = useSites();
  const [tab, setTab] = useQueryParam("tab", "events");
  const summary = useLoad<Summary>("/cards/access/summary");
  const today = summary.data?.today ?? {};
  // Same order as the Card Access Monitoring folder of the menu; the exception queue (Access Exceptions) sits after overrides.
  const tabs = [
    { key: "events", label: "Lượt ra vào" }, { key: "denied", label: "Bị từ chối" }, { key: "overrides", label: "Cho qua thủ công" },
    { key: "review", label: "Ngoại lệ chờ xử lý", count: summary.data?.pendingReview }, ...(isAdmin ? [{ key: "sync", label: "Đồng bộ thiết bị" }] : []),
  ];
  return <Page testId="page-cards-access" title="Giám sát ra vào bằng thẻ"
    description="Mọi lượt quẹt thẻ và đọc biển số tại làn, kèm quyết định của Parking Access Engine và lý do. Hệ thống không bao giờ cho qua chỉ vì UID tồn tại: thẻ, lần gán, quyền, bãi, làn, khung giờ và biển số đều được kiểm tra.">
    <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
      <Stat label="Cho phép hôm nay" value={fmtNumber(today.GRANTED ?? 0)} tone="good" />
      <Stat label="Từ chối hôm nay" value={fmtNumber(today.DENIED ?? 0)} tone={today.DENIED ? "bad" : undefined} />
      <Stat label="Chờ xác nhận (24 giờ)" value={fmtNumber(summary.data?.pendingReview ?? 0)} tone={summary.data?.pendingReview ? "warn" : undefined} />
      <Stat label="Cho qua thủ công hôm nay" value={fmtNumber(summary.data?.manualOverridesToday ?? 0)} />
      <div className="rounded-xl border bg-card p-4">
        <p className="text-xs text-muted-foreground">Lý do từ chối nhiều nhất</p>
        <ul className="mt-1 space-y-0.5 text-xs">{(summary.data?.topRefusalReasons ?? []).slice(0, 3).map((reason) => <li key={reason.reasonCode}>{reason.reasonLabel}: <strong>{reason.total}</strong></li>)}
          {!summary.data?.topRefusalReasons.length && <li className="text-muted-foreground">Chưa có lượt từ chối hôm nay.</li>}</ul>
      </div>
    </section>
    <Tabs tabs={tabs} value={tab} onChange={setTab} />
    {tab === "events" && <EventsPanel key="all" sites={sites} preset="all" />}
    {tab === "denied" && <EventsPanel key="denied" sites={sites} preset="denied" />}
    {tab === "review" && <EventsPanel key="review" sites={sites} preset="review" />}
    {tab === "overrides" && <EventsPanel key="overrides" sites={sites} preset="overrides" />}
    {tab === "sync" && isAdmin && <SyncPanel sites={sites} />}
  </Page>;
}
