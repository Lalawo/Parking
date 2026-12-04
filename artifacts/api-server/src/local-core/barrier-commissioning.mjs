export const BARRIER_TEST_TIMEOUT_MIN_MS = 100;
export const BARRIER_TEST_TIMEOUT_MAX_MS = 5000;

export function getBarrierCommissioningBlockReasons({
  mode, gate, lotId, laneKey, serialNumber, vendor, model, protocol, connectionType,
  compatibilityStatus, simulateAck, timeoutMs, deviceStatus,
}) {
  const reasons = [];
  if (mode !== "test") reasons.push("Chỉ hỗ trợ test mode; không có adapter vật lý đã nghiệm thu để mở barrier.");
  if (!gate || gate.lotId !== lotId || !gate.laneKey?.trim() || gate.laneKey !== laneKey) {
    reasons.push("Barrier phải được gán vào đúng cổng và laneKey đã cấu hình.");
  }
  if (!serialNumber?.trim() || !vendor?.trim() || !model?.trim()) reasons.push("Thiếu serial, hãng hoặc model thật của controller.");
  if (!protocol?.trim() || !connectionType?.trim()) reasons.push("Thiếu giao thức hoặc phương thức kết nối đã khai báo.");
  if (compatibilityStatus !== "compatible") reasons.push(`Controller chưa tương thích: ${compatibilityStatus}.`);
  if (simulateAck !== true && simulateAck !== false) reasons.push("Kết quả mô phỏng ACK không hợp lệ.");
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < BARRIER_TEST_TIMEOUT_MIN_MS || timeoutMs > BARRIER_TEST_TIMEOUT_MAX_MS) {
    reasons.push(`Timeout phải từ ${BARRIER_TEST_TIMEOUT_MIN_MS} đến ${BARRIER_TEST_TIMEOUT_MAX_MS} ms.`);
  }
  if (deviceStatus !== "online") reasons.push("Controller không online; không chạy commissioning.");
  return reasons;
}

export async function runSimulatedBarrierTest({ simulateAck, timeoutMs, delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
  if (simulateAck) {
    await delay(Math.min(50, timeoutMs));
    return "simulated_ack";
  }
  await delay(timeoutMs);
  return "timeout";
}
