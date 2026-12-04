import { isIP } from "node:net";

type DeviceLike = {
  type: string;
  vendor: string | null;
  model: string | null;
  connectionType: string | null;
  protocol: string | null;
  firmwareVersion: string | null;
};

type ModelProfileLike = {
  id: number;
  manufacturer: string;
  model: string;
  deviceType: string;
  connectionTypes: string[];
  protocols: string[];
  firmwareMin: string | null;
  firmwareMax: string | null;
  documentationName?: string | null;
  documentationUrl?: string | null;
  documentationReference?: string | null;
  documentationSources?: {
    id?: number;
    name: string;
    url: string;
    reference: string | null;
    firmwareMin: string | null;
    firmwareMax: string | null;
  }[];
  active: boolean;
};

export function isSafeDocumentationUrl(value: string): boolean {
  try {
    const url = new URL(value);
    const hostname = url.hostname.startsWith("[") && url.hostname.endsWith("]")
      ? url.hostname.slice(1, -1)
      : url.hostname;
    return ["http:", "https:"].includes(url.protocol)
      && !url.username
      && !url.password
      && !isIP(hostname);
  } catch {
    return false;
  }
}

export function compareVersions(left: string, right: string): number | null {
  const parse = (value: string): { core: number[]; prerelease: (number | string)[] | null } | null => {
    const normalized = value.trim().replace(/^v/i, "");
    const [withoutBuild, build] = normalized.split("+", 2);
    if (normalized.includes("+") && (!build || !/^[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*$/.test(build))) return null;
    const hyphen = withoutBuild.indexOf("-");
    const coreText = hyphen < 0 ? withoutBuild : withoutBuild.slice(0, hyphen);
    const prereleaseText = hyphen < 0 ? null : withoutBuild.slice(hyphen + 1);
    const parts = coreText.split(".");
    if (!parts.length || !parts.every((part) => /^\d+$/.test(part))) return null;
    const core = parts.map(Number);
    if (!core.every(Number.isSafeInteger)) return null;
    if (prereleaseText === null) return { core, prerelease: null };
    if (!prereleaseText || !/^[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*$/.test(prereleaseText)) return null;
    const prerelease = prereleaseText.split(".").map((part) => /^\d+$/.test(part) && Number.isSafeInteger(Number(part)) ? Number(part) : part);
    return { core, prerelease };
  };
  const a = parse(left), b = parse(right);
  if (!a || !b) return null;
  for (let i = 0; i < Math.max(a.core.length, b.core.length); i++) {
    const diff = (a.core[i] ?? 0) - (b.core[i] ?? 0);
    if (diff) return diff < 0 ? -1 : 1;
  }
  if (a.prerelease === null && b.prerelease !== null) return 1;
  if (a.prerelease !== null && b.prerelease === null) return -1;
  if (a.prerelease && b.prerelease) {
    for (let i = 0; i < Math.max(a.prerelease.length, b.prerelease.length); i++) {
      if (a.prerelease[i] === undefined) return -1;
      if (b.prerelease[i] === undefined) return 1;
      const x = a.prerelease[i]!, y = b.prerelease[i]!;
      if (x === y) continue;
      if (typeof x === "number" && typeof y !== "number") return -1;
      if (typeof x !== "number" && typeof y === "number") return 1;
      return x < y ? -1 : 1;
    }
  }
  return 0;
}

export function getCompatibility(device: DeviceLike, catalog: ModelProfileLike[]) {
  const emptyDocumentation = {
    documentationName: null as string | null,
    documentationUrl: null as string | null,
    documentationReference: null as string | null,
    documentationFirmwareMin: null as string | null,
    documentationFirmwareMax: null as string | null,
    documentationStatus: "not_provided" as "not_provided" | "matched" | "unknown",
    documentationMessage: "Chưa có tài liệu hãng được đăng ký.",
  };
  if (!device.vendor?.trim() || !device.model?.trim()) {
    return { status: "incomplete", issues: ["Thiếu nhà sản xuất hoặc model để đối chiếu."], catalogId: null, profileName: null, ...emptyDocumentation };
  }
  const profile = catalog.find((item) => item.active && item.deviceType === device.type
    && item.manufacturer.toLocaleLowerCase() === device.vendor!.trim().toLocaleLowerCase()
    && item.model.toLocaleLowerCase() === device.model!.trim().toLocaleLowerCase());
  if (!profile) return { status: "unregistered", issues: ["Model chưa có trong danh mục tương thích."], catalogId: null, profileName: null, ...emptyDocumentation };

  const sources = profile.documentationSources ?? [];
  const version = device.firmwareVersion?.trim();
  let selectedSource: typeof sources[number] | undefined;
  let documentationStatus: "not_provided" | "matched" | "unknown" = sources.length ? "unknown" : "not_provided";
  let documentationMessage = sources.length ? "Không xác định được tài liệu áp dụng: firmware thiết bị chưa có hoặc không đọc được." : emptyDocumentation.documentationMessage;
  if (sources.length && version) {
    const matching = sources.filter((source) => {
      const min = source.firmwareMin ? compareVersions(version, source.firmwareMin) : 1;
      const max = source.firmwareMax ? compareVersions(version, source.firmwareMax) : -1;
      return (!source.firmwareMin || min !== null && min >= 0) && (!source.firmwareMax || max !== null && max <= 0);
    });
    if (matching.length === 1) {
      selectedSource = matching[0];
      documentationStatus = "matched";
      documentationMessage = "Đã chọn tài liệu theo firmware thiết bị.";
    } else {
      documentationMessage = matching.length > 1
        ? "Có nhiều tài liệu cùng khớp firmware; cần quản trị viên làm rõ dải áp dụng."
        : "Không có tài liệu nào khớp firmware đang cài.";
    }
  }
  const documentation = selectedSource ? {
    documentationName: selectedSource.name,
    documentationUrl: selectedSource.url,
    documentationReference: selectedSource.reference,
    documentationFirmwareMin: selectedSource.firmwareMin,
    documentationFirmwareMax: selectedSource.firmwareMax,
    documentationStatus,
    documentationMessage,
  } : sources.length ? {
    documentationName: null, documentationUrl: null, documentationReference: null,
    documentationFirmwareMin: null, documentationFirmwareMax: null, documentationStatus, documentationMessage,
  } : {
    ...emptyDocumentation,
    documentationName: profile.documentationName ?? null,
    documentationUrl: profile.documentationUrl ?? null,
    documentationReference: profile.documentationReference ?? null,
    documentationStatus: profile.documentationUrl ? "unknown" as const : "not_provided" as const,
    documentationMessage: profile.documentationUrl ? "Tài liệu cũ chưa khai báo dải firmware; cần xác minh thủ công." : emptyDocumentation.documentationMessage,
  };

  const issues: string[] = [];
  if (!device.connectionType || !profile.connectionTypes.includes(device.connectionType)) {
    issues.push("Phương thức kết nối không nằm trong hồ sơ model.");
  }
  if (!device.protocol || !profile.protocols.some((protocol) => protocol.toLocaleLowerCase() === device.protocol!.toLocaleLowerCase())) {
    issues.push("Giao thức không nằm trong hồ sơ model.");
  }
  const hasFirmwareRange = Boolean(profile.firmwareMin || profile.firmwareMax);
  if (hasFirmwareRange && !device.firmwareVersion?.trim()) {
    issues.push("Thiếu firmware để kiểm tra dải tương thích.");
  } else if (device.firmwareVersion?.trim()) {
    const minComparison = profile.firmwareMin ? compareVersions(device.firmwareVersion, profile.firmwareMin) : null;
    const maxComparison = profile.firmwareMax ? compareVersions(device.firmwareVersion, profile.firmwareMax) : null;
    if ((profile.firmwareMin && minComparison === null) || (profile.firmwareMax && maxComparison === null)) {
      issues.push("Không thể đọc phiên bản firmware để kiểm tra dải tương thích.");
    } else {
      if (profile.firmwareMin && minComparison === -1) issues.push(`Firmware thấp hơn mức tối thiểu ${profile.firmwareMin}.`);
      if (profile.firmwareMax && maxComparison === 1) issues.push(`Firmware cao hơn mức tối đa ${profile.firmwareMax}.`);
    }
  }
  return {
    status: issues.length ? "mismatch" : "compatible",
    issues,
    catalogId: profile.id,
    profileName: `${profile.manufacturer} ${profile.model}`,
    ...documentation,
  };
}
