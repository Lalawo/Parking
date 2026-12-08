import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getListParkingLotsQueryKey,
  useCreateParkingLot,
  useListParkingLots,
  useListPartners,
  useListOrganizationSiteRoles,
  useUpdateParkingLot,
} from "@workspace/api-client-react";
import type { CreateParkingLotRequest, InitialLotDeviceInput, ParkingLot } from "@workspace/api-client-react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import {
  AlertCircle,
  ArrowDownUp,
  ArrowLeft,
  ArrowRight,
  Bike,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock3,
  Compass,
  MapPin,
  Plus,
  Search,
  SlidersHorizontal,
  Download,
  Upload,
  X,
} from "lucide-react";
import { Form } from "@/components/ui/form";
import { CleanupPreviewDialog } from "@/components/cleanup-preview-dialog";
import { PARKING_MODEL_CODES, parkingModelFromParam, parkingModelOptionLabel, useParkingModels, type ParkingModel, type ParkingModelCode } from "@/lib/parking-models";
import { parkingLotCsvRows, parseParkingLotImport, PARKING_LOT_CSV_HEADERS } from "@/lib/parking-lots-csv";
import { serializeCsv } from "@/lib/safe-csv";
import { LotReadiness } from "@/components/lot-readiness";
import { PROVINCES } from "@/lib/provinces";

const SITE_TYPES = [
  { value: "residential", label: "Chung cư" },
  { value: "shopping_mall", label: "Trung tâm thương mại" },
  { value: "university", label: "Trường đại học" },
  { value: "factory", label: "Nhà máy" },
  { value: "hospital", label: "Bệnh viện" },
  { value: "airport", label: "Sân bay" },
  { value: "bus_terminal", label: "Bến xe" },
  { value: "hotel", label: "Khách sạn" },
  { value: "urban_parking", label: "Bãi xe đô thị" },
  { value: "independent_parking_lot", label: "Bãi xe độc lập" },
  { value: "other", label: "Khác" },
] as const;

const DEPLOYMENT_OPTIONS = [
  { value: "SINGLE_LOCAL", label: "Single Local", detail: "Một máy tại bãi xử lý Site Core và thiết bị." },
  { value: "SITE_CORE_EDGE", label: "Site Core + Multi-Edge", detail: "Site Core dùng chung; nhiều Edge xử lý các nhóm làn." },
  { value: "HIGH_AVAILABILITY", label: "High Availability", detail: "Có máy dự phòng; cần cấu hình ownership/failover riêng trước khi bật." },
  { value: "MULTI_SITE", label: "Multi-Site", detail: "Bãi thuộc mạng lưới nhiều địa điểm được quản lý tập trung." },
] as const;
type DeviceDraft = InitialLotDeviceInput & { portText: string };
const emptyDevice = (laneCode = "ENTRY-01", laneDirection: "entry" | "exit" = "entry"): DeviceDraft => ({
  name: "", type: "lpr_camera", vendor: "", model: "", serialNumber: "", laneCode, laneDirection,
  connectionType: "LAN", protocol: "HTTP", ipAddress: "", portText: "", firmwareVersion: "",
});


function normalizeProvince(city: string) {
  const legacy: Record<string, string> = {
    "TP. Hồ Chí Minh": "Hồ Chí Minh", "Bình Dương": "Hồ Chí Minh",
    "Thừa Thiên Huế": "Huế", "Quảng Nam": "Đà Nẵng", "Bình Định": "Gia Lai",
    "Bình Thuận": "Lâm Đồng", "Đắk Nông": "Lâm Đồng", "Phú Yên": "Đắk Lắk",
    "Ninh Thuận": "Khánh Hòa", "Quảng Bình": "Quảng Trị", "Kon Tum": "Quảng Ngãi",
    "Bắc Giang": "Bắc Ninh", "Bắc Kạn": "Thái Nguyên", "Thái Bình": "Hưng Yên",
    "Nam Định": "Ninh Bình", "Vĩnh Phúc": "Phú Thọ", "Hà Nam": "Ninh Bình",
    "Hải Dương": "Hải Phòng", "Long An": "Tây Ninh", "Tiền Giang": "Đồng Tháp",
    "Bến Tre": "Vĩnh Long", "Trà Vinh": "Vĩnh Long", "Sóc Trăng": "Cần Thơ",
    "Hậu Giang": "Cần Thơ", "Kiên Giang": "An Giang", "Bạc Liêu": "Cà Mau",
    "Bình Phước": "Đồng Nai",
  };
  return legacy[city] ?? city;
}
const PAGE_SIZE = 8;

function isGoogleMapsUrl(value: string) {
  if (!value) return true;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    return url.protocol === "https:" && (
      host === "maps.app.goo.gl" ||
      host === "goo.gl" ||
      host === "google.com" ||
      host.endsWith(".google.com") ||
      host === "google.com.vn" ||
      host.endsWith(".google.com.vn")
    );
  } catch {
    return false;
  }
}

const formSchema = z.object({
  name: z.string().trim().min(1, "Vui lòng nhập tên bãi xe."),
  partnerId: z.string().min(1, "Vui lòng chọn đối tác."),
  city: z.string().refine((value) => PROVINCES.some((province) => province === value), "Vui lòng chọn một trong 34 tỉnh/thành hiện hành."),
  address: z.string().trim().min(1, "Vui lòng nhập địa chỉ."),
  carCapacity: z.string().refine((value) => /^\d+$/.test(value), "Nhập sức chứa ô tô là số nguyên không âm."),
  motorbikeCapacity: z.string().refine((value) => /^\d+$/.test(value), "Nhập sức chứa xe máy là số nguyên không âm."),
  openingHour: z.string().min(1, "Vui lòng chọn giờ mở cửa."),
  closingHour: z.string().min(1, "Vui lòng chọn giờ đóng cửa."),
  siteType: z.enum([
    "residential", "shopping_mall", "university", "factory", "hospital",
    "airport", "bus_terminal", "hotel", "urban_parking", "independent_parking_lot", "other",
  ]),
  parkingMode: z.enum(PARKING_MODEL_CODES as [ParkingModelCode, ...ParkingModelCode[]]),
  deploymentMode: z.enum(["SINGLE_LOCAL", "SITE_CORE_EDGE", "HIGH_AVAILABILITY", "MULTI_SITE"]),
  paymentMode: z.enum(["cash", "qr", "cash_qr"]),
  entryLaneCount: z.string().refine((value) => Number.isInteger(Number(value)) && Number(value) >= 1 && Number(value) <= 16, "Số làn phải từ 1 đến 16."),
  exitLaneCount: z.string().refine((value) => Number.isInteger(Number(value)) && Number(value) >= 1 && Number(value) <= 16, "Số làn phải từ 1 đến 16."),
  googleMapsUrl: z.string().trim().max(2048, "Liên kết Google Maps quá dài.").refine(isGoogleMapsUrl, "Hãy nhập liên kết Google Maps bảo mật bắt đầu bằng https://."),
  latitude: z.string().trim().refine((value) => value === "" || (Number.isFinite(Number(value)) && Number(value) >= -90 && Number(value) <= 90), "Vĩ độ phải nằm trong khoảng -90 đến 90."),
  longitude: z.string().trim().refine((value) => value === "" || (Number.isFinite(Number(value)) && Number(value) >= -180 && Number(value) <= 180), "Kinh độ phải nằm trong khoảng -180 đến 180."),
}).refine((values) => (values.latitude === "") === (values.longitude === ""), {
  message: "Nhập cả vĩ độ và kinh độ hoặc để trống cả hai.",
  path: ["longitude"],
});

type FormValues = z.infer<typeof formSchema>;
type SortKey = "name" | "capacity" | "city";
type LaneImpactAccount = { id: number; name: string; email: string; lanes: string[] };

const EMPTY_FORM: FormValues = {
  name: "",
  partnerId: "",
  city: "Hà Nội",
  address: "",
  carCapacity: "",
  motorbikeCapacity: "",
  openingHour: "07:00",
  closingHour: "22:00",
  siteType: "residential",
  parkingMode: "MODE_2",
  deploymentMode: "SINGLE_LOCAL",
  paymentMode: "cash_qr",
  entryLaneCount: "2",
  exitLaneCount: "2",
  googleMapsUrl: "",
  latitude: "",
  longitude: "",
};

function siteLabel(value: string) {
  return SITE_TYPES.find((item) => item.value === value)?.label ?? value;
}

function modeLabel(models: ParkingModel[], value: string) {
  const model = models.find((item) => item.value === value);
  return model ? parkingModelOptionLabel(model) : value;
}

function statusLabel(status: string) {
  const labels: Record<string, string> = {
    active: "Đang hoạt động",
    inactive: "Tạm ngưng",
    maintenance: "Bảo trì",
  };
  return labels[status] ?? status;
}

function relationshipLabel(role: string) {
  return ({ owner: "Chủ sở hữu", investor: "Nhà đầu tư", operator: "Đơn vị vận hành", franchise: "Nhượng quyền", service: "Đối tác dịch vụ" } as Record<string, string>)[role] ?? role;
}

function relationshipStatusLabel(role: { status: string; validFrom: string; validTo?: string | null }) {
  if (role.status !== "active") return "Đã kết thúc";
  if (new Date(role.validFrom).getTime() > Date.now()) return "Sắp hiệu lực";
  if (role.validTo && new Date(role.validTo).getTime() <= Date.now()) return "Hết thời hạn";
  return "Đang hiệu lực";
}

function apiErrorMessage(error: unknown) {
  if (error && typeof error === "object") {
    const candidate = error as { message?: string; response?: { data?: { message?: string; error?: string } } };
    return candidate.response?.data?.message ?? candidate.response?.data?.error ?? candidate.message ?? "Đã xảy ra lỗi. Vui lòng thử lại.";
  }
  return "Đã xảy ra lỗi. Vui lòng thử lại.";
}

