import { useEffect, useState } from "react";
import { Cpu, DoorOpen, Router, Server } from "lucide-react";
import { api } from "@/pages/cards/shared";

/**
 * Preview of what a lot built from a Parking Model gets: gates with their lanes, the device slots of each lane, and the
 * lot's Local Core and Device Gateway. Shown by the Parking Model generator (5.1) and by lot creation. Slots are places
 * to fill with real devices later (deployment step 5), not devices.
 */
export type Slot = { deviceTypeName: string; deviceTypeCode: string | null; deviceCategory: string | null; required: boolean; profileName: string | null };
export type ModelPreviewData = {
  entryLanes: number; exitLanes: number; flexibleLanes: boolean; parkingMode: string;
  parkingLotType: string | null; laneMode: string | null; operationModel: string | null;
  vehicleGroups: string[]; accessMethods: string[]; deploymentMode: string | null; accessControlMode: string | null; barrierRequirement: string | null;
  workflow: { entry: string | null; exit: string | null; exception: string | null };
  structure: {
    gates: Array<{ direction: "entry" | "exit"; name: string; lanes: Array<{ index: number; name: string; slots: Slot[] }> }>;
    lot: Slot[]; site: Slot[]; localCore: Slot[]; deviceGateway: Slot[];
    totals: { lanes: number; slots: number; required: number };
  };
};

export const DEPLOYMENT_API = "/platform-admin/site-deployment";

/** Preview of a saved model ({ modelRecordId }) or of attributes being edited ({ attributes }); refreshed 400 ms after the input settles. */
export function useModelPreview(request: { modelRecordId?: number; attributes?: Record<string, unknown>; entryLanes?: number; exitLanes?: number } | null) {
  const key = request ? JSON.stringify(request) : "";
  const [state, setState] = useState<{ data: ModelPreviewData | null; error: string; loading: boolean }>({ data: null, error: "", loading: false });
  useEffect(() => {
    if (!key) { setState({ data: null, error: "", loading: false }); return; }
    let active = true;
    setState((previous) => ({ ...previous, loading: true }));
    const timer = window.setTimeout(() => {
      api<ModelPreviewData>(`${DEPLOYMENT_API}/model-preview`, { body: JSON.parse(key) })
        .then((data) => { if (active) setState({ data, error: "", loading: false }); })
        .catch((error: unknown) => { if (active) setState({ data: null, error: error instanceof Error ? error.message : "Không xem trước được.", loading: false }); });
    }, 400);
    return () => { active = false; window.clearTimeout(timer); };
  }, [key]);
  return state;
}

function SlotChip({ slot }: { slot: Slot }) {
  return <li className={`rounded-md px-1.5 py-0.5 ${slot.required ? "bg-emerald-100 text-emerald-900" : "border border-dashed bg-background text-muted-foreground"}`}
    title={slot.profileName ? `Hồ sơ: ${slot.profileName}` : undefined}>
    {slot.deviceTypeName}{slot.required ? "" : " (tùy chọn)"}
  </li>;
}

