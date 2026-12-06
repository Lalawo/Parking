import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { autoRefreshAllowed } from "@/lib/auto-refresh";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useQueryClient } from "@tanstack/react-query";
import {
  getListMonthlyPassesQueryKey,
  useImportMonthlyPasses,
  useCreateMonthlyPass,
  useListMonthlyPasses,
  usePreviewMonthlyPassImport,
  useRenewMonthlyPass,
  useUpdateMonthlyPassDetails,
  useUpdateMonthlyPassStatus,
  type MonthlyPass,
  type MonthlyPassImportInput,
  type MonthlyPassImportPreview,
  type MonthlyPassImportResult,
  type MonthlyPassImportHistoryBatch,
  type MonthlyPassImportHistoryDetail,
  type CardPassPolicyAvailability,
} from "@workspace/api-client-react";
import {
  Form, FormControl, FormField, FormItem, FormLabel, FormMessage,
} from "@/components/ui/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { buildRejectedMonthlyPassImportCsv } from "@/lib/monthly-pass-import-csv";
import { serializeCsv } from "@/lib/safe-csv";
import { useAuthStore } from "@/store/auth-store";

const passFormSchema = z.object({
  plateNumber: z.string().trim().min(2, "Nhập biển số xe").max(20),
  vehicleType: z.enum(["car", "motorbike", "truck"]),
  ownerName: z.string().trim().min(1, "Nhập tên chủ xe").max(120),
  ownerPhone: z.string().trim().min(8, "Số điện thoại cần ít nhất 8 ký tự").max(20),
  cardNumber: z.string().max(32).optional(),
  rfid: z.string().max(64).optional(),
  zone: z.string().max(40).optional(),
  monthlyFee: z.coerce.number().min(0, "Phí tháng không được âm"),
  startsAt: z.string().min(1, "Chọn ngày bắt đầu"),
  months: z.coerce.number().int().min(1).max(24),
  policyId: z.coerce.number().int().positive().optional(),
});
type PassFormValues = z.infer<typeof passFormSchema>;

const detailsFormSchema = z.object({
  plateNumber: z.string().trim().min(2, "Nhập biển số xe").max(20),
  vehicleType: z.enum(["car", "motorbike", "truck"]),
  ownerName: z.string().trim().min(1, "Nhập tên chủ xe").max(120),
  ownerPhone: z.string().trim().min(8, "Số điện thoại cần ít nhất 8 ký tự").max(20),
  cardNumber: z.string().max(32),
  rfid: z.string().max(64),
  zone: z.string().max(40),
  employeeCode: z.string().max(80),
  department: z.string().max(120),
  apartmentCode: z.string().max(80),
  residencyType: z.enum(["owner", "tenant"]).nullable(),
  relationshipValidUntil: z.string(),
});
type DetailsFormValues = z.infer<typeof detailsFormSchema>;

const renewalSchema = z.object({
  months: z.coerce.number().int().min(1).max(24),
  monthlyFee: z.coerce.number().min(0),
});
type RenewalValues = z.infer<typeof renewalSchema>;

const today = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};
const formatDate = (value?: string | Date | null) => value
  ? new Intl.DateTimeFormat("vi-VN").format(new Date(value))
  : "—";
const effectiveStatus = (pass: MonthlyPass) => {
  const currentDay = today();
  if (pass.membershipStatus === "active" && pass.startsAt && String(pass.startsAt).slice(0, 10) > currentDay) return "scheduled";
  if (pass.membershipStatus === "active" && pass.expiresAt && String(pass.expiresAt).slice(0, 10) < currentDay) return "expired";
  return pass.membershipStatus;
};
const money = (amount?: number | null) => amount == null
  ? "—"
  : new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND", maximumFractionDigits: 0 }).format(amount);
const errorMessage = (error: unknown) => {
  if (error && typeof error === "object" && "data" in error) {
    const data = (error as { data?: { error?: string } }).data;
    if (data?.error) return data.error;
  }
  return error instanceof Error ? error.message : "Đã xảy ra lỗi. Vui lòng thử lại.";
};
const emptyImportRow = (rowNumber: number, values: string[], columns: Record<string, number>) => ({
  rowNumber,
  policyCode: values[columns.policycode] ?? "",
  plateNumber: values[columns.platenumber] ?? "",
  vehicleType: values[columns.vehicletype] ?? "",
  ownerName: values[columns.ownername] ?? "",
  ownerPhone: values[columns.ownerphone] ?? "",
  cardNumber: values[columns.cardnumber] ?? "",
  rfid: values[columns.rfid] ?? "",
  startsAt: values[columns.startsat] ?? "",
  expiresAt: values[columns.expiresat] ?? "",
  zone: values[columns.zone] ?? "",
  monthlyFee: values[columns.monthlyfee] ?? "",
});
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let value = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted && char === '"' && text[i + 1] === '"') { value += '"'; i++; }
    else if (char === '"') quoted = !quoted;
    else if (char === "," && !quoted) { row.push(value.trim()); value = ""; }
    else if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && text[i + 1] === "\n") i++;
      row.push(value.trim());
      if (row.some((cell) => cell)) rows.push(row);
      row = [];
      value = "";
    } else value += char;
  }
  if (quoted) throw new Error("CSV có dấu ngoặc kép chưa được đóng.");
  row.push(value.trim());
  if (row.some((cell) => cell)) rows.push(row);
  return rows;
}
function csvColumnName(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("vi").replace(/đ/g, "d").replace(/[^a-z0-9]/g, "");
}
function parseMonthlyPassCsv(text: string): MonthlyPassImportInput["rows"] {
  const csv = parseCsv(text);
  if (csv.length < 2) throw new Error("Tệp CSV cần có dòng tiêu đề và ít nhất một dòng dữ liệu.");
  const aliases: Record<string, string[]> = {
    policycode: ["policycode", "policy", "machinhsach"],
    ownername: ["ownername", "owner", "tenchuxe", "tenchu"],
    ownerphone: ["ownerphone", "phone", "sodienthoai", "dienthoai"],
    platenumber: ["platenumber", "plate", "biensoxe", "bienso"],
    vehicletype: ["vehicletype", "loaixe"],
    cardnumber: ["cardnumber", "card", "mathe"],
    rfid: ["rfid"],
    startsat: ["startsat", "startdate", "ngaybatdau"],
    expiresat: ["expiresat", "expiry", "enddate", "ngayhethan", "ngayketthuc"],
    zone: ["zone", "khuvuc"],
    monthlyfee: ["monthlyfee", "fee", "phithang"],
  };
  const headers = csv[0].map(csvColumnName);
  const columns: Record<string, number> = {};
  for (const [field, names] of Object.entries(aliases)) {
    columns[field] = headers.findIndex((header) => names.includes(header));
  }
  const required = ["ownername", "platenumber", "vehicletype", "startsat", "expiresat", "monthlyfee"];
  const missing = required.filter((field) => columns[field] < 0);
  if (missing.length) throw new Error(`Thiếu cột bắt buộc: ${missing.join(", ")}.`);
  return csv.slice(1).map((values, index) => emptyImportRow(index + 2, values, columns));
}

