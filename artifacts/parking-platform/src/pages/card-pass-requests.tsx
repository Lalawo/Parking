import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { Check, ClipboardList, History, RefreshCw, X } from "lucide-react";
import { useAuthStore } from "@/store/auth-store";
import { getRegistrantOptionsForSite, REGISTRANT_GROUP_LABELS } from "@workspace/card-pass-policy";
import { askText } from "@/components/prompt-dialog";

const REQUEST_STATUS_LABELS: Record<string, string> = {
  submitted: "Chờ duyệt",
  approved: "Đã duyệt · chờ cấp vé",
  rejected: "Đã từ chối",
  policy_review: "Cần rà soát chính sách",
  issued: "Đã cấp vé",
  cancelled: "Đã hủy",
};
const PAYMENT_STATUS_LABELS: Record<string, string> = {
  pending: "Chờ thanh toán", paid: "Đã thanh toán", failed: "Thanh toán lỗi", refunded: "Đã hoàn tiền",
};

const API = import.meta.env.BASE_URL.replace(/\/$/, "");
type Lot = { id: number; name: string; city?: string; siteType?: string };
const VERIFICATION_HINTS: Record<string, string> = {
  employee: "Thẻ nhân viên hoặc xác nhận nhân sự",
  resident: "Xác nhận căn hộ / cư trú hoặc hợp đồng thuê",
  faculty: "Thẻ giảng viên hoặc xác nhận của trường",
  student: "Thẻ học sinh / sinh viên hoặc xác nhận của trường",
  parent_guardian: "Xác nhận của trường về học sinh được bảo trợ",
  airline_staff: "Thẻ hãng hàng không hoặc xác nhận của đơn vị",
  mall_tenant: "Thẻ nhân viên cửa hàng hoặc xác nhận của bên thuê",
  contractor: "Hợp đồng hoặc xác nhận của đơn vị nhà thầu",
  medical_staff: "Thẻ nhân viên y tế hoặc xác nhận của bệnh viện",
  transport_operator: "Hợp đồng / xác nhận của đơn vị vận tải",
  hotel_staff: "Thẻ nhân viên khách sạn hoặc xác nhận nhân sự",
  tenant: "Hợp đồng thuê hoặc xác nhận của đơn vị quản lý",
  monthly_subscriber: "Hợp đồng thuê bao tháng",
};
const getRegistrantSummary = (row: RequestRow) => {
  const evidence = row.verificationSource && row.verificationIssuer
    ? ` · Chứng minh: ${row.verificationSource} · ${row.verificationIssuer}`
    : " · Nguồn chứng minh chưa hiển thị hoặc chưa ghi nhận";
  if (row.parkingUserType === "employee") {
    return `Nhân viên · ${row.employeeCode ?? "—"}${row.department ? ` · ${row.department}` : ""}${evidence}`;
  }
  if (row.parkingUserType === "resident") {
    return `Cư dân · căn ${row.apartmentCode ?? "—"} · ${row.residencyType === "tenant" ? "người thuê" : "chủ hộ"}${evidence}`;
  }
  return `${REGISTRANT_GROUP_LABELS[row.parkingUserType as keyof typeof REGISTRANT_GROUP_LABELS] ?? row.parkingUserType} · ${row.affiliationCode ?? "—"}${row.affiliationUnit ? ` · ${row.affiliationUnit}` : ""}${evidence}`;
};
type RequestRow = {
  id: number; requestCode: string; credentialType: string; lotId: number; partnerId: number;
  parkingUserType: string; employeeCode: string | null; department: string | null;
  apartmentCode: string | null; residencyType: "owner" | "tenant" | null;
  affiliationCode: string | null; affiliationUnit: string | null; relationshipValidUntil: string | null;
  verificationSource: string | null; verificationIssuer: string | null;
  plateNumber: string; vehicleType: string; zone: string | null; ownerName: string | null; ownerPhone: string | null;
  cardNumber: string | null; rfid: string | null; startsAt: string; termMonths: number;
  monthlyFee: string; status: string; reviewNote: string | null; ticketId: number | null;
  issuedAt: string | null; createdAt: string;
  issuedTicket: null | {
    id: number; ticketNumber: string; startsAt: string | null; expiresAt: string | null;
    paymentStatus: string; monthlyFee: string | null;
  };
  policyCapacity: null | {
    policyId: number; policyName: string; enabled: boolean;
    activeVehicles: number; maxVehicles: number; remainingVehicles: number;
    maxVehiclesPerEmployee: number; maxVehiclesPerApartment: number;
  };
  policyProposalReason: string | null;
  policyProposedBy: number | null;
  proposedPolicy: null | {
    id: number; name: string; vehicleType: string; monthlyFee: string;
    termMonths: number; enabled: boolean;
  };
};
type Policy = {
  id: number; name: string; code: string; vehicleType: string; monthlyFee: string;
  termMonths: number; enabled: boolean; allowedLotIds: number[]; allowedZones: string[];
  maxVehiclesPerEmployee: number; maxVehiclesPerApartment: number;
};
type RelatedVehicle = {
  id: number; ticketNumber: string; plateNumber: string; vehicleType: string;
  status: string; membershipStatus: string | null; startsAt: string | null; expiresAt: string | null;
};
type RequestHistoryEvent = {
  id: number; action: string; actorName: string; occurredAt: string;
  details: {
    status?: string; decision?: string; note?: string; reviewNote?: string; reason?: string; proposalReason?: string;
    originalMonthlyFee?: string | number; proposedMonthlyFee?: string | number; originalFee?: string | number;
    approvedFee?: string | number; originalTermMonths?: number; proposedTermMonths?: number; approvedTermMonths?: number;
    policyBefore?: { id: number; name: string } | null; policyAfter?: { id: number; name: string } | null;
    credentialBefore?: string; credentialAfter?: string; credentialTypeBefore?: string; credentialTypeAfter?: string;
  };
};
type RequestNotification = {
  id: number; title: string; message: string; type: string; isRead: number;
  linkTo: string | null; createdAt: string;
};
type NotificationReadFilter = "all" | "unread" | "read";
type NotificationFilters = { read: NotificationReadFilter; fromDate: string; toDate: string };
const DEFAULT_NOTIFICATION_FILTERS: NotificationFilters = { read: "all", fromDate: "", toDate: "" };
const isDateInputValue = (value: unknown): value is string => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};
const parseNotificationFilters = (raw: string | null): NotificationFilters => {
  if (!raw) return DEFAULT_NOTIFICATION_FILTERS;
  try {
    const parsed = JSON.parse(raw) as Partial<NotificationFilters>;
    return {
      read: parsed.read === "unread" || parsed.read === "read" ? parsed.read : "all",
      fromDate: isDateInputValue(parsed.fromDate) ? parsed.fromDate : "",
      toDate: isDateInputValue(parsed.toDate) ? parsed.toDate : "",
    };
  } catch {
    return DEFAULT_NOTIFICATION_FILTERS;
  }
};
const formatNotificationFilterDate = (value: string) => value
  ? new Intl.DateTimeFormat("vi-VN").format(new Date(`${value}T00:00:00`))
  : "Không giới hạn";
const hasPendingNotificationFilterSync = (raw: string | null) => {
  if (!raw) return false;
  try {
    return (JSON.parse(raw) as { pendingSync?: unknown }).pendingSync === true;
  } catch {
    return false;
  }
};
const formatListUpdatedAt = (value: number) => new Intl.DateTimeFormat("vi-VN", {
  dateStyle: "short", timeStyle: "short",
}).format(value);

