import { useEffect, useState } from "react";
import { api } from "@/pages/cards/shared";

/**
 * Parking models (MODE) as published by Super Admin in 5.1 Parking Model Management. The server owns the list
 * (api-server lib/parking-models.ts); lane counts of MODE_1..MODE_4 are fixed by the code, CUSTOM lets them be chosen.
 */
export type ParkingModelCode = "MODE_1" | "MODE_2" | "MODE_3" | "MODE_4" | "CUSTOM";
export type ParkingModel = {
  value: ParkingModelCode; label: string; description: string; entryLaneCount: number | null; exitLaneCount: number | null;
  deploymentMode: string; summary: string; connectionSummary: string; softwarePlacement: string; importantNote: string;
  recordId: number | null; version: number | null;
};

export const PARKING_MODEL_CODES: readonly ParkingModelCode[] = ["MODE_1", "MODE_2", "MODE_3", "MODE_4", "CUSTOM"];

/** Shown until the server answers: the codes and their fixed lane counts only. */
const PLACEHOLDER: ParkingModel[] = PARKING_MODEL_CODES.map((code, index) => {
  const lanes = code === "CUSTOM" ? null : index + 1;
  return {
    value: code, label: code === "CUSTOM" ? "Tùy chỉnh" : `Mode ${index + 1}`, description: "", entryLaneCount: lanes, exitLaneCount: lanes,
    deploymentMode: "SINGLE_LOCAL", summary: "", connectionSummary: "", softwarePlacement: "", importantNote: "", recordId: null, version: null,
  };
});

let cache: ParkingModel[] | null = null;

export function useParkingModels() {
  const [state, setState] = useState<{ models: ParkingModel[]; loaded: boolean }>({ models: cache ?? PLACEHOLDER, loaded: Boolean(cache) });
  useEffect(() => {
    let active = true;
    api<ParkingModel[]>("/parking-lots/parking-models")
      .then((rows) => { if (active && Array.isArray(rows) && rows.length) { cache = rows; setState({ models: rows, loaded: true }); } })
      // Keep the placeholder; the server still validates the choice.
      .catch(() => { if (active) setState((previous) => ({ ...previous, loaded: true })); });
    return () => { active = false; };
  }, []);
  return state;
}

/** "Mode 2 · Bãi vừa — 2 vào / 2 ra" */
export function parkingModelOptionLabel(model: ParkingModel) {
  return model.entryLaneCount === null ? model.label : `${model.label} — ${model.entryLaneCount} vào / ${model.exitLaneCount} ra`;
}

/** Old links used ?template=mode-02; they now name the model code. */
export function parkingModelFromParam(value: string | null): ParkingModelCode | null {
  if (!value) return null;
  const upper = value.toUpperCase();
  if ((PARKING_MODEL_CODES as readonly string[]).includes(upper)) return upper as ParkingModelCode;
  const legacy = /^mode-0?([1-4])$/i.exec(value);
  return legacy ? (`MODE_${legacy[1]}` as ParkingModelCode) : null;
}
