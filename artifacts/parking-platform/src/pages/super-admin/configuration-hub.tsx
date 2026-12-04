import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useLocation } from "wouter";
import {
  Activity, AlertTriangle, ArrowRight, Check, ChevronRight, CircleHelp, Clock3, Code2,
  FileClock, Flag, KeyRound, LoaderCircle, Plus, Radio, RefreshCw, Save,
  Settings2, ShieldCheck, ToggleLeft, ToggleRight, Webhook, X,
} from "lucide-react";
import { useAuthStore } from "@/store/auth-store";

type Category = "connector" | "api_client" | "webhook" | "secret_reference" | "rate_limit" | "feature_flag" | "offline_sync" | "notification" | "release";
type ConfigRecord = {
  id: number; category: Category; configKey: string; label: string; enabled: boolean; status: string;
  configuration: Record<string, unknown>; version: number; updatedBy?: string; createdAt: string; updatedAt: string;
};
type WebhookDelivery = {
  id: number; eventKey: string; eventType: string; endpointHost: string | null; status: string;
  attempts: number; httpStatus: number | null; lastError: string | null; deliveredAt: string | null; createdAt: string;
};
type Field = { key: string; label: string; hint?: string; type?: "text" | "url" | "number" | "textarea" | "list" | "select"; options?: string[]; required?: boolean };
type CategoryMeta = {
  category: Category; path: string; title: string; group: string; subtitle: string; icon: typeof Radio;
  description: string; fields: Field[]; actions: Array<"test" | "publish" | "disable" | "rollback">;
};

