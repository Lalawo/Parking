import { createHash } from "node:crypto";
import { isIPv4 } from "node:net";

export type CameraMetadata = {
  manufacturer: string;
  model: string;
  serialNumber: string;
};

export type CameraDeviceProfile = {
  vendor: string | null;
  model: string | null;
  serialNumber: string | null;
  ipAddress: string | null;
  port: number | null;
  protocol: string | null;
};

export type CameraAdapterProbe = {
  adapterName: string;
  metadata: CameraMetadata;
};

const PROBE_TIMEOUT_MS = 4_000;
const MAX_METADATA_BYTES = 64 * 1024;

function isPrivateIpv4(address: string): boolean {
  if (!isIPv4(address)) return false;
  const [a, b] = address.split(".").map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 169 && b === 254);
}

function decodeXml(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .trim();
}

function xmlField(xml: string, fieldName: string): string | null {
  const match = xml.match(new RegExp(`<(?:(?:[\\w.-]+):)?${fieldName}\\b[^>]*>([\\s\\S]*?)<\\/(?:(?:[\\w.-]+):)?${fieldName}\\s*>`, "i"));
  return match ? decodeXml(match[1].replace(/<[^>]+>/g, "")) : null;
}

function nonEmpty(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function metadataFromApi(value: unknown): CameraMetadata | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const root = value as Record<string, unknown>;
  const nested = root.deviceInfo && typeof root.deviceInfo === "object" && !Array.isArray(root.deviceInfo)
    ? root.deviceInfo as Record<string, unknown>
    : root;
  const manufacturer = nonEmpty(nested.manufacturer ?? nested.vendor ?? nested.brand);
  const model = nonEmpty(nested.model ?? nested.modelName);
  const serialNumber = nonEmpty(nested.serialNumber ?? nested.serial ?? nested.serialNo);
  return manufacturer && model && serialNumber ? { manufacturer, model, serialNumber } : null;
}

function normalized(value: string): string {
  return value.toLocaleLowerCase("en").replace(/[^a-z0-9]/g, "");
}

export function validateCameraProfile(profile: CameraDeviceProfile): string | null {
  if (!profile.vendor?.trim() || !profile.model?.trim() || !profile.serialNumber?.trim()) {
    return "Cần khai báo hãng, model và serial của camera thật trước khi chứng nhận.";
  }
  if (!profile.ipAddress || !isPrivateIpv4(profile.ipAddress.trim())) {
    return "Địa chỉ camera phải là IPv4 riêng trong mạng của Local Core.";
  }
  if (!profile.protocol || !["ONVIF", "HTTP/HTTPS API", "HTTP API", "HTTPS API"].includes(profile.protocol.trim().toUpperCase())) {
    return "Chỉ adapter ONVIF hoặc API metadata được hỗ trợ để chứng nhận; RTSP chỉ truyền video.";
  }
  if (profile.port !== null && (!Number.isInteger(profile.port) || profile.port < 1 || profile.port > 65535)) {
    return "Cổng camera không hợp lệ.";
  }
  return null;
}

export function cameraMetadataMatches(profile: CameraDeviceProfile, metadata: CameraMetadata): boolean {
  const vendor = profile.vendor ? normalized(profile.vendor) : "";
  const actualVendor = normalized(metadata.manufacturer);
  const model = profile.model ? normalized(profile.model) : "";
  const actualModel = normalized(metadata.model);
  return Boolean(
    vendor && (actualVendor.includes(vendor) || vendor.includes(actualVendor)) &&
    model && (actualModel === model || actualModel.includes(model) || model.includes(actualModel)) &&
    profile.serialNumber && normalized(metadata.serialNumber) === normalized(profile.serialNumber),
  );
}

