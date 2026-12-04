export interface BarrierCommissioningInput {
  mode: unknown;
  gate?: { id: number; lotId: number; laneKey: string | null } | null;
  lotId: number;
  laneKey: string;
  serialNumber: string | null;
  vendor: string | null;
  model: string | null;
  protocol: string | null;
  connectionType: string | null;
  compatibilityStatus: string;
  simulateAck: unknown;
  timeoutMs: number;
  deviceStatus: string;
}

export function getBarrierCommissioningBlockReasons(input: BarrierCommissioningInput): string[];
export function runSimulatedBarrierTest(input: {
  simulateAck: boolean;
  timeoutMs: number;
  delay?: (milliseconds: number) => Promise<unknown>;
}): Promise<"simulated_ack" | "timeout">;