const CATEGORIES: CategoryMeta[] = [
  { category: "connector", path: "/super-admin/integrations/connectors", title: "Kết nối hệ thống", group: "Tích hợp & API", subtitle: "Cấu hình dịch vụ bên ngoài", icon: Radio, description: "Quản lý cấu hình kết nối giữa ParkOS và các nền tảng khác. Kiểm tra chỉ xác minh cấu hình và khả năng truy cập secret, không gửi yêu cầu đến hệ thống bên ngoài.", fields: [
    { key: "provider", label: "Nhà cung cấp", required: true }, { key: "baseUrl", label: "URL cơ sở", type: "url", required: true }, { key: "authType", label: "Phương thức xác thực", type: "select", options: ["none", "api_key", "oauth2", "basic"] }, { key: "secretReference", label: "Tên biến secret", hint: "Chỉ nhập tên biến trong Replit Secrets. Không nhập hoặc hiển thị giá trị secret." }, { key: "scopes", label: "Phạm vi truy cập", type: "list", hint: "Nhập nhiều giá trị, phân cách bằng dấu phẩy." }, { key: "timeoutSeconds", label: "Thời gian chờ (giây)", type: "number" },
  ], actions: ["test", "publish", "disable", "rollback"] },
  { category: "api_client", path: "/super-admin/integrations/clients", title: "Ứng dụng API", group: "Tích hợp & API", subtitle: "Quyền và phạm vi truy cập", icon: Code2, description: "Đăng ký ứng dụng sử dụng API và xác định phạm vi, giới hạn truy cập được cấp cho từng ứng dụng.", fields: [
    { key: "clientId", label: "Client ID", required: true }, { key: "description", label: "Mô tả", type: "textarea" }, { key: "scopes", label: "Phạm vi GET", type: "list", hint: "Chỉ GET; ví dụ GET:/parking-lots hoặc GET:/parking-sessions." }, { key: "parkingLotIds", label: "Mã bãi được phép", type: "list", hint: "Nhập mã bãi số, phân cách bằng dấu phẩy. Mọi kết quả chỉ giới hạn ở các bãi này." }, { key: "rateLimitPerMinute", label: "Số yêu cầu mỗi phút", type: "number" }, { key: "expiresAt", label: "Ngày hết hạn", hint: "Định dạng ISO, ví dụ 2026-12-31." },
  ], actions: ["test", "publish", "disable", "rollback"] },
  { category: "webhook", path: "/super-admin/integrations/webhooks", title: "Webhook", group: "Tích hợp & API", subtitle: "Điểm nhận sự kiện", icon: Webhook, description: "Lưu và xác thực cấu hình điểm nhận webhook. Lưu webhook chỉ cập nhật cấu hình, không gửi sự kiện hoặc yêu cầu đến endpoint.", fields: [
    { key: "endpointUrl", label: "URL endpoint", type: "url", required: true }, { key: "eventTypes", label: "Loại sự kiện", type: "list", hint: "Nhập tên sự kiện, phân cách bằng dấu phẩy. Hiện hỗ trợ partner.created và parking_lot.created." }, { key: "signingSecretReference", label: "Tên biến secret ký", hint: "Chỉ nhập tên biến tham chiếu. Tuyệt đối không nhập giá trị secret." }, { key: "retryPolicy", label: "Chính sách thử lại", type: "select", options: ["none", "standard", "extended"] },
  ], actions: ["test", "publish", "disable", "rollback"] },
  { category: "secret_reference", path: "/super-admin/integrations/secrets", title: "Tham chiếu secret", group: "Tích hợp & API", subtitle: "Chỉ lưu tên biến, không lưu giá trị", icon: KeyRound, description: "Tham chiếu biến trong Replit Secrets bằng tên. Không bao giờ nhập, lưu trữ hoặc hiển thị giá trị secret tại đây.", fields: [
    { key: "secretReference", label: "Tên biến trong Secrets", required: true, hint: "Ví dụ: PARKOS_PARTNER_API_KEY. Tuyệt đối không nhập giá trị secret." }, { key: "purpose", label: "Mục đích sử dụng", type: "textarea" }, { key: "owner", label: "Tích hợp sở hữu" },
  ], actions: ["test", "disable", "rollback"] },
  { category: "rate_limit", path: "/super-admin/integrations/rate-limits", title: "Giới hạn tốc độ", group: "Tích hợp & API", subtitle: "Ngưỡng kiểm soát lưu lượng", icon: Activity, description: "Thiết lập ngân sách yêu cầu và mức tăng đột biến cho lưu lượng API của nền tảng.", fields: [
    { key: "scope", label: "Đường dẫn API", hint: "Dùng đường dẫn bắt đầu bằng /, ví dụ /transactions hoặc /parking-sessions.", required: true }, { key: "requestsPerMinute", label: "Số yêu cầu mỗi phút", type: "number", required: true }, { key: "burst", label: "Số yêu cầu tăng đột biến", type: "number" }, { key: "windowSeconds", label: "Khoảng thời gian (giây)", type: "number" },
  ], actions: ["publish", "disable", "rollback"] },
  { category: "feature_flag", path: "/super-admin/system-config/feature-flags", title: "Feature flag", group: "Cấu hình hệ thống & phát hành", subtitle: "Kiểm soát phạm vi tính năng", icon: Flag, description: "Quản lý trạng thái khả dụng và phạm vi triển khai từng feature flag trên toàn nền tảng.", fields: [
    { key: "description", label: "Mô tả", type: "textarea" }, { key: "menuPath", label: "Đường dẫn menu", hint: "Ví dụ /partner/transactions. Menu sẽ bị ẩn khi tài khoản không thuộc nhóm được phát hành.", required: true }, { key: "apiPrefixes", label: "Đường dẫn API cần khóa", type: "list", hint: "Nhập các tiền tố API, phân cách bằng dấu phẩy; ví dụ /transactions,/payment-orders.", required: true }, { key: "rolloutPercent", label: "Tỷ lệ triển khai (%)", type: "number" }, { key: "environments", label: "Môi trường", type: "list" }, { key: "targetRoles", label: "Vai trò áp dụng", type: "list" },
  ], actions: ["publish", "disable", "rollback"] },
  { category: "offline_sync", path: "/super-admin/system-config/offline-sync", title: "Đồng bộ ngoại tuyến", group: "Cấu hình hệ thống & phát hành", subtitle: "Chính sách đồng bộ tại Edge", icon: RefreshCw, description: "Cấu hình chu kỳ đồng bộ ngoại tuyến, giới hạn hàng đợi và cách xử lý xung đột dữ liệu.", fields: [
    { key: "syncIntervalSeconds", label: "Chu kỳ đồng bộ (giây)", type: "number" }, { key: "maxQueueSize", label: "Kích thước hàng đợi tối đa", type: "number" }, { key: "conflictResolution", label: "Cách xử lý xung đột", type: "select", options: ["manual", "latest_write", "server_wins", "device_wins"] }, { key: "enabledEntityTypes", label: "Loại dữ liệu đồng bộ", type: "list" },
  ], actions: ["test", "publish", "disable", "rollback"] },
  { category: "notification", path: "/super-admin/system-config/notifications", title: "Thông báo", group: "Cấu hình hệ thống & phát hành", subtitle: "Điều phối thông báo hệ thống", icon: ToggleRight, description: "Cấu hình kênh gửi, sự kiện kích hoạt và mẫu nội dung thông báo.", fields: [
    { key: "channel", label: "Kênh thông báo", type: "select", options: ["email", "sms", "push", "in_app"] }, { key: "eventTypes", label: "Loại sự kiện", type: "list" }, { key: "templateKey", label: "Mã mẫu nội dung" }, { key: "recipient", label: "Người nhận hoặc nhóm nhận" },
  ], actions: ["test", "publish", "disable", "rollback"] },
  { category: "release", path: "/super-admin/system-config/releases", title: "Quản lý phát hành", group: "Cấu hình hệ thống & phát hành", subtitle: "Kiểm soát phát hành và rollback", icon: FileClock, description: "Theo dõi thông tin phiên bản và kiểm soát phát hành hoặc rollback theo quy trình cấu hình.", fields: [
    { key: "releaseVersion", label: "Phiên bản phát hành", required: true }, { key: "releaseNotes", label: "Ghi chú phát hành", type: "textarea" }, { key: "rolloutStrategy", label: "Chiến lược triển khai", type: "select", options: ["immediate", "canary", "staged"] }, { key: "targetEnvironment", label: "Môi trường đích", type: "select", options: ["development", "staging", "production"] },
  ], actions: ["test", "publish", "disable", "rollback"] },
];

const ACTION_LABELS: Record<string, string> = { test: "Kiểm tra sẵn sàng", publish: "Phát hành", disable: "Vô hiệu hóa", rollback: "Rollback" };
const OPTION_LABELS: Record<string, string> = {
  none: "Không dùng", api_key: "API key", oauth2: "OAuth 2.0", basic: "Cơ bản",
  standard: "Tiêu chuẩn", extended: "Mở rộng", manual: "Thủ công",
  latest_write: "Lần ghi mới nhất", server_wins: "Ưu tiên máy chủ", device_wins: "Ưu tiên thiết bị",
  email: "Email", sms: "SMS", push: "Thông báo đẩy", in_app: "Trong ứng dụng",
  immediate: "Ngay lập tức", canary: "Thử nghiệm giới hạn", staged: "Theo giai đoạn",
  development: "Phát triển", staging: "Tiền phát hành", production: "Vận hành chính thức",
};
const API_BASE = import.meta.env.VITE_API_BASE_URL ?? "";
const fieldInput = "mt-1.5 min-h-10 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground outline-none transition focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20";