export function cameraProfileFingerprint(profile: CameraDeviceProfile & {
  deviceId: string;
  lotId: number;
  laneCode: string | null;
  laneDirection: string | null;
}): string {
  const fields = [
    profile.deviceId, profile.lotId, profile.vendor, profile.model, profile.serialNumber,
    profile.ipAddress, profile.port, profile.protocol, profile.laneCode, profile.laneDirection,
  ];
  return createHash("sha256").update(JSON.stringify(fields)).digest("hex");
}

async function readBoundedResponse(response: Response): Promise<string> {
  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_METADATA_BYTES) {
    throw new Error("Phản hồi metadata vượt quá giới hạn cho phép.");
  }
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_METADATA_BYTES) {
        await reader.cancel();
        throw new Error("Phản hồi metadata vượt quá giới hạn cho phép.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

async function probeOnvif(profile: CameraDeviceProfile): Promise<CameraAdapterProbe> {
  const host = profile.ipAddress!;
  const port = profile.port ?? 80;
  const scheme = port === 443 ? "https" : "http";
  const endpoint = `${scheme}://${host}:${port}/onvif/device_service`;
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope" xmlns:tds="http://www.onvif.org/ver10/device/wsdl">
  <s:Body><tds:GetDeviceInformation/></s:Body>
</s:Envelope>`;
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/soap+xml; charset=utf-8" },
    body,
    redirect: "manual",
    signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(response.status === 401 || response.status === 403
      ? "Camera yêu cầu thông tin xác thực ONVIF; chưa thể xác minh metadata."
      : `ONVIF trả về HTTP ${response.status}.`);
  }
  const xml = await readBoundedResponse(response);
  const manufacturer = xmlField(xml, "Manufacturer");
  const model = xmlField(xml, "Model");
  const serialNumber = xmlField(xml, "SerialNumber");
  if (!manufacturer || !model || !serialNumber) {
    throw new Error("Phản hồi ONVIF không chứa đủ hãng, model và serial.");
  }
  return { adapterName: "onvif-device-information", metadata: { manufacturer, model, serialNumber } };
}

async function probeHttpApi(profile: CameraDeviceProfile): Promise<CameraAdapterProbe> {
  const scheme = profile.protocol?.toUpperCase() === "HTTPS API" || profile.port === 443 ? "https" : "http";
  const endpoint = `${scheme}://${profile.ipAddress}:${profile.port ?? (scheme === "https" ? 443 : 80)}/api/device/info`;
  const response = await fetch(endpoint, {
    headers: { Accept: "application/json" },
    redirect: "manual",
    signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(response.status === 401 || response.status === 403
      ? "Camera yêu cầu thông tin xác thực API; chưa thể xác minh metadata."
      : `Camera API metadata trả về HTTP ${response.status}.`);
  }
  const text = await readBoundedResponse(response);
  let metadata: CameraMetadata | null = null;
  try {
    metadata = metadataFromApi(JSON.parse(text));
  } catch {
    throw new Error("Camera API metadata không phải JSON hợp lệ.");
  }
  if (!metadata) {
    throw new Error("Camera API phải trả về manufacturer, model và serialNumber tại /api/device/info.");
  }
  return { adapterName: "http-device-metadata-v1", metadata };
}

export async function probeCameraMetadata(profile: CameraDeviceProfile): Promise<CameraAdapterProbe> {
  const validationError = validateCameraProfile(profile);
  if (validationError) throw new Error(validationError);
  const protocol = profile.protocol!.trim().toUpperCase();
  const probe = protocol === "ONVIF" ? await probeOnvif(profile) : await probeHttpApi(profile);
  if (!cameraMetadataMatches(profile, probe.metadata)) {
    throw new Error("Metadata từ camera không khớp chính xác với hãng, model và serial trong hồ sơ thiết bị.");
  }
  return probe;
}

export function isValidPlateEventId(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f-]{36}$/i.test(value);
}

export function normalizePlateNumber(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const plate = value.trim().toUpperCase();
  return /^[A-Z0-9][A-Z0-9 .-]{3,14}[A-Z0-9]$/.test(plate) ? plate : null;
}