export default function CardPassRequestsPage() {
  const token = useAuthStore((state) => state.token);
  const user = useAuthStore((state) => state.user);
  const role = user?.role;
  const [rows, setRows] = useState<RequestRow[]>([]);
  const [groupSearchType, setGroupSearchType] = useState<"employeeCode" | "apartmentCode">("employeeCode");
  const [groupSearchValue, setGroupSearchValue] = useState("");
  const [groupSearchResults, setGroupSearchResults] = useState<RelatedVehicle[] | null>(null);
  const [groupSearchError, setGroupSearchError] = useState("");
  const [groupSearchLoading, setGroupSearchLoading] = useState(false);
  const [lots, setLots] = useState<Lot[]>([]);
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [requestsLoading, setRequestsLoading] = useState(true);
  const [lotsLoading, setLotsLoading] = useState(true);
  const [requestsError, setRequestsError] = useState("");
  const [lotsError, setLotsError] = useState("");
  const [requestsUpdatedAt, setRequestsUpdatedAt] = useState<number | null>(null);
  const [lotsUpdatedAt, setLotsUpdatedAt] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [requestRefresh, setRequestRefresh] = useState(0);
  const [lotRefresh, setLotRefresh] = useState(0);
  const [notificationRefresh, setNotificationRefresh] = useState(0);
  const setRefresh = setRequestRefresh;
  const submissionStorageKey = `card-pass-registration-key:${user?.id ?? "unknown"}`;
  const [submissionKey, setSubmissionKey] = useState("");
  const [submissionUnknown, setSubmissionUnknown] = useState(false);
  const [submissionStatus, setSubmissionStatus] = useState("");
  const [checkingSubmission, setCheckingSubmission] = useState(false);
  const [proposalTarget, setProposalTarget] = useState<RequestRow | null>(null);
  const [proposalConflict, setProposalConflict] = useState("");
  const [conflictReloadError, setConflictReloadError] = useState("");
  const conflictReloadRef = useRef(false);
  const requestOnlineRetryPending = useRef(false);
  const lotOnlineRetryPending = useRef(false);
  const notificationOnlineRetryPending = useRef(false);
  const notificationFilterOnlineRetryPending = useRef(false);
  const [historyTarget, setHistoryTarget] = useState<RequestRow | null>(null);
  const [historyEvents, setHistoryEvents] = useState<RequestHistoryEvent[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [notifications, setNotifications] = useState<RequestNotification[]>([]);
  const [notificationsLoading, setNotificationsLoading] = useState(false);
  const [notificationsError, setNotificationsError] = useState("");
  const [notificationsLoaded, setNotificationsLoaded] = useState(false);
  const [notificationReadError, setNotificationReadError] = useState("");
  const [notificationUpdatingId, setNotificationUpdatingId] = useState<number | null>(null);
  const [notificationReadFilter, setNotificationReadFilter] = useState<NotificationReadFilter>("all");
  const [notificationFromDate, setNotificationFromDate] = useState("");
  const [notificationToDate, setNotificationToDate] = useState("");
  const [notificationVisibleLimit, setNotificationVisibleLimit] = useState(5);
  // Notification filter preferences are a Site Admin feature; other roles keep the default filters.
  const notificationFilterStorageKey = user?.id && user.role === "lot_admin" ? `parkos:card-pass-notification-filters:${user.id}` : null;
  const [notificationFiltersLoadedFor, setNotificationFiltersLoadedFor] = useState<string | null>(null);
  const [notificationFiltersLoading, setNotificationFiltersLoading] = useState(false);
  const [notificationFiltersDirty, setNotificationFiltersDirty] = useState(false);
  const [notificationFiltersPendingSync, setNotificationFiltersPendingSync] = useState(false);
  const [notificationFiltersSaving, setNotificationFiltersSaving] = useState(false);
  const [notificationFiltersError, setNotificationFiltersError] = useState("");
  const [notificationFiltersErrorType, setNotificationFiltersErrorType] = useState<"load" | "save" | null>(null);
  const [notificationFiltersRetrying, setNotificationFiltersRetrying] = useState<"load" | "save" | null>(null);
  const [notificationFiltersRetryCounter, setNotificationFiltersRetryCounter] = useState(0);
  const [notificationFiltersSuccess, setNotificationFiltersSuccess] = useState("");
  const [notificationFiltersRestorePreview, setNotificationFiltersRestorePreview] = useState<NotificationFilters | null>(null);
  const [notificationFiltersRestorePreviewLoading, setNotificationFiltersRestorePreviewLoading] = useState(false);
  const [notificationFilterStorageReadAvailable, setNotificationFilterStorageReadAvailable] = useState(true);
  const [notificationFilterStorageWriteAvailable, setNotificationFilterStorageWriteAvailable] = useState(true);
  const notificationFilterStorageWarning = [
    !notificationFilterStorageReadAvailable ? "Không thể đọc bộ lọc đã lưu trên thiết bị." : "",
    !notificationFilterStorageWriteAvailable ? "Trình duyệt không cho phép lưu bộ lọc trên thiết bị." : "",
    !notificationFilterStorageWriteAvailable && (notificationFiltersDirty || notificationFiltersPendingSync)
      ? "Thay đổi chưa đồng bộ chỉ còn trong phiên này." : "",
  ].filter(Boolean).join(" ");
  const notificationFilterSaveSequence = useRef(0);
  const notificationFilterSaveQueue = useRef<Promise<void>>(Promise.resolve());
  const notificationFilterSaveAbort = useRef<AbortController | null>(null);
  const notificationDateRangeInvalid = Boolean(notificationFromDate && notificationToDate && notificationFromDate > notificationToDate);
  const filteredNotifications = useMemo(() => notifications.filter((notification) => {
    if (notificationReadFilter === "unread" && notification.isRead !== 0) return false;
    if (notificationReadFilter === "read" && notification.isRead !== 1) return false;
    const createdAt = new Date(notification.createdAt);
    if (Number.isNaN(createdAt.getTime())) return false;
    const localDate = `${createdAt.getFullYear()}-${String(createdAt.getMonth() + 1).padStart(2, "0")}-${String(createdAt.getDate()).padStart(2, "0")}`;
    if (notificationFromDate && localDate < notificationFromDate) return false;
    if (notificationToDate && localDate > notificationToDate) return false;
    return true;
  }), [notifications, notificationReadFilter, notificationFromDate, notificationToDate]);
  const visibleFilteredNotifications = filteredNotifications.slice(0, notificationVisibleLimit);
  const autoOpenedRequestId = useRef<number | null>(null);
  const [proposalPolicyId, setProposalPolicyId] = useState("");
  const [proposalReason, setProposalReason] = useState("");
  const [form, setForm] = useState({
    lotId: "", credentialType: "RFID", plateNumber: "", vehicleType: "car",
    parkingUserType: "employee", employeeCode: "", department: "", apartmentCode: "",
    residencyType: "owner", affiliationCode: "", affiliationUnit: "", relationshipValidUntil: "",
    verificationSource: "", verificationIssuer: "",
    ownerName: "", ownerPhone: "", cardNumber: "", rfid: "", zone: "",
    startsAt: new Date().toISOString().slice(0, 10), termMonths: "1", monthlyFee: "0",
  });
  const selectedLot = lots.find((lot) => String(lot.id) === form.lotId);
  const registrantOptions = getRegistrantOptionsForSite(selectedLot?.siteType);
  const selectedRegistrant = registrantOptions.find((option) => option.value === form.parkingUserType)
    ?? registrantOptions[0]
    ?? { value: "employee", label: "Nhân viên", codeLabel: "Mã nhân viên", unitLabel: "Phòng ban / đơn vị" };
  const headers = useMemo(() => ({ Authorization: `Bearer ${token ?? ""}`, "Content-Type": "application/json" }), [token]);
  const searchRelatedVehicles = async (event: FormEvent) => {
    event.preventDefault();
    const value = groupSearchValue.trim();
    if (!value || !token) return;
    setGroupSearchLoading(true); setGroupSearchError(""); setGroupSearchResults(null);
    try {
      const query = new URLSearchParams({ [groupSearchType]: value });
      const response = await fetch(`${API}/api/tickets/registration-requests/related-vehicles?${query}`, {
        headers, cache: "no-store",
      });
      const body = await response.json();
      if (!response.ok || !Array.isArray(body)) throw new Error(body.error ?? "Không tra được hồ sơ xe liên quan.");
      setGroupSearchResults(body);
    } catch (cause) {
      setGroupSearchError(cause instanceof Error ? cause.message : "Không tra được hồ sơ xe liên quan.");
    } finally {
      setGroupSearchLoading(false);
    }
  };

  const retryNotificationFilters = async () => {
    if (notificationFiltersRetrying || notificationFilterOnlineRetryPending.current) return;
    if (notificationFiltersErrorType !== "save" && (!notificationFilterStorageKey || !token)) return;
    notificationFilterOnlineRetryPending.current = true;
    setNotificationFiltersSuccess("");
    setNotificationFiltersError("");
    if (notificationFiltersErrorType === "save") {
      setNotificationFiltersErrorType(null);
      setNotificationFiltersPendingSync(true);
      setNotificationFiltersDirty(true);
      setNotificationFiltersRetrying("save");
      setNotificationFiltersRetryCounter((value) => value + 1);
      return;
    }
    const storageKey = notificationFilterStorageKey;
    const accessToken = token;
    if (!storageKey || !accessToken) {
      notificationFilterOnlineRetryPending.current = false;
      setNotificationFiltersRetrying(null);
      return;
    }
    setNotificationFiltersErrorType(null);
    setNotificationFiltersRetrying("load");
    try {
      const response = await fetch(`${API}/api/tickets/registration-requests/notification-filters`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: "no-store",
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Không tải được bộ lọc đã lưu.");
      const restored = parseNotificationFilters(JSON.stringify(body));
      setNotificationReadFilter(restored.read);
      setNotificationFromDate(restored.fromDate);
      setNotificationToDate(restored.toDate);
      setNotificationFiltersDirty(false);
      setNotificationFiltersLoadedFor(storageKey);
      try { localStorage.setItem(storageKey, JSON.stringify(restored)); } catch {}
      setNotificationFiltersSuccess("Đã tải lại bộ lọc từ tài khoản.");
    } catch (retryError) {
      setNotificationFiltersError(retryError instanceof Error ? retryError.message : "Không tải được bộ lọc đã lưu.");
      setNotificationFiltersErrorType("load");
    } finally {
      setNotificationFiltersRetrying(null);
      notificationFilterOnlineRetryPending.current = false;
    }
  };

  const loadAccountNotificationFiltersPreview = async () => {
    if (!notificationFiltersPendingSync || notificationFiltersSaving || notificationFiltersRetrying
      || notificationFiltersRestorePreviewLoading || !notificationFilterStorageKey || !token) return;
    setNotificationFiltersRestorePreviewLoading(true);
    setNotificationFiltersSuccess("");
    try {
      const response = await fetch(`${API}/api/tickets/registration-requests/notification-filters`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Không tải được bộ lọc đã lưu.");
      const restored = parseNotificationFilters(JSON.stringify(body));
      setNotificationFiltersRestorePreview(restored);
    } catch (restoreError) {
      setNotificationFiltersError(restoreError instanceof Error ? restoreError.message : "Không tải được bộ lọc đã lưu.");
      setNotificationFiltersErrorType("save");
    } finally {
      setNotificationFiltersRestorePreviewLoading(false);
    }
  };

  const applyAccountNotificationFiltersPreview = () => {
    if (!notificationFiltersPendingSync || !notificationFiltersRestorePreview || notificationFiltersSaving
      || notificationFiltersRetrying || !notificationFilterStorageKey) return;
    const restored = notificationFiltersRestorePreview;
    setNotificationReadFilter(restored.read);
    setNotificationFromDate(restored.fromDate);
    setNotificationToDate(restored.toDate);
    setNotificationFiltersDirty(false);
    setNotificationFiltersPendingSync(false);
    setNotificationFiltersLoadedFor(notificationFilterStorageKey);
    try {
      localStorage.setItem(notificationFilterStorageKey, JSON.stringify(restored));
      setNotificationFilterStorageWriteAvailable(true);
    } catch {
      setNotificationFilterStorageWriteAvailable(false);
    }
    setNotificationFiltersError("");
    setNotificationFiltersErrorType(null);
    setNotificationFiltersSuccess("Đã khôi phục bộ lọc từ tài khoản.");
    setNotificationFiltersRestorePreview(null);
  };
  useEffect(() => {
    setNotificationReadFilter(DEFAULT_NOTIFICATION_FILTERS.read);
    setNotificationFromDate(DEFAULT_NOTIFICATION_FILTERS.fromDate);
    setNotificationToDate(DEFAULT_NOTIFICATION_FILTERS.toDate);
    setNotificationVisibleLimit(5);
    setNotificationFiltersDirty(false);
    setNotificationFiltersPendingSync(false);
    setNotificationFiltersLoadedFor(null);
    setNotificationFiltersError("");
    setNotificationFiltersErrorType(null);
    setNotificationFiltersRetrying(null);
    setNotificationFiltersSuccess("");
    setNotificationFiltersRestorePreview(null);
    setNotificationFiltersRestorePreviewLoading(false);
    setNotificationFilterStorageReadAvailable(true);
    setNotificationFilterStorageWriteAvailable(true);
    if (!notificationFilterStorageKey || !token) return;
    let active = true;
    setNotificationFiltersLoading(true);
    let cached: NotificationFilters | null = null;
    let cachedPendingSync = false;
    let cachedRaw: string | null = null;
    let cacheReadFailed = false;
    try {
      cachedRaw = localStorage.getItem(notificationFilterStorageKey);
      cached = parseNotificationFilters(cachedRaw);
      cachedPendingSync = hasPendingNotificationFilterSync(cachedRaw);
    } catch {
      cacheReadFailed = true;
      setNotificationFilterStorageReadAvailable(false);
    }
    void fetch(`${API}/api/tickets/registration-requests/notification-filters`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    }).then(async (response) => {
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Không tải được bộ lọc đã lưu.");
      const restored = parseNotificationFilters(JSON.stringify(body));
      if (!active) return;
      setNotificationReadFilter(restored.read);
      setNotificationFromDate(restored.fromDate);
      setNotificationToDate(restored.toDate);
      setNotificationFiltersDirty(false);
      setNotificationFiltersPendingSync(false);
      try {
        localStorage.setItem(notificationFilterStorageKey, JSON.stringify(restored));
      } catch {}
      setNotificationFiltersLoadedFor(notificationFilterStorageKey);
    }).catch(() => {
      if (!active) return;
      const restored = cached ?? DEFAULT_NOTIFICATION_FILTERS;
      setNotificationReadFilter(restored.read);
      setNotificationFromDate(restored.fromDate);
      setNotificationToDate(restored.toDate);
      setNotificationFiltersDirty(false);
      setNotificationFiltersPendingSync(cachedPendingSync);
      setNotificationFiltersLoadedFor(notificationFilterStorageKey);
      setNotificationFiltersError(cachedPendingSync || cachedRaw
        ? "Không đồng bộ được bộ lọc từ tài khoản; đang dùng tùy chọn đã lưu trên thiết bị này."
        : cacheReadFailed
          ? "Không đồng bộ được bộ lọc từ tài khoản; không thể đọc bộ lọc trên thiết bị, đang giữ mặc định trong phiên này."
          : "Không đồng bộ được bộ lọc từ tài khoản; chưa có bộ lọc lưu trên thiết bị, đang giữ mặc định trong phiên này.");
      setNotificationFiltersErrorType(cachedPendingSync ? "save" : "load");
    }).finally(() => {
      if (active) setNotificationFiltersLoading(false);
    });
    return () => { active = false; };
  }, [notificationFilterStorageKey, token]);

  useEffect(() => {
    if (!notificationFilterStorageKey || notificationFiltersLoadedFor !== notificationFilterStorageKey) return;
    try {
      localStorage.setItem(notificationFilterStorageKey, JSON.stringify({
        read: notificationReadFilter,
        fromDate: notificationFromDate,
        toDate: notificationToDate,
        pendingSync: notificationFiltersDirty || notificationFiltersPendingSync,
      }));
      setNotificationFilterStorageWriteAvailable(true);
    } catch {
      setNotificationFilterStorageWriteAvailable(false);
    }
  }, [notificationFilterStorageKey, notificationFiltersLoadedFor, notificationReadFilter, notificationFromDate, notificationToDate,
    notificationFiltersDirty, notificationFiltersPendingSync]);

  useEffect(() => {
    if (!notificationFilterStorageKey) return;
    const handleOtherTabChange = (event: StorageEvent) => {
      if (event.key !== notificationFilterStorageKey) return;
      const restored = parseNotificationFilters(event.newValue);
      const pendingSync = hasPendingNotificationFilterSync(event.newValue);
      notificationFilterSaveSequence.current += 1;
      notificationFilterSaveAbort.current?.abort();
      notificationFilterSaveAbort.current = null;
      setNotificationReadFilter(restored.read);
      setNotificationFromDate(restored.fromDate);
      setNotificationToDate(restored.toDate);
      setNotificationVisibleLimit(5);
      setNotificationFiltersDirty(false);
      setNotificationFiltersPendingSync(pendingSync);
      setNotificationFiltersSaving(false);
      setNotificationFiltersError(pendingSync ? "Bộ lọc trên thiết bị chưa được đồng bộ với tài khoản." : "");
      setNotificationFiltersErrorType(pendingSync ? "save" : null);
      setNotificationFiltersRetrying(null);
      setNotificationFiltersSuccess("");
    };
    window.addEventListener("storage", handleOtherTabChange);
    return () => window.removeEventListener("storage", handleOtherTabChange);
  }, [notificationFilterStorageKey]);

  useEffect(() => {
    if (!notificationFilterStorageKey || notificationFiltersLoadedFor !== notificationFilterStorageKey || !notificationFiltersDirty) return;
    const sequence = ++notificationFilterSaveSequence.current;
    const controller = new AbortController();
    const values = {
      read: notificationReadFilter,
      fromDate: notificationFromDate || null,
      toDate: notificationToDate || null,
    };
    notificationFilterSaveAbort.current = controller;
    setNotificationFiltersSaving(true);
    notificationFilterSaveQueue.current = notificationFilterSaveQueue.current.catch(() => {}).then(async () => {
      if (sequence !== notificationFilterSaveSequence.current) return;
      const response = await fetch(`${API}/api/tickets/registration-requests/notification-filters`, {
        method: "PUT",
        headers,
        body: JSON.stringify(values),
        signal: controller.signal,
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Không lưu được bộ lọc.");
      if (sequence !== notificationFilterSaveSequence.current) return;
      const saved = parseNotificationFilters(JSON.stringify(body));
      setNotificationReadFilter(saved.read);
      setNotificationFromDate(saved.fromDate);
      setNotificationToDate(saved.toDate);
      setNotificationFiltersDirty(false);
      setNotificationFiltersPendingSync(false);
      setNotificationFiltersError("");
      setNotificationFiltersErrorType(null);
      setNotificationFiltersSuccess("Đã lưu bộ lọc vào tài khoản.");
    }).catch((saveError) => {
      if (sequence === notificationFilterSaveSequence.current) {
        setNotificationFiltersError(saveError instanceof Error ? saveError.message : "Không lưu được bộ lọc.");
        setNotificationFiltersPendingSync(true);
        setNotificationFiltersErrorType("save");
      }
    }).finally(() => {
      if (sequence === notificationFilterSaveSequence.current) {
        setNotificationFiltersSaving(false);
        notificationFilterSaveAbort.current = null;
        setNotificationFiltersRetrying((value) => value === "save" ? null : value);
      }
      notificationFilterOnlineRetryPending.current = false;
    });
  }, [notificationFilterStorageKey, notificationFiltersLoadedFor, notificationFiltersDirty,
    notificationReadFilter, notificationFromDate, notificationToDate, headers, token, notificationFiltersRetryCounter]);

  useEffect(() => {
    const savedKey = sessionStorage.getItem(submissionStorageKey) ?? "";
    setSubmissionKey(savedKey);
    setSubmissionUnknown(!!savedKey);
    setSubmissionStatus(savedKey ? "Có một lần gửi trước chưa được xác nhận. Hãy kiểm tra trạng thái trước khi tạo yêu cầu mới." : "");
  }, [submissionStorageKey]);

  useEffect(() => {
    let active = true;
    const recoveringConflict = conflictReloadRef.current;
    setRequestsLoading(true); setRequestsError("");
    void fetch(`${API}/api/tickets/registration-requests`, { headers, cache: "no-store" })
      .then(async (requestsResponse) => {
      const requestBody = await requestsResponse.json();
      if (!requestsResponse.ok) throw new Error(requestBody.error ?? "Không tải được yêu cầu.");
      if (!Array.isArray(requestBody)) throw new Error("Dữ liệu yêu cầu không hợp lệ.");
      if (active) {
        setRows(requestBody);
        setRequestsUpdatedAt(Date.now());
        if (recoveringConflict) setConflictReloadError("");
      }
    }).catch((cause) => {
      if (!active) return;
      const message = cause instanceof Error ? cause.message : "Không tải được dữ liệu.";
      setRequestsError(message);
      if (recoveringConflict) setConflictReloadError("Đã xảy ra xung đột, nhưng chưa tải được danh sách mới. Bản nháp chính sách và lý do vẫn được giữ; trạng thái yêu cầu hiện chưa được xác nhận.");
    }).finally(() => {
      if (active) setRequestsLoading(false);
      requestOnlineRetryPending.current = false;
      if (recoveringConflict) conflictReloadRef.current = false;
    });
    return () => { active = false; };
  }, [token, requestRefresh]);

  useEffect(() => {
    let active = true;
    setLotsLoading(true); setLotsError("");
    void fetch(`${API}/api/parking-lots`, { headers, cache: "no-store" })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok || !Array.isArray(body)) throw new Error(body.error ?? "Không tải được danh sách bãi.");
        if (active) {
          setLots(body);
          setLotsUpdatedAt(Date.now());
          if (body[0]) setForm((value) => value.lotId ? value : ({ ...value, lotId: String(body[0].id) }));
        }
      }).catch((cause) => {
        if (active) setLotsError(cause instanceof Error ? cause.message : "Không tải được danh sách bãi.");
      }).finally(() => {
        if (active) setLotsLoading(false);
        lotOnlineRetryPending.current = false;
      });
    return () => { active = false; };
  }, [token, lotRefresh]);

  useEffect(() => {
    const retryFailedLists = () => {
      if (requestsError && !requestsLoading && !requestOnlineRetryPending.current) {
        requestOnlineRetryPending.current = true;
        setRequestRefresh((value) => value + 1);
      }
      if (lotsError && !lotsLoading && !lotOnlineRetryPending.current) {
        lotOnlineRetryPending.current = true;
        setLotRefresh((value) => value + 1);
      }
      if (notificationsError && !notificationsLoading && !notificationOnlineRetryPending.current) {
        notificationOnlineRetryPending.current = true;
        setNotificationRefresh((value) => value + 1);
      }
    };
    window.addEventListener("online", retryFailedLists);
    return () => window.removeEventListener("online", retryFailedLists);
  }, [requestsError, requestsLoading, lotsError, lotsLoading, notificationsError, notificationsLoading]);

  useEffect(() => {
    const retryFailedNotificationFilters = () => {
      if (!notificationFiltersErrorType
        || notificationFiltersLoading
        || notificationFiltersSaving
        || notificationFiltersRetrying
        || notificationFilterOnlineRetryPending.current) return;
      void retryNotificationFilters();
    };
    window.addEventListener("online", retryFailedNotificationFilters);
    return () => window.removeEventListener("online", retryFailedNotificationFilters);
  }, [notificationFiltersErrorType, notificationFiltersLoading, notificationFiltersSaving, notificationFiltersRetrying,
    notificationFilterStorageKey, token]);

  useEffect(() => {
    if (!proposalTarget) return;
    const latest = rows.find((row) => row.id === proposalTarget.id);
    if (!latest) return;
    setProposalTarget(latest);
    setProposalConflict(latest.proposedPolicy
      ? `Đã có đề xuất “${latest.proposedPolicy.name}” chờ duyệt. Dữ liệu yêu cầu được giữ nguyên; nội dung bạn vừa nhập vẫn còn trong biểu mẫu.`
      : "");
  }, [rows]);

  useEffect(() => {
    if (!token || role !== "lot_admin") {
      setNotifications([]);
      setNotificationsLoaded(false);
      setNotificationsError("");
      setNotificationsLoading(false);
      return;
    }
    let active = true;
    setNotificationsLoading(true);
    setNotificationsError("");
    void fetch(`${API}/api/tickets/registration-requests/notifications`, { headers, cache: "no-store" })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok || !Array.isArray(body)) throw new Error(body.error ?? "Không tải được thông báo.");
        if (active) {
          setNotifications(body);
          setNotificationsLoaded(true);
        }
      }).catch((cause) => {
        if (!active) return;
        setNotificationsError(cause instanceof Error ? cause.message : "Không tải được thông báo.");
      }).finally(() => {
        if (active) setNotificationsLoading(false);
        notificationOnlineRetryPending.current = false;
      });
    return () => { active = false; };
  }, [token, role, notificationRefresh]);

  const clearSubmissionKey = () => {
    sessionStorage.removeItem(submissionStorageKey);
    setSubmissionKey("");
    setSubmissionUnknown(false);
  };
  const clearRegistrationForm = () => setForm((value) => ({
    ...value, plateNumber: "", employeeCode: "", department: "", apartmentCode: "",
    affiliationCode: "", affiliationUnit: "", relationshipValidUntil: "",
    verificationSource: "", verificationIssuer: "",
    ownerName: "", ownerPhone: "", cardNumber: "", rfid: "", zone: "",
  }));
  const toggleNotificationRead = async (notification: RequestNotification) => {
    if (notificationUpdatingId !== null) return;
    setNotificationReadError("");
    setNotificationUpdatingId(notification.id);
    try {
      const response = await fetch(`${API}/api/tickets/registration-requests/notifications/${notification.id}`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({ isRead: notification.isRead !== 1 }),
      });
      const result = await response.json();
      if (!response.ok || result.id !== notification.id || ![0, 1].includes(result.isRead)) {
        throw new Error(result.error ?? "Không cập nhật được trạng thái thông báo.");
      }
      setNotifications((current) => current.map((item) =>
        item.id === notification.id ? { ...item, isRead: result.isRead } : item));
    } catch (cause) {
      setNotificationReadError(cause instanceof Error ? cause.message : "Không cập nhật được trạng thái thông báo.");
    } finally {
      setNotificationUpdatingId(null);
    }
  };
  const checkSubmissionStatus = async () => {
    if (!submissionKey || checkingSubmission) return;
    setCheckingSubmission(true); setError("");
    try {
      const response = await fetch(`${API}/api/tickets/registration-requests/submission-status`, {
        headers: { ...headers, "Idempotency-Key": submissionKey }, cache: "no-store",
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Không kiểm tra được trạng thái gửi.");
      if (body.state === "received") {
        const requestCode = body.request?.requestCode;
        clearSubmissionKey(); clearRegistrationForm(); setSubmissionStatus(`Máy chủ đã nhận yêu cầu${requestCode ? ` ${requestCode}` : ""}.`);
        setRefresh((value) => value + 1);
      } else {
        setSubmissionStatus("Chưa tìm thấy yêu cầu. Biểu mẫu vẫn được giữ; có thể gửi lại an toàn bằng cùng mã phiên gửi.");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không kiểm tra được trạng thái gửi.");
    } finally { setCheckingSubmission(false); }
  };
  const sendRegistrationRequest = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError(""); setSubmissionStatus("");
    const key = submissionKey || crypto.randomUUID();
    if (!submissionKey) {
      sessionStorage.setItem(submissionStorageKey, key);
      setSubmissionKey(key);
    }
    let knownRejection = false;
    try {
      const response = await fetch(`${API}/api/tickets/registration-requests`, {
        method: "POST", headers: { ...headers, "Idempotency-Key": key }, body: JSON.stringify({
          ...form, relationshipValidUntil: form.relationshipValidUntil || undefined,
          lotId: Number(form.lotId), termMonths: Number(form.termMonths), monthlyFee: Number(form.monthlyFee),
        }),
      });
      const body = await response.json();
      if (response.status >= 500) {
        setSubmissionUnknown(true);
        setSubmissionStatus("Máy chủ chưa xác nhận kết quả gửi. Biểu mẫu được giữ nguyên; hãy kiểm tra trạng thái hoặc gửi lại an toàn.");
        return;
      }
      if (!response.ok) {
        knownRejection = response.status < 500;
        throw new Error(body.error ?? "Không gửi được yêu cầu.");
      }
      clearSubmissionKey(); clearRegistrationForm();
      setSubmissionStatus(`Yêu cầu ${body.requestCode ?? ""} đã được ghi nhận.`.trim());
      setRefresh((value) => value + 1);
    } catch (cause) {
      if (knownRejection) {
        clearSubmissionKey();
        setError(cause instanceof Error ? cause.message : "Không gửi được yêu cầu.");
      } else {
        setSubmissionUnknown(true);
        setSubmissionStatus("Không nhận được phản hồi xác nhận. Biểu mẫu được giữ nguyên; kiểm tra trạng thái trước hoặc gửi lại an toàn.");
        setError(cause instanceof Error ? cause.message : "Không xác định được kết quả gửi.");
      }
    }
    finally { setBusy(false); }
  };

  const review = async (row: RequestRow, decision: "approved" | "rejected") => {
    const note = (await askText(decision === "rejected" ? "Nhập lý do từ chối" : "Nhập căn cứ duyệt"))?.trim();
    if (!note) return;
    setBusy(true); setError("");
    try {
      const response = await fetch(`${API}/api/tickets/registration-requests/${row.id}/review`, {
        method: "PATCH", headers, body: JSON.stringify({ decision, note }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Không cập nhật được yêu cầu.");
      setRefresh((value) => value + 1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Không cập nhật được yêu cầu."); }
    finally { setBusy(false); }
  };

  const issue = async (row: RequestRow) => {
    if (busy) return;
    if (!row.verificationSource || !row.verificationIssuer) {
      setError("Chưa thể cấp pass: cần ghi nhận nguồn chứng minh và đơn vị xác nhận.");
      return;
    }
    setBusy(true); setError("");
    try {
      const response = await fetch(`${API}/api/tickets/registration-requests/${row.id}/issue`, {
        method: "POST", headers, body: JSON.stringify({}),
      });
      const body = await response.json();
      if (!response.ok) {
        if (response.status === 409) setRefresh((value) => value + 1);
        throw new Error(body.error ?? "Không cấp được vé từ yêu cầu này.");
      }
      setRefresh((value) => value + 1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Không cấp được vé."); }
    finally { setBusy(false); }
  };
  const applicablePolicies = (row: RequestRow) => policies.filter((policy) =>
    policy.enabled && policy.vehicleType === row.vehicleType
    && (!policy.allowedLotIds.length || policy.allowedLotIds.includes(row.lotId))
    && (!policy.allowedZones.length || (!!row.zone && policy.allowedZones.includes(row.zone))));
  const submitPolicyProposal = async (event: FormEvent) => {
    event.preventDefault();
    if (!proposalTarget || !proposalPolicyId || busy) return;
    setBusy(true); setError("");
    try {
      const response = await fetch(`${API}/api/tickets/registration-requests/${proposalTarget.id}/policy-proposal`, {
        method: "POST", headers, body: JSON.stringify({ policyId: Number(proposalPolicyId), reason: proposalReason }),
      });
      const body = await response.json();
      if (response.status === 409) {
        setProposalConflict(body.code === "CARD_PASS_PROPOSAL_ALREADY_PENDING"
          ? "Yêu cầu đã có đề xuất thay thế đang chờ duyệt."
          : "Yêu cầu đã thay đổi nên không thể gửi đề xuất này.");
        setConflictReloadError("");
        conflictReloadRef.current = true;
        setRefresh((value) => value + 1);
        return;
      }
      if (!response.ok) throw new Error(body.error ?? "Không gửi được đề xuất chính sách.");
      setProposalTarget(null); setProposalPolicyId(""); setProposalReason(""); setProposalConflict(""); setConflictReloadError("");
      setRefresh((value) => value + 1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Không gửi được đề xuất chính sách."); }
    finally { setBusy(false); }
  };
  const openPolicyProposal = async (row: RequestRow) => {
    setProposalTarget(row);
    setProposalPolicyId("");
    setProposalReason("");
    setProposalConflict("");
    setConflictReloadError("");
    conflictReloadRef.current = false;
    setError("");
    try {
      const response = await fetch(`${API}/api/tickets/card-pass/policies`, { headers, cache: "no-store" });
      const body = await response.json();
      if (!response.ok || !Array.isArray(body)) throw new Error(body.error ?? "Không tải được chính sách.");
      setPolicies(body);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không tải được chính sách.");
    }
  };
  const openRequestHistory = async (row: RequestRow) => {
    setHistoryTarget(row);
    setHistoryEvents([]);
    setHistoryError("");
    setHistoryLoading(true);
    try {
      const response = await fetch(`${API}/api/tickets/registration-requests/${row.id}/history`, { headers, cache: "no-store" });
      const body = await response.json();
      if (!response.ok || !Array.isArray(body)) throw new Error(body.error ?? "Không tải được lịch sử yêu cầu.");
      setHistoryEvents(body);
    } catch (cause) {
      setHistoryError(cause instanceof Error ? cause.message : "Không tải được lịch sử yêu cầu.");
    } finally {
      setHistoryLoading(false);
    }
  };
  useEffect(() => {
    const requestId = Number(new URLSearchParams(window.location.search).get("requestId"));
    const row = rows.find((item) => item.id === requestId);
    if (requestsLoading || historyLoading || !Number.isSafeInteger(requestId) || requestId < 1
      || new URLSearchParams(window.location.search).get("showHistory") !== "1"
      || !row || autoOpenedRequestId.current === requestId) return;
    autoOpenedRequestId.current = requestId;
    void openRequestHistory(row);
  }, [requestsLoading, rows, historyLoading]);

  return <main className="space-y-5">
    <header className="flex items-center justify-between gap-3">
      <div><p className="text-xs font-semibold uppercase tracking-widest text-emerald-700">CARD & PASS · THEO PHẠM VI PORTAL</p><h1 className="mt-1 flex items-center gap-2 text-2xl font-black"><ClipboardList className="h-6 w-6 text-primary" />Yêu cầu đăng ký & cấp phát</h1><p className="mt-1 text-sm text-muted-foreground">Yêu cầu được lưu tập trung, giới hạn theo đối tác/bãi và có người duyệt, thời điểm, lý do.</p></div>
      <button type="button" onClick={() => { setRequestRefresh((value) => value + 1); setLotRefresh((value) => value + 1); setNotificationRefresh((value) => value + 1); }} disabled={requestsLoading || lotsLoading} className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm"><RefreshCw className="h-4 w-4" />Làm mới</button>
    </header>
    {error && <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error}</div>}
    {submissionStatus && <div role={submissionUnknown ? "alert" : "status"} data-testid="card-pass-submission-status" className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 text-sm ${submissionUnknown ? "border-amber-500/40 bg-amber-500/10 text-amber-950" : "border-emerald-500/30 bg-emerald-500/5 text-emerald-900"}`}>
      <span>{submissionStatus}</span>
      {submissionUnknown && <button type="button" onClick={() => void checkSubmissionStatus()} disabled={checkingSubmission} className="rounded-md border border-current/30 px-3 py-1.5 font-semibold disabled:opacity-50">{checkingSubmission ? "Đang kiểm tra…" : "Kiểm tra trạng thái"}</button>}
    </div>}
    {notificationsError && <div role="alert" data-testid="card-pass-notifications-load-error" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
      <span>Không tải được thông báo yêu cầu: {notificationsError}</span>
      <button type="button" data-testid="button-retry-card-pass-notifications" onClick={() => setNotificationRefresh((value) => value + 1)} disabled={notificationsLoading} className="rounded-md border border-current/30 px-3 py-1.5 font-semibold disabled:opacity-50">{notificationsLoading ? "Đang tải thông báo…" : "Thử tải lại thông báo"}</button>
    </div>}
    {notificationReadError && <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{notificationReadError}</div>}
    {notificationsLoading && notifications.length === 0 && !notificationsError && <p role="status" data-testid="card-pass-notifications-loading" className="text-sm text-muted-foreground">Đang tải thông báo…</p>}
    {notificationsLoaded && <aside aria-label="Thông báo yêu cầu" className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4">
      <h2 className="font-bold">Thông báo cần xử lý</h2>
      <div className="mt-3 grid gap-3 rounded-lg border bg-background/60 p-3 sm:grid-cols-4">
        <label className="text-xs font-medium text-muted-foreground">Trạng thái đọc
          <select data-testid="select-card-pass-notification-read-filter" value={notificationReadFilter} disabled={notificationFiltersLoading} onChange={(event) => { setNotificationReadFilter(event.target.value as NotificationReadFilter); setNotificationFiltersDirty(true); }} className="mt-1 w-full rounded-md border bg-background px-2.5 py-2 text-sm text-foreground disabled:opacity-60">
            <option value="all">Tất cả</option><option value="unread">Chưa đọc</option><option value="read">Đã đọc</option>
          </select>
        </label>
        <label className="text-xs font-medium text-muted-foreground">Từ ngày
          <input data-testid="input-card-pass-notification-from-date" type="date" value={notificationFromDate} disabled={notificationFiltersLoading} onChange={(event) => { setNotificationFromDate(event.target.value); setNotificationFiltersDirty(true); }} className="mt-1 w-full rounded-md border bg-background px-2.5 py-2 text-sm text-foreground disabled:opacity-60" />
        </label>
        <label className="text-xs font-medium text-muted-foreground">Đến ngày
          <input data-testid="input-card-pass-notification-to-date" type="date" value={notificationToDate} disabled={notificationFiltersLoading} onChange={(event) => { setNotificationToDate(event.target.value); setNotificationFiltersDirty(true); }} className="mt-1 w-full rounded-md border bg-background px-2.5 py-2 text-sm text-foreground disabled:opacity-60" />
        </label>
        <div className="flex items-end"><button type="button" data-testid="button-reset-card-pass-notification-filters" disabled={notificationFiltersLoading} onClick={() => { setNotificationReadFilter("all"); setNotificationFromDate(""); setNotificationToDate(""); setNotificationFiltersDirty(true); }} className="w-full rounded-md border px-3 py-2 text-sm font-semibold disabled:opacity-60">Xóa bộ lọc</button></div>
      </div>
      {notificationFiltersError && <div role="alert" data-testid="card-pass-notification-filters-error" className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm text-destructive">
        <span>{notificationFiltersError}</span>
        <button type="button" data-testid="button-retry-card-pass-notification-filters" disabled={Boolean(notificationFiltersRetrying) || notificationFiltersSaving} onClick={() => void retryNotificationFilters()} className="rounded-md border border-current px-3 py-1.5 font-semibold disabled:opacity-60">
          {notificationFiltersRetrying ? "Đang thử lại…" : "Thử lại"}
        </button>
        {notificationFiltersPendingSync && <button type="button" data-testid="button-discard-card-pass-notification-filters" disabled={Boolean(notificationFiltersRetrying) || notificationFiltersSaving || notificationFiltersRestorePreviewLoading || Boolean(notificationFiltersRestorePreview)} onClick={() => void loadAccountNotificationFiltersPreview()} className="rounded-md border border-current px-3 py-1.5 font-semibold disabled:opacity-60">
          {notificationFiltersRestorePreviewLoading ? "Đang tải bộ lọc tài khoản…" : "Dùng bộ lọc tài khoản"}
        </button>}
      </div>}
      {notificationFiltersRestorePreviewLoading && <p role="status" data-testid="card-pass-notification-filter-preview-loading" className="mt-2 text-sm text-muted-foreground">Đang tải bộ lọc đã lưu trên tài khoản để bạn kiểm tra…</p>}
      {notificationFiltersRestorePreview && <div role="dialog" aria-modal="true" aria-labelledby="card-pass-notification-filter-preview-title" data-testid="card-pass-notification-filter-preview" onKeyDown={(event) => { if (event.key === "Escape") setNotificationFiltersRestorePreview(null); }} className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
        <div className="w-full max-w-xl rounded-xl border border-amber-500/40 bg-card p-5 shadow-xl">
          <h3 id="card-pass-notification-filter-preview-title" className="font-bold">Kiểm tra bộ lọc đã lưu trên tài khoản</h3>
          <p className="mt-1 text-sm text-muted-foreground">Nếu tiếp tục, các lựa chọn chưa đồng bộ trên thiết bị sẽ bị thay bằng các giá trị dưới đây.</p>
          <dl className="mt-3 grid gap-2 rounded-md border bg-muted/20 p-3 text-sm sm:grid-cols-3">
            <div><dt className="text-xs text-muted-foreground">Trạng thái đọc</dt><dd data-testid="preview-account-notification-read" className="mt-1 font-semibold">{notificationFiltersRestorePreview.read === "all" ? "Tất cả" : notificationFiltersRestorePreview.read === "unread" ? "Chưa đọc" : "Đã đọc"}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Từ ngày</dt><dd data-testid="preview-account-notification-from-date" className="mt-1 font-semibold">{formatNotificationFilterDate(notificationFiltersRestorePreview.fromDate)}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Đến ngày</dt><dd data-testid="preview-account-notification-to-date" className="mt-1 font-semibold">{formatNotificationFilterDate(notificationFiltersRestorePreview.toDate)}</dd></div>
          </dl>
          <div className="mt-3 flex flex-wrap justify-end gap-2">
            <button type="button" autoFocus data-testid="button-cancel-card-pass-notification-filter-restore" onClick={() => setNotificationFiltersRestorePreview(null)} className="rounded-md border px-3 py-2 text-sm font-semibold">Giữ bộ lọc chưa đồng bộ</button>
            <button type="button" data-testid="button-confirm-card-pass-notification-filter-restore" onClick={applyAccountNotificationFiltersPreview} className="rounded-md bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground">Thay bằng bộ lọc tài khoản</button>
          </div>
        </div>
      </div>}
      {notificationFilterStorageWarning && <p role="status" data-testid="card-pass-notification-filter-storage-warning" className="mt-2 text-xs text-amber-800">{notificationFilterStorageWarning}</p>}
      {notificationFiltersSaving && <p role="status" data-testid="card-pass-notification-filters-saving" className="mt-2 text-xs text-muted-foreground">Đang lưu bộ lọc vào tài khoản…</p>}
      {notificationFiltersSuccess && <p role="status" data-testid="card-pass-notification-filters-saved" className="mt-2 text-xs text-green-700">{notificationFiltersSuccess}</p>}
      {notificationDateRangeInvalid && <p role="alert" data-testid="card-pass-notification-invalid-date-range" className="mt-2 text-sm text-destructive">Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.</p>}
      {notifications.length === 0
        ? <p role="status" data-testid="card-pass-notifications-empty" className="mt-3 rounded-lg border border-dashed bg-background/50 p-4 text-center text-sm text-muted-foreground">Hiện chưa có thông báo.</p>
        : filteredNotifications.length === 0
          ? <p role="status" data-testid="card-pass-notifications-empty" className="mt-3 rounded-lg border border-dashed bg-background/50 p-4 text-center text-sm text-muted-foreground">Không có thông báo phù hợp với bộ lọc đã chọn.</p>
        : <>
          <p className="mt-2 text-xs text-muted-foreground" data-testid="card-pass-notification-result-count">Đang hiển thị {visibleFilteredNotifications.length} / {filteredNotifications.length} thông báo phù hợp</p>
          <ul className="mt-2 space-y-2">{visibleFilteredNotifications.map((notification) => <li key={notification.id} data-testid={`card-pass-notification-${notification.id}`} className="flex flex-wrap items-start justify-between gap-2 rounded-lg bg-background/70 p-3">
        <div><div className="flex flex-wrap items-center gap-2"><p className="text-sm font-semibold">{notification.title}</p><span data-testid={`card-pass-notification-read-state-${notification.id}`} className={`rounded-full px-2 py-0.5 text-xs font-semibold ${notification.isRead === 1 ? "bg-secondary text-muted-foreground" : "bg-amber-500/15 text-amber-800"}`}>{notification.isRead === 1 ? "Đã đọc" : "Chưa đọc"}</span></div><p className="mt-0.5 text-sm text-muted-foreground">{notification.message}</p><time className="mt-1 block text-xs text-muted-foreground">{new Date(notification.createdAt).toLocaleString("vi-VN")}</time></div>
        <div className="flex gap-2">
          <button type="button" data-testid={`button-toggle-card-pass-notification-${notification.id}`} onClick={() => void toggleNotificationRead(notification)} disabled={notificationUpdatingId !== null} className="shrink-0 rounded-md border px-3 py-1.5 text-xs font-semibold disabled:opacity-50">{notificationUpdatingId === notification.id ? "Đang lưu…" : notification.isRead === 1 ? "Đánh dấu chưa đọc" : "Đánh dấu đã đọc"}</button>
          {notification.linkTo && <a href={notification.linkTo} className="shrink-0 rounded-md border px-3 py-1.5 text-xs font-semibold text-primary">Mở hồ sơ yêu cầu</a>}
        </div>
          </li>)}</ul>
          {filteredNotifications.length > notificationVisibleLimit && <div className="mt-3 text-center">
            <button type="button" data-testid="button-show-more-card-pass-notifications" onClick={() => setNotificationVisibleLimit((limit) => limit + 5)} className="rounded-md border px-4 py-2 text-sm font-semibold">Xem thêm {Math.min(5, filteredNotifications.length - notificationVisibleLimit)} thông báo</button>
          </div>}
        </>}
    </aside>}
    {lotsError && <div role="alert" data-testid="card-pass-lots-load-error" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"><span>{lotsError}{lotsUpdatedAt && <small data-testid="card-pass-lots-stale" className="mt-1 block font-semibold">Đang hiển thị dữ liệu bãi cũ · cập nhật lần cuối {formatListUpdatedAt(lotsUpdatedAt)}</small>}</span><button type="button" data-testid="button-retry-parking-lots" onClick={() => setLotRefresh((value) => value + 1)} disabled={lotsLoading} className="rounded-md border border-current/30 px-3 py-1.5 font-semibold disabled:opacity-50">{lotsLoading ? "Đang tải bãi…" : "Thử tải lại danh sách bãi"}</button></div>}
    {role !== "super_admin" && <form onSubmit={sendRegistrationRequest} className="grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-2 lg:grid-cols-4">
      <label className="text-xs text-muted-foreground">Bãi xe<select required value={form.lotId} onChange={(e) => {
        const nextLotId = e.target.value;
        const nextLot = lots.find((lot) => String(lot.id) === nextLotId);
        const nextOptions = getRegistrantOptionsForSite(nextLot?.siteType);
        setForm({ ...form, lotId: nextLotId, parkingUserType: nextOptions.some((option) => option.value === form.parkingUserType) ? form.parkingUserType : nextOptions[0]?.value ?? "employee", verificationSource: "", verificationIssuer: "" });
      }} className="mt-1 w-full rounded-md border bg-background p-2 text-sm"><option value="" disabled>{lotsLoading ? "Đang tải danh sách bãi…" : lotsError ? "Không tải được danh sách bãi" : "Chọn bãi xe"}</option>{lots.map((lot) => <option key={lot.id} value={lot.id}>{lot.name}{lot.city ? ` · ${lot.city}` : ""}</option>)}</select></label>
      <label className="text-xs text-muted-foreground">Nhóm đăng ký · {selectedLot?.siteType ?? "chọn bãi"}<select required value={registrantOptions.some((option) => option.value === form.parkingUserType) ? form.parkingUserType : registrantOptions[0]?.value ?? "employee"} onChange={(e) => setForm({ ...form, parkingUserType: e.target.value, employeeCode: "", department: "", apartmentCode: "", affiliationCode: "", affiliationUnit: "", residencyType: "owner", verificationSource: "", verificationIssuer: "" })} className="mt-1 w-full rounded-md border bg-background p-2 text-sm">{registrantOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select><span className="mt-1 block text-[11px]">Pass dài hạn chỉ dành cho đối tượng có quan hệ với địa điểm được xác minh; khách vãng lai dùng vé lượt/ngày.</span></label>
      {form.parkingUserType === "employee" ? <>
        <label className="text-xs text-muted-foreground">Mã nhân viên<input required maxLength={80} value={form.employeeCode} onChange={(e) => setForm({ ...form, employeeCode: e.target.value })} className="mt-1 w-full rounded-md border bg-background p-2 text-sm" /></label>
        <label className="text-xs text-muted-foreground">Phòng ban / đơn vị<input maxLength={120} value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} className="mt-1 w-full rounded-md border bg-background p-2 text-sm" /></label>
      </> : form.parkingUserType === "resident" ? <>
        <label className="text-xs text-muted-foreground">Mã căn hộ<input required maxLength={80} value={form.apartmentCode} onChange={(e) => setForm({ ...form, apartmentCode: e.target.value })} className="mt-1 w-full rounded-md border bg-background p-2 text-sm" /></label>
        <label className="text-xs text-muted-foreground">Quan hệ với căn hộ<select required value={form.residencyType} onChange={(e) => setForm({ ...form, residencyType: e.target.value })} className="mt-1 w-full rounded-md border bg-background p-2 text-sm"><option value="owner">Chủ hộ</option><option value="tenant">Người thuê</option></select></label>
        <label className="text-xs text-muted-foreground">Tòa / block<input maxLength={120} value={form.affiliationUnit} onChange={(e) => setForm({ ...form, affiliationUnit: e.target.value })} className="mt-1 w-full rounded-md border bg-background p-2 text-sm" /></label>
      </> : <>
        <label className="text-xs text-muted-foreground">{selectedRegistrant.codeLabel}<input required maxLength={100} value={form.affiliationCode} onChange={(e) => setForm({ ...form, affiliationCode: e.target.value })} className="mt-1 w-full rounded-md border bg-background p-2 text-sm" /></label>
        <label className="text-xs text-muted-foreground">{selectedRegistrant.unitLabel}<input maxLength={120} value={form.affiliationUnit} onChange={(e) => setForm({ ...form, affiliationUnit: e.target.value })} className="mt-1 w-full rounded-md border bg-background p-2 text-sm" /></label>
      </>}
      <label className="text-xs text-muted-foreground">{form.parkingUserType === "monthly_subscriber" ? "Ngày hết hạn hợp đồng thuê bao" : "Ngày hết hiệu lực quan hệ / hợp đồng / học tập"}<input type="date" required={form.parkingUserType === "monthly_subscriber"} min={form.startsAt} value={form.relationshipValidUntil} onChange={(e) => setForm({ ...form, relationshipValidUntil: e.target.value })} className="mt-1 w-full rounded-md border bg-background p-2 text-sm" /><span className="mt-1 block text-[11px]">{form.parkingUserType === "monthly_subscriber" ? "Vé không thể kéo dài quá ngày hết hạn hợp đồng." : "Nếu có, vé sẽ hết hiệu lực không muộn hơn ngày này."}</span></label>
      <label className="text-xs text-muted-foreground">Loại credential<select value={form.credentialType} onChange={(e) => setForm({ ...form, credentialType: e.target.value })} className="mt-1 w-full rounded-md border bg-background p-2 text-sm">{["RFID", "NFC", "QR", "ANPR_PLATE", "PAPER_TICKET"].map((x) => <option key={x}>{x}</option>)}</select></label>
      <label className="text-xs text-muted-foreground">Biển số<input required value={form.plateNumber} onChange={(e) => setForm({ ...form, plateNumber: e.target.value })} className="mt-1 w-full rounded-md border bg-background p-2 text-sm" /></label>
      <label className="text-xs text-muted-foreground">Loại xe<select value={form.vehicleType} onChange={(e) => setForm({ ...form, vehicleType: e.target.value })} className="mt-1 w-full rounded-md border bg-background p-2 text-sm"><option value="car">Ô tô</option><option value="motorbike">Xe máy</option><option value="truck">Xe tải</option></select></label>
      <label className="text-xs text-muted-foreground">Tên chủ xe<input required value={form.ownerName} onChange={(e) => setForm({ ...form, ownerName: e.target.value })} className="mt-1 w-full rounded-md border bg-background p-2 text-sm" /></label>
      <label className="text-xs text-muted-foreground">Điện thoại<input required value={form.ownerPhone} onChange={(e) => setForm({ ...form, ownerPhone: e.target.value })} className="mt-1 w-full rounded-md border bg-background p-2 text-sm" /></label>
      <label className="text-xs text-muted-foreground">Số thẻ / QR<input value={form.cardNumber} onChange={(e) => setForm({ ...form, cardNumber: e.target.value })} className="mt-1 w-full rounded-md border bg-background p-2 text-sm" /></label>
      <label className="text-xs text-muted-foreground">RFID<input value={form.rfid} onChange={(e) => setForm({ ...form, rfid: e.target.value })} className="mt-1 w-full rounded-md border bg-background p-2 text-sm" /></label>
      <label className="text-xs text-muted-foreground">Ngày bắt đầu<input type="date" required value={form.startsAt} onChange={(e) => setForm({ ...form, startsAt: e.target.value })} className="mt-1 w-full rounded-md border bg-background p-2 text-sm" /></label>
      <label className="text-xs text-muted-foreground">Nguồn chứng minh<input required minLength={3} maxLength={160} value={form.verificationSource} onChange={(e) => setForm({ ...form, verificationSource: e.target.value })} placeholder={VERIFICATION_HINTS[form.parkingUserType] ?? "Hợp đồng / xác nhận của đơn vị"} className="mt-1 w-full rounded-md border bg-background p-2 text-sm" /><span className="mt-1 block text-[11px]">Chỉ ghi loại hồ sơ dùng để xác minh quan hệ với bãi; không nhập số định danh nhạy cảm.</span></label>
      <label className="text-xs text-muted-foreground">Đơn vị phát hành / xác nhận<input required minLength={2} maxLength={160} value={form.verificationIssuer} onChange={(e) => setForm({ ...form, verificationIssuer: e.target.value })} placeholder="Ví dụ: Phòng nhân sự / Ban quản lý / trường học" className="mt-1 w-full rounded-md border bg-background p-2 text-sm" /></label>
      <label className="text-xs text-muted-foreground">Số tháng<input type="number" min="1" max="24" required value={form.termMonths} onChange={(e) => setForm({ ...form, termMonths: e.target.value })} className="mt-1 w-full rounded-md border bg-background p-2 text-sm" /></label>
      <label className="text-xs text-muted-foreground">Phí tháng (VND)<input type="number" min="0" required value={form.monthlyFee} onChange={(e) => setForm({ ...form, monthlyFee: e.target.value })} className="mt-1 w-full rounded-md border bg-background p-2 text-sm" /></label>
      <label className="text-xs text-muted-foreground">Khu vực<input value={form.zone} onChange={(e) => setForm({ ...form, zone: e.target.value })} className="mt-1 w-full rounded-md border bg-background p-2 text-sm" /></label>
      <button disabled={busy || !form.lotId} className="self-end rounded-lg bg-primary px-4 py-2 text-sm font-bold text-primary-foreground disabled:opacity-50">{busy ? "Đang gửi…" : submissionUnknown ? "Gửi lại an toàn" : "Gửi yêu cầu"}</button>
    </form>}
    {lotsUpdatedAt && !lotsError && <p data-testid="card-pass-lots-updated-at" className="text-xs text-muted-foreground">Danh sách bãi cập nhật lần cuối {formatListUpdatedAt(lotsUpdatedAt)}</p>}
    {role === "lot_admin" && <section className="rounded-xl border bg-card p-4">
      <h2 className="font-bold">Tra cứu xe theo nhân viên hoặc căn hộ</h2>
      <form onSubmit={searchRelatedVehicles} className="mt-3 flex flex-wrap gap-2">
        <select aria-label="Loại hồ sơ tra cứu" value={groupSearchType} onChange={(event) => setGroupSearchType(event.target.value as "employeeCode" | "apartmentCode")} className="rounded-md border bg-background px-3 py-2 text-sm">
          <option value="employeeCode">Mã nhân viên</option><option value="apartmentCode">Mã căn hộ</option>
        </select>
        <input required maxLength={80} aria-label="Mã nhân viên hoặc căn hộ" value={groupSearchValue} onChange={(event) => setGroupSearchValue(event.target.value)} className="min-w-48 flex-1 rounded-md border bg-background px-3 py-2 text-sm" placeholder="Nhập mã cần tra cứu" />
        <button disabled={groupSearchLoading} className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">{groupSearchLoading ? "Đang tra cứu…" : "Tra cứu"}</button>
      </form>
      {groupSearchError && <p role="alert" className="mt-2 text-sm text-destructive">{groupSearchError}</p>}
      {groupSearchResults && <div className="mt-3 space-y-2" role="status">
        <p className="text-sm font-semibold">{groupSearchResults.length} xe/thẻ liên quan</p>
        {groupSearchResults.length === 0 ? <p className="text-sm text-muted-foreground">Không tìm thấy vé tháng tại bãi này.</p> : groupSearchResults.map((vehicle) => <div key={vehicle.id} className="flex flex-wrap justify-between gap-2 rounded-lg border p-3 text-sm"><span className="font-semibold">{vehicle.plateNumber} · {vehicle.ticketNumber}</span><span className="text-muted-foreground">{vehicle.membershipStatus ?? vehicle.status} · {vehicle.startsAt ?? "—"} → {vehicle.expiresAt ?? "—"}</span></div>)}
      </div>}
    </section>}
    <section className="overflow-x-auto rounded-xl border bg-card">
      <div className="flex items-center justify-between border-b p-4"><div><h2 className="font-bold">Danh sách yêu cầu</h2>{requestsUpdatedAt && <p data-testid="card-pass-requests-updated-at" className="mt-1 text-xs text-muted-foreground">Cập nhật lần cuối {formatListUpdatedAt(requestsUpdatedAt)}</p>}</div><span className="text-xs text-muted-foreground">{rows.length} yêu cầu</span></div>
       {requestsError && <div role="alert" data-testid="card-pass-requests-load-error" className="flex flex-wrap items-center justify-between gap-3 border-b border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"><span>{requestsError}{requestsUpdatedAt && <small data-testid="card-pass-requests-stale" className="mt-1 block font-semibold">Đang hiển thị danh sách yêu cầu cũ · cập nhật lần cuối {formatListUpdatedAt(requestsUpdatedAt)}</small>}</span><button type="button" data-testid="button-retry-registration-requests" onClick={() => { conflictReloadRef.current = !!proposalTarget; setConflictReloadError(""); setRequestRefresh((value) => value + 1); }} disabled={requestsLoading} className="rounded-md border border-current/30 px-3 py-1.5 font-semibold disabled:opacity-50">{requestsLoading ? "Đang tải yêu cầu…" : "Thử tải lại danh sách yêu cầu"}</button></div>}
       {requestsLoading && rows.length === 0 ? <p role="status" className="p-5 text-sm text-muted-foreground">Đang tải…</p> : requestsError && rows.length === 0 ? null : <table className="w-full min-w-[900px] text-left text-sm"><thead><tr className="border-b text-xs text-muted-foreground"><th className="p-3">Mã yêu cầu</th><th>Bãi</th><th>Biển số / credential</th><th>Người đăng ký</th><th>Loại vé</th><th>Trạng thái</th><th>Thao tác</th></tr></thead><tbody>{rows.map((row) => <tr key={row.id} className="border-b last:border-0"><td className="p-3">{row.requestCode}<small className="block text-muted-foreground">{new Date(row.createdAt).toLocaleString("vi-VN")}</small></td><td>{lots.find((lot) => lot.id === row.lotId)?.name ?? `Bãi #${row.lotId}`}</td><td>{row.plateNumber}<small className="block text-muted-foreground">{row.credentialType} · {row.cardNumber || row.rfid || "Chưa gán mã"}</small></td><td>{row.ownerName ?? "Ẩn theo quyền"}<small className="block text-muted-foreground">{getRegistrantSummary(row)}</small><small className="block text-muted-foreground">{row.ownerPhone ?? ""}{row.relationshipValidUntil ? ` · hiệu lực đến ${row.relationshipValidUntil}` : ""}</small></td><td>{row.termMonths} tháng · {Number(row.monthlyFee).toLocaleString("vi-VN")} ₫{row.policyCapacity && <small className={`block ${!row.policyCapacity.enabled || row.policyCapacity.remainingVehicles === 0 ? "text-destructive" : "text-muted-foreground"}`}>{row.policyCapacity.policyName}: {row.policyCapacity.activeVehicles}/{row.policyCapacity.maxVehicles} suất · còn {row.policyCapacity.remainingVehicles}{!row.policyCapacity.enabled ? " · chính sách đã tắt" : ""}</small>}{row.proposedPolicy && <small className="block text-amber-700">Đề xuất: {row.proposedPolicy.name} · {row.proposedPolicy.termMonths} tháng · {Number(row.proposedPolicy.monthlyFee).toLocaleString("vi-VN")} ₫</small>}</td><td>{REQUEST_STATUS_LABELS[row.status] ?? row.status}{row.issuedTicket && <small className="block text-muted-foreground">{row.issuedTicket.ticketNumber} · {row.issuedTicket.startsAt || "—"} → {row.issuedTicket.expiresAt || "—"} · {PAYMENT_STATUS_LABELS[row.issuedTicket.paymentStatus ?? ""] ?? row.issuedTicket.paymentStatus ?? "Chưa ghi nhận thanh toán"}</small>}{row.reviewNote && <small className="block text-muted-foreground">{row.reviewNote}</small>}{row.policyProposalReason && <small className="block text-muted-foreground">Lý do đề xuất: {row.policyProposalReason}</small>}</td><td><div className="flex flex-wrap gap-2">{row.status === "submitted" && (role === "lot_admin" || role === "super_admin") && <><button title="Duyệt" disabled={busy} onClick={() => void review(row, "approved")} className="rounded border p-1 text-emerald-700"><Check className="h-4 w-4" /></button><button title="Từ chối" disabled={busy} onClick={() => void review(row, "rejected")} className="rounded border p-1 text-destructive"><X className="h-4 w-4" /></button></>}{row.status === "policy_review" && row.proposedPolicy && (role === "lot_admin" || role === "super_admin") && <><button title="Duyệt chính sách thay thế" disabled={busy} onClick={() => void review(row, "approved")} className="rounded border p-1 text-emerald-700"><Check className="h-4 w-4" /></button><button title="Từ chối chính sách thay thế" disabled={busy} onClick={() => void review(row, "rejected")} className="rounded border p-1 text-destructive"><X className="h-4 w-4" /></button></>}{row.status === "policy_review" && !row.proposedPolicy && role === "lot_admin" && <button disabled={busy} onClick={() => void openPolicyProposal(row)} className="rounded-md border px-3 py-1.5 text-xs font-bold">Chọn chính sách thay thế</button>}{row.status === "approved" && role === "lot_admin" && <button disabled={busy || row.policyCapacity?.enabled === false || row.policyCapacity?.remainingVehicles === 0} onClick={() => void issue(row)} className="rounded-md bg-primary px-3 py-1.5 text-xs font-bold text-primary-foreground disabled:opacity-50">{busy ? "Đang cấp…" : "Cấp vé tháng"}</button>}{row.issuedTicket && role === "lot_admin" && <a href={`${API}/lot/monthly-tickets?ticketId=${row.issuedTicket.id}`} className="font-semibold text-primary underline">Mở chi tiết vé</a>}<button title="Xem lịch sử xử lý" onClick={() => void openRequestHistory(row)} className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs"><History className="h-3.5 w-3.5" />Lịch sử</button></div></td></tr>)}{!rows.length && <tr><td colSpan={7} className="p-6 text-center text-muted-foreground">Chưa có yêu cầu trong phạm vi được phân quyền.</td></tr>}</tbody></table>}
    </section>
    {historyTarget && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setHistoryTarget(null); }}>
      <section role="dialog" aria-modal="true" aria-labelledby="request-history-title" className="max-h-[85vh] w-full max-w-3xl overflow-y-auto rounded-xl border bg-background p-5 shadow-xl">
        <header className="flex items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wider text-emerald-700">LỊCH SỬ XỬ LÝ YÊU CẦU</p><h2 id="request-history-title" className="mt-1 text-lg font-bold">{historyTarget.requestCode}</h2><p className="text-sm text-muted-foreground">{historyTarget.plateNumber} · {historyTarget.credentialType}</p></div><button onClick={() => setHistoryTarget(null)} aria-label="Đóng lịch sử"><X className="h-5 w-5" /></button></header>
        {historyLoading && <p role="status" className="py-6 text-sm text-muted-foreground">Đang tải lịch sử…</p>}
        {historyError && <p role="alert" className="mt-4 rounded-lg border border-destructive/30 p-3 text-sm text-destructive">{historyError}</p>}
        {!historyLoading && !historyError && <ol className="mt-5 space-y-3">{historyEvents.map((event) => {
          const detail = event.details;
          const oldFee = detail.originalMonthlyFee ?? detail.originalFee;
          const newFee = detail.proposedMonthlyFee ?? detail.approvedFee;
          const oldTerm = detail.originalTermMonths;
          const newTerm = detail.proposedTermMonths ?? detail.approvedTermMonths;
          return <li key={event.id} className="rounded-lg border p-4">
            <div className="flex flex-wrap justify-between gap-2"><strong>{event.action.replaceAll("_", " ")}</strong><span className="text-xs text-muted-foreground">{new Date(event.occurredAt).toLocaleString("vi-VN")}</span></div>
            <p className="mt-1 text-sm text-muted-foreground">Người thực hiện: <span className="font-semibold text-foreground">{event.actorName}</span></p>
            {(detail.policyBefore || detail.policyAfter) && <p className="mt-2 text-sm">Chính sách: {detail.policyBefore?.name ?? "Không xác định"} → {detail.policyAfter?.name ?? "Không xác định"}</p>}
            {(oldFee !== undefined || oldTerm !== undefined) && <p className="mt-1 text-sm">Phí / kỳ hạn: {oldFee !== undefined ? `${Number(oldFee).toLocaleString("vi-VN")} ₫` : "—"} · {oldTerm ?? "—"} tháng → {newFee !== undefined ? `${Number(newFee).toLocaleString("vi-VN")} ₫` : "Không đổi"} · {newTerm ?? oldTerm ?? "—"} tháng</p>}
            {(detail.credentialBefore || detail.credentialAfter) && <p className="mt-1 text-sm">Credential: {detail.credentialTypeBefore} {detail.credentialBefore} → {detail.credentialTypeAfter} {detail.credentialAfter}</p>}
            {(detail.reason || detail.proposalReason || detail.reviewNote || detail.note) && <p className="mt-2 rounded-md bg-muted/50 p-2 text-sm">Lý do: {detail.reason ?? detail.proposalReason ?? detail.reviewNote ?? detail.note}</p>}
          </li>;
        })}{!historyEvents.length && <li className="py-8 text-center text-sm text-muted-foreground">Chưa có sự kiện lịch sử.</li>}</ol>}
      </section>
    </div>}
    {proposalTarget && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) { setProposalTarget(null); setProposalConflict(""); setConflictReloadError(""); } }}>
      <form role="dialog" aria-modal="true" aria-labelledby="replacement-policy-title" onSubmit={submitPolicyProposal} className="w-full max-w-xl space-y-4 rounded-xl border bg-background p-5 shadow-xl">
        <div><h2 id="replacement-policy-title" className="text-lg font-bold">Đề xuất chính sách thay thế</h2><p className="mt-1 text-sm text-muted-foreground">Thông tin yêu cầu hiện tại không bị đổi. Giá và kỳ hạn mới chỉ áp dụng sau khi người khác có quyền duyệt.</p></div>
        {proposalConflict && <div role="alert" className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-900">{proposalConflict}{proposalTarget.proposedPolicy && <p className="mt-1 font-semibold">Đang chờ duyệt: {proposalTarget.proposedPolicy.name} · {proposalTarget.proposedPolicy.termMonths} tháng · {Number(proposalTarget.proposedPolicy.monthlyFee).toLocaleString("vi-VN")} ₫</p>}</div>}
        {conflictReloadError && <div role="alert" data-testid="card-pass-conflict-reload-error" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
          <p>{conflictReloadError}</p>
          <button type="button" data-testid="button-retry-request-refresh" disabled={requestsLoading} onClick={() => {
            setConflictReloadError("");
            conflictReloadRef.current = true;
            setRequestRefresh((value) => value + 1);
          }} className="mt-2 rounded-md border border-destructive/30 px-3 py-1.5 font-semibold disabled:opacity-50">{requestsLoading ? "Đang tải lại…" : "Thử tải lại danh sách"}</button>
        </div>}
        <div className="rounded-lg border bg-muted/30 p-3 text-sm">Đang duyệt: {proposalTarget.termMonths} tháng · {Number(proposalTarget.monthlyFee).toLocaleString("vi-VN")} ₫ · credential {proposalTarget.credentialType} {proposalTarget.cardNumber || proposalTarget.rfid || ""}</div>
        <label className="block text-sm">Chính sách thay thế<select required value={proposalPolicyId} onChange={(event) => setProposalPolicyId(event.target.value)} className="mt-1 w-full rounded-md border bg-background p-2"><option value="">Chọn chính sách</option>{applicablePolicies(proposalTarget).map((policy) => <option key={policy.id} value={policy.id}>{policy.name} · {policy.termMonths} tháng · {Number(policy.monthlyFee).toLocaleString("vi-VN")} ₫</option>)}</select>{applicablePolicies(proposalTarget).length === 0 && <span className="mt-1 block text-xs text-destructive">Không có chính sách đang bật phù hợp với xe, bãi và khu vực này.</span>}</label>
        {proposalPolicyId && (() => { const chosen = policies.find((policy) => policy.id === Number(proposalPolicyId)); return chosen ? <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm"><strong>Chờ duyệt thay đổi:</strong> {proposalTarget.termMonths} → {chosen.termMonths} tháng; phí {Number(proposalTarget.monthlyFee).toLocaleString("vi-VN")} → {Number(chosen.monthlyFee).toLocaleString("vi-VN")} ₫. Biển số và credential giữ nguyên.</div> : null; })()}
        <label className="block text-sm">Lý do đề xuất<textarea required minLength={5} maxLength={500} value={proposalReason} onChange={(event) => setProposalReason(event.target.value)} className="mt-1 min-h-24 w-full rounded-md border bg-background p-2" /></label>
        <div className="flex justify-end gap-2"><button type="button" onClick={() => { setProposalTarget(null); setProposalConflict(""); setConflictReloadError(""); }} className="rounded-md border px-3 py-2 text-sm">Hủy</button><button disabled={busy || requestsLoading || !proposalPolicyId || !!proposalConflict || !!proposalTarget.proposedPolicy} className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">{busy ? "Đang gửi…" : proposalTarget.proposedPolicy ? "Đang chờ duyệt" : "Gửi duyệt lại"}</button></div>
      </form>
    </div>}
  </main>;
}