function formatDate(value?: string) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function translateStatus(value?: unknown) {
  const status = String(value ?? "").toLowerCase();
  const labels: Record<string, string> = {
    active: "Đang hoạt động", enabled: "Đã bật", disabled: "Đã tắt", draft: "Bản nháp",
    published: "Đã phát hành", ready: "Sẵn sàng", configured: "Đã cấu hình", pending: "Đang chờ",
    failed: "Thất bại", error: "Lỗi", warning: "Cảnh báo", passed: "Đạt", blocked: "Bị chặn",
    success: "Thành công", degraded: "Hoạt động hạn chế",
    needs_attention: "Cần xử lý", not_required: "Không yêu cầu", missing: "Thiếu cấu hình",
    pass: "Đạt", fail: "Không đạt",
  };
  return labels[status] ?? (status ? status.replaceAll("_", " ") : "Chưa xác định");
}

function translateAction(value?: unknown) {
  const action = String(value ?? "").toLowerCase();
  const labels: Record<string, string> = {
    create: "Tạo mới", created: "Đã tạo", update: "Cập nhật", updated: "Đã cập nhật",
    publish: "Phát hành", published: "Đã phát hành", disable: "Vô hiệu hóa",
    disabled: "Đã vô hiệu hóa", rollback: "Rollback", test: "Kiểm tra sẵn sàng",
  };
  return labels[action] ?? translateStatus(value);
}

function readinessCheckParts(check: unknown, index: number) {
  if (typeof check === "string" || typeof check === "number" || typeof check === "boolean") {
    return { label: `Kiểm tra ${index + 1}`, status: "", note: String(check) };
  }
  if (!check || typeof check !== "object") return { label: `Kiểm tra ${index + 1}`, status: "", note: "Không có chi tiết." };
  const item = check as Record<string, unknown>;
  const rawLabel = String(item.label ?? item.name ?? item.key ?? item.check ?? `Kiểm tra ${index + 1}`);
  const checkLabels: Record<string, string> = {
    configuration: "Mức độ đầy đủ của cấu hình",
    endpoint_format: "Định dạng endpoint",
    secret_references: "Tham chiếu Secrets",
  };
  const label = checkLabels[rawLabel] ?? rawLabel;
  const status = item.status ?? item.result ?? "";
  const note = item.note ?? item.message ?? item.detail ?? item.description ?? "";
  return { label: String(label), status: status === "" ? "" : String(status), note: String(note) };
}