function FieldError({ message }: { message?: string }) {
  return message ? <p className="mt-1.5 text-xs font-medium text-rose-700" role="alert">{message}</p> : null;
}

const inputClass = "w-full rounded-xl border border-[#d8ddd5] bg-[#fffefa] px-3.5 py-2.5 text-sm text-[#202b25] outline-none transition focus:border-[#4f7661] focus:ring-2 focus:ring-[#4f7661]/15";
const labelClass = "mb-1.5 block text-xs font-semibold text-[#48564d]";

export default function SuperAdminParkingLots() {
  const { models: parkingModels, loaded: parkingModelsLoaded } = useParkingModels();
  const queryClient = useQueryClient();
  const { data: lotsData, isLoading, isError, error, refetch } = useListParkingLots();
  const { data: partnersData, isLoading: partnersLoading, isError: partnersError } = useListPartners();
  const relationships = useListOrganizationSiteRoles({query:{refetchInterval:300_000}} as any) as any;
  const createLot = useCreateParkingLot();
  const updateLot = useUpdateParkingLot();
  const lots = lotsData ?? [];
  const partners = partnersData ?? [];

  const [search, setSearch] = useState("");
  const [cityFilter, setCityFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [siteFilter, setSiteFilter] = useState("all");
  const [sortKey, setSortKey] = useState<SortKey>("name");
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("asc");
  const [page, setPage] = useState(1);
  const [expandedLotId, setExpandedLotId] = useState<number | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingLot, setEditingLot] = useState<ParkingLot | null>(null);
  const [saveError, setSaveError] = useState("");
  const [successMessage, setSuccessMessage] = useState("");
  const [importBusy, setImportBusy] = useState(false);
  const [importMessage, setImportMessage] = useState("");
  const [laneImpact, setLaneImpact] = useState<{
    key: string;
    affectedAccounts: LaneImpactAccount[];
    loading: boolean;
    error: string;
  }>({ key: "", affectedAccounts: [], loading: false, error: "" });
  const [initialDevices, setInitialDevices] = useState<DeviceDraft[]>([]);
  const [deviceError, setDeviceError] = useState("");

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: EMPTY_FORM,
  });
  const { register, watch, setValue, reset, handleSubmit, formState: { errors } } = form;
  const mode = watch("parkingMode");
  const siteType = watch("siteType");
  const entryLanes = Number(watch("entryLaneCount")) || 0;
  const exitLanes = Number(watch("exitLaneCount")) || 0;
  const totalLanes = entryLanes + exitLanes;
  const availableLanes = [
    ...Array.from({ length: entryLanes }, (_, index) => ({ code: `ENTRY-${String(index + 1).padStart(2, "0")}`, direction: "entry" as const })),
    ...Array.from({ length: exitLanes }, (_, index) => ({ code: `EXIT-${String(index + 1).padStart(2, "0")}`, direction: "exit" as const })),
  ];
  const laneImpactKey = editingLot ? `${editingLot.id}:${entryLanes}:${exitLanes}` : "";
  const isReducingLanes = Boolean(editingLot && (
    entryLanes < editingLot.entryLaneCount || exitLanes < editingLot.exitLaneCount
  ));

  useEffect(() => {
    if (!editingLot || !isReducingLanes) {
      setLaneImpact({ key: laneImpactKey, affectedAccounts: [], loading: false, error: "" });
      return;
    }
    const controller = new AbortController();
    const key = laneImpactKey;
    setLaneImpact({ key, affectedAccounts: [], loading: true, error: "" });
    const token = localStorage.getItem("parkos_token");
    void fetch(
      `/api/parking-lots/${editingLot.id}/lane-assignment-impact/${entryLanes}/${exitLanes}`,
      {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        signal: controller.signal,
      },
    ).then(async (response) => {
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || "Không thể kiểm tra các làn đang được gán.");
      setLaneImpact({ key, affectedAccounts: payload.affectedAccounts ?? [], loading: false, error: "" });
    }).catch((cause) => {
      if (controller.signal.aborted) return;
      setLaneImpact({
        key,
        affectedAccounts: [],
        loading: false,
        error: cause instanceof Error ? cause.message : "Không thể kiểm tra các làn đang được gán.",
      });
    });
    return () => controller.abort();
  }, [editingLot, entryLanes, exitLanes, isReducingLanes, laneImpactKey]);

  useEffect(() => {
    if (editorOpen && !editingLot && !form.getValues("partnerId") && partners.length) {
      setValue("partnerId", String(partners[0].id));
    }
  }, [editorOpen, editingLot, partners, form, setValue]);

  const provinceCounts = useMemo(() => {
    const counts = Object.fromEntries(PROVINCES.map((province) => [province, 0])) as Record<string, number>;
    const needle = search.trim().toLocaleLowerCase("vi");
    for (const lot of lots) {
      if (siteFilter !== "all" && lot.siteType !== siteFilter) continue;
      if (statusFilter !== "all" && lot.status !== statusFilter) continue;
      if (needle && ![lot.name, lot.address, lot.city, lot.partnerName].some((value) => value.toLocaleLowerCase("vi").includes(needle))) continue;
      const province = normalizeProvince(lot.city);
      if (province in counts) counts[province] += 1;
    }
    return counts;
  }, [lots, siteFilter, statusFilter, search]);
  const statuses = useMemo(() => Array.from(new Set(lots.map((lot) => lot.status))), [lots]);
  const filteredLots = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase("vi");
    return lots
      .filter((lot) => cityFilter === "all" || normalizeProvince(lot.city) === cityFilter)
      .filter((lot) => statusFilter === "all" || lot.status === statusFilter)
      .filter((lot) => siteFilter === "all" || lot.siteType === siteFilter)
      .filter((lot) => !needle || [lot.name, lot.address, lot.city, lot.partnerName].some((value) => value.toLocaleLowerCase("vi").includes(needle)))
      .sort((a, b) => {
        const comparison = sortKey === "capacity"
          ? a.capacity - b.capacity
          : a[sortKey].localeCompare(b[sortKey], "vi");
        return sortDirection === "asc" ? comparison : -comparison;
      });
  }, [lots, search, cityFilter, statusFilter, siteFilter, sortKey, sortDirection]);
  const pageCount = Math.max(1, Math.ceil(filteredLots.length / PAGE_SIZE));
  const visibleLots = filteredLots.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const filteredCapacity = filteredLots.reduce((sum, lot) => sum + lot.capacity, 0);
  const coveredProvinceCount = PROVINCES.filter((province) => (provinceCounts[province] ?? 0) > 0).length;

  useEffect(() => {
    setPage(1);
  }, [search, cityFilter, statusFilter, siteFilter, sortKey, sortDirection]);

  function openCreate() {
    setEditingLot(null);
    setSaveError("");
    reset({ ...EMPTY_FORM, partnerId: partners[0] ? String(partners[0].id) : "" });
    setInitialDevices([emptyDevice()]);
    setDeviceError("");
    setEditorOpen(true);
  }

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("create") !== "1" || partnersLoading || !parkingModelsLoaded) return;
    openCreate();
    const modelCode = parkingModelFromParam(params.get("model") ?? params.get("template"));
    const model = parkingModels.find((item) => item.value === modelCode);
    if (model) {
      reset({
        ...EMPTY_FORM,
        partnerId: partners[0] ? String(partners[0].id) : "",
        parkingMode: model.value,
        deploymentMode: model.deploymentMode as FormValues["deploymentMode"],
        paymentMode: "cash_qr",
        entryLaneCount: String(model.entryLaneCount ?? 1),
        exitLaneCount: String(model.exitLaneCount ?? 1),
      });
      setSuccessMessage(`Đã áp dụng mô hình ${model.label}. Hãy khai báo thiết bị thật cho từng làn.`);
    }
    params.delete("create");
    params.delete("template");
    params.delete("model");
    const suffix = params.toString();
    window.history.replaceState({}, "", `${window.location.pathname}${suffix ? `?${suffix}` : ""}`);
  }, [partnersLoading, partners.length, parkingModelsLoaded]);

  function openEdit(lot: ParkingLot) {
    setEditingLot(lot);
    setSaveError("");
    reset({
      name: lot.name,
      partnerId: String(lot.partnerId),
      city: lot.city,
      address: lot.address,
      carCapacity: String(lot.carCapacity),
      motorbikeCapacity: String(lot.motorbikeCapacity),
      openingHour: lot.openingHour,
      closingHour: lot.closingHour,
      siteType: lot.siteType,
      parkingMode: lot.parkingMode,
      deploymentMode: lot.deploymentMode ?? "SINGLE_LOCAL",
      paymentMode: lot.paymentMode ?? "cash_qr",
      entryLaneCount: String(lot.entryLaneCount),
      exitLaneCount: String(lot.exitLaneCount),
      googleMapsUrl: lot.googleMapsUrl ?? "",
      latitude: lot.latitude == null ? "" : String(lot.latitude),
      longitude: lot.longitude == null ? "" : String(lot.longitude),
    });
    setEditorOpen(true);
  }

  function closeEditor() {
    if (createLot.isPending || updateLot.isPending) return;
    setEditorOpen(false);
    setEditingLot(null);
    setSaveError("");
    reset(EMPTY_FORM);
  }

  function chooseMode(value: FormValues["parkingMode"]) {
    setValue("parkingMode", value, { shouldDirty: true, shouldValidate: true });
    const preset = parkingModels.find((option) => option.value === value);
    if (preset?.entryLaneCount && preset.exitLaneCount) {
      setValue("entryLaneCount", String(preset.entryLaneCount), { shouldDirty: true, shouldValidate: true });
      setValue("exitLaneCount", String(preset.exitLaneCount), { shouldDirty: true, shouldValidate: true });
    }
  }

  const submit = handleSubmit(async (values) => {
    setSaveError("");
    setDeviceError("");
    if (isReducingLanes) {
      if (laneImpact.key !== laneImpactKey || laneImpact.loading || laneImpact.error) {
        setSaveError(laneImpact.error || "Đang kiểm tra các tài khoản được gán làn. Vui lòng đợi rồi thử lại.");
        return;
      }
      if (laneImpact.affectedAccounts.length) {
        setSaveError("Hãy chuyển các tài khoản khỏi làn sắp bị xóa trong Quản lý tài khoản trước khi giảm số làn.");
        return;
      }
    }
    if (!editingLot) {
      const serials = initialDevices.map((device) => device.serialNumber.trim().toLowerCase());
      const validLanes = new Set([
        ...Array.from({ length: Number(values.entryLaneCount) }, (_, index) => `ENTRY-${String(index + 1).padStart(2, "0")}`),
        ...Array.from({ length: Number(values.exitLaneCount) }, (_, index) => `EXIT-${String(index + 1).padStart(2, "0")}`),
      ]);
      if (!initialDevices.length || initialDevices.some((device) =>
        !device.name.trim() || !device.vendor.trim() || !device.model.trim() || !device.serialNumber.trim() ||
        !device.protocol.trim() || !validLanes.has(device.laneCode) ||
        (device.portText && (!/^\d+$/.test(device.portText) || Number(device.portText) < 1 || Number(device.portText) > 65535))
      )) {
        setDeviceError("Hãy khai báo đầy đủ thiết bị, làn và cổng kết nối hợp lệ.");
        return;
      }
      if (new Set(serials).size !== serials.length) {
        setDeviceError("Serial thiết bị không được trùng nhau.");
        return;
      }
    }
    const payload: CreateParkingLotRequest = {
      name: values.name.trim(),
      address: values.address.trim(),
      city: values.city,
      partnerId: Number(values.partnerId),
      capacity: Number(values.carCapacity) + Number(values.motorbikeCapacity),
      carCapacity: Number(values.carCapacity),
      motorbikeCapacity: Number(values.motorbikeCapacity),
      siteType: values.siteType,
      parkingMode: values.parkingMode,
      deploymentMode: values.deploymentMode,
      paymentMode: values.paymentMode,
      entryLaneCount: Number(values.entryLaneCount),
      exitLaneCount: Number(values.exitLaneCount),
      openingHour: values.openingHour,
      closingHour: values.closingHour,
      googleMapsUrl: values.googleMapsUrl.trim() || null,
      ...(values.latitude.trim() ? { latitude: Number(values.latitude) } : {}),
      ...(values.longitude.trim() ? { longitude: Number(values.longitude) } : {}),
      ...(!editingLot ? { initialDevices: initialDevices.map(({ portText, ...device }) => ({
        ...device,
        ...(portText ? { port: Number(portText) } : {}),
        ...(device.ipAddress ? {} : { ipAddress: undefined }),
      })) } : {}),
    };

    try {
      if (editingLot) {
        await updateLot.mutateAsync({ id: editingLot.id, data: payload });
        setSuccessMessage(`Đã cập nhật cấu hình “${values.name.trim()}”.`);
      } else {
        await createLot.mutateAsync({ data: payload });
        setSuccessMessage(`Đã tạo cấu hình bãi xe “${values.name.trim()}”.`);
      }
      // Close the form right away; the list refreshes in the background.
      setEditorOpen(false);
      setEditingLot(null);
      reset(EMPTY_FORM);
      void queryClient.invalidateQueries({ queryKey: getListParkingLotsQueryKey() });
    } catch (mutationError) {
      setSaveError(apiErrorMessage(mutationError));
    }
  });

  const isSaving = createLot.isPending || updateLot.isPending;
  const selectedSiteLabel = siteLabel(siteType);
  const selectedModeLabel = modeLabel(parkingModels, mode);
  const exportParkingLots = () => {
    if (isLoading || isError || !lots.length) return;
    const csv = serializeCsv([[...PARKING_LOT_CSV_HEADERS], ...parkingLotCsvRows(lots)]);
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `parkos-bai-giu-xe-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setImportMessage(`Đã xuất toàn bộ ${lots.length} bãi xe, không phụ thuộc bộ lọc đang chọn.`);
  };
  const downloadParkingLotTemplate = () => {
    const csv = serializeCsv([[...PARKING_LOT_CSV_HEADERS]]);
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "parkos-mau-nhap-bai-xe.csv";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const importParkingLots = async (file?: File) => {
    if (!file || importBusy) return;
    setImportMessage("");
    setImportBusy(true);
    let created = 0;
    try {
      const rows = parseParkingLotImport(await file.text());
      const partnerIds = new Set(partners.map((partner) => partner.id));
      const unknownPartner = rows.find((row) => !partnerIds.has(row.partnerId));
      if (unknownPartner) throw new Error(`Mã đối tác ${unknownPartner.partnerId} không tồn tại. Hãy kiểm tra cột partnerId.`);
      if (!window.confirm(`Tạo mới ${rows.length} bãi xe từ tệp này? Các bãi được tạo ở trạng thái chờ duyệt. Thao tác không cập nhật hoặc xóa bãi hiện có.`)) return;
      for (const row of rows) {
        await createLot.mutateAsync({ data: row });
        created += 1;
      }
      await queryClient.invalidateQueries({ queryKey: getListParkingLotsQueryKey() });
      setSuccessMessage(`Đã nhập ${created} bãi xe. Các hồ sơ mới đang chờ duyệt.`);
      setImportMessage("");
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Không thể nhập tệp bãi xe.";
      if (created) await queryClient.invalidateQueries({ queryKey: getListParkingLotsQueryKey() });
      setImportMessage(created ? `Đã tạo ${created} bãi trước khi gặp lỗi: ${message}` : message);
    } finally {
      setImportBusy(false);
    }
  };

  return (
    <main data-classic-master-data className="master-data-classic min-h-[100dvh] space-y-6 bg-[#f5f6f0] p-4 text-[#202b25] sm:p-6 lg:p-8">
      <style>{`
        .master-data-classic { background:hsl(var(--background))!important;color:hsl(var(--foreground))!important }
        .master-data-classic [class*="bg-[#fffefa]"] { background:hsl(var(--card))!important }
        .master-data-classic [class*="bg-[#f5f6f0]"] { background:hsl(var(--background))!important }
        .master-data-classic [class*="bg-[#f3f5f0]"],.master-data-classic [class*="bg-[#eff3ed]"],.master-data-classic [class*="bg-[#eff1eb]"],.master-data-classic [class*="bg-[#eff2eb]"],.master-data-classic [class*="bg-[#f0f2ec]"],.master-data-classic [class*="bg-[#f0f3ee]"],.master-data-classic [class*="bg-[#f1f3ee]"],.master-data-classic [class*="bg-[#edf3ed]"],.master-data-classic [class*="bg-[#edf4eb]"],.master-data-classic [class*="bg-[#eaf1e9]"],.master-data-classic [class*="bg-[#eef0eb]"],.master-data-classic [class*="bg-[#f8faf5]"],.master-data-classic [class*="bg-[#f9faf5]"],.master-data-classic [class*="bg-[#fbfcf8]"] { background:hsl(var(--secondary))!important }
        .master-data-classic [class*="bg-[#d8eadb]"],.master-data-classic [class*="bg-[#dceadd]"],.master-data-classic [class*="bg-[#e2ecdf]"],.master-data-classic [class*="bg-[#e8f2e8]"],.master-data-classic [class*="bg-[#e9f4e9]"] { background:hsl(145 55% 42%/.14)!important }
        .master-data-classic [class*="bg-[#f8f4e8]"],.master-data-classic [class*="bg-[#fff2dd]"] { background:hsl(38 90% 55%/.14)!important }
        .master-data-classic [class*="bg-[#fbefeb]"] { background:hsl(0 72% 55%/.14)!important }
        .master-data-classic [class*="bg-[#315e47]"],.master-data-classic [class*="bg-[#244a37]"] { background:hsl(var(--primary))!important }
        .master-data-classic [class*="text-[#202b25]"],.master-data-classic [class*="text-[#20342a]"],.master-data-classic [class*="text-[#26382d]"],.master-data-classic [class*="text-[#334439]"],.master-data-classic [class*="text-[#34483a]"],.master-data-classic [class*="text-[#344d3a]"],.master-data-classic [class*="text-[#3a463e]"] { color:hsl(var(--foreground))!important }
        .master-data-classic [class*="text-[#5"],.master-data-classic [class*="text-[#6"],.master-data-classic [class*="text-[#7"],.master-data-classic [class*="text-[#8"],.master-data-classic [class*="text-[#c0c7bf]"] { color:hsl(var(--muted-foreground))!important }
        .master-data-classic [class*="text-[#28553b]"],.master-data-classic [class*="text-[#2c4b36]"],.master-data-classic [class*="text-[#376044]"],.master-data-classic [class*="text-[#385841]"],.master-data-classic [class*="text-[#467052]"] { color:hsl(145 65% 62%)!important }
        .master-data-classic [class*="text-[#913f31]"],.master-data-classic [class*="text-[#a34e3d]"],.master-data-classic [class*="text-[#a74e3e]"] { color:hsl(0 72% 65%)!important }
        .master-data-classic [class*="text-[#8a642c]"],.master-data-classic [class*="text-[#8a6540]"],.master-data-classic [class*="text-[#756b4d]"] { color:hsl(38 85% 65%)!important }
        .master-data-classic [class*="border-[#d"],.master-data-classic [class*="border-[#c"],.master-data-classic [class*="border-[#e"] { border-color:hsl(var(--border))!important }
        .master-data-classic [class*="border-[#4f7661]"] { border-color:hsl(var(--primary)/.55)!important }
      `}</style>
      <header className="flex flex-col gap-5 border-b border-[#dce1d8] pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="mb-2 flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.17em] text-[#688273]">
            <span className="h-px w-6 bg-[#829c89]" /> Quản trị hệ thống
          </div>
          <h1 className="font-display text-3xl font-black tracking-tight text-[#20342a] sm:text-[2.45rem]">Master Data · Bãi giữ xe</h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-[#66736a]">
            Quản lý thông tin địa điểm, phân loại và mẫu làn khởi tạo. Cấu hình là mặc định — không phải danh sách thiết bị thực tế.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 self-start sm:self-auto">
          <button type="button" onClick={downloadParkingLotTemplate} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[#d8ddd5] px-3.5 py-2.5 text-sm font-bold text-[#42624d] transition hover:bg-[#eff3ed]" data-testid="button-download-parking-lot-template">
            <Download className="h-4 w-4" /> Tải mẫu CSV
          </button>
          <button type="button" onClick={exportParkingLots} disabled={isLoading || isError || lots.length === 0} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[#d8ddd5] px-3.5 py-2.5 text-sm font-bold text-[#42624d] transition hover:bg-[#eff3ed] disabled:opacity-50" data-testid="button-export-parking-lots">
            <Download className="h-4 w-4" /> Xuất CSV
          </button>
          <label className={`inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border border-[#d8ddd5] px-3.5 py-2.5 text-sm font-bold text-[#42624d] transition hover:bg-[#eff3ed] ${importBusy || partnersLoading || partnersError ? "pointer-events-none opacity-50" : ""}`} data-testid="button-import-parking-lots">
            <Upload className="h-4 w-4" /> {importBusy ? "Đang nhập…" : "Nhập CSV"}
            <input type="file" accept=".csv,text/csv" className="sr-only" disabled={importBusy || partnersLoading || partnersError} onChange={(event) => {
              void importParkingLots(event.target.files?.[0]);
              event.currentTarget.value = "";
            }} />
          </label>
          <button
            type="button"
            data-testid="button-create-parking-lot"
            onClick={openCreate}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#315e47] px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#244a37] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#315e47]/40"
          >
            <Plus className="h-4 w-4" /> Tạo cấu hình
          </button>
        </div>
      </header>

      {importMessage && <div role="alert" data-testid="status-parking-lot-import" className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">{importMessage}</div>}
      {successMessage && (
        <div data-testid="status-parking-lot-success" role="status" className="flex items-start justify-between gap-3 rounded-xl border border-[#b9d7c0] bg-[#e9f4e9] px-4 py-3 text-sm text-[#28553b]">
          <div className="flex items-start gap-2"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />{successMessage}</div>
          <button type="button" aria-label="Đóng thông báo" data-testid="button-dismiss-success" onClick={() => setSuccessMessage("")} className="rounded-md p-0.5 hover:bg-[#d8eadb]"><X className="h-4 w-4" /></button>
        </div>
      )}
      <p className="text-xs text-muted-foreground">CSV xuất toàn bộ bãi, không theo bộ lọc. Nhập CSV chỉ tạo hồ sơ mới ở trạng thái chờ duyệt; không sửa hoặc xóa bãi đang có.</p>

      <section aria-label="Bộ lọc bãi xe" className="rounded-2xl border border-[#dce1d8] bg-[#fffefa] p-3 shadow-[0_8px_28px_rgba(38,59,45,0.035)] sm:p-4">
        <div className="mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-[0.12em] text-[#718176]">
          <SlidersHorizontal className="h-4 w-4" /> Bộ lọc danh sách
        </div>
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-[minmax(230px,1.4fr)_repeat(3,minmax(145px,0.7fr))_minmax(190px,0.8fr)]">
          <label className="relative block">
            <span className="sr-only">Tìm bãi xe</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#89958b]" />
            <input data-testid="input-parking-lot-search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Tên bãi, địa chỉ, tỉnh/thành, đối tác" className={`${inputClass} pl-9`} />
          </label>
          <select data-testid="select-city-filter" aria-label="Lọc theo tỉnh/thành" value={cityFilter} onChange={(event) => setCityFilter(event.target.value)} className={inputClass}>
            <option value="all">Tất cả tỉnh/thành</option>
            {PROVINCES.map((province) => <option key={province} value={province}>{province}</option>)}
          </select>
          <select data-testid="select-site-type-filter" aria-label="Lọc theo loại hình" value={siteFilter} onChange={(event) => setSiteFilter(event.target.value)} className={inputClass}>
            <option value="all">Tất cả loại hình</option>
            {SITE_TYPES.map((site) => <option key={site.value} value={site.value}>{site.label}</option>)}
          </select>
          <select data-testid="select-status-filter" aria-label="Lọc theo trạng thái" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className={inputClass}>
            <option value="all">Tất cả trạng thái</option>
            {statuses.map((status) => <option key={status} value={status}>{statusLabel(status)}</option>)}
          </select>
          <div className="flex gap-2">
            <select data-testid="select-sort-field" aria-label="Sắp xếp theo" value={sortKey} onChange={(event) => setSortKey(event.target.value as SortKey)} className={`${inputClass} min-w-0`}>
              <option value="name">Tên bãi</option><option value="capacity">Sức chứa</option><option value="city">Tỉnh/thành</option>
            </select>
            <button type="button" data-testid="button-toggle-sort-direction" title={sortDirection === "asc" ? "Tăng dần" : "Giảm dần"} onClick={() => setSortDirection((direction) => direction === "asc" ? "desc" : "asc")} className="flex h-10 w-11 shrink-0 items-center justify-center rounded-xl border border-[#d8ddd5] text-[#5e7064] transition hover:bg-[#eff3ed]">
              <ArrowDownUp className={`h-4 w-4 ${sortDirection === "desc" ? "rotate-180" : ""}`} />
            </button>
          </div>
        </div>
      </section>

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Tổng quan bãi xe">
        <div className="rounded-2xl border border-[#dce1d8] bg-[#fffefa] p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-[#748078]"><span>Tổng bãi xe</span><Building2 className="h-4 w-4 text-[#658371]" /></div>
          <div data-testid="metric-parking-lot-count" className="mt-3 font-display text-3xl font-bold text-[#20342a]">{isLoading ? "—" : filteredLots.length.toLocaleString("vi-VN")}</div>
          <div className="mt-1 text-xs text-[#849087]">Bãi khớp bộ lọc hiện tại</div>
        </div>
        <div className="rounded-2xl border border-[#dce1d8] bg-[#fffefa] p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-[#748078]"><span>Tổng sức chứa</span><Bike className="h-4 w-4 text-[#658371]" /></div>
          <div data-testid="metric-total-capacity" className="mt-3 font-display text-3xl font-bold text-[#20342a]">{isLoading ? "—" : filteredCapacity.toLocaleString("vi-VN")}</div>
          <div className="mt-1 text-xs text-[#849087]">Chỗ đỗ của các bãi đang lọc</div>
        </div>
        <div className="rounded-2xl border border-[#dce1d8] bg-[#fffefa] p-4 sm:col-span-2">
          <div className="flex items-center justify-between text-xs font-semibold text-[#748078]"><span>Tỉnh/thành có bãi phù hợp</span><Compass className="h-4 w-4 text-[#658371]" /></div>
          <div className="mt-3 font-display text-3xl font-bold text-[#20342a]">{isLoading ? "—" : coveredProvinceCount}</div>
          <div className="mt-1 text-xs text-[#849087]">Phân bổ theo Site Type, trạng thái và từ khóa</div>
        </div>
      </section>

      <section data-testid="national-region-hierarchy" className="overflow-hidden rounded-2xl border border-[#dce1d8] bg-[#fffefa] shadow-[0_12px_38px_rgba(38,59,45,0.035)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e5e8e1] p-4 sm:p-5">
          <div>
            <p className="text-[10px] font-black uppercase tracking-[0.16em] text-[#718176]">ParkOS · Super Admin</p>
            <h2 className="mt-1 font-display text-lg font-bold text-[#26382d]">Quản lý toàn quốc</h2>
            <p className="mt-1 text-xs text-[#7a857c]">Số bãi theo tỉnh/thành tự cập nhật theo loại hình, trạng thái và từ khóa đang chọn.</p>
          </div>
          <button type="button" onClick={() => setCityFilter("all")} className={`rounded-xl border px-3.5 py-2 text-xs font-bold transition ${cityFilter === "all" ? "border-primary bg-primary text-primary-foreground" : "border-[#d8ddd5] text-[#52675a] hover:bg-[#eff3ed]"}`}>
            Toàn quốc · {isLoading ? "—" : lots.length} bãi
          </button>
        </div>
        <div className="grid grid-cols-2 gap-2 p-3 sm:grid-cols-3 sm:p-4 lg:grid-cols-4 2xl:grid-cols-6">
          {PROVINCES.map((province) => (
            <button key={province} type="button" data-testid={`region-${province}`} aria-pressed={cityFilter === province} onClick={() => setCityFilter(province)} className={`rounded-xl border p-3 text-left transition ${cityFilter === province ? "border-primary bg-primary/10 ring-1 ring-primary/20" : "border-[#e4e8e0] bg-background hover:border-[#aebdaf] hover:bg-[#f5f7f2]"}`}>
              <span className="block truncate text-xs font-bold text-foreground">{province}</span>
              <span className="mt-1 block text-[11px] text-muted-foreground">{isLoading ? "—" : (provinceCounts[province] ?? 0).toLocaleString("vi-VN")} bãi xe</span>
            </button>
          ))}
        </div>
      </section>

      <section className="overflow-hidden rounded-2xl border border-[#dce1d8] bg-[#fffefa] shadow-[0_12px_38px_rgba(38,59,45,0.035)]">
        <div className="border-b border-[#e5e8e1] p-3.5 sm:p-4">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-lg font-bold text-[#26382d]">Danh sách bãi xe</h2>
              <p className="mt-0.5 text-xs text-[#7a857c]">Bãi xe theo tỉnh/thành · dữ liệu mô phỏng được đánh dấu riêng.</p>
            </div>
            <span className="rounded-full bg-[#eff3ed] px-3 py-1 text-xs font-semibold text-[#597362]" data-testid="text-result-count">{filteredLots.length} kết quả</span>
          </div>
        </div>

        {isLoading ? (
          <div data-testid="state-parking-lots-loading" className="space-y-3 p-4 sm:p-5" aria-label="Đang tải danh sách bãi xe">
            {[0, 1, 2].map((index) => <div key={index} className="h-[82px] animate-pulse rounded-xl bg-[#f0f2ec]" />)}
          </div>
        ) : isError ? (
          <div data-testid="state-parking-lots-error" className="flex flex-col items-center px-5 py-14 text-center">
            <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-[#fbefeb] text-[#a34e3d]"><AlertCircle className="h-5 w-5" /></div>
            <h3 className="font-semibold text-[#3a463e]">Không tải được danh sách</h3>
            <p className="mt-1 max-w-sm text-sm text-[#778279]">{apiErrorMessage(error)}</p>
            <button type="button" data-testid="button-retry-parking-lots" onClick={() => void refetch()} className="mt-4 rounded-lg border border-[#d8ddd5] px-3.5 py-2 text-sm font-semibold text-[#42624d] hover:bg-[#f3f5f0]">Thử tải lại</button>
          </div>
        ) : visibleLots.length === 0 ? (
          <div data-testid="state-parking-lots-empty" className="flex flex-col items-center px-5 py-14 text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#eff3ed] text-[#688273]"><SlidersHorizontal className="h-5 w-5" /></div>
            <h3 className="font-display text-lg font-bold text-[#334439]">{lots.length ? "Không tìm thấy bãi xe phù hợp" : "Chưa có bãi xe nào"}</h3>
            <p className="mt-1 max-w-sm text-sm leading-6 text-[#78837a]">{lots.length ? "Thử thay đổi từ khóa hoặc bộ lọc để xem kết quả khác." : "Tạo cấu hình đầu tiên để bắt đầu quản lý địa điểm trong ParkOS."}</p>
            {lots.length === 0 ? <button type="button" data-testid="button-create-first-parking-lot" onClick={openCreate} className="mt-4 inline-flex items-center gap-2 rounded-xl bg-[#315e47] px-4 py-2.5 text-sm font-bold text-white hover:bg-[#244a37]"><Plus className="h-4 w-4" />Tạo cấu hình bãi xe</button> : <button type="button" data-testid="button-clear-parking-lot-filters" onClick={() => { setSearch(""); setCityFilter("all"); setStatusFilter("all"); setSiteFilter("all"); }} className="mt-4 rounded-lg border border-[#d8ddd5] px-3.5 py-2 text-sm font-semibold text-[#42624d] hover:bg-[#f3f5f0]">Xóa bộ lọc</button>}
          </div>
        ) : (
          <>
            <div className="divide-y divide-[#edf0e9]">
              {visibleLots.map((lot) => (
                <div key={lot.id} className="overflow-hidden border-b border-border last:border-b-0">
                <article data-testid={`row-parking-lot-${lot.id}`} className="grid gap-2.5 px-3.5 py-3 transition hover:bg-[#fbfcf8] sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:px-4">
                  <div className="flex min-w-0 items-start gap-3">
                    <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#edf3ed] text-[#4d745b]"><Building2 className="h-4 w-4" /></div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 data-testid={`text-parking-lot-name-${lot.id}`} className="truncate font-semibold text-[#26382d]">{lot.name}</h3>
                        <span data-testid={`status-parking-lot-${lot.id}`} className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${lot.status === "active" ? "bg-[#e8f2e8] text-[#376044]" : lot.status === "maintenance" ? "bg-[#fff2dd] text-[#8a642c]" : "bg-[#eef0eb] text-[#667168]"}`}>{statusLabel(lot.status)}</span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#78837a]">
                        <span className="inline-flex items-center gap-1"><MapPin className="h-3 w-3" />{lot.address}, {lot.city}</span>
                        <span className="hidden text-[#c0c7bf] sm:inline">·</span>
                        <span>{lot.partnerName}</span>
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        <span className="rounded-md bg-[#f0f3ee] px-1.5 py-0.5 text-[10px] font-medium text-[#52675a]">{siteLabel(lot.siteType)}</span>
                        <span className="rounded-md bg-[#f0f3ee] px-1.5 py-0.5 text-[10px] font-medium text-[#52675a]">{modeLabel(parkingModels, lot.parkingMode)}</span>
                        <span className="rounded-md bg-[#f0f3ee] px-1.5 py-0.5 text-[10px] font-medium text-[#52675a]">{lot.entryLaneCount} làn vào · {lot.exitLaneCount} làn ra</span>
                      </div>
                      <div data-testid={`organization-links-parking-lot-${lot.id}`} className="mt-2 flex flex-wrap gap-1.5 text-[10px]">
                        {relationships.isLoading ? <span className="text-muted-foreground">Đang tải tổ chức liên kết…</span>
                          : relationships.isError ? <span className="text-rose-700">Không tải được tổ chức liên kết. <button type="button" onClick={()=>void relationships.refetch()} className="underline">Thử lại</button></span>
                          : (() => {
                            const links = (relationships.data ?? []).filter((link: any) => link.parkingLotId === lot.id);
                            return links.length === 0
                              ? <span className="text-muted-foreground">Chưa gán tổ chức sở hữu, đầu tư hoặc vận hành.</span>
                              : links.map((link: any) => <span key={link.id} className={`rounded-md px-1.5 py-0.5 ${link.status === "active" ? "bg-[#e8f2e8] text-[#376044]" : "bg-[#eef0eb] text-[#667168]"}`}>
                                {link.organizationName ?? "Tổ chức"} · {relationshipLabel(link.relationshipRole)}{link.isPrimaryManager ? " · Quản lý chính" : ""} · {relationshipStatusLabel(link)}
                              </span>);
                          })()}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-4 pl-[52px] sm:justify-end sm:pl-0">
                    <div className="text-left sm:text-right">
                      <div className="text-sm font-bold text-[#34483a]">{lot.capacity.toLocaleString("vi-VN")} chỗ</div>
                      <div className="mt-0.5 text-[11px] text-[#849087]">Ô tô {lot.carCapacity} · Xe máy {lot.motorbikeCapacity}</div>
                    </div>
                    <button type="button" data-testid={`button-details-parking-lot-${lot.id}`} aria-expanded={expandedLotId === lot.id} onClick={() => setExpandedLotId((current) => current === lot.id ? null : lot.id)} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#d8ddd5] px-3 text-xs font-bold text-[#42624d] transition hover:border-[#9bb3a1] hover:bg-[#eff3ed]">
                      {expandedLotId === lot.id ? "Thu gọn" : "Chi tiết"} <ChevronDown className={`h-3.5 w-3.5 transition-transform ${expandedLotId === lot.id ? "rotate-180" : ""}`} />
                    </button>
                    <button type="button" data-testid={`button-edit-parking-lot-${lot.id}`} onClick={() => openEdit(lot)} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#d8ddd5] px-3 text-xs font-bold text-[#42624d] transition hover:border-[#9bb3a1] hover:bg-[#eff3ed]">
                      Chỉnh sửa <ChevronDown className="h-3.5 w-3.5 -rotate-90" />
                    </button>
                    <CleanupPreviewDialog resource="parking-lots" id={lot.id} name={lot.name} onComplete={(result) => {
                      setSuccessMessage(`Đã hoàn tất ${result.actionLabel.toLocaleLowerCase("vi")}. Hồ sơ: ${result.beforeCounts.record ?? 0} trước → ${result.afterCounts.record ?? 0} sau.`);
                      void queryClient.invalidateQueries({ queryKey: getListParkingLotsQueryKey() });
                      if (result.action === "delete") setExpandedLotId(null);
                    }} />
                  </div>
                </article>
                {expandedLotId === lot.id && (
                  <section data-testid={`detail-parking-lot-${lot.id}`} aria-label={`Chi tiết ${lot.name}`} className="border-t border-border bg-secondary/10 p-4 sm:p-5">
                    <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="text-[10px] font-black uppercase tracking-[0.15em] text-muted-foreground">Hồ sơ bãi xe</p>
                        <h3 className="mt-1 font-display text-lg font-black text-foreground">{lot.name}</h3>
                        <p className="mt-1 text-sm text-muted-foreground">{lot.address}, {lot.city}</p>
                      </div>
                      <a href={`${import.meta.env.BASE_URL}super-admin/site-configuration?lotId=${lot.id}`} data-testid={`link-site-configuration-${lot.id}`} className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-border px-3.5 py-2 text-xs font-bold text-foreground transition hover:bg-muted/50">
                        Cấu hình nhanh (chọn danh mục)
                      </a>
                      <a href={`${import.meta.env.BASE_URL}super-admin/site-deployment?lotId=${lot.id}`} data-testid={`link-site-deployment-${lot.id}`} className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-border px-3.5 py-2 text-xs font-bold text-foreground transition hover:bg-muted/50">
                        Triển khai 7 bước (thiết bị, nghiệm thu)
                      </a>
                      <button type="button" onClick={() => openEdit(lot)} className="inline-flex min-h-9 items-center gap-2 rounded-lg bg-primary px-3.5 py-2 text-xs font-bold text-primary-foreground transition hover:bg-primary/90">
                        Chỉnh sửa cấu hình <ChevronDown className="h-3.5 w-3.5 -rotate-90" />
                      </button>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                      {[
                        { label: "Đối tác quản lý", value: lot.partnerName || partners.find((partner) => partner.id === lot.partnerId)?.companyName || `Đối tác #${lot.partnerId}` },
                        { label: "Mã bãi", value: (lot as ParkingLot & { siteCode?: string | null }).siteCode ?? "Chưa cấp · chờ duyệt" },
                        { label: "Trạng thái", value: statusLabel(lot.status) },
                        { label: "Loại hình bãi", value: siteLabel(lot.siteType) },
                        { label: "Parking Mode", value: modeLabel(parkingModels, lot.parkingMode) },
                        { label: "Thanh toán", value: lot.paymentMode === "cash" ? "Tiền mặt" : lot.paymentMode === "qr" ? "QR code" : "Tiền mặt & QR code" },
                        { label: "Làn xe", value: `${lot.entryLaneCount} làn vào · ${lot.exitLaneCount} làn ra` },
                        { label: "Giờ hoạt động", value: `${lot.openingHour} – ${lot.closingHour}` },
                        { label: "Sức chứa ô tô", value: `${lot.carCapacity.toLocaleString("vi-VN")} chỗ` },
                        { label: "Sức chứa xe máy", value: `${lot.motorbikeCapacity.toLocaleString("vi-VN")} chỗ` },
                        { label: "Tổng sức chứa", value: `${lot.capacity.toLocaleString("vi-VN")} chỗ` },
                        { label: "Bản đồ", value: lot.googleMapsUrl || (lot.latitude != null && lot.longitude != null ? `https://www.google.com/maps?q=${lot.latitude},${lot.longitude}` : "Chưa khai báo") },
                      ].map((item) => (
                        <div key={item.label} className="rounded-xl border border-border bg-card p-3.5">
                          <p className="text-[11px] font-semibold text-muted-foreground">{item.label}</p>
                          <p className="mt-1.5 text-sm font-semibold text-foreground">{item.label === "Bản đồ" && item.value.startsWith("https://") ? <a href={item.value} target="_blank" rel="noreferrer" className="text-primary underline underline-offset-2">Mở vị trí trên Google Maps</a> : item.value}</p>
                        </div>
                      ))}
                    </div>
                    <div className="mt-3 max-w-xl"><LotReadiness lotId={lot.id} /></div>
                    {(lot as ParkingLot & { notes?: string | null }).notes?.includes("giao dịch tổng hợp/tháng") && (
                      <div data-testid={`simulation-monthly-volume-${lot.id}`} className="mt-3 rounded-xl border border-amber-300/60 bg-amber-50/70 p-4 dark:border-amber-700/50 dark:bg-amber-950/20">
                        <p className="text-xs font-black text-amber-900 dark:text-amber-200">Lượt xe mô phỏng theo tháng</p>
                        <p className="mt-1 text-[11px] font-medium text-amber-800/80 dark:text-amber-300/80">Số liệu tổng hợp kiểm thử — không phải giao dịch thật.</p>
                        <p className="mt-3 break-words text-xs leading-6 text-foreground">{(lot as ParkingLot & { notes?: string | null }).notes?.split(": ").slice(1).join(": ")}</p>
                      </div>
                    )}
                  </section>
                )}
                </div>
              ))}
            </div>
            <footer className="flex flex-col gap-3 border-t border-[#e5e8e1] px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
              <p data-testid="text-pagination-summary" className="text-xs text-[#78837a]">Hiển thị {filteredLots.length ? (page - 1) * PAGE_SIZE + 1 : 0}–{Math.min(page * PAGE_SIZE, filteredLots.length)} trong {filteredLots.length} bãi xe</p>
              <div className="flex items-center gap-2">
                <button type="button" data-testid="button-previous-page" aria-label="Trang trước" disabled={page <= 1} onClick={() => setPage((current) => Math.max(1, current - 1))} className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#d8ddd5] text-[#52675a] disabled:cursor-not-allowed disabled:opacity-40"><ArrowLeft className="h-4 w-4" /></button>
                <span data-testid="text-current-page" className="min-w-[90px] text-center text-xs font-semibold text-[#56645a]">Trang {page} / {pageCount}</span>
                <button type="button" data-testid="button-next-page" aria-label="Trang sau" disabled={page >= pageCount} onClick={() => setPage((current) => Math.min(pageCount, current + 1))} className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#d8ddd5] text-[#52675a] disabled:cursor-not-allowed disabled:opacity-40"><ArrowRight className="h-4 w-4" /></button>
              </div>
            </footer>
          </>
        )}
      </section>

      {editorOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-[#17241c]/45 p-0 backdrop-blur-[2px] sm:items-center sm:p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) closeEditor(); }}>
          <section role="dialog" aria-modal="true" aria-labelledby="parking-lot-editor-title" data-testid="dialog-parking-lot-editor" className="flex max-h-[96dvh] w-full max-w-5xl flex-col overflow-hidden rounded-t-2xl border border-[#d8ddd5] bg-[#f9faf5] shadow-2xl sm:max-h-[92dvh] sm:rounded-2xl">
            <header className="flex items-center justify-between border-b border-[#e0e5dc] bg-[#fffefa] px-4 py-4 sm:px-6">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#eaf1e9] text-[#467052]"><Building2 className="h-5 w-5" /></div>
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#718378]">Cấu hình địa điểm</p>
                  <h2 id="parking-lot-editor-title" className="font-display text-lg font-bold text-[#26382d]">{editingLot ? "Chỉnh sửa bãi xe" : "Tạo bãi xe mới"}</h2>
                </div>
              </div>
              <button type="button" data-testid="button-close-parking-lot-editor" aria-label="Đóng biểu mẫu" onClick={closeEditor} className="flex h-9 w-9 items-center justify-center rounded-lg text-[#6e7b71] hover:bg-[#eff2eb]"><X className="h-4 w-4" /></button>
            </header>

            <Form {...form}>
              <form onSubmit={submit} noValidate className="min-h-0 overflow-y-auto">
                <div className="grid gap-6 p-4 sm:p-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(330px,0.9fr)]">
                  <div className="space-y-6">
                    <section>
                      <div className="mb-3 flex items-center gap-2 border-b border-[#e4e8e0] pb-2">
                        <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-[#eaf1e9] text-[#4f755b]"><MapPin className="h-3.5 w-3.5" /></span>
                        <h3 className="text-sm font-bold text-[#334439]">Thông tin cơ bản</h3>
                      </div>
                       <div className="grid gap-3 sm:grid-cols-2">
                        <div className="sm:col-span-2">
                          <label className={labelClass} htmlFor="lot-name">Tên bãi xe <span className="text-[#a74e3e]">*</span></label>
                          <input id="lot-name" data-testid="input-lot-name" placeholder="Ví dụ: Bãi xe Riverside" {...register("name")} className={inputClass} />
                          <FieldError message={errors.name?.message} />
                        </div>
                        <div>
                          <label className={labelClass} htmlFor="lot-partner">Đối tác <span className="text-[#a74e3e]">*</span></label>
                          <select id="lot-partner" data-testid="select-lot-partner" {...register("partnerId")} disabled={partnersLoading || partners.length === 0} className={inputClass}>
                            <option value="">{partnersLoading ? "Đang tải đối tác…" : "Chọn đối tác"}</option>
                            {partners.map((partner) => <option key={partner.id} value={String(partner.id)}>{partner.companyName}{partner.status !== "active" ? " (chưa kích hoạt)" : ""}</option>)}
                          </select>
                          <FieldError message={errors.partnerId?.message} />
                          <p className="mt-1 text-xs text-muted-foreground">Bãi mới ở trạng thái chờ duyệt; hệ thống tự tạo cổng cho từng làn vào/ra. Bãi chỉ được duyệt khi đối tác đã kích hoạt.</p>
                          {partnersError && <p data-testid="status-partners-error" className="mt-1 text-xs text-rose-700">Không tải được danh sách đối tác.</p>}
                          {!partnersLoading && partners.length === 0 && !partnersError && <p className="mt-1 text-xs text-[#8a6540]">Cần có đối tác trước khi tạo bãi xe.</p>}
                        </div>
                        <div>
                          <label className={labelClass} htmlFor="lot-city">Tỉnh/thành <span className="text-[#a74e3e]">*</span></label>
                          <select id="lot-city" data-testid="input-lot-city" {...register("city")} className={inputClass}>
                            <option value="">Chọn tỉnh/thành</option>
                            {PROVINCES.map((province) => <option key={province} value={province}>{province}</option>)}
                          </select>
                          <FieldError message={errors.city?.message} />
                        </div>
                        <div className="sm:col-span-2">
                          <label className={labelClass} htmlFor="lot-address">Địa chỉ <span className="text-[#a74e3e]">*</span></label>
                          <input id="lot-address" data-testid="input-lot-address" placeholder="Số nhà, đường, phường, quận" {...register("address")} className={inputClass} />
                          <FieldError message={errors.address?.message} />
                        </div>
                        <div>
                          <label className={labelClass} htmlFor="lot-site-type">Phân loại địa điểm</label>
                          <select id="lot-site-type" data-testid="select-site-type" {...register("siteType")} className={inputClass}>
                            {SITE_TYPES.map((site) => <option key={site.value} value={site.value}>{site.label}</option>)}
                          </select>
                        </div>
                        <div>
                          <label className={labelClass} htmlFor="lot-opening-hour">Giờ mở cửa</label>
                          <div className="relative"><Clock3 className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#839087]" /><input id="lot-opening-hour" data-testid="input-opening-hour" type="time" {...register("openingHour")} className={`${inputClass} pl-9`} /></div>
                          <FieldError message={errors.openingHour?.message} />
                        </div>
                        <div>
                          <label className={labelClass} htmlFor="lot-closing-hour">Giờ đóng cửa</label>
                          <div className="relative"><Clock3 className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#839087]" /><input id="lot-closing-hour" data-testid="input-closing-hour" type="time" {...register("closingHour")} className={`${inputClass} pl-9`} /></div>
                          <FieldError message={errors.closingHour?.message} />
                        </div>
                      </div>
                    </section>

                    <section>
                      <div className="mb-3 flex items-center gap-2 border-b border-[#e4e8e0] pb-2">
                        <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-[#eaf1e9] text-[#4f755b]"><Bike className="h-3.5 w-3.5" /></span>
                        <h3 className="text-sm font-bold text-[#334439]">Sức chứa & vị trí</h3>
                      </div>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div>
                          <label className={labelClass} htmlFor="lot-car-capacity">Sức chứa ô tô</label>
                          <input id="lot-car-capacity" data-testid="input-car-capacity" type="number" min="0" step="1" {...register("carCapacity")} placeholder="0" className={inputClass} />
                          <FieldError message={errors.carCapacity?.message} />
                        </div>
                        <div>
                          <label className={labelClass} htmlFor="lot-motorbike-capacity">Sức chứa xe máy</label>
                          <input id="lot-motorbike-capacity" data-testid="input-motorbike-capacity" type="number" min="0" step="1" {...register("motorbikeCapacity")} placeholder="0" className={inputClass} />
                          <FieldError message={errors.motorbikeCapacity?.message} />
                        </div>
                        <div className="sm:col-span-2">
                          <div className="grid gap-3 sm:grid-cols-2">
                            <div>
                              <label className={labelClass} htmlFor="lot-latitude">Vĩ độ <span className="font-normal text-[#879289]">(không bắt buộc)</span></label>
                              <input id="lot-latitude" data-testid="input-lot-latitude" type="number" min="-90" max="90" step="any" {...register("latitude")} placeholder="10.7769" className={inputClass} />
                              <FieldError message={errors.latitude?.message} />
                            </div>
                            <div>
                              <label className={labelClass} htmlFor="lot-longitude">Kinh độ <span className="font-normal text-[#879289]">(không bắt buộc)</span></label>
                              <input id="lot-longitude" data-testid="input-lot-longitude" type="number" min="-180" max="180" step="any" {...register("longitude")} placeholder="106.7009" className={inputClass} />
                              <FieldError message={errors.longitude?.message} />
                            </div>
                          </div>
                          <p className="mt-1 text-[11px] leading-5 text-[#7c887f]">Nhập tọa độ thập phân để hiển thị ghim chính xác trên Bản đồ portfolio.</p>
                        </div>
                        <div className="sm:col-span-2">
                          <label className={labelClass} htmlFor="lot-google-maps">Vị trí Google Maps <span className="font-normal text-[#879289]">(không bắt buộc)</span></label>
                          <input id="lot-google-maps" data-testid="input-lot-google-maps" type="url" {...register("googleMapsUrl")} placeholder="https://maps.app.goo.gl/..." className={inputClass} />
                          <p className="mt-1 text-[11px] leading-5 text-[#7c887f]">Mở Google Maps tại đúng vị trí, chọn Chia sẻ → Sao chép đường liên kết rồi dán vào đây.</p>
                          <FieldError message={errors.googleMapsUrl?.message} />
                        </div>
                      </div>
                    </section>
                  </div>

                  <div className="space-y-5">
                    <section>
                      <div className="mb-3 flex items-center gap-2 border-b border-[#e4e8e0] pb-2">
                        <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-[#eaf1e9] text-[#4f755b]"><SlidersHorizontal className="h-3.5 w-3.5" /></span>
                        <h3 className="text-sm font-bold text-[#334439]">Mô hình triển khai & phân làn</h3>
                      </div>
                      <label className={labelClass} htmlFor="lot-deployment-mode">Mô hình triển khai</label>
                      <select id="lot-deployment-mode" data-testid="select-deployment-mode" {...register("deploymentMode")} className={inputClass}>
                        {DEPLOYMENT_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                      </select>
                      <p className="mt-1.5 text-[11px] leading-5 text-[#7c887f]">{DEPLOYMENT_OPTIONS.find((option) => option.value === watch("deploymentMode"))?.detail}</p>
                      {watch("deploymentMode") === "HIGH_AVAILABILITY" && <p className="mt-2 rounded-lg bg-[#f8f4e8] px-3 py-2 text-[11px] leading-5 text-[#756b4d]">Đây là mục tiêu triển khai; failover chưa được kích hoạt cho tới khi cấu hình và kiểm thử quyền sở hữu Node.</p>}
                      <label className={`${labelClass} mt-4`} htmlFor="lot-payment-mode">Chế độ thanh toán</label>
                      <select id="lot-payment-mode" data-testid="select-payment-mode" {...register("paymentMode")} className={inputClass}>
                        <option value="cash">Tiền mặt</option>
                        <option value="qr">QR code</option>
                        <option value="cash_qr">Tiền mặt &amp; QR code</option>
                      </select>
                      <p className="mt-1.5 text-[11px] leading-5 text-[#7c887f]">Lựa chọn này giới hạn phương thức thu tiền được phép dùng tại bãi xe.</p>
                      <label className={`${labelClass} mt-4`} htmlFor="lot-parking-mode">Chế độ vận hành làn</label>
                      <select id="lot-parking-mode" data-testid="select-parking-mode" value={mode} onChange={(event) => chooseMode(event.target.value as FormValues["parkingMode"])} className={inputClass}>
                        {parkingModels.map((option) => <option key={option.value} value={option.value}>{parkingModelOptionLabel(option)}</option>)}
                      </select>
                      <div className="mt-3 grid grid-cols-2 gap-3">
                        <div>
                          <label className={labelClass} htmlFor="lot-entry-lanes">Làn vào <span className="text-[#a74e3e]">*</span></label>
                          <input id="lot-entry-lanes" data-testid="input-entry-lanes" type="number" min="1" max="16" step="1" readOnly={mode !== "CUSTOM"} {...register("entryLaneCount")} className={`${inputClass} read-only:bg-[#eff1eb] read-only:text-[#617166]`} />
                          <FieldError message={errors.entryLaneCount?.message} />
                        </div>
                        <div>
                          <label className={labelClass} htmlFor="lot-exit-lanes">Làn ra <span className="text-[#a74e3e]">*</span></label>
                          <input id="lot-exit-lanes" data-testid="input-exit-lanes" type="number" min="1" max="16" step="1" readOnly={mode !== "CUSTOM"} {...register("exitLaneCount")} className={`${inputClass} read-only:bg-[#eff1eb] read-only:text-[#617166]`} />
                          <FieldError message={errors.exitLaneCount?.message} />
                        </div>
                      </div>
                      <p className="mt-2 text-[11px] leading-5 text-[#7c887f]">{mode === "CUSTOM" ? "Chế độ tùy chỉnh cho phép thiết lập số làn vào và ra độc lập." : "Chọn mẫu sẽ đặt số làn vào và ra bằng nhau theo cấu hình."}{" "}
                        {parkingModels.find((option) => option.value === mode)?.summary}</p>
                      {editingLot && isReducingLanes && laneImpact.key === laneImpactKey && (
                        <div
                          role={laneImpact.error ? "alert" : "status"}
                          className={`mt-3 rounded-xl border px-3.5 py-3 text-xs leading-5 ${
                            laneImpact.error || laneImpact.affectedAccounts.length
                              ? "border-amber-300 bg-amber-50 text-amber-950"
                              : "border-[#cfdccf] bg-[#f3f7f1] text-[#405647]"
                          }`}
                        >
                          {laneImpact.loading ? (
                            <p>Đang kiểm tra tài khoản được gán các làn này…</p>
                          ) : laneImpact.error ? (
                            <p>{laneImpact.error} Không thể xác nhận việc giảm làn khi chưa kiểm tra xong.</p>
                          ) : laneImpact.affectedAccounts.length ? (
                            <>
                              <p className="font-bold">Không thể giảm làn khi còn tài khoản được gán làn sắp xóa:</p>
                              <ul className="mt-1.5 list-disc space-y-1 pl-4">
                                {laneImpact.affectedAccounts.map((account) => (
                                  <li key={account.id}>
                                    {account.name} ({account.email}) — {account.lanes.map((lane) => {
                                      const [, direction, number] = lane.split(":");
                                      return `${direction === "entry" ? "làn vào" : "làn ra"} ${number}`;
                                    }).join(", ")}
                                  </li>
                                ))}
                              </ul>
                              <p className="mt-1.5">Mở Quản lý tài khoản, chỉnh lại làn được phép cho các tài khoản trên, rồi quay lại lưu cấu hình.</p>
                            </>
                          ) : (
                            <p>Không có tài khoản nào được gán các làn sẽ bị xóa. Máy chủ vẫn sẽ kiểm tra lại trước khi lưu.</p>
                          )}
                        </div>
                      )}
                    </section>

                    <section data-testid="panel-configuration-preview" className="overflow-hidden rounded-2xl border border-[#cfdccf] bg-[#edf4eb]">
                      <div className="flex items-center justify-between border-b border-[#d8e4d6] px-4 py-3">
                        <div>
                          <p className="text-[10px] font-bold uppercase tracking-[0.15em] text-[#65806c]">Tóm tắt cấu hình</p>
                          <h3 className="mt-0.5 font-display text-base font-bold text-[#2c4b36]">Xem trước khởi tạo</h3>
                        </div>
                        <span className="rounded-lg bg-[#dceadd] px-2.5 py-1 font-mono text-[11px] font-bold text-[#45634d]">{totalLanes} làn</span>
                      </div>
                      <div className="space-y-3 p-4">
                        <div className="flex justify-between gap-3 text-sm"><span className="text-[#728176]">Loại hình</span><span data-testid="preview-site-type" className="text-right font-semibold text-[#344d3a]">{selectedSiteLabel}</span></div>
                        <div className="flex justify-between gap-3 text-sm"><span className="text-[#728176]">Chế độ</span><span data-testid="preview-parking-mode" className="text-right font-semibold text-[#344d3a]">{selectedModeLabel}</span></div>
                        <div className="flex justify-between gap-3 text-sm"><span className="text-[#728176]">Phân làn</span><span data-testid="preview-lane-counts" className="text-right font-semibold text-[#344d3a]">{entryLanes} vào · {exitLanes} ra</span></div>
                        <div className="my-1 border-t border-[#d7e2d5]" />
                        <div className="text-[10px] font-bold uppercase tracking-[0.13em] text-[#718276]">Ước tính thiết bị · {totalLanes} làn</div>
                        <div className="grid grid-cols-3 gap-2">
                          {[{ label: "Camera ANPR", count: totalLanes }, { label: "Barrier", count: totalLanes }, { label: "Cảm biến", count: totalLanes }].map((item) => (
                            <div key={item.label} className="rounded-xl border border-[#d8e4d6] bg-[#f8faf5] px-2 py-2.5 text-center">
                              <div className="font-display text-xl font-bold text-[#385841]">{item.count}</div>
                              <div className="mt-0.5 text-[10px] leading-4 text-[#738078]">{item.label}</div>
                            </div>
                          ))}
                        </div>
                        <p data-testid="text-device-estimate-disclaimer" className="rounded-lg bg-[#e2ecdf] px-3 py-2 text-[11px] leading-[1.55] text-[#536c58]">
                          Đây chỉ là ước tính khởi động (1 thiết bị mỗi loại trên mỗi làn). Phần cứng thực tế có thể khác. Bản xem trước không tạo thiết bị hay làn vật lý.
                        </p>
                      </div>
                    </section>

                    {!editingLot && <section data-testid="panel-initial-devices" className="rounded-2xl border border-[#dce1d8] bg-background p-3">
                      <div className="mb-3 flex items-start justify-between gap-2">
                        <div><h3 className="text-sm font-bold">Thiết bị thật theo làn</h3><p className="mt-1 text-xs text-muted-foreground">Khai báo hãng, model, serial và giao thức theo tài liệu thiết bị.</p></div>
                        <button type="button" onClick={() => setInitialDevices((rows) => [...rows, emptyDevice()])} className="shrink-0 rounded-lg border border-border px-2.5 py-2 text-xs font-semibold"><Plus className="mr-1 inline h-3.5 w-3.5" />Thêm</button>
                      </div>
                      <div className="space-y-3">
                        {initialDevices.map((device, index) => <div key={index} className="grid gap-2 rounded-xl border border-border p-3 sm:grid-cols-2" data-testid={`initial-device-${index}`}>
                          <input aria-label={`Tên thiết bị ${index + 1}`} value={device.name} onChange={(event) => setInitialDevices((rows) => rows.map((row, i) => i === index ? { ...row, name: event.target.value } : row))} placeholder="Tên thiết bị" className={inputClass} />
                          <select aria-label={`Loại thiết bị ${index + 1}`} value={device.type} onChange={(event) => setInitialDevices((rows) => rows.map((row, i) => i === index ? { ...row, type: event.target.value as InitialLotDeviceInput["type"] } : row))} className={inputClass}>
                            <option value="lpr_camera">Camera ANPR/LPR</option><option value="barrier">Barrier</option><option value="sensor">Cảm biến</option><option value="qr_scanner">Đầu đọc QR</option><option value="ticket_machine">Máy phát vé</option>
                          </select>
                          <input aria-label={`Hãng thiết bị ${index + 1}`} value={device.vendor} onChange={(event) => setInitialDevices((rows) => rows.map((row, i) => i === index ? { ...row, vendor: event.target.value } : row))} placeholder="Hãng" className={inputClass} />
                          <input aria-label={`Model thiết bị ${index + 1}`} value={device.model} onChange={(event) => setInitialDevices((rows) => rows.map((row, i) => i === index ? { ...row, model: event.target.value } : row))} placeholder="Model" className={inputClass} />
                          <input aria-label={`Serial thiết bị ${index + 1}`} value={device.serialNumber} onChange={(event) => setInitialDevices((rows) => rows.map((row, i) => i === index ? { ...row, serialNumber: event.target.value } : row))} placeholder="Serial number" className={inputClass} />
                          <select aria-label={`Làn thiết bị ${index + 1}`} value={device.laneCode} onChange={(event) => { const lane = availableLanes.find((item) => item.code === event.target.value); setInitialDevices((rows) => rows.map((row, i) => i === index ? { ...row, laneCode: event.target.value, laneDirection: lane?.direction ?? "entry" } : row)); }} className={inputClass}>
                            {availableLanes.map((lane) => <option key={lane.code} value={lane.code}>{lane.direction === "entry" ? "Làn vào" : "Làn ra"} · {lane.code}</option>)}
                          </select>
                          <select aria-label={`Kiểu kết nối ${index + 1}`} value={device.connectionType} onChange={(event) => setInitialDevices((rows) => rows.map((row, i) => i === index ? { ...row, connectionType: event.target.value as InitialLotDeviceInput["connectionType"] } : row))} className={inputClass}>
                            <option value="LAN">LAN / Ethernet</option><option value="SERIAL">Serial / RS-232 / RS-485</option><option value="USB">USB</option><option value="GPIO">GPIO / I/O</option><option value="VIRTUAL">Virtual</option>
                          </select>
                          <input aria-label={`Giao thức thiết bị ${index + 1}`} value={device.protocol} onChange={(event) => setInitialDevices((rows) => rows.map((row, i) => i === index ? { ...row, protocol: event.target.value } : row))} placeholder="Giao thức: ONVIF, HTTP, Modbus…" className={inputClass} />
                          <input aria-label={`Địa chỉ mạng ${index + 1}`} value={device.ipAddress ?? ""} onChange={(event) => setInitialDevices((rows) => rows.map((row, i) => i === index ? { ...row, ipAddress: event.target.value } : row))} placeholder="IP / host (nếu có)" className={inputClass} />
                          <input aria-label={`Port thiết bị ${index + 1}`} value={device.portText} onChange={(event) => setInitialDevices((rows) => rows.map((row, i) => i === index ? { ...row, portText: event.target.value } : row))} placeholder="Port (nếu có)" inputMode="numeric" className={inputClass} />
                          <input aria-label={`Firmware thiết bị ${index + 1}`} value={device.firmwareVersion ?? ""} onChange={(event) => setInitialDevices((rows) => rows.map((row, i) => i === index ? { ...row, firmwareVersion: event.target.value } : row))} placeholder="Firmware (tùy chọn)" className={inputClass} />
                          {initialDevices.length > 1 && <button type="button" onClick={() => setInitialDevices((rows) => rows.filter((_, i) => i !== index))} className="text-left text-xs font-semibold text-rose-700 sm:col-span-2">Xóa thiết bị</button>}
                        </div>)}
                      </div>
                      <p className="mt-3 rounded-lg bg-[#e2ecdf] px-3 py-2 text-[11px] leading-5 text-[#536c58]">Thiết bị được tạo ở trạng thái chưa xác nhận kết nối. Không nhập mật khẩu hoặc token ở đây; chưa có kiểm tra kết nối thật trong bước tạo bãi.</p>
                      {deviceError && <p role="alert" className="mt-2 text-xs font-semibold text-rose-700">{deviceError}</p>}
                    </section>}

                    {editingLot && (
                      <div data-testid="notice-configuration-safety" className="rounded-xl border border-[#d8d3bd] bg-[#f8f4e8] px-3.5 py-3 text-xs leading-5 text-[#756b4d]">
                        Thay đổi mẫu hoặc số làn chỉ cập nhật cấu hình mặc định. Không xóa làn, thiết bị, phiên đỗ hay lịch sử giao dịch hiện có.
                      </div>
                    )}
                  </div>
                </div>

                {saveError && (
                  <div data-testid="status-parking-lot-save-error" role="alert" className="mx-4 mb-4 flex items-start gap-2 rounded-xl border border-[#e6bdb5] bg-[#fbefeb] px-3.5 py-3 text-sm text-[#913f31] sm:mx-6">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{saveError}
                  </div>
                )}
                <footer className="sticky bottom-0 flex flex-col-reverse gap-2 border-t border-[#e0e5dc] bg-[#fffefa] px-4 py-3 sm:flex-row sm:justify-end sm:px-6">
                  <button type="button" data-testid="button-cancel-parking-lot" onClick={closeEditor} disabled={isSaving} className="min-h-10 rounded-xl border border-[#d8ddd5] px-4 text-sm font-semibold text-[#5c6c60] transition hover:bg-[#f1f3ee] disabled:opacity-50">Hủy</button>
                  <button type="submit" data-testid="button-save-parking-lot" disabled={isSaving || partnersLoading || partners.length === 0} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-[#315e47] px-5 text-sm font-bold text-white transition hover:bg-[#244a37] disabled:cursor-not-allowed disabled:opacity-55">
                    {isSaving ? <><span className="h-4 w-4 animate-pulse rounded-full border-2 border-white/40 border-t-white" />Đang lưu…</> : <><Check className="h-4 w-4" />{editingLot ? "Lưu thay đổi" : "Tạo cấu hình"}</>}
                  </button>
                </footer>
              </form>
            </Form>
          </section>
        </div>
      )}
    </main>
  );
}
