import { lookup as dnsLookup } from "node:dns";
import { lookup as lookupPromise } from "node:dns/promises";
import { isIP } from "node:net";
import http from "node:http";
import https from "node:https";

export type DocumentationCheckStatus =
  | "unchecked"
  | "checking"
  | "reachable"
  | "redirected"
  | "unreachable"
  | "blocked";

export type DocumentationCheckResult = {
  status: Exclude<DocumentationCheckStatus, "unchecked" | "checking">;
  message: string;
};

export const DOCUMENTATION_CHECK_TIMEOUT_MS = 8_000;
export const DOCUMENTATION_DNS_TIMEOUT_MS = 3_000;
export const DOCUMENTATION_RECHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const DOCUMENTATION_CHECK_SWEEP_INTERVAL_MS = 15 * 60 * 1000;
export const DOCUMENTATION_CHECK_BATCH_SIZE = 5;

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

function isPublicIpv4(address: string): boolean {
  const octets = address.split(".").map(Number);
  if (octets.length !== 4 || octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [a, b, c] = octets as [number, number, number, number];
  return !(
    a === 0 || a === 10 || a === 127 || a >= 224
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99)))
    || (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100)))
    || (a === 203 && b === 0 && c === 113)
  );
}

export function isPublicDocumentationAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return isPublicIpv4(address);
  if (family !== 6) return false;
  const normalized = address.toLowerCase();
  return /^(2|3)[0-9a-f]{0,3}:/i.test(normalized)
    && !normalized.startsWith("2001:db8:")
    && !normalized.startsWith("2001:10:")
    && !normalized.startsWith("2001:20:")
    && !normalized.startsWith("2001:0:")
    && !normalized.startsWith("2001:2:")
    && !normalized.startsWith("::ffff:");
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), timeoutMs);
    timer.unref();
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error: unknown) => { clearTimeout(timer); reject(error); },
    );
  });
}

function classifyHttpStatus(statusCode: number): DocumentationCheckResult {
  if (statusCode >= 200 && statusCode < 300) return { status: "reachable", message: `HTTP ${statusCode}` };
  if (statusCode >= 300 && statusCode < 400) return { status: "redirected", message: `HTTP ${statusCode} · chuyển hướng chưa xác minh` };
  return { status: "unreachable", message: `HTTP ${statusCode}` };
}

export async function checkDocumentationUrl(value: string): Promise<DocumentationCheckResult> {
  if (!isSafeDocumentationUrl(value)) {
    return { status: "blocked", message: "URL không hợp lệ hoặc bị chặn bởi chính sách an toàn." };
  }

  const url = new URL(value);
  if ((url.protocol === "http:" && url.port && url.port !== "80")
    || (url.protocol === "https:" && url.port && url.port !== "443")) {
    return { status: "blocked", message: "Cổng mạng này không được phép kiểm tra." };
  }

  try {
    const addresses = await withTimeout(
      lookupPromise(url.hostname, { all: true, verbatim: true }),
      DOCUMENTATION_DNS_TIMEOUT_MS,
    );
    if (!addresses.length || addresses.some(({ address }) => !isPublicDocumentationAddress(address))) {
      return { status: "blocked", message: "Tên miền không phân giải tới địa chỉ công khai an toàn." };
    }

    const address = addresses[0]!;
    const pinnedLookup = ((hostname: string, options: unknown, callback?: (...args: any[]) => void) => {
      const done = (typeof options === "function" ? options : callback) as (...args: any[]) => void;
      const wantsAll = typeof options === "object" && options !== null
        && "all" in options && Boolean((options as { all?: boolean }).all);
      if (wantsAll) done(null, [{ address: address.address, family: address.family }]);
      else done(null, address.address, address.family);
    }) as typeof dnsLookup;
    const client = url.protocol === "https:" ? https : http;

    return await new Promise<DocumentationCheckResult>((resolve) => {
      let settled = false;
      const finish = (result: DocumentationCheckResult) => {
        if (settled) return;
        settled = true;
        resolve(result);
      };
      const request = client.request(url, {
        method: "GET",
        headers: { Range: "bytes=0-0", "User-Agent": "ParkOS-Documentation-Link-Checker/1.0" },
        agent: false,
        lookup: pinnedLookup,
        maxHeaderSize: 8 * 1024,
      }, (response) => {
        finish(classifyHttpStatus(response.statusCode ?? 0));
        response.destroy();
      });
      request.setTimeout(DOCUMENTATION_CHECK_TIMEOUT_MS, () => {
        finish({ status: "unreachable", message: "Kết nối hết thời gian chờ." });
        request.destroy();
      });
      request.on("error", () => finish({ status: "unreachable", message: "Không thể kết nối tới máy chủ tài liệu." }));
      request.end();
    });
  } catch (error) {
    return {
      status: "unreachable",
      message: error instanceof Error && error.message === "timeout"
        ? "Tra cứu tên miền hết thời gian chờ."
        : "Không thể tra cứu hoặc kết nối tới máy chủ tài liệu.",
    };
  }
}