export default function SuperAdminConfigurationHub() {
  const [path] = useLocation();
  const token = useAuthStore((state) => state.token);
  const current = CATEGORIES.find((item) => item.path === path) ?? CATEGORIES[0];
  const [records, setRecords] = useState<ConfigRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [busyId, setBusyId] = useState<number | null>(null);
  const [notice, setNotice] = useState<{
    tone: "success" | "error"; message: string;
    readiness?: { status: string; checks: unknown[]; note: string };
  } | null>(null);
  const [editing, setEditing] = useState<ConfigRecord | null>(null);
  const [creating, setCreating] = useState(false);
  const [historyFor, setHistoryFor] = useState<number | null>(null);
  const [history, setHistory] = useState<unknown[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [formLabel, setFormLabel] = useState("");
  const [formKey, setFormKey] = useState("");
  const [formEnabled, setFormEnabled] = useState(true);
  const [formConfig, setFormConfig] = useState<Record<string, unknown>>({});
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState("");
  const [webhookDeliveries, setWebhookDeliveries] = useState<WebhookDelivery[]>([]);
  const [webhookHistoryError, setWebhookHistoryError] = useState("");
  const [webhookHistoryLoading, setWebhookHistoryLoading] = useState(false);
  const [oneTimeApiKey, setOneTimeApiKey] = useState("");
  const [credentialFor, setCredentialFor] = useState<number | null>(null);
  const [apiCredentials, setApiCredentials] = useState<Array<{id:number;keyPrefix:string;status:string;expiresAt:string|null;lastUsedAt:string|null}>>([]);

  const request = useCallback(async (url: string, init?: RequestInit) => {
    if (!token) throw new Error("Phiên đăng nhập không còn hiệu lực. Vui lòng đăng nhập lại.");
    const response = await fetch(`${API_BASE}${url}`, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, ...(init?.body ? { "Content-Type": "application/json" } : {}), ...init?.headers },
    });
    const body = await response.json().catch(() => null);
    if (!response.ok) throw new Error(`Yêu cầu chưa hoàn tất (HTTP ${response.status}). Vui lòng kiểm tra quyền truy cập hoặc thử lại.`);
    return body;
  }, [token]);

  const loadRecords = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    setLoadError("");
    try {
      const data = await request(`/api/platform-admin/configurations?category=${encodeURIComponent(current.category)}`);
      if (!Array.isArray(data)) throw new Error("Dữ liệu cấu hình trả về không đúng định dạng danh sách.");
      setRecords(data);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Không thể tải cấu hình. Vui lòng thử lại.");
    } finally {
      setLoading(false);
    }
  }, [current.category, request]);

  useEffect(() => {
    setRecords([]);
    setEditing(null);
    setCreating(false);
    setHistoryFor(null);
    setNotice(null);
    setOneTimeApiKey("");
    setCredentialFor(null);
    void loadRecords();
  }, [loadRecords]);

  const loadWebhookDeliveries = useCallback(async () => {
    if (current.category !== "webhook" || !token) return;
    setWebhookHistoryLoading(true); setWebhookHistoryError("");
    try {
      const result = await request("/api/platform-admin/webhooks/deliveries?limit=50");
      setWebhookDeliveries(Array.isArray(result) ? result : []);
    } catch (error) {
      setWebhookHistoryError(error instanceof Error ? error.message : "Không thể tải lịch sử giao webhook.");
    } finally { setWebhookHistoryLoading(false); }
  }, [current.category, request, token]);

  useEffect(() => { void loadWebhookDeliveries(); }, [loadWebhookDeliveries]);

  const visibleRecords = useMemo(() => records.filter((record) =>
    !(current.category === "feature_flag" && typeof record.configuration.moduleKey === "string") &&
    `${record.label} ${record.configKey} ${record.status}`.toLowerCase().includes(query.toLowerCase().trim())
  ), [records, query, current.category]);

  const openCreate = () => {
    setEditing(null); setCreating(true); setFormLabel(""); setFormKey(""); setFormEnabled(false); setFormConfig({});
    setNotice(null);
  };
  const openEdit = (record: ConfigRecord) => {
    setEditing(record); setCreating(false); setFormLabel(record.label); setFormKey(record.configKey);
    setFormEnabled(record.enabled); setFormConfig(record.configuration ?? {}); setNotice(null);
  };
  const closeEditor = () => { setEditing(null); setCreating(false); };

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true); setNotice(null);
    try {
      const config = Object.fromEntries(Object.entries(formConfig).filter(([, value]) => value !== "" && value !== undefined)
        .map(([key, value]) => [key, key === "parkingLotIds" && Array.isArray(value) ? value.map(Number) : value]));
      if (creating) {
        await request("/api/platform-admin/configurations", { method: "POST", body: JSON.stringify({ category: current.category, configKey: formKey.trim(), label: formLabel.trim(), enabled: formEnabled, configuration: config }) });
      } else if (editing) {
        await request(`/api/platform-admin/configurations/${editing.id}`, { method: "PATCH", body: JSON.stringify({ label: formLabel.trim(), enabled: formEnabled, configuration: config, expectedVersion: editing.version }) });
      }
      closeEditor();
      setNotice({ tone: "success", message: creating ? "Đã tạo cấu hình." : "Đã lưu cấu hình." });
      await loadRecords(true);
    } catch (error) {
      setNotice({ tone: "error", message: error instanceof Error ? error.message : "Không thể lưu cấu hình. Vui lòng thử lại." });
    } finally { setSaving(false); }
  };

  const toggleRecord = async (record: ConfigRecord) => {
    setBusyId(record.id); setNotice(null);
    try {
      await request(`/api/platform-admin/configurations/${record.id}`, { method: "PATCH", body: JSON.stringify({ enabled: !record.enabled, expectedVersion: record.version }) });
      setNotice({ tone: "success", message: `Đã ${record.enabled ? "tắt" : "bật"} cấu hình “${record.label}”.` });
      await loadRecords(true);
    } catch (error) { setNotice({ tone: "error", message: error instanceof Error ? error.message : "Không thể cập nhật trạng thái. Vui lòng thử lại." }); }
    finally { setBusyId(null); }
  };

  const runAction = async (record: ConfigRecord, action: "test" | "publish" | "disable" | "rollback") => {
    setBusyId(record.id); setNotice(null);
    try {
      const result = await request(`/api/platform-admin/configurations/${record.id}/actions`, { method: "POST", body: JSON.stringify({ action }) });
      if (action === "test") {
        const checks = Array.isArray(result?.checks) ? result.checks : [];
        setNotice({
          tone: result?.status === "ready" ? "success" : "error",
          message: result?.status === "ready"
            ? "Cấu hình đạt kiểm tra sẵn sàng. Không gửi yêu cầu đến hệ thống bên ngoài."
            : "Cấu hình cần được xử lý trước khi sẵn sàng. Không gửi yêu cầu đến hệ thống bên ngoài.",
          readiness: {
            status: String(result?.status ?? "Không có trạng thái"),
            checks,
            note: result?.note == null ? "" : String(result.note),
          },
        });
      } else {
        setNotice({ tone: "success", message: `Đã hoàn tất thao tác ${ACTION_LABELS[action].toLowerCase()}.` });
      }
      await loadRecords(true);
    } catch (error) { setNotice({ tone: "error", message: error instanceof Error ? error.message : `Không thể thực hiện thao tác ${ACTION_LABELS[action].toLowerCase()}.` }); }
    finally { setBusyId(null); }
  };

  const loadApiCredentials = async (record: ConfigRecord) => {
    setCredentialFor(record.id);
    try {
      const result = await request(`/api/platform-admin/configurations/${record.id}/credentials`);
      setApiCredentials(Array.isArray(result) ? result : []);
    } catch (error) { setNotice({ tone: "error", message: error instanceof Error ? error.message : "Không thể tải danh sách khóa." }); }
  };

  const issueApiCredential = async (record: ConfigRecord) => {
    if (!window.confirm("Cấp khóa mới sẽ thu hồi tất cả khóa đang hoạt động của ứng dụng này. Tiếp tục?")) return;
    setBusyId(record.id); setNotice(null); setOneTimeApiKey("");
    try {
      const result = await request(`/api/platform-admin/configurations/${record.id}/credentials`, { method: "POST" });
      setOneTimeApiKey(result.secret);
      setNotice({ tone: "success", message: "Khóa mới đã cấp. Khóa cũ (nếu có) đã bị thu hồi; hãy sao chép khóa này ngay." });
      await loadApiCredentials(record);
    } catch (error) { setNotice({ tone: "error", message: error instanceof Error ? error.message : "Không thể cấp khóa API." }); }
    finally { setBusyId(null); }
  };

  const revokeApiCredential = async (record: ConfigRecord, credentialId: number) => {
    try {
      await request(`/api/platform-admin/configurations/${record.id}/credentials/${credentialId}/revoke`, { method: "POST" });
      setNotice({ tone: "success", message: "Đã thu hồi khóa API." });
      await loadApiCredentials(record);
    } catch (error) { setNotice({ tone: "error", message: error instanceof Error ? error.message : "Không thể thu hồi khóa." }); }
  };

  const showHistory = async (record: ConfigRecord) => {
    setHistoryFor(record.id); setHistory([]); setHistoryError(""); setHistoryLoading(true);
    try {
      const result = await request(`/api/platform-admin/configurations/${record.id}/history`);
      setHistory(Array.isArray(result) ? result : Array.isArray(result?.history) ? result.history : []);
    } catch (error) { setHistoryError(error instanceof Error ? error.message : "Không thể tải lịch sử phiên bản."); }
    finally { setHistoryLoading(false); }
  };

  const Icon = current.icon;
  return (
    <main className="mx-auto w-full max-w-7xl space-y-6" data-testid="page-super-admin-configurations">
      <header className="relative overflow-hidden rounded-2xl border border-[#c9ded7] bg-[#eaf4ef] px-5 py-6 sm:px-7 sm:py-7">
        <div className="absolute -right-8 -top-20 h-64 w-64 rounded-full border-[36px] border-[#d8e9e0]/70" aria-hidden="true" />
        <div className="relative flex flex-wrap items-start justify-between gap-5">
          <div className="max-w-3xl">
            <div className="mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em] text-[#547a6c]">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#cfe5d9] text-[#2d604d]"><Icon className="h-4 w-4" /></span>
              Quản trị cấp cao <ChevronRight className="h-3 w-3" /> {current.group}
            </div>
            <h1 className="text-3xl font-black tracking-[-0.04em] text-[#183d35] sm:text-[2.55rem]" data-testid="text-config-title">{current.title}</h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-[#527167]">{current.description}</p>
          </div>
          <button type="button" onClick={openCreate} data-testid="button-create-configuration"
            className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-[#1c5748] px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#16483c] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1c5748] focus-visible:ring-offset-2">
            <Plus className="h-4 w-4" /> Tạo cấu hình
          </button>
        </div>
        <div className="relative mt-6 grid gap-3 border-t border-[#c9ded7] pt-4 sm:grid-cols-3">
          <div className="flex items-center gap-3"><span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#dcece3] text-[#376b56]"><Settings2 className="h-4 w-4" /></span><div><div className="text-[11px] font-semibold uppercase tracking-wider text-[#688278]">Danh mục</div><div className="text-sm font-bold text-[#25493d]">{current.title}</div></div></div>
          <div className="flex items-center gap-3"><span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#dcece3] text-[#376b56]"><ShieldCheck className="h-4 w-4" /></span><div><div className="text-[11px] font-semibold uppercase tracking-wider text-[#688278]">Số cấu hình</div><div className="text-sm font-bold text-[#25493d]">{loading ? "Đang tải" : records.length}</div></div></div>
          <div className="flex items-center gap-3"><span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#dcece3] text-[#376b56]"><CircleHelp className="h-4 w-4" /></span><div><div className="text-[11px] font-semibold uppercase tracking-wider text-[#688278]">Kiểm soát thay đổi</div><div className="text-sm font-bold text-[#25493d]">Có phiên bản · có kiểm toán</div></div></div>
        </div>
      </header>

      <nav className="flex gap-2 overflow-x-auto pb-1" aria-label="Danh mục cấu hình">
        {CATEGORIES.map((item) => {
          const NavIcon = item.icon;
          const active = item.category === current.category;
          return <Link key={item.path} href={item.path} aria-current={active ? "page" : undefined}
            className={`flex min-h-10 shrink-0 items-center gap-2 rounded-lg border px-3 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${active ? "border-[#8eb9a5] bg-[#e8f2ec] text-[#245843]" : "border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground"}`}>
            <NavIcon className="h-3.5 w-3.5" />{item.title}
          </Link>;
        })}
      </nav>

      {notice && <div role={notice.tone === "error" ? "alert" : "status"} data-testid="status-config-notice" className={`flex items-start gap-2 rounded-lg border px-4 py-3 text-sm ${notice.tone === "error" ? "border-red-300 bg-red-50 text-red-800" : "border-[#b9d8c7] bg-[#eff8f2] text-[#245843]"}`}>
        {notice.tone === "error" ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> : <Check className="mt-0.5 h-4 w-4 shrink-0" />}
        <div className="min-w-0 flex-1">
          <p>{notice.message}</p>
          {notice.readiness && <div className="mt-3 space-y-2 border-t border-current/15 pt-3">
            <p><strong>Trạng thái kiểm tra:</strong> <code className="rounded bg-black/5 px-1.5 py-0.5">{notice.readiness.status}</code></p>
            <div><strong>Các mục kiểm tra</strong>
              {notice.readiness.checks.length ? <ul className="mt-1.5 space-y-1.5">
                {notice.readiness.checks.map((check, index) => {
                  const parts = readinessCheckParts(check, index);
                  return <li key={index} className="rounded-md bg-black/[0.035] px-2.5 py-2">
                    <span className="font-semibold">{parts.label}</span>
                    {parts.status && <span className="ml-2 rounded bg-black/5 px-1.5 py-0.5 text-xs">{translateStatus(parts.status)}</span>}
                    {parts.note && <p className="mt-1 text-xs leading-5">{parts.note}</p>}
                  </li>;
                })}
              </ul> : <p className="mt-1 text-xs">Máy chủ không trả về mục kiểm tra chi tiết.</p>}
            </div>
            {notice.readiness.note && <p><strong>Ghi chú:</strong> {notice.readiness.note}</p>}
          </div>}
        </div>
      </div>}
      {oneTimeApiKey && <section role="alert" className="rounded-xl border border-amber-400 bg-amber-50 p-4 text-sm text-amber-950">
        <strong>Khóa API chỉ hiển thị lần này</strong><p className="mt-1">Lưu khóa vào kho bí mật an toàn. Khi xoay vòng, khóa hoạt động trước đó bị thu hồi.</p>
        <code className="mt-2 block break-all rounded bg-white p-3 font-mono text-xs">{oneTimeApiKey}</code>
        <button type="button" className="mt-2 rounded border border-amber-700 px-3 py-1.5 text-xs font-bold" onClick={() => void navigator.clipboard?.writeText(oneTimeApiKey)}>Sao chép khóa</button>
      </section>}

      {current.category === "webhook" && <section className="overflow-hidden rounded-xl border border-border bg-card shadow-sm" data-testid="webhook-delivery-history">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-5">
          <div><h2 className="text-sm font-bold">Lịch sử giao nhận gần đây</h2><p className="mt-0.5 text-xs text-muted-foreground">Tối đa 50 lần giao gần nhất; không hiển thị giá trị secret.</p></div>
          <button type="button" onClick={() => void loadWebhookDeliveries()} disabled={webhookHistoryLoading} className="min-h-9 rounded-md border border-border px-3 text-xs font-semibold disabled:opacity-50">
            {webhookHistoryLoading ? "Đang tải…" : "Làm mới"}
          </button>
        </div>
        {webhookHistoryError ? <p role="alert" className="p-4 text-sm text-red-700">{webhookHistoryError}</p>
          : webhookHistoryLoading && !webhookDeliveries.length ? <p className="p-4 text-sm text-muted-foreground">Đang tải lịch sử…</p>
            : !webhookDeliveries.length ? <p className="p-5 text-sm text-muted-foreground">Chưa có sự kiện phù hợp được gửi.</p>
              : <div className="overflow-x-auto"><table className="w-full min-w-[700px] text-left text-xs">
                <thead className="bg-muted/50 text-muted-foreground"><tr><th className="px-4 py-2">Sự kiện</th><th className="px-4 py-2">Đích nhận</th><th className="px-4 py-2">Trạng thái</th><th className="px-4 py-2">Lần thử</th><th className="px-4 py-2">Thời gian</th><th className="px-4 py-2">Thông tin</th></tr></thead>
                <tbody className="divide-y divide-border">{webhookDeliveries.map((delivery) => <tr key={delivery.id}>
                  <td className="px-4 py-2"><strong>{delivery.eventType}</strong><span className="mt-0.5 block font-mono text-[10px] text-muted-foreground">{delivery.eventKey.slice(0, 16)}</span></td>
                  <td className="px-4 py-2">{delivery.endpointHost ?? "—"}</td><td className="px-4 py-2">{translateStatus(delivery.status)}</td>
                  <td className="px-4 py-2">{delivery.attempts}{delivery.httpStatus ? ` · HTTP ${delivery.httpStatus}` : ""}</td>
                  <td className="px-4 py-2">{formatDate(delivery.deliveredAt ?? delivery.createdAt)}</td>
                  <td className="max-w-64 truncate px-4 py-2 text-muted-foreground" title={delivery.lastError ?? undefined}>{delivery.lastError ?? "—"}</td>
                </tr>)}</tbody>
              </table></div>}
      </section>}

      <section className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-4 sm:px-5">
          <div><h2 className="text-base font-bold tracking-tight">Danh sách cấu hình</h2><p className="mt-0.5 text-xs text-muted-foreground">{current.subtitle}</p></div>
          <div className="flex w-full gap-2 sm:w-auto">
            <label className="sr-only" htmlFor="configuration-search">Tìm cấu hình</label>
            <input id="configuration-search" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Tìm theo mã hoặc tên" data-testid="input-config-search" className="min-h-10 min-w-0 flex-1 rounded-lg border border-border bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-primary/30 sm:w-56" />
            <button type="button" onClick={() => void loadRecords()} disabled={loading} aria-label="Tải lại cấu hình" data-testid="button-refresh-configurations" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-border bg-background text-muted-foreground hover:bg-muted disabled:opacity-50">
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            </button>
          </div>
        </div>

        {loading ? <div className="space-y-3 p-5" role="status" aria-label="Đang tải cấu hình">
          {[1, 2, 3].map((row) => <div key={row} className="h-[76px] animate-pulse rounded-lg bg-muted/70" />)}
        </div> : loadError ? <div className="px-5 py-12 text-center">
          <AlertTriangle className="mx-auto h-8 w-8 text-amber-600" /><h3 className="mt-3 font-bold">Không thể tải cấu hình</h3>
          <p className="mx-auto mt-1 max-w-lg text-sm text-muted-foreground">{loadError}</p>
          <button type="button" onClick={() => void loadRecords()} data-testid="button-retry-configurations" className="mt-4 inline-flex min-h-10 items-center gap-2 rounded-lg border border-border px-4 text-sm font-semibold hover:bg-muted"><RefreshCw className="h-4 w-4" /> Thử lại</button>
        </div> : visibleRecords.length === 0 ? <div className="px-5 py-14 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-[#edf5f0] text-[#44755f]"><Icon className="h-5 w-5" /></div>
          <h3 className="mt-3 font-bold">{records.length === 0 ? "Chưa có cấu hình" : "Không tìm thấy cấu hình phù hợp"}</h3>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">{records.length === 0 ? `Tạo cấu hình ${current.title.toLowerCase()} đầu tiên cho nền tảng.` : "Thử tìm bằng mã, tên hoặc trạng thái khác."}</p>
          {records.length === 0 && <button type="button" onClick={openCreate} className="mt-4 inline-flex min-h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-bold text-primary-foreground hover:opacity-90"><Plus className="h-4 w-4" /> Tạo cấu hình</button>}
        </div> : <div className="divide-y divide-border">
          {visibleRecords.map((record) => {
            const recordBusy = busyId === record.id;
            return <article key={record.id} data-testid={`row-configuration-${record.id}`} className="px-4 py-4 transition-colors hover:bg-muted/20 sm:px-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-3">
                  <div className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${record.enabled ? "bg-[#eaf4ee] text-[#32684d]" : "bg-muted text-muted-foreground"}`}><Icon className="h-4 w-4" /></div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2"><h3 className="truncate text-sm font-bold">{record.label}</h3><span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${record.enabled ? "bg-[#e7f4eb] text-[#32704d]" : "bg-muted text-muted-foreground"}`}>{record.enabled ? "Đang bật" : "Đang tắt"}</span><span className="rounded-full border border-border px-2 py-0.5 text-[10px] font-semibold text-muted-foreground">{translateStatus(record.status)}</span></div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-muted-foreground"><span>{record.configKey}</span><span className="inline-flex items-center gap-1 font-sans"><Clock3 className="h-3 w-3" /> Cập nhật {formatDate(record.updatedAt)}</span><span className="font-sans">v{record.version}</span></div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button type="button" onClick={() => openEdit(record)} data-testid={`button-edit-config-${record.id}`} className="min-h-9 rounded-md border border-border px-3 text-xs font-semibold hover:bg-muted">Chỉnh sửa</button>
                  <button type="button" disabled={recordBusy} onClick={() => void toggleRecord(record)} data-testid={`button-toggle-config-${record.id}`} aria-label={`${record.enabled ? "Tắt" : "Bật"} ${record.label}`} className="flex min-h-9 items-center gap-1.5 rounded-md border border-border px-2.5 text-xs font-semibold hover:bg-muted disabled:opacity-50">
                    {recordBusy ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : record.enabled ? <ToggleRight className="h-4 w-4 text-[#367253]" /> : <ToggleLeft className="h-4 w-4" />}{record.enabled ? "Tắt" : "Bật"}
                  </button>
                  <button type="button" onClick={() => void showHistory(record)} data-testid={`button-history-config-${record.id}`} className="flex min-h-9 items-center gap-1.5 rounded-md border border-border px-2.5 text-xs font-semibold hover:bg-muted"><FileClock className="h-3.5 w-3.5" /> Lịch sử</button>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5 pl-12">
                {current.category === "api_client" && <>
                  <button type="button" disabled={recordBusy || record.status !== "published" || !record.enabled} onClick={() => void issueApiCredential(record)} className="min-h-8 rounded-md border border-border px-2.5 text-[11px] font-bold disabled:opacity-40">Cấp / xoay vòng khóa</button>
                  <button type="button" disabled={recordBusy} onClick={() => void loadApiCredentials(record)} className="min-h-8 rounded-md border border-border px-2.5 text-[11px] font-bold">Danh sách khóa</button>
                  {credentialFor === record.id && apiCredentials.map((credential) => <span key={credential.id} className="inline-flex items-center gap-2 rounded-md bg-muted px-2 py-1 text-[10px]">
                    <code>{credential.keyPrefix}…</code> · {translateStatus(credential.status)} · hết hạn {formatDate(credential.expiresAt ?? undefined)} · dùng {formatDate(credential.lastUsedAt ?? undefined)}
                    {credential.status === "active" && <button type="button" onClick={() => void revokeApiCredential(record, credential.id)} className="font-bold text-red-700">Thu hồi</button>}
                  </span>)}
                </>}
                {current.actions.map((action) => <button type="button" key={action} disabled={recordBusy} onClick={() => void runAction(record, action)} data-testid={`button-action-${action}-${record.id}`}
                  className={`inline-flex min-h-8 items-center gap-1.5 rounded-md px-2.5 text-[11px] font-bold transition disabled:cursor-wait disabled:opacity-50 ${action === "publish" ? "bg-[#e9f3ed] text-[#2c6547] hover:bg-[#dcece2]" : "border border-border text-muted-foreground hover:bg-muted hover:text-foreground"}`}>
                  {recordBusy ? <LoaderCircle className="h-3 w-3 animate-spin" /> : action === "test" ? <ShieldCheck className="h-3 w-3" /> : action === "rollback" ? <RefreshCw className="h-3 w-3" /> : action === "disable" ? <X className="h-3 w-3" /> : <ArrowRight className="h-3 w-3" />}{ACTION_LABELS[action]}
                </button>)}
              </div>
            </article>;
          })}
        </div>}
      </section>

      {(creating || editing) && <div className="fixed inset-0 z-[70] flex items-end justify-center bg-[#10251e]/45 p-0 backdrop-blur-[2px] sm:items-center sm:p-5" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) closeEditor(); }}>
        <section role="dialog" aria-modal="true" aria-labelledby="config-editor-title" className="max-h-[92dvh] w-full max-w-2xl overflow-y-auto rounded-t-2xl border border-border bg-card shadow-2xl sm:rounded-2xl">
          <div className="sticky top-0 z-10 flex items-start justify-between border-b border-border bg-card/95 px-5 py-4 backdrop-blur">
            <div><div className="text-[10px] font-bold uppercase tracking-[0.16em] text-primary">{current.title}</div><h2 id="config-editor-title" className="mt-1 text-xl font-black">{creating ? "Tạo cấu hình" : "Chỉnh sửa cấu hình"}</h2></div>
            <button type="button" onClick={closeEditor} aria-label="Đóng biểu mẫu" data-testid="button-close-config-editor" className="flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted"><X className="h-4 w-4" /></button>
          </div>
          <form onSubmit={save} className="space-y-5 p-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="text-xs font-bold text-foreground">Mã cấu hình
                <input required disabled={!creating} value={formKey} onChange={(event) => setFormKey(event.target.value)} placeholder="Ví dụ: partner-sync" data-testid="input-config-key" className={`${fieldInput} disabled:cursor-not-allowed disabled:bg-muted`} />
              </label>
              <label className="text-xs font-bold text-foreground">Tên hiển thị
                <input required value={formLabel} onChange={(event) => setFormLabel(event.target.value)} placeholder="Nhập tên cấu hình" data-testid="input-config-label" className={fieldInput} />
              </label>
            </div>
            <div className="space-y-4">
              {current.fields.map((field) => {
                const value = formConfig[field.key];
                const stringValue = Array.isArray(value) ? value.join(", ") : value == null ? "" : String(value);
                const setValue = (next: string) => setFormConfig((previous) => ({ ...previous, [field.key]: field.type === "number" ? (next === "" ? "" : Number(next)) : field.type === "list" ? next.split(",").map((part) => part.trim()).filter(Boolean) : next }));
                return <label key={field.key} className="block text-xs font-bold text-foreground">{field.label}{field.required && <span className="ml-1 text-red-700" aria-label="bắt buộc">*</span>}
                  {field.type === "textarea" ? <textarea rows={3} value={stringValue} onChange={(event) => setValue(event.target.value)} data-testid={`input-config-${field.key}`} className={`${fieldInput} resize-y`} /> :
                    field.type === "select" ? <select value={stringValue} onChange={(event) => setValue(event.target.value)} data-testid={`input-config-${field.key}`} className={fieldInput}><option value="">Chọn một tùy chọn</option>{field.options?.map((option) => <option key={option} value={option}>{OPTION_LABELS[option] ?? option.replaceAll("_", " ")}</option>)}</select> :
                      <input required={field.required} type={field.type === "number" ? "number" : field.type === "url" ? "url" : "text"} min={field.type === "number" ? 0 : undefined} value={stringValue} onChange={(event) => setValue(event.target.value)} data-testid={`input-config-${field.key}`} placeholder={field.type === "list" ? "Giá trị thứ nhất, giá trị thứ hai" : undefined} autoComplete={field.key.toLowerCase().includes("secret") ? "off" : undefined} className={fieldInput} />}
                  {field.hint && <span className="mt-1 block text-[11px] font-normal leading-4 text-muted-foreground">{field.hint}</span>}
                </label>;
              })}
            </div>
            <label className="flex min-h-12 cursor-pointer items-center justify-between rounded-lg border border-border bg-background px-3.5">
              <span><span className="block text-sm font-bold">Bật bản ghi</span><span className="block text-xs text-muted-foreground">Trạng thái này chưa tự áp dụng thay đổi vào hệ thống đang chạy.</span></span>
              <input type="checkbox" checked={formEnabled} onChange={(event) => setFormEnabled(event.target.checked)} data-testid="input-config-enabled" className="h-4 w-4 accent-[#28634e]" />
            </label>
            <div className="flex flex-col-reverse justify-end gap-2 border-t border-border pt-4 sm:flex-row">
              <button type="button" onClick={closeEditor} className="min-h-10 rounded-lg border border-border px-4 text-sm font-semibold hover:bg-muted">Hủy</button>
              <button type="submit" disabled={saving} data-testid="button-save-configuration" className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-[#1c5748] px-4 text-sm font-bold text-white hover:bg-[#16483c] disabled:opacity-60">
                {saving ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}{saving ? "Đang lưu…" : creating ? "Tạo cấu hình" : "Lưu thay đổi"}
              </button>
            </div>
          </form>
        </section>
      </div>}

      {historyFor !== null && <div className="fixed inset-0 z-[75] flex items-end justify-center bg-[#10251e]/45 p-0 backdrop-blur-[2px] sm:items-center sm:p-5" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setHistoryFor(null); }}>
        <section role="dialog" aria-modal="true" aria-labelledby="history-title" className="max-h-[82dvh] w-full max-w-2xl overflow-y-auto rounded-t-2xl border border-border bg-card shadow-2xl sm:rounded-2xl">
          <div className="flex items-start justify-between border-b border-border px-5 py-4">
            <div><div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-primary"><FileClock className="h-4 w-4" /> Nhật ký thay đổi</div><h2 id="history-title" className="mt-1 text-xl font-black">Lịch sử phiên bản</h2></div>
            <button type="button" onClick={() => setHistoryFor(null)} aria-label="Đóng lịch sử phiên bản" data-testid="button-close-config-history" className="flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted"><X className="h-4 w-4" /></button>
          </div>
          {historyLoading ? <div role="status" aria-label="Đang tải lịch sử phiên bản" className="space-y-3 p-5"><div className="h-14 animate-pulse rounded-lg bg-muted" /><div className="h-14 animate-pulse rounded-lg bg-muted" /></div> : historyError ? <div role="alert" className="px-5 py-10 text-center text-sm text-destructive">{historyError}</div> : history.length ? <ol className="divide-y divide-border">
            {history.map((entry: any, index) => <li key={entry.id ?? entry.version ?? index} className="flex gap-3 px-5 py-4">
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#eaf4ee] text-[#32684d]"><Clock3 className="h-4 w-4" /></span>
              <div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-x-2 gap-y-1"><strong className="text-sm">Phiên bản {entry.version ?? "—"}</strong><span className="text-xs text-muted-foreground">{formatDate(entry.createdAt ?? entry.updatedAt)}</span></div><div className="mt-1 text-xs text-muted-foreground">{entry.updatedBy ?? entry.actor ?? (entry.actorUserId != null ? `Người dùng #${entry.actorUserId}` : "Hệ thống")}{entry.actorUserId != null && (entry.updatedBy || entry.actor) ? ` · ID người dùng ${entry.actorUserId}` : ""}{entry.action ? ` · ${translateAction(entry.action)}` : ""}</div>{entry.label && <div className="mt-1 text-sm">{entry.label}</div>}</div>
            </li>)}
          </ol> : <div className="px-5 py-12 text-center text-sm text-muted-foreground">Chưa có lịch sử phiên bản cho cấu hình này.</div>}
        </section>
      </div>}
    </main>
  );
}
