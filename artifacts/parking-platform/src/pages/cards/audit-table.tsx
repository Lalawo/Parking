import { useState } from "react";
import { AUDIT_ACTION_LABELS, AUDIT_ENTITY_LABELS, CardLink, DataTable, ROLE_LABELS, fmtDateTime, type Column } from "./shared";
import type { AuditRow } from "./card-actions";

/** One value of a before/after snapshot, short enough for a table cell. */
function brief(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "object") return Array.isArray(value) ? `[${value.length} mục]` : "{…}";
  const text = String(value);
  return text.length > 40 ? `${text.slice(0, 37)}…` : text;
}

/** Before → after of one audit row: the changed keys first, the full snapshots on demand. */
function Change({ before, after }: { before: unknown; after: unknown }) {
  const [open, setOpen] = useState(false);
  const from = before && typeof before === "object" && !Array.isArray(before) ? before as Record<string, unknown> : null;
  const to = after && typeof after === "object" && !Array.isArray(after) ? after as Record<string, unknown> : null;
  if (!from && !to) return <span className="text-muted-foreground">—</span>;
  const keys = [...new Set([...Object.keys(from ?? {}), ...Object.keys(to ?? {})])]
    .filter((key) => JSON.stringify(from?.[key]) !== JSON.stringify(to?.[key])).slice(0, 4);
  return <div className="max-w-[320px] text-xs">
    <ul className="space-y-0.5">
      {keys.map((key) => <li key={key} className="break-words"><span className="font-mono text-muted-foreground">{key}</span>: {from ? <><span className="line-through decoration-muted-foreground/60">{brief(from[key])}</span> → </> : null}<strong>{brief(to?.[key])}</strong></li>)}
    </ul>
    <button type="button" className="mt-0.5 text-[11px] font-semibold text-emerald-800 underline-offset-2 hover:underline" onClick={() => setOpen(!open)}>{open ? "Ẩn dữ liệu đầy đủ" : "Xem dữ liệu đầy đủ"}</button>
    {open && <pre className="mt-1 max-h-56 overflow-auto rounded-md bg-muted p-2 text-[11px] leading-snug">{JSON.stringify({ truoc: before ?? null, sau: after ?? null }, null, 2)}</pre>}
  </div>;
}

/** The audit trail of the card module: who did what, in which scope, to which object, when, why and from where. */
export function AuditTable({ rows, loading = false, showCard = true, testId = "table-card-audit", empty = "Chưa có dòng nhật ký nào." }: {
  rows: AuditRow[]; loading?: boolean; showCard?: boolean; testId?: string; empty?: string;
}) {
  const columns: Array<Column<AuditRow>> = [
    { header: "Thời điểm", cell: (row) => <span className="whitespace-nowrap text-xs">{fmtDateTime(row.createdAt)}</span> },
    { header: "Người thực hiện", cell: (row) => <div><p className="font-medium">{row.actorName ?? "Hệ thống"}</p>
      <p className="text-[11px] text-muted-foreground">{[ROLE_LABELS[row.actorRole ?? ""] ?? row.actorRole, row.actorScope].filter(Boolean).join(" · ")}</p></div> },
    { header: "Hành động", cell: (row) => <div><p className="font-medium">{AUDIT_ACTION_LABELS[row.action] ?? row.action}</p>
      <p className="text-[11px] text-muted-foreground">{AUDIT_ENTITY_LABELS[row.entityType] ?? row.entityType}{row.requestRef ? ` · ${row.requestRef}` : row.entityId ? ` #${row.entityId}` : ""}</p></div> },
    ...(showCard ? [{ header: "Thẻ / bãi", cell: (row: AuditRow) => <div><CardLink id={row.cardId} code={row.cardCode} />{row.lotName && <p className="text-[11px] text-muted-foreground">{row.lotName}</p>}</div> }] : []),
    { header: "Lý do", cell: (row) => <span className="block max-w-[240px] break-words text-xs">{row.reason ?? "—"}</span> },
    { header: "Trước → sau", cell: (row) => <Change before={row.before} after={row.after} /> },
    { header: "Nguồn", cell: (row) => <span className="text-[11px] text-muted-foreground">{[row.source, row.ipAddress].filter(Boolean).join(" · ") || "—"}</span> },
  ];
  return <DataTable testId={testId} rows={rows} rowKey={(row) => row.id} loading={loading} minWidth={1180} empty={empty} columns={columns} />;
}