export function ModelStructurePreview({ preview, title = "Xem trước cấu trúc bãi", showWorkflow = true }: { preview: ModelPreviewData; title?: string; showWorkflow?: boolean }) {
  const { structure } = preview;
  const otherLot = structure.lot.filter((slot) => slot.deviceCategory !== "Edge computer" && slot.deviceCategory !== "Gateway");
  return <div className="space-y-3 rounded-lg border bg-muted/30 p-3 text-xs" data-testid="model-structure-preview">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <p className="text-sm font-semibold">{title}</p>
      <p className="text-muted-foreground">{preview.entryLanes} làn vào · {preview.exitLanes} làn ra · {structure.totals.slots} slot thiết bị ({structure.totals.required} bắt buộc)</p>
    </div>
    <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
      <span><span className="text-muted-foreground">Loại bãi:</span> <b>{preview.parkingLotType ?? "—"}</b></span>
      <span><span className="text-muted-foreground">Lane Type:</span> <b>{preview.laneMode ?? "—"}</b></span>
      <span><span className="text-muted-foreground">Vận hành:</span> <b>{preview.operationModel ?? "—"}</b></span>
      <span><span className="text-muted-foreground">Triển khai:</span> <b>{preview.deploymentMode ?? "—"}</b></span>
      <span><span className="text-muted-foreground">Nhóm xe:</span> <b>{preview.vehicleGroups.join(", ") || "—"}</b></span>
      <span><span className="text-muted-foreground">Ra vào:</span> <b>{preview.accessMethods.join(", ") || "—"}</b>{preview.barrierRequirement ? ` · Barie: ${preview.barrierRequirement}` : ""}</span>
    </div>
    {preview.flexibleLanes && <p className="text-amber-700">Lane Type linh hoạt: số làn chọn khi tạo bãi; đang xem với {preview.entryLanes} vào, {preview.exitLanes} ra.</p>}
    <div className="grid gap-2 lg:grid-cols-2">
      {structure.gates.map((gate) => <div key={gate.direction} className="rounded-md border bg-background p-2" data-testid={`preview-gate-${gate.direction}`}>
        <p className="flex items-center gap-1 font-semibold"><DoorOpen className="h-3.5 w-3.5" />{gate.name} · {gate.lanes.length} làn</p>
        <ul className="mt-1 space-y-1.5">
          {gate.lanes.map((lane) => <li key={lane.index} className="border-l-2 pl-2">
            <p className="font-medium">{lane.name}</p>
            <ul className="mt-0.5 flex flex-wrap gap-1">{lane.slots.map((slot, index) => <SlotChip key={index} slot={slot} />)}
              {!lane.slots.length && <li className="text-muted-foreground">Không có thiết bị theo làn.</li>}</ul>
          </li>)}
        </ul>
      </div>)}
    </div>
    <div className="grid gap-2 sm:grid-cols-3">
      <div className="rounded-md border bg-background p-2">
        <p className="flex items-center gap-1 font-semibold"><Server className="h-3.5 w-3.5" />Local Core</p>
        <ul className="mt-1 flex flex-wrap gap-1">{structure.localCore.map((slot, index) => <SlotChip key={index} slot={slot} />)}
          {!structure.localCore.length && <li className="text-amber-700">Chưa có máy Local Core trong mẫu thiết bị.</li>}</ul>
      </div>
      <div className="rounded-md border bg-background p-2">
        <p className="flex items-center gap-1 font-semibold"><Router className="h-3.5 w-3.5" />Device Gateway</p>
        <ul className="mt-1 flex flex-wrap gap-1">{structure.deviceGateway.map((slot, index) => <SlotChip key={index} slot={slot} />)}
          {!structure.deviceGateway.length && <li className="text-muted-foreground">Không dùng.</li>}</ul>
      </div>
      <div className="rounded-md border bg-background p-2">
        <p className="flex items-center gap-1 font-semibold"><Cpu className="h-3.5 w-3.5" />Khác của bãi / Site</p>
        <ul className="mt-1 flex flex-wrap gap-1">{[...otherLot, ...structure.site].map((slot, index) => <SlotChip key={index} slot={slot} />)}
          {!otherLot.length && !structure.site.length && <li className="text-muted-foreground">Không có.</li>}</ul>
      </div>
    </div>
    {showWorkflow && (preview.workflow.entry || preview.workflow.exit) && <details className="rounded-md border bg-background p-2">
      <summary className="cursor-pointer font-semibold">Quy trình vào / ra</summary>
      <dl className="mt-1 space-y-1">
        {preview.workflow.entry && <div><dt className="text-muted-foreground">Vào</dt><dd>{preview.workflow.entry}</dd></div>}
        {preview.workflow.exit && <div><dt className="text-muted-foreground">Ra</dt><dd>{preview.workflow.exit}</dd></div>}
        {preview.workflow.exception && <div><dt className="text-muted-foreground">Ngoại lệ</dt><dd>{preview.workflow.exception}</dd></div>}
      </dl>
    </details>}
    <p className="text-muted-foreground">Slot là vị trí cần lắp thiết bị, chưa phải thiết bị thật. Thiết bị thật lấy từ Kho thiết bị ở bước 5 của Triển khai.</p>
  </div>;
}