export default function LotMonthlyTickets() {
  const token = useAuthStore((state) => state.token);
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const passesQuery = useListMonthlyPasses();
  const createPass = useCreateMonthlyPass();
  const renewPass = useRenewMonthlyPass();
  const updateDetails = useUpdateMonthlyPassDetails();
  const updateStatus = useUpdateMonthlyPassStatus();
  const previewImport = usePreviewMonthlyPassImport();
  const importPasses = useImportMonthlyPasses();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [detailPass, setDetailPass] = useState<MonthlyPass | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [renewing, setRenewing] = useState<MonthlyPass | null>(null);
  const [editing, setEditing] = useState<MonthlyPass | null>(null);
  const [showImport, setShowImport] = useState(false);
  const [importRows, setImportRows] = useState<MonthlyPassImportInput["rows"]>([]);
  const [importPreview, setImportPreview] = useState<MonthlyPassImportPreview | null>(null);
  const [importResult, setImportResult] = useState<MonthlyPassImportResult | null>(null);
  const [importError, setImportError] = useState("");
  const [importFileName, setImportFileName] = useState("");
  const [importHistory, setImportHistory] = useState<MonthlyPassImportHistoryBatch[]>([]);
  const [importHistoryLoading, setImportHistoryLoading] = useState(false);
  const [importHistoryError, setImportHistoryError] = useState("");
  const [selectedImportHistory, setSelectedImportHistory] = useState<MonthlyPassImportHistoryDetail | null>(null);
  const [selectedImportHistoryLoading, setSelectedImportHistoryLoading] = useState(false);
  const [selectedImportHistoryError, setSelectedImportHistoryError] = useState("");
  const [historyPass, setHistoryPass] = useState<MonthlyPass | null>(null);
  const [historyRows, setHistoryRows] = useState<Array<{ id: number; action: string; actorUserId: number | null; createdAt: string; details: Record<string, unknown> }>>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [policies, setPolicies] = useState<CardPassPolicyAvailability[]>([]);
  const [policyError, setPolicyError] = useState("");
  const loadImportHistory = useCallback(async () => {
    if (!token) return;
    setImportHistoryLoading(true);
    setImportHistoryError("");
    try {
      const response = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/tickets/monthly/import-history`, {
        headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
      });
      const body = await response.json();
      if (!response.ok || !Array.isArray(body)) throw new Error(body.error ?? "Không tải được lịch sử nhập CSV.");
      setImportHistory(body);
    } catch (error) {
      setImportHistoryError(errorMessage(error));
    } finally {
      setImportHistoryLoading(false);
    }
  }, [token]);
  const loadPolicies = useCallback(async () => {
    if (!token) return;
    try {
      const response = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/tickets/card-pass/policies`, {
        headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
      });
      const body = await response.json();
      if (!response.ok || !Array.isArray(body)) throw new Error(body.error ?? "Không tải được chính sách thẻ.");
      setPolicies(body);
      setPolicyError("");
    } catch (error) {
      setPolicyError(errorMessage(error));
    }
  }, [token]);
  useEffect(() => {
    void loadPolicies();
    const interval = window.setInterval(() => autoRefreshAllowed() && void loadPolicies(), 300_000);
    return () => window.clearInterval(interval);
  }, [loadPolicies]);
  useEffect(() => {
    setImportHistory([]);
    setSelectedImportHistory(null);
    void loadImportHistory();
  }, [loadImportHistory]);

  const form = useForm<PassFormValues>({
    resolver: zodResolver(passFormSchema),
    defaultValues: {
      plateNumber: "", vehicleType: "car", ownerName: "", ownerPhone: "",
      cardNumber: "", rfid: "", zone: "", monthlyFee: 0, startsAt: today(), months: 1,
      policyId: undefined,
    },
  });
  const renewalForm = useForm<RenewalValues>({
    resolver: zodResolver(renewalSchema),
    defaultValues: { months: 1, monthlyFee: 0 },
  });
  const detailsForm = useForm<DetailsFormValues>({
    resolver: zodResolver(detailsFormSchema),
    defaultValues: {
      plateNumber: "", vehicleType: "car", ownerName: "", ownerPhone: "",
      cardNumber: "", rfid: "", zone: "", employeeCode: "", department: "",
      apartmentCode: "", residencyType: null, relationshipValidUntil: "",
    },
  });

  const passes = passesQuery.data ?? [];
  const linkedTicketId = Number(new URLSearchParams(window.location.search).get("ticketId"));
  useEffect(() => {
    if (!Number.isSafeInteger(linkedTicketId) || linkedTicketId < 1) return;
    const linkedPass = passes.find((pass) => pass.id === linkedTicketId);
    if (linkedPass) {
      setDetailPass(linkedPass);
      setSearch(linkedPass.ticketNumber);
    }
  }, [linkedTicketId, passes]);
  const closeTicketDetail = () => {
    setDetailPass(null);
    const url = new URL(window.location.href);
    url.searchParams.delete("ticketId");
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  };
  const filtered = useMemo(() => {
    const query = search.trim().toLocaleLowerCase("vi");
    return passes.filter((pass) => {
      const matchesSearch = !query || [
        pass.plateNumber, pass.ownerName, pass.ownerPhone, pass.cardNumber, pass.ticketNumber,
      ].some((value) => value?.toLocaleLowerCase("vi").includes(query));
      const matchesStatus = statusFilter === "all" || effectiveStatus(pass) === statusFilter;
      return matchesSearch && matchesStatus;
    });
  }, [passes, search, statusFilter]);
  const activeCount = passes.filter((pass) => effectiveStatus(pass) === "active").length;
  const suspendedCount = passes.filter((pass) => pass.membershipStatus === "suspended").length;

  const refresh = () => queryClient.invalidateQueries({ queryKey: getListMonthlyPassesQueryKey() });
  const submitCreate = form.handleSubmit(async (values) => {
    try {
      await createPass.mutateAsync({
        data: {
          ...values,
          cardNumber: values.cardNumber || undefined,
          rfid: values.rfid || undefined,
          zone: values.zone || undefined,
          plateNumber: values.plateNumber.toUpperCase(),
        } as any,
      });
      await refresh();
      setShowCreate(false);
      form.reset({ plateNumber: "", vehicleType: "car", ownerName: "", ownerPhone: "", cardNumber: "", rfid: "", zone: "", monthlyFee: 0, startsAt: today(), months: 1, policyId: undefined });
      toast({ title: "Đã tạo thẻ tháng", description: "Thẻ đã được lưu vào dữ liệu bãi xe. Khoản phí đang chờ ghi nhận thanh toán." });
    } catch (error) {
      toast({ title: "Không thể tạo thẻ", description: errorMessage(error), variant: "destructive" });
    }
  });
  const submitRenewal = renewalForm.handleSubmit(async (values) => {
    if (!renewing) return;
    try {
      await renewPass.mutateAsync({ id: renewing.id, data: values });
      await refresh();
      setRenewing(null);
      toast({ title: "Đã gia hạn thẻ", description: "Thời hạn mới đã lưu; khoản gia hạn đang ở trạng thái chờ thanh toán." });
    } catch (error) {
      toast({ title: "Không thể gia hạn", description: errorMessage(error), variant: "destructive" });
    }
  });
  const openEdit = (pass: MonthlyPass) => {
    detailsForm.reset({
      plateNumber: pass.plateNumber,
      vehicleType: pass.vehicleType as DetailsFormValues["vehicleType"],
      ownerName: pass.ownerName ?? "",
      ownerPhone: pass.ownerPhone ?? "",
      cardNumber: pass.cardNumber ?? "",
      rfid: pass.rfid ?? "",
      zone: pass.zone ?? "",
      employeeCode: pass.employeeCode ?? "",
      department: pass.department ?? "",
      apartmentCode: pass.apartmentCode ?? "",
      residencyType: pass.residencyType ?? null,
      relationshipValidUntil: pass.relationshipValidUntil ?? "",
    });
    setEditing(pass);
  };
  const submitDetails = detailsForm.handleSubmit(async (values) => {
    if (!editing) return;
    try {
      await updateDetails.mutateAsync({
        id: editing.id,
        data: {
          ...values,
          plateNumber: values.plateNumber.toUpperCase(),
          cardNumber: values.cardNumber.trim() || null,
          rfid: values.rfid.trim() || null,
          zone: values.zone.trim() || null,
          employeeCode: values.employeeCode.trim() || null,
          department: values.department.trim() || null,
          apartmentCode: values.apartmentCode.trim() || null,
          residencyType: values.residencyType,
          relationshipValidUntil: values.relationshipValidUntil || null,
        },
      });
      await refresh();
      setEditing(null);
      toast({ title: "Đã cập nhật thông tin thẻ", description: "Thông tin chủ xe, phương tiện và thẻ đã được lưu; lịch sử thu phí được giữ nguyên." });
    } catch (error) {
      toast({ title: "Không thể cập nhật thông tin thẻ", description: errorMessage(error), variant: "destructive" });
    }
  });

  const [paying, setPaying] = useState<MonthlyPass | null>(null);
  const [payMethod, setPayMethod] = useState("cash");
  const [payAmount, setPayAmount] = useState("0");
  const [payBusy, setPayBusy] = useState(false);
  const openPayment = (pass: MonthlyPass) => {
    setPaying(pass); setPayMethod("cash");
    setPayAmount(String(Number((pass as MonthlyPass & { feeAmount?: number | string | null }).feeAmount ?? pass.monthlyFee ?? 0)));
  };
  const submitPayment = async () => {
    if (!paying) return;
    setPayBusy(true);
    try {
      const response = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/tickets/${paying.id}/monthly-payment`, {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ method: payMethod, amount: Number(payAmount || 0) }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? "Không ghi nhận được thanh toán.");
      await refresh();
      toast({ title: "Đã ghi nhận thanh toán", description: `Vé ${paying.ticketNumber} · ${Number(payAmount || 0).toLocaleString("vi-VN")} ₫` });
      setPaying(null);
    } catch (error) {
      toast({ title: "Không ghi nhận được thanh toán", description: errorMessage(error), variant: "destructive" });
    } finally { setPayBusy(false); }
  };
  const changeStatus = async (pass: MonthlyPass, next: "active" | "suspended" | "cancelled") => {
    const action = next === "cancelled" ? "hủy" : next === "suspended" ? "tạm khóa" : "kích hoạt lại";
    if (!window.confirm(`Xác nhận ${action} thẻ ${pass.cardNumber || pass.ticketNumber} của xe ${pass.plateNumber}?`)) return;
    try {
      await updateStatus.mutateAsync({ id: pass.id, data: { membershipStatus: next } });
      await refresh();
      toast({ title: "Đã cập nhật trạng thái thẻ" });
    } catch (error) {
      toast({ title: "Không thể cập nhật trạng thái", description: errorMessage(error), variant: "destructive" });
    }
  };
  const openHistory = async (pass: MonthlyPass) => {
    setHistoryPass(pass); setHistoryRows([]); setHistoryError(""); setHistoryLoading(true);
    try {
      const response = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/tickets/${pass.id}/monthly-history`, {
        headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Không tải được lịch sử.");
      setHistoryRows(Array.isArray(body) ? body : []);
    } catch (error) { setHistoryError(errorMessage(error)); }
    finally { setHistoryLoading(false); }
  };
  const closeImport = () => {
    setShowImport(false);
    setImportRows([]);
    setImportPreview(null);
    setImportResult(null);
    setImportError("");
    setImportFileName("");
  };
  const handleImportFile = async (file?: File) => {
    setImportError("");
    setImportPreview(null);
    setImportResult(null);
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) { setImportError("Tệp CSV tối đa 2 MB."); return; }
    try {
      const rows = parseMonthlyPassCsv(await file.text());
      if (rows.length > 500) throw new Error("Mỗi lần nhập tối đa 500 dòng dữ liệu.");
      setImportRows(rows);
      setImportFileName(file.name);
      const preview = await previewImport.mutateAsync({ data: { rows } });
      setImportPreview(preview);
    } catch (error) {
      setImportError(errorMessage(error));
    }
  };
  const submitImport = async () => {
    if (!importRows.length || !importPreview?.validCount) return;
    try {
      const result = await importPasses.mutateAsync({ data: { rows: importRows } });
      setImportResult(result);
      setImportRows([]);
      setImportPreview(null);
      await refresh();
      await loadImportHistory();
      toast({
        title: `Đã nhập ${result.importedCount} thẻ`,
        description: result.rejectedRows.length
          ? `${result.rejectedRows.length} dòng bị từ chối khi kiểm tra lại. Xem kết quả chi tiết trong cửa sổ nhập.`
          : "Tất cả dòng hợp lệ đã được lưu vào bãi hiện tại.",
      });
    } catch (error) {
      setImportError(errorMessage(error));
    }
  };
  const downloadImportTemplate = () => {
    const csv = "policyCode,ownerName,ownerPhone,plateNumber,vehicleType,cardNumber,rfid,startsAt,expiresAt,zone,monthlyFee\r\n";
    const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "mau-nhap-the-thang.csv";
    anchor.click();
    URL.revokeObjectURL(url);
  };
  const downloadRejectedImportResults = () => {
    if (!importResult?.rejectedRows.length) return;
    const csv = buildRejectedMonthlyPassImportCsv(importResult.rejectedRows);
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "ket-qua-nhap-the-thang-bi-tu-choi.csv";
    anchor.click();
    URL.revokeObjectURL(url);
  };
  const openImportHistory = async (id: number) => {
    setSelectedImportHistory(null);
    setSelectedImportHistoryError("");
    setSelectedImportHistoryLoading(true);
    try {
      const response = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/tickets/monthly/import-history/${id}`, {
        headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Không tải được kết quả lần nhập.");
      setSelectedImportHistory(body);
    } catch (error) {
      setSelectedImportHistoryError(errorMessage(error));
    } finally {
      setSelectedImportHistoryLoading(false);
    }
  };
  const downloadSelectedImportHistory = () => {
    if (!selectedImportHistory) return;
    const rows = [
      ["rowNumber", "plateNumber", "status", "rejectionReason"],
      ...selectedImportHistory.rows.map((row) => [
        row.rowNumber,
        row.plateNumber,
        row.status,
        row.rejectionReason ?? "",
      ]),
    ];
    const csv = serializeCsv(rows);
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `ket-qua-nhap-the-thang-${selectedImportHistory.id}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  if (passesQuery.isLoading) {
    return <div className="p-6 text-sm text-muted-foreground" role="status">Đang tải dữ liệu thẻ tháng…</div>;
  }
  if (passesQuery.isError) {
    return <div className="m-6 rounded-lg border border-destructive/40 bg-destructive/5 p-5">
      <h2 className="font-semibold text-destructive">Không tải được thẻ tháng</h2>
      <p className="mt-1 text-sm text-muted-foreground">{errorMessage(passesQuery.error)}</p>
      <Button className="mt-4" variant="outline" onClick={() => passesQuery.refetch()}>Thử lại</Button>
    </div>;
  }

  return (
    <main className="mx-auto w-full max-w-[1500px] space-y-5 p-4 md:p-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-primary">Quản lý vé tháng</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight">Vé tháng & thẻ xe</h1>
          <p className="mt-1 text-sm text-muted-foreground">Nghiệp vụ riêng cho vé tháng: quản lý chủ xe, thẻ, thời hạn và phí định kỳ. Vé vãng lai không nằm trong danh sách này.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" data-testid="button-import-monthly-passes" onClick={() => setShowImport(true)}>Nhập CSV</Button>
          <Button variant="outline" asChild><Link href="/lot/cards/inventory">Kho thẻ của bãi</Link></Button>
          <Button onClick={() => { setShowCreate(true); void loadPolicies(); }}>Tạo thẻ tháng</Button>
        </div>
      </header>

      <section className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border bg-card p-4"><p className="text-xs text-muted-foreground">Tổng thẻ đã lưu</p><p className="mt-1 text-2xl font-semibold">{passes.length}</p></div>
        <div className="rounded-xl border bg-card p-4"><p className="text-xs text-muted-foreground">Đang hoạt động</p><p className="mt-1 text-2xl font-semibold text-emerald-600">{activeCount}</p></div>
        <div className="rounded-xl border bg-card p-4"><p className="text-xs text-muted-foreground">Tạm khóa</p><p className="mt-1 text-2xl font-semibold text-amber-600">{suspendedCount}</p></div>
      </section>

      <section className="rounded-xl border bg-card">
        <div className="border-b p-4">
          <h2 className="font-semibold">Lịch sử nhập CSV</h2>
          <p className="mt-1 text-sm text-muted-foreground">Xem lại trạng thái từng dòng và tải kết quả các lần nhập tại bãi này.</p>
        </div>
        {importHistoryLoading && importHistory.length === 0 ? (
          <p className="p-5 text-sm text-muted-foreground" role="status">Đang tải lịch sử nhập…</p>
        ) : importHistoryError ? (
          <div className="p-5">
            <p className="text-sm text-destructive" role="alert">{importHistoryError}</p>
            <Button className="mt-3" size="sm" variant="outline" onClick={() => void loadImportHistory()}>Thử lại</Button>
          </div>
        ) : importHistory.length === 0 ? (
          <p className="p-5 text-sm text-muted-foreground">Chưa có lần nhập CSV nào hoàn tất.</p>
        ) : (
          <div className="grid gap-0 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
            <div className="divide-y">
              {importHistory.map((batch) => (
                <div key={batch.id} className={`flex flex-wrap items-center justify-between gap-3 p-4 ${selectedImportHistory?.id === batch.id ? "bg-muted/40" : ""}`}>
                  <div>
                    <p className="text-sm font-medium">{new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(batch.createdAt))}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{batch.totalRows} dòng · {batch.importedCount} đã nhập · {batch.rejectedCount} bị từ chối</p>
                  </div>
                  <Button size="sm" variant="outline" onClick={() => void openImportHistory(batch.id)}>Xem kết quả</Button>
                </div>
              ))}
            </div>
            <div className="border-t p-4 lg:border-l lg:border-t-0">
              {selectedImportHistoryLoading ? (
                <p className="text-sm text-muted-foreground" role="status">Đang tải kết quả…</p>
              ) : selectedImportHistoryError ? (
                <p className="text-sm text-destructive" role="alert">{selectedImportHistoryError}</p>
              ) : selectedImportHistory ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="font-medium">Kết quả lần nhập</h3>
                      <p className="mt-1 text-xs text-muted-foreground">{selectedImportHistory.totalRows} dòng · {selectedImportHistory.importedCount} đã nhập · {selectedImportHistory.rejectedCount} bị từ chối</p>
                    </div>
                    <Button size="sm" variant="outline" onClick={downloadSelectedImportHistory}>Tải CSV</Button>
                  </div>
                  <div className="mt-3 max-h-72 overflow-auto rounded-lg border">
                    <table className="w-full min-w-[520px] text-left text-xs">
                      <thead className="sticky top-0 bg-muted"><tr><th className="p-2">Dòng</th><th className="p-2">Biển số</th><th className="p-2">Trạng thái</th><th className="p-2">Lý do từ chối</th></tr></thead>
                      <tbody className="divide-y">{selectedImportHistory.rows.map((row) => (
                        <tr key={`${row.rowNumber}-${row.plateNumber}`}>
                          <td className="p-2">{row.rowNumber}</td>
                          <td className="p-2 font-medium">{row.plateNumber || "—"}</td>
                          <td className={`p-2 ${row.status === "rejected" ? "text-destructive" : "text-emerald-700"}`}>{row.status === "rejected" ? "Bị từ chối" : "Đã nhập"}</td>
                          <td className="p-2">{row.rejectionReason || "—"}</td>
                        </tr>
                      ))}</tbody>
                    </table>
                  </div>
                </>
              ) : (
                <p className="text-sm text-muted-foreground">Chọn một lần nhập để xem đầy đủ trạng thái và tải CSV.</p>
              )}
            </div>
          </div>
        )}
      </section>

      {showImport && <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/50 p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) closeImport(); }}>
        <section role="dialog" aria-modal="true" aria-labelledby="import-pass-title" className="my-auto max-h-[95vh] w-full max-w-5xl overflow-y-auto rounded-xl border bg-background p-5 shadow-xl">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div><h2 id="import-pass-title" className="text-lg font-semibold">Nhập thẻ tháng từ CSV</h2><p className="mt-1 text-sm text-muted-foreground">Kiểm tra từng dòng và xung đột trong bãi trước khi lưu. Tối đa 500 dòng, 2 MB.</p></div>
            <Button type="button" variant="outline" onClick={downloadImportTemplate}>Tải mẫu CSV</Button>
          </div>
          {!importResult ? <>
            <label className="mt-4 block rounded-lg border border-dashed p-5 text-center text-sm">
              <span className="font-medium">Chọn tệp CSV</span>
              <input className="mt-2 block w-full text-sm" data-testid="input-monthly-pass-import-file" type="file" accept=".csv,text/csv" onChange={(event) => void handleImportFile(event.target.files?.[0])} />
            </label>
            <p className="mt-2 text-xs text-muted-foreground">Cột: policyCode, ownerName, ownerPhone, plateNumber, vehicleType, cardNumber, rfid, startsAt, expiresAt, zone, monthlyFee. Mã chính sách được kiểm tra theo từng dòng; ngày dùng YYYY-MM-DD; loại xe: car, motorbike, truck.</p>
            {policies.length > 0 && <p className="mt-2 text-xs text-muted-foreground">Mã chính sách đang bật ở bãi này: {policies.map((policy) => `${policy.code} — ${policy.name}`).join("; ")}</p>}
            {importFileName && <p className="mt-2 text-sm">Tệp: {importFileName}</p>}
            {previewImport.isPending && <p className="mt-3 text-sm text-muted-foreground" role="status">Đang kiểm tra dữ liệu và thẻ trùng…</p>}
            {importPreview && <div className="mt-4 grid gap-3 sm:grid-cols-3">
              <div className="rounded-lg border p-3"><span className="text-xs text-muted-foreground">Có thể nhập</span><p className="text-xl font-semibold text-emerald-600">{importPreview.validCount}</p></div>
              <div className="rounded-lg border p-3"><span className="text-xs text-muted-foreground">Có lỗi</span><p className="text-xl font-semibold text-destructive">{importPreview.invalidCount}</p></div>
              <div className="rounded-lg border p-3"><span className="text-xs text-muted-foreground">Dòng trùng</span><p className="text-xl font-semibold text-amber-600">{importPreview.duplicateCount}</p></div>
            </div>}
            {importPreview && <div className="mt-3 max-h-72 overflow-auto rounded-lg border">
              <table className="w-full min-w-[850px] text-left text-xs">
                <thead className="sticky top-0 bg-muted"><tr><th className="p-2">Dòng</th><th className="p-2">Mã chính sách</th><th className="p-2">Biển số</th><th className="p-2">Chủ xe</th><th className="p-2">Hiệu lực</th><th className="p-2">Phí</th><th className="p-2">Kết quả</th></tr></thead>
                <tbody className="divide-y">{importPreview.rows.map((row) => <tr key={row.rowNumber} className={row.errors.length ? "bg-destructive/5" : ""}>
                  <td className="p-2">{row.rowNumber}</td><td className="p-2">{row.policyCode || "—"}</td><td className="p-2 font-medium">{row.plateNumber || "—"}</td><td className="p-2">{row.ownerName || "—"}</td><td className="p-2">{row.startsAt || "—"} – {row.expiresAt || "—"}</td><td className="p-2">{row.monthlyFee || "—"}</td>
                  <td className="p-2">{row.errors.length ? <span className="text-destructive">{row.errors.join(" ")}</span> : <span className="text-emerald-700">Hợp lệ</span>}</td>
                </tr>)}</tbody>
              </table>
            </div>}
            {importError && <p className="mt-3 rounded-md bg-destructive/10 p-3 text-sm text-destructive" role="alert">{importError}</p>}
            <div className="mt-5 flex justify-end gap-2"><Button type="button" variant="outline" onClick={closeImport}>Đóng</Button><Button data-testid="button-submit-monthly-pass-import" type="button" onClick={() => void submitImport()} disabled={!importPreview?.validCount || importPasses.isPending}>{importPasses.isPending ? "Đang lưu…" : `Nhập ${importPreview?.validCount ?? 0} thẻ hợp lệ`}</Button></div>
          </> : <div className="mt-5">
            <div className="rounded-lg border p-4"><h3 className="font-semibold">Kết quả nhập</h3><p className="mt-1 text-sm text-emerald-700">Đã lưu: {importResult.importedCount} thẻ.</p><p className="text-sm text-destructive">Bị từ chối: {importResult.rejectedRows.length} dòng.</p></div>
            {importResult.rejectedRows.length > 0 && <div className="mt-3 max-h-64 overflow-auto rounded-lg border p-3 text-sm"><ul className="space-y-2">{importResult.rejectedRows.map((row) => <li key={row.rowNumber}><strong>Dòng {row.rowNumber}:</strong> {row.errors.join(" ")}</li>)}</ul></div>}
            <div className="mt-4 flex flex-wrap justify-end gap-2">{importResult.rejectedRows.length > 0 && <Button data-testid="button-download-rejected-monthly-pass-import" type="button" variant="outline" onClick={downloadRejectedImportResults}>Tải CSV dòng bị từ chối</Button>}<Button type="button" variant="outline" onClick={() => { setImportResult(null); setImportFileName(""); }}>Nhập tệp khác</Button><Button onClick={closeImport}>Hoàn tất</Button></div>
          </div>}
        </section>
      </div>}

      <section className="rounded-xl border bg-card">
        <div className="flex flex-col gap-3 border-b p-4 md:flex-row">
          <Input className="md:max-w-sm" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Tìm biển số, chủ xe, điện thoại, mã thẻ…" aria-label="Tìm thẻ tháng" />
          <select className="h-10 rounded-md border bg-background px-3 text-sm" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} aria-label="Lọc trạng thái">
            <option value="all">Tất cả trạng thái</option><option value="active">Đang hoạt động</option><option value="scheduled">Chưa hiệu lực</option><option value="expired">Hết hạn</option><option value="suspended">Tạm khóa</option><option value="cancelled">Đã hủy</option>
          </select>
        </div>
        {passes.length === 0 ? (
          <div className="px-6 py-16 text-center">
            <h2 className="font-semibold">Chưa có thẻ tháng nào</h2>
            <p className="mt-1 text-sm text-muted-foreground">Danh sách chỉ hiển thị thẻ đã được lưu qua API của bãi xe, không dùng dữ liệu minh họa.</p>
            <Button className="mt-4" onClick={() => { setShowCreate(true); void loadPolicies(); }}>Tạo thẻ đầu tiên</Button>
          </div>
        ) : filtered.length === 0 ? (
          <p className="px-6 py-14 text-center text-sm text-muted-foreground">Không có thẻ phù hợp với điều kiện lọc.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1050px] text-left text-sm">
              <thead className="bg-muted/40 text-xs text-muted-foreground"><tr>
                <th className="px-4 py-3 font-medium">Nghiệp vụ · chủ xe</th><th className="px-4 py-3 font-medium">Xe</th><th className="px-4 py-3 font-medium">Thẻ / RFID</th><th className="px-4 py-3 font-medium">Khu vực</th><th className="px-4 py-3 font-medium">Hiệu lực</th><th className="px-4 py-3 font-medium">Phí tháng</th><th className="px-4 py-3 font-medium">Trạng thái / thu phí</th><th className="px-4 py-3 font-medium">Thao tác</th>
              </tr></thead>
              <tbody className="divide-y">
                {filtered.map((pass) => (
                  <tr key={pass.id} className="hover:bg-muted/20">
                    <td className="px-4 py-3"><span className="inline-flex rounded-full bg-violet-500/10 px-2 py-0.5 text-[10px] font-bold text-violet-700 dark:text-violet-300">VÉ THÁNG</span><div className="mt-1 font-medium">{pass.ownerName || "Chưa có tên"}</div><div className="text-xs text-muted-foreground">{pass.ownerPhone || "—"}</div>{pass.parkingUserType === "employee" && <div className="text-xs text-muted-foreground">Nhân viên {pass.employeeCode || "—"}{pass.department ? ` · ${pass.department}` : ""}</div>}{pass.parkingUserType === "resident" && <div className="text-xs text-muted-foreground">Cư dân căn {pass.apartmentCode || "—"} · {pass.residencyType === "tenant" ? "người thuê" : "chủ hộ"}</div>}{pass.relationshipValidUntil && <div className="text-xs text-muted-foreground">Quan hệ đến {formatDate(pass.relationshipValidUntil)}</div>}</td>
                    <td className="px-4 py-3"><div className="font-semibold">{pass.plateNumber}</div><div className="text-xs text-muted-foreground">{pass.vehicleType === "car" ? "Ô tô" : pass.vehicleType === "motorbike" ? "Xe máy" : "Xe tải"}</div></td>
                    <td className="px-4 py-3"><div>{pass.cardNumber || "Chưa gán mã thẻ"}</div><div className="text-xs text-muted-foreground">{pass.rfid || pass.ticketNumber}</div></td>
                    <td className="px-4 py-3">{pass.zone || "—"}</td>
                    <td className="px-4 py-3 whitespace-nowrap">{formatDate(pass.startsAt)} – {formatDate(pass.expiresAt)}</td>
                    <td className="px-4 py-3 whitespace-nowrap">{money(pass.monthlyFee)}</td>
                    <td className="px-4 py-3"><div className="font-medium">{effectiveStatus(pass) === "active" ? "Đang hoạt động" : effectiveStatus(pass) === "scheduled" ? "Chưa hiệu lực" : effectiveStatus(pass) === "expired" ? "Hết hạn" : effectiveStatus(pass) === "suspended" ? "Tạm khóa" : "Đã hủy"}</div><div className="text-xs text-muted-foreground">Thanh toán: {pass.paymentStatus === "pending" ? "Chờ thanh toán" : pass.paymentStatus === "paid" ? "Đã thanh toán" : pass.paymentStatus}</div></td>
                    <td className="px-4 py-3"><div className="flex flex-wrap gap-2">
                        <Button size="sm" variant="outline" onClick={() => setDetailPass(pass)}>Chi tiết</Button>
                        <Button size="sm" variant="outline" onClick={() => openEdit(pass)}>Đổi xe / thay thẻ</Button>
                       <Button size="sm" variant="outline" onClick={() => void openHistory(pass)}>Lịch sử</Button>
                      {pass.membershipStatus !== "cancelled" && <Button size="sm" variant="outline" onClick={() => { renewalForm.reset({ months: 1, monthlyFee: pass.monthlyFee ?? 0 }); setRenewing(pass); }} disabled={pass.membershipStatus !== "active"}>Gia hạn</Button>}
                      {pass.membershipStatus !== "cancelled" && pass.paymentStatus !== "paid" && <Button size="sm" variant="outline" className="border-emerald-300 text-emerald-700" onClick={() => openPayment(pass)}>Thu phí</Button>}
                      {pass.membershipStatus === "active" && <Button size="sm" variant="outline" onClick={() => changeStatus(pass, "suspended")}>Tạm khóa</Button>}
                      {pass.membershipStatus === "suspended" && <Button size="sm" variant="outline" onClick={() => changeStatus(pass, "active")}>Kích hoạt</Button>}
                      {pass.membershipStatus !== "cancelled" && <Button size="sm" variant="ghost" className="text-destructive" onClick={() => changeStatus(pass, "cancelled")}>Hủy thẻ</Button>}
                    </div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {showCreate && <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/50 p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowCreate(false); }}>
        <section role="dialog" aria-modal="true" aria-labelledby="create-pass-title" className="my-auto max-h-[95vh] w-full max-w-2xl overflow-y-auto rounded-xl border bg-background p-5 shadow-xl">
          <div className="mb-4"><h2 id="create-pass-title" className="text-lg font-semibold">Tạo thẻ tháng</h2><p className="text-sm text-muted-foreground">Dữ liệu được lưu trên bãi đang đăng nhập. Phí được ghi nhận là chờ thanh toán, không tự đánh dấu đã thu.</p></div>
          <Form {...form}><form onSubmit={submitCreate} className="grid gap-4 sm:grid-cols-2">
            <TextField form={form} name="ownerName" label="Tên chủ xe" placeholder="Nguyễn Văn A" />
            <TextField form={form} name="ownerPhone" label="Số điện thoại" placeholder="090…" />
            <TextField form={form} name="plateNumber" label="Biển số xe" placeholder="51A-123.45" />
            <FormField control={form.control} name="vehicleType" render={({ field }) => <FormItem><FormLabel>Loại xe</FormLabel><select className="h-10 w-full rounded-md border bg-background px-3 text-sm" {...field} onChange={(event) => { field.onChange(event); form.setValue("policyId", undefined); }}><option value="car">Ô tô</option><option value="motorbike">Xe máy</option><option value="truck">Xe tải</option></select><FormMessage /></FormItem>} />
            {policies.filter((policy) => policy.vehicleType === form.watch("vehicleType")).length > 0 && <FormField control={form.control} name="policyId" render={({ field }) => {
              const matchingPolicies = policies.filter((policy) => policy.vehicleType === form.watch("vehicleType"));
              const selectedPolicy = matchingPolicies.find((policy) => policy.id === field.value);
              return <FormItem className="sm:col-span-2"><FormLabel>Chính sách thẻ đang áp dụng</FormLabel><select className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={field.value ?? ""} onChange={(event) => {
              const id = Number(event.target.value);
              const policy = policies.find((item) => item.id === id);
              field.onChange(id || undefined);
              if (policy) { form.setValue("monthlyFee", Number(policy.monthlyFee)); form.setValue("months", policy.termMonths); }
            }}><option value="">Chọn chính sách bắt buộc</option>{matchingPolicies.map((policy) => <option key={policy.id} value={policy.id} disabled={policy.remainingVehicles === 0}>{policy.name} · {money(Number(policy.monthlyFee))}/tháng · {policy.termMonths} tháng · còn {policy.remainingVehicles}/{policy.maxVehicles}</option>)}</select>{selectedPolicy && <p className={`text-xs ${selectedPolicy.remainingVehicles === 0 ? "text-destructive" : "text-muted-foreground"}`}>Đang dùng {selectedPolicy.activeVehicles}/{selectedPolicy.maxVehicles} suất toàn chính sách · còn {selectedPolicy.remainingVehicles}. Hệ thống sẽ kiểm tra lại giới hạn khi lưu.</p>}{policyError && <p className="text-xs text-destructive">{policyError}</p>}<FormMessage /></FormItem>;
            }} />}
            <TextField form={form} name="cardNumber" label="Mã thẻ" placeholder="Có thể bỏ trống" />
            <TextField form={form} name="rfid" label="Mã RFID" placeholder="Có thể bỏ trống" />
            <TextField form={form} name="zone" label="Khu vực" placeholder="A" />
            <TextField form={form} name="monthlyFee" label="Phí tháng (VND)" type="number" />
            <TextField form={form} name="startsAt" label="Ngày bắt đầu" type="date" />
            <TextField form={form} name="months" label="Số tháng" type="number" />
            <div className="flex justify-end gap-2 pt-2 sm:col-span-2"><Button type="button" variant="outline" onClick={() => setShowCreate(false)}>Đóng</Button><Button type="submit" disabled={createPass.isPending}>{createPass.isPending ? "Đang lưu…" : "Lưu thẻ"}</Button></div>
          </form></Form>
        </section>
      </div>}

      {detailPass && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) closeTicketDetail(); }}>
        <section role="dialog" aria-modal="true" aria-labelledby="monthly-pass-detail-title" className="w-full max-w-xl rounded-xl border bg-background p-5 shadow-xl">
          <div className="flex items-start justify-between gap-3"><div><h2 id="monthly-pass-detail-title" className="text-lg font-semibold">Chi tiết vé tháng</h2><p className="mt-1 text-sm text-muted-foreground">{detailPass.ticketNumber}</p></div><Button variant="outline" onClick={closeTicketDetail}>Đóng</Button></div>
          <dl className="mt-5 grid gap-4 sm:grid-cols-2">
            <div><dt className="text-xs text-muted-foreground">Biển số · loại xe</dt><dd className="font-medium">{detailPass.plateNumber} · {detailPass.vehicleType}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Chủ xe</dt><dd className="font-medium">{detailPass.ownerName || "—"}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Ngày bắt đầu</dt><dd className="font-medium">{formatDate(detailPass.startsAt)}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Ngày hết hạn</dt><dd className="font-medium">{formatDate(detailPass.expiresAt)}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Tình trạng thanh toán</dt><dd className="font-medium">{detailPass.paymentStatus === "pending" ? "Chờ thanh toán" : detailPass.paymentStatus}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Phí tháng</dt><dd className="font-medium">{money(detailPass.monthlyFee)}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Mã thẻ / RFID</dt><dd className="font-medium">{detailPass.cardNumber || "—"} · {detailPass.rfid || "—"}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Khu vực</dt><dd className="font-medium">{detailPass.zone || "—"}</dd></div>
          </dl>
        </section>
      </div>}

      {historyPass && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setHistoryPass(null); }}>
        <section role="dialog" aria-modal="true" aria-labelledby="pass-history-title" className="w-full max-w-2xl rounded-xl border bg-background p-5 shadow-xl">
          <div className="flex items-start justify-between gap-3"><div><h2 id="pass-history-title" className="font-semibold">Lịch sử vòng đời thẻ</h2><p className="mt-1 text-xs text-muted-foreground">{historyPass.ticketNumber} · {historyPass.plateNumber}</p></div><Button variant="outline" onClick={() => setHistoryPass(null)}>Đóng</Button></div>
          {historyLoading ? <p className="py-6 text-sm text-muted-foreground">Đang tải lịch sử…</p>
            : historyError ? <p className="mt-4 text-sm text-destructive" role="alert">{historyError}</p>
              : historyRows.length ? <ol className="mt-4 max-h-[55vh] space-y-3 overflow-y-auto">
                {historyRows.map((row) => <li key={row.id} className="rounded-lg border p-3">
                  <div className="flex flex-wrap justify-between gap-2 text-sm font-medium"><span>{row.action.replaceAll("_", " ")}</span><time className="text-xs text-muted-foreground">{new Date(row.createdAt).toLocaleString("vi-VN")}</time></div>
                  <div className="mt-1 text-xs text-muted-foreground">Thực hiện bởi tài khoản #{row.actorUserId ?? "hệ thống"} · {Array.isArray(row.details.fields) ? `Các trường: ${(row.details.fields as string[]).join(", ")}` : row.details.status ? `Trạng thái: ${row.details.previousStatus ?? "—"} → ${row.details.status}` : row.details.expiresAt ? `Hết hạn mới: ${row.details.expiresAt}` : "Ghi nhận nghiệp vụ"}</div>
                </li>)}
              </ol> : <p className="py-8 text-center text-sm text-muted-foreground">Chưa có sự kiện vòng đời được ghi nhận.</p>}
        </section>
      </div>}

      {editing && <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/50 p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setEditing(null); }}>
        <section role="dialog" aria-modal="true" aria-labelledby="edit-pass-title" className="my-auto max-h-[95vh] w-full max-w-2xl overflow-y-auto rounded-xl border bg-background p-5 shadow-xl">
          <div className="mb-4">
            <h2 id="edit-pass-title" className="text-lg font-semibold">Sửa thông tin thẻ tháng</h2>
            <p className="text-sm text-muted-foreground">Cập nhật thông tin chủ xe, phương tiện và quan hệ nhân sự/cư trú. Ngày hết vé chỉ được rút ngắn nếu quan hệ hết hạn sớm hơn; việc gia hạn dùng thông tin quan hệ mới.</p>
          </div>
          <Form {...detailsForm}><form onSubmit={submitDetails} className="grid gap-4 sm:grid-cols-2">
            <TextField form={detailsForm} name="ownerName" label="Tên chủ xe" placeholder="Nguyễn Văn A" />
            <TextField form={detailsForm} name="ownerPhone" label="Số điện thoại" placeholder="090…" />
            <TextField form={detailsForm} name="plateNumber" label="Biển số xe" placeholder="51A-123.45" />
            <FormField control={detailsForm.control} name="vehicleType" render={({ field }) => <FormItem><FormLabel>Loại xe</FormLabel><select className="h-10 w-full rounded-md border bg-background px-3 text-sm" {...field}><option value="car">Ô tô</option><option value="motorbike">Xe máy</option><option value="truck">Xe tải</option></select><FormMessage /></FormItem>} />
            <TextField form={detailsForm} name="cardNumber" label="Mã thẻ" placeholder="Có thể bỏ trống" />
            <TextField form={detailsForm} name="rfid" label="Mã RFID" placeholder="Có thể bỏ trống" />
            <TextField form={detailsForm} name="zone" label="Khu vực" placeholder="A" />
            {editing.parkingUserType === "employee" && <>
              <TextField form={detailsForm} name="employeeCode" label="Mã nhân viên" placeholder="Mã nhân viên hiện tại" />
              <TextField form={detailsForm} name="department" label="Phòng ban" placeholder="Phòng ban" />
            </>}
            {editing.parkingUserType === "resident" && <>
              <TextField form={detailsForm} name="apartmentCode" label="Căn hộ" placeholder="Mã căn hộ" />
              <FormField control={detailsForm.control} name="residencyType" render={({ field }) => <FormItem><FormLabel>Quan hệ cư trú</FormLabel><select className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={field.value ?? ""} onChange={(event) => field.onChange(event.target.value || null)}><option value="">Chọn quan hệ</option><option value="owner">Chủ hộ</option><option value="tenant">Người thuê</option></select><FormMessage /></FormItem>} />
            </>}
            {(editing.parkingUserType === "employee" || editing.parkingUserType === "resident") && <label className="text-sm font-medium">{editing.parkingUserType === "employee" ? "Ngày hiệu lực nhân sự đến" : "Ngày hiệu lực cư trú đến"}<Input type="date" {...detailsForm.register("relationshipValidUntil")} /><span className="mt-1 block text-xs font-normal text-muted-foreground">Có thể để trống nếu không có ngày kết thúc. Thời hạn đã thanh toán không bị kéo dài khi cập nhật.</span></label>}
            <div className="flex justify-end gap-2 pt-2 sm:col-span-2">
              <Button type="button" variant="outline" onClick={() => setEditing(null)}>Đóng</Button>
              <Button type="submit" disabled={updateDetails.isPending}>{updateDetails.isPending ? "Đang lưu…" : "Lưu thay đổi"}</Button>
            </div>
          </form></Form>
        </section>
      </div>}

      {paying && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
        <section role="dialog" aria-modal="true" aria-labelledby="pay-pass-title" className="w-full max-w-md rounded-xl border bg-background p-5 shadow-xl">
          <h2 id="pay-pass-title" className="text-lg font-semibold">Ghi nhận thanh toán phí tháng</h2>
          <p className="mt-1 text-sm text-muted-foreground">Vé {paying.ticketNumber} · xe {paying.plateNumber}. Chỉ xác nhận khi đã thu đủ tiền.</p>
          <div className="mt-4 space-y-3">
            <label className="block text-sm font-medium">Số tiền (VND)<Input type="number" min="0" value={payAmount} onChange={(event) => setPayAmount(event.target.value)} className="mt-1" /></label>
            <label className="block text-sm font-medium">Hình thức
              <select value={payMethod} onChange={(event) => setPayMethod(event.target.value)} className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm">
                <option value="cash">Tiền mặt</option><option value="transfer">Chuyển khoản</option><option value="card">Thẻ ngân hàng</option><option value="qr">QR</option>
              </select>
            </label>
            <div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={() => setPaying(null)}>Đóng</Button><Button type="button" disabled={payBusy} onClick={() => void submitPayment()}>{payBusy ? "Đang lưu…" : "Xác nhận đã thu"}</Button></div>
          </div>
        </section>
      </div>}

      {renewing && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
        <section role="dialog" aria-modal="true" aria-labelledby="renew-pass-title" className="w-full max-w-md rounded-xl border bg-background p-5 shadow-xl">
          <h2 id="renew-pass-title" className="text-lg font-semibold">Gia hạn thẻ {renewing.cardNumber || renewing.ticketNumber}</h2><p className="mt-1 text-sm text-muted-foreground">Xe {renewing.plateNumber}. Thời hạn nối tiếp ngày hết hạn hiện tại hoặc từ hôm nay nếu thẻ đã hết hạn.</p>
          <Form {...renewalForm}><form onSubmit={submitRenewal} className="mt-4 space-y-4">
            <TextField form={renewalForm} name="months" label="Số tháng gia hạn" type="number" />
            <TextField form={renewalForm} name="monthlyFee" label="Phí gia hạn (VND)" type="number" />
            <div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={() => setRenewing(null)}>Đóng</Button><Button type="submit" disabled={renewPass.isPending}>{renewPass.isPending ? "Đang lưu…" : "Xác nhận gia hạn"}</Button></div>
          </form></Form>
        </section>
      </div>}
    </main>
  );
}

function TextField<T extends { control: any }>({
  form, name, label, placeholder, type = "text",
}: {
  form: T;
  name: string;
  label: string;
  placeholder?: string;
  type?: string;
}) {
  return <FormField control={form.control} name={name as never} render={({ field }) => (
    <FormItem><FormLabel>{label}</FormLabel><FormControl><Input {...field} type={type} placeholder={placeholder} /></FormControl><FormMessage /></FormItem>
  )} />;
}
