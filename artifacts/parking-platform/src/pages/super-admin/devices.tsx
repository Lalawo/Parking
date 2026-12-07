import { useCallback, useMemo, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Link } from "wouter";
import { useCreateFromUrl } from "./use-create-from-url";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getListDevicesQueryKey,
  useCreateDevice,
  useListDevices,
  useListParkingLots,
  useUpdateDevice,
} from "@workspace/api-client-react";
import type {
  CreateDeviceRequest,
  Device,
  DeviceStatus,
  DeviceType,
} from "@workspace/api-client-react";
import {
  Activity,
  AlertCircle,
  Building2,
  Check,
  ChevronDown,
  CircleDot,
  Cpu,
  LoaderCircle,
  MapPin,
  Pencil,
  Plus,
  Radio,
  RefreshCw,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";

type LocalAdmin = {
  id: number;
  name: string;
  email: string;
  role: string;
  parkingLotId: number | null;
  parkingLotName: string | null;
  status: string;
};

type DeviceFormState = {
  deviceId: string;
  name: string;
  type: DeviceType;
  lotId: string;
  vendor: string;
  model: string;
  serialNumber: string;
  laneCode: string;
  laneDirection: "" | "entry" | "exit";
  connectionType: "" | NonNullable<CreateDeviceRequest["connectionType"]>;
  protocol: string;
  customProtocol: string;
  ipAddress: string;
  port: string;
  firmwareVersion: string;
  status: "" | DeviceStatus;
};

type ConnectionType = NonNullable<CreateDeviceRequest["connectionType"]>;

const CONNECTION_TYPES: Record<DeviceType, { value: ConnectionType; label: string }[]> = {
  lpr_camera: [{ value: "LAN", label: "LAN / Ethernet" }, { value: "SERIAL", label: "Serial / RS-232 / RS-485" }],
  barrier: [{ value: "LAN", label: "LAN / Ethernet" }, { value: "SERIAL", label: "Serial / RS-232 / RS-485" }, { value: "GPIO", label: "GPIO / I-O" }, { value: "VIRTUAL", label: "Virtual / tích hợp phần mềm" }],
  ticket_machine: [{ value: "LAN", label: "LAN / Ethernet" }, { value: "SERIAL", label: "Serial / RS-232 / RS-485" }, { value: "USB", label: "USB" }, { value: "VIRTUAL", label: "Virtual / tích hợp phần mềm" }],
  qr_scanner: [{ value: "USB", label: "USB" }, { value: "SERIAL", label: "Serial / RS-232 / RS-485" }, { value: "LAN", label: "LAN / Ethernet" }],
  sensor: [{ value: "LAN", label: "LAN / Ethernet" }, { value: "SERIAL", label: "Serial / RS-232 / RS-485" }, { value: "GPIO", label: "GPIO / I-O" }, { value: "VIRTUAL", label: "Virtual / tích hợp phần mềm" }],
};

const PROTOCOLS_BY_CONNECTION: Record<DeviceType, Partial<Record<ConnectionType, string[]>>> = {
  lpr_camera: {
    LAN: ["ONVIF", "RTSP", "HTTP/HTTPS API"],
    SERIAL: ["Giao thức Serial theo tài liệu hãng"],
  },
  barrier: {
    LAN: ["HTTP/HTTPS API", "Modbus TCP"],
    SERIAL: ["Modbus RTU", "Giao thức Serial theo tài liệu hãng"],
    GPIO: ["Relay / Digital I-O"],
    VIRTUAL: ["API tích hợp phần mềm"],
  },
  ticket_machine: {
    LAN: ["HTTP/HTTPS API", "TCP/IP socket"],
    SERIAL: ["Giao thức Serial theo tài liệu hãng"],
    USB: ["USB HID", "ESC/POS"],
    VIRTUAL: ["API tích hợp phần mềm"],
  },
  qr_scanner: {
    USB: ["USB HID"],
    SERIAL: ["Giao thức Serial theo tài liệu hãng"],
    LAN: ["TCP/IP socket", "HTTP API"],
  },
  sensor: {
    LAN: ["Modbus TCP", "MQTT", "HTTP API"],
    SERIAL: ["Modbus RTU"],
    GPIO: ["Digital I-O / tiếp điểm khô"],
    VIRTUAL: ["API tích hợp phần mềm"],
  },
};

const CUSTOM_PROTOCOL = "__custom__";

function protocolOptions(type: DeviceType, connectionType: "" | ConnectionType) {
  return connectionType ? PROTOCOLS_BY_CONNECTION[type][connectionType] ?? [] : [];
}

const DEVICE_TYPES: { value: DeviceType; label: string }[] = [
  { value: "lpr_camera", label: "Camera ANPR" },
  { value: "barrier", label: "Barie" },
  { value: "ticket_machine", label: "Máy phát vé" },
  { value: "qr_scanner", label: "Máy quét QR" },
  { value: "sensor", label: "Cảm biến" },
];

const CONNECTION_TYPE_LABELS: Record<ConnectionType, string> = {
  LAN: "LAN / Ethernet",
  SERIAL: "Serial",
  USB: "USB",
  GPIO: "GPIO / I-O",
  VIRTUAL: "Virtual",
};

const DEVICE_STATUSES: { value: DeviceStatus; label: string }[] = [
  { value: "online", label: "Đang hoạt động" },
  { value: "offline", label: "Mất kết nối" },
  { value: "error", label: "Lỗi" },
  { value: "maintenance", label: "Đang bảo trì" },
];

const STATUS_STYLES: Record<DeviceStatus, string> = {
  online: "status-online",
  offline: "status-offline",
  error: "status-error",
  maintenance: "status-maintenance",
};

const STATUS_LABELS: Record<DeviceStatus, string> = {
  online: "Đang hoạt động",
  offline: "Mất kết nối",
  error: "Lỗi",
  maintenance: "Đang bảo trì",
};

const TYPE_LABELS = Object.fromEntries(
  DEVICE_TYPES.map(({ value, label }) => [value, label]),
) as Record<DeviceType, string>;

const EMPTY_FORM: DeviceFormState = {
  deviceId: "",
  name: "",
  type: "lpr_camera",
  lotId: "",
  vendor: "",
  model: "",
  serialNumber: "",
  laneCode: "",
  laneDirection: "",
  connectionType: "",
  protocol: "",
  customProtocol: "",
  ipAddress: "",
  port: "",
  firmwareVersion: "",
  status: "",
};

function formFromDevice(device: Device | null): DeviceFormState {
  if (!device) return EMPTY_FORM;
  const connectionType = device.connectionType ?? "";
  const currentProtocol = device.protocol ?? "";
  const options = protocolOptions(device.type, connectionType);
  const custom = Boolean(currentProtocol && !options.includes(currentProtocol));
  return {
    deviceId: device.deviceId,
    name: device.name,
    type: device.type,
    lotId: String(device.lotId),
    vendor: device.vendor ?? "",
    model: device.model ?? "",
    serialNumber: device.serialNumber ?? "",
    laneCode: device.laneCode ?? "",
    laneDirection: device.laneDirection ?? "",
    connectionType,
    protocol: custom ? CUSTOM_PROTOCOL : currentProtocol || "",
    customProtocol: custom ? currentProtocol : "",
    ipAddress: device.ipAddress ?? "",
    port: device.port == null ? "" : String(device.port),
    firmwareVersion: device.firmwareVersion ?? "",
    status: device.status,
  };
}

function getErrorMessage(error: unknown) {
  if (error instanceof Error) return error.message;
  return "Không thể hoàn tất yêu cầu. Vui lòng thử lại.";
}

function FieldLabel({ htmlFor, children }: { htmlFor: string; children: ReactNode }) {
  return <label className="device-field-label" htmlFor={htmlFor}>{children}</label>;
}

function DeviceDialog({
  device,
  lots,
  onClose,
  onSave,
  saving,
  error,
}: {
  device: Device | null;
  lots: { id: number; name: string; partnerName: string }[];
  onClose: () => void;
  onSave: (data: CreateDeviceRequest) => void;
  saving: boolean;
  error: string | null;
}) {
  const [form, setForm] = useState<DeviceFormState>(() => formFromDevice(device));
  const [validation, setValidation] = useState("");

  const update = <K extends keyof DeviceFormState>(key: K, value: DeviceFormState[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
    setValidation("");
  };

  const changeDeviceType = (type: DeviceType) => {
    setForm((current) => ({
      ...current,
      type,
      connectionType: "",
      protocol: "",
      customProtocol: "",
      ipAddress: "",
      port: "",
    }));
    setValidation("");
  };

  const changeConnectionType = (connectionType: "" | ConnectionType) => {
    setForm((current) => ({
      ...current,
      connectionType,
      protocol: "",
      customProtocol: "",
      ipAddress: connectionType === "LAN" ? current.ipAddress : "",
      port: "",
    }));
    setValidation("");
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!form.deviceId.trim() || !form.name.trim() || !form.lotId) {
      setValidation("Nhập mã thiết bị, tên và chọn bãi xe.");
      return;
    }
    const protocol = form.protocol === CUSTOM_PROTOCOL ? form.customProtocol.trim() : form.protocol;
    if (!form.connectionType || !protocol) {
      setValidation("Chọn phương thức kết nối và khai báo giao thức.");
      return;
    }
    const port = form.port.trim() ? Number(form.port) : undefined;
    if (form.port.trim() && (!Number.isInteger(port) || port! < 1 || port! > 65535)) {
      setValidation("Cổng phải là số nguyên từ 1 đến 65535.");
      return;
    }
    if (!form.status && !device) {
      setValidation("Chọn trạng thái thiết bị trước khi tạo hồ sơ.");
      return;
    }
    onSave({
      deviceId: form.deviceId.trim(),
      name: form.name.trim(),
      type: form.type,
      lotId: Number(form.lotId),
      vendor: form.vendor.trim() || null,
      model: form.model.trim() || null,
      serialNumber: form.serialNumber.trim() || null,
      laneCode: form.laneCode.trim() || null,
      laneDirection: form.laneCode.trim() && form.laneDirection ? form.laneDirection : null,
      connectionType: form.connectionType,
      protocol,
      ipAddress: isNetworkConnection && form.ipAddress.trim() ? form.ipAddress.trim() : null,
      port: port !== undefined && form.connectionType !== "VIRTUAL" ? port : null,
      firmwareVersion: form.firmwareVersion.trim() || null,
      ...(form.status ? { status: form.status } : {}),
    });
  };

  const protocolChoices = protocolOptions(form.type, form.connectionType);
  const isNetworkConnection = form.connectionType === "LAN";
  const portLabel = form.connectionType === "SERIAL"
    ? "Số cổng Serial / COM"
    : form.connectionType === "USB"
      ? "Số cổng USB"
      : form.connectionType === "GPIO"
        ? "Số kênh I/O"
        : "Cổng mạng";

  return (
    <div className="device-dialog-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget && !saving) onClose();
    }}>
      <section className="device-dialog" role="dialog" aria-modal="true" aria-labelledby="device-dialog-title">
        <header className="dialog-header">
          <div className="dialog-mark"><Cpu size={18} /></div>
          <div>
            <p className="eyebrow">Hồ sơ thiết bị</p>
            <h2 id="device-dialog-title">{device ? "Chỉnh sửa thiết bị" : "Thêm thiết bị"}</h2>
          </div>
          <button type="button" className="icon-button dialog-close" onClick={onClose} aria-label="Đóng hộp thoại" data-testid="button-close-device-dialog" disabled={saving}>
            <X size={18} />
          </button>
        </header>
        <form onSubmit={submit} className="device-form">
          <div className="form-intro">
            <span className="form-step">01</span>
            <p>Thông tin và phân công</p>
            <span className="form-rule" />
          </div>
          <div className="form-grid">
            <div className="field-block">
              <FieldLabel htmlFor="device-code">Mã thiết bị <span>Bắt buộc</span></FieldLabel>
              <input id="device-code" data-testid="input-device-id" value={form.deviceId} onChange={(event) => update("deviceId", event.target.value)} placeholder="VD: CAM-VAO-01" required maxLength={120} />
            </div>
            <div className="field-block">
              <FieldLabel htmlFor="device-name">Tên hiển thị <span>Bắt buộc</span></FieldLabel>
              <input id="device-name" data-testid="input-device-name" value={form.name} onChange={(event) => update("name", event.target.value)} placeholder="Camera làn vào" required maxLength={160} />
            </div>
            <div className="field-block">
              <FieldLabel htmlFor="device-type">Loại thiết bị</FieldLabel>
              <div className="select-wrap">
                <select id="device-type" data-testid="select-device-type" value={form.type} onChange={(event) => changeDeviceType(event.target.value as DeviceType)}>
                  {DEVICE_TYPES.map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}
                </select>
                <ChevronDown size={15} />
              </div>
            </div>
            <div className="field-block">
              <FieldLabel htmlFor="device-lot">Bãi xe được phân công <span>Bắt buộc</span></FieldLabel>
              <div className="select-wrap">
                <select id="device-lot" data-testid="select-device-lot" value={form.lotId} onChange={(event) => update("lotId", event.target.value)} required>
                  <option value="">Chọn bãi xe</option>
                  {lots.map((lot) => <option key={lot.id} value={lot.id}>{lot.name} · {lot.partnerName}</option>)}
                </select>
                <ChevronDown size={15} />
              </div>
            </div>
            <div className="field-block">
              <FieldLabel htmlFor="device-vendor">Hãng sản xuất</FieldLabel>
              <input id="device-vendor" data-testid="input-device-vendor" value={form.vendor} onChange={(event) => update("vendor", event.target.value)} placeholder="Theo nhãn thiết bị" maxLength={120} />
            </div>
            <div className="field-block">
              <FieldLabel htmlFor="device-model">Model</FieldLabel>
              <input id="device-model" data-testid="input-device-model" value={form.model} onChange={(event) => update("model", event.target.value)} placeholder="Mã model theo hãng" maxLength={120} />
            </div>
            <div className="field-block">
              <FieldLabel htmlFor="device-serial">Số serial</FieldLabel>
              <input id="device-serial" data-testid="input-device-serial" value={form.serialNumber} onChange={(event) => update("serialNumber", event.target.value)} placeholder="Số serial trên thiết bị" maxLength={120} />
            </div>
            <div className="field-block">
              <FieldLabel htmlFor="device-lane">Mã làn</FieldLabel>
              <input id="device-lane" data-testid="input-device-lane" value={form.laneCode} onChange={(event) => update("laneCode", event.target.value)} placeholder="Ví dụ: IN-01" maxLength={80} />
            </div>
            <div className="field-block">
              <FieldLabel htmlFor="device-direction">Hướng làn</FieldLabel>
              <div className="select-wrap">
                <select id="device-direction" data-testid="select-device-direction" value={form.laneDirection} onChange={(event) => update("laneDirection", event.target.value as DeviceFormState["laneDirection"])}>
                  <option value="">Chưa xác định</option>
                  <option value="entry">Làn vào</option>
                  <option value="exit">Làn ra</option>
                </select>
                <ChevronDown size={15} />
              </div>
            </div>
          </div>

          <div className="form-intro form-intro-later">
            <span className="form-step">02</span>
            <p>Thông tin kết nối</p>
            <span className="form-rule" />
          </div>
          <div className="form-grid">
            <div className="field-block">
              <FieldLabel htmlFor="device-connection-type">Kiểu kết nối</FieldLabel>
              <div className="select-wrap">
                <select id="device-connection-type" data-testid="select-device-connection-type" value={form.connectionType} onChange={(event) => changeConnectionType(event.target.value as DeviceFormState["connectionType"])} required>
                  <option value="">Chọn kiểu kết nối</option>
                  {CONNECTION_TYPES[form.type].map((connection) => <option key={connection.value} value={connection.value}>{connection.label}</option>)}
                </select>
                <ChevronDown size={15} />
              </div>
            </div>
            <div className="field-block">
              <FieldLabel htmlFor="device-protocol">Giao thức</FieldLabel>
              <div className="select-wrap">
                <select id="device-protocol" data-testid="select-device-protocol" value={form.protocol} onChange={(event) => update("protocol", event.target.value)} required disabled={!form.connectionType}>
                  <option value="">Chọn giao thức</option>
                  {protocolChoices.map((protocol) => <option key={protocol} value={protocol}>{protocol}</option>)}
                  <option value={CUSTOM_PROTOCOL}>Khác / theo tài liệu hãng</option>
                </select>
                <ChevronDown size={15} />
              </div>
            </div>
            {form.protocol === CUSTOM_PROTOCOL && <div className="field-block">
              <FieldLabel htmlFor="device-custom-protocol">Tên giao thức</FieldLabel>
              <input id="device-custom-protocol" data-testid="input-device-custom-protocol" value={form.customProtocol} onChange={(event) => update("customProtocol", event.target.value)} placeholder="Nhập theo tài liệu của nhà sản xuất" maxLength={80} required />
            </div>}
            {isNetworkConnection && <div className="field-block">
              <FieldLabel htmlFor="device-ip">IP / Host <span>Không bắt buộc</span></FieldLabel>
              <input id="device-ip" data-testid="input-device-ip" value={form.ipAddress} onChange={(event) => update("ipAddress", event.target.value)} placeholder="IP hoặc hostname thiết bị" maxLength={255} />
            </div>}
            {form.connectionType && form.connectionType !== "VIRTUAL" && <div className="field-block">
              <FieldLabel htmlFor="device-port">{portLabel} <span>Không bắt buộc</span></FieldLabel>
              <input id="device-port" data-testid="input-device-port" type="number" min={1} max={65535} step={1} inputMode="numeric" value={form.port} onChange={(event) => update("port", event.target.value)} placeholder="Nhập cổng theo cấu hình thiết bị" />
            </div>}
            <div className="field-block">
              <FieldLabel htmlFor="device-firmware">Phiên bản firmware <span>Không bắt buộc</span></FieldLabel>
              <input id="device-firmware" data-testid="input-device-firmware" value={form.firmwareVersion} onChange={(event) => update("firmwareVersion", event.target.value)} placeholder="Phiên bản thiết bị báo về" maxLength={80} />
            </div>
            <div className="field-block">
              <FieldLabel htmlFor="device-status">Trạng thái{!device && <span>Bắt buộc</span>}</FieldLabel>
              <div className="select-wrap">
                <select id="device-status" data-testid="select-device-status" value={form.status} onChange={(event) => update("status", event.target.value as DeviceFormState["status"])} required={!device}>
                  {!device && <option value="">Chọn trạng thái</option>}
                  {DEVICE_STATUSES.map((status) => <option key={status.value} value={status.value}>{status.label}</option>)}
                </select>
                <ChevronDown size={15} />
              </div>
            </div>
          </div>
          <p className="connection-guidance" data-testid="note-device-connection-guidance">
            Các giao thức hiển thị là lựa chọn gợi ý theo loại thiết bị. Kỹ thuật viên cần đối chiếu hãng và model với tài liệu nhà sản xuất; nếu khác, chọn “Khác”. Không nhập mật khẩu hoặc token tại đây.
          </p>

          {(validation || error) && <div className="form-error" role="alert" data-testid="status-device-form-error"><AlertCircle size={16} />{validation || error}</div>}
          <footer className="dialog-actions">
            <button type="button" className="button-secondary" onClick={onClose} disabled={saving} data-testid="button-cancel-device">Hủy</button>
            <button type="submit" className="button-primary" disabled={saving || lots.length === 0} data-testid="button-save-device">
              {saving ? <LoaderCircle size={16} className="spin" /> : <Check size={16} />}
              {saving ? "Đang lưu…" : device ? "Lưu thay đổi" : "Tạo thiết bị"}
            </button>
          </footer>
        </form>
      </section>
    </div>
  );
}

export default function SuperAdminDevices() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [lotFilter, setLotFilter] = useState("");
  const [adminFilter, setAdminFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingDevice, setEditingDevice] = useState<Device | null>(null);
  const [mutationError, setMutationError] = useState<string | null>(null);

  const lotsQuery = useListParkingLots();
  const adminsQuery = useQuery<LocalAdmin[], Error>({
    queryKey: ["/api/users", "device-local-admins"],
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/users", { method: "GET", credentials: "include", signal });
      if (!response.ok) {
        let message = "Không tải được thông tin phân công Local Admin.";
        try {
          const body = await response.json() as { error?: string };
          if (body.error) message = body.error;
        } catch {
          // Keep the useful request error if the response is not JSON.
        }
        throw new Error(message);
      }
      const users: LocalAdmin[] = await response.json();
      return users.filter((user) => user.role === "lot_admin" && user.status === "active");
    },
  });

  const activeAdmins = (adminsQuery.data ?? []).filter((admin) => admin.parkingLotId !== null);
  const selectedAdmin = activeAdmins.find((admin) => String(admin.id) === adminFilter);
  const effectiveLotId = useMemo(() => {
    if (adminFilter) return selectedAdmin?.parkingLotId;
    if (lotFilter) {
      const parsed = Number(lotFilter);
      return Number.isSafeInteger(parsed) ? parsed : undefined;
    }
    return undefined;
  }, [adminFilter, lotFilter, selectedAdmin]);
  const deviceParams = useMemo(() => effectiveLotId ? { lotId: effectiveLotId } : undefined, [effectiveLotId]);
  const devicesQuery = useListDevices(deviceParams);

  const createDevice = useCreateDevice();
  const updateDevice = useUpdateDevice();
  const busy = createDevice.isPending || updateDevice.isPending;

  const lots = useMemo(() => (lotsQuery.data ?? []).map((lot) => ({
    id: lot.id,
    name: lot.name,
    partnerName: lot.partnerName,
  })), [lotsQuery.data]);
  const selectedLot = lots.find((lot) => lot.id === effectiveLotId);
  const adminsForFilter = lotFilter
    ? activeAdmins.filter((admin) => admin.parkingLotId === Number(lotFilter))
    : activeAdmins;
  const selectedLotHasAdmin = !effectiveLotId || activeAdmins.some((admin) => admin.parkingLotId === effectiveLotId);

  const devices = useMemo(() => devicesQuery.data ?? [], [devicesQuery.data]);
  const filteredDevices = useMemo(() => {
    const term = search.trim().toLocaleLowerCase();
    return devices.filter((device) => {
      const matchesTerm = !term || [
        device.deviceId,
        device.name,
        device.lotName,
        device.ipAddress ?? "",
        device.firmwareVersion ?? "",
      ].some((value) => value.toLocaleLowerCase().includes(term));
      return matchesTerm
        && (!statusFilter || device.status === statusFilter)
        && (!typeFilter || device.type === typeFilter);
    });
  }, [devices, search, statusFilter, typeFilter]);

  const openCreate = useCallback(() => {
    setMutationError(null);
    setEditingDevice(null);
    setDialogOpen(true);
  }, []);
  useCreateFromUrl(openCreate);

  const openEdit = (device: Device) => {
    setMutationError(null);
    setEditingDevice(device);
    setDialogOpen(true);
  };

  const closeDialog = () => {
    if (busy) return;
    setDialogOpen(false);
    setEditingDevice(null);
    setMutationError(null);
  };

  const saveDevice = (data: CreateDeviceRequest) => {
    setMutationError(null);
    const onSuccess = async () => {
      await queryClient.invalidateQueries({ queryKey: getListDevicesQueryKey() });
      setDialogOpen(false);
      setEditingDevice(null);
    };
    const onError = (error: unknown) => setMutationError(getErrorMessage(error));
    if (editingDevice) {
      updateDevice.mutate({ id: editingDevice.id, data }, { onSuccess, onError });
    } else {
      createDevice.mutate({ data }, { onSuccess, onError });
    }
  };

  const clearFilters = () => {
    setSearch("");
    setLotFilter("");
    setAdminFilter("");
    setStatusFilter("");
    setTypeFilter("");
  };

  const hasFilters = Boolean(search || lotFilter || adminFilter || statusFilter || typeFilter);
  const deviceRows = devicesQuery.isLoading
    ? <DeviceSkeletonRows />
    : devicesQuery.isError
      ? <tr><td colSpan={6}><div className="table-state table-error" role="alert">
        <span className="state-symbol"><AlertCircle size={19} /></span>
        <div><strong>Không tải được danh sách thiết bị</strong><p>{getErrorMessage(devicesQuery.error)}</p></div>
        <button className="button-secondary compact-button" onClick={() => void devicesQuery.refetch()} data-testid="button-retry-devices"><RefreshCw size={14} /> Thử lại</button>
      </div></td></tr>
      : filteredDevices.length === 0
        ? <tr><td colSpan={6}><div className="table-state empty-state" data-testid="status-devices-empty">
          <span className="state-symbol"><Radio size={20} /></span>
          <strong>{hasFilters ? "Không có thiết bị phù hợp với bộ lọc" : "Chưa có thiết bị trong danh sách"}</strong>
          <p>{hasFilters ? "Thử tìm kiếm rộng hơn hoặc bỏ bớt bộ lọc." : "Thiết bị được đăng ký sẽ xuất hiện cùng thông tin bãi xe được phân công."}</p>
          {hasFilters && <button className="text-button" onClick={clearFilters} data-testid="button-clear-filters-empty">Xóa bộ lọc</button>}
        </div></td></tr>
        : filteredDevices.map((device) => <DeviceRow
          key={device.id}
          device={device}
          lot={lots.find((lot) => lot.id === device.lotId)}
          localAdmins={adminsQuery.isLoading || adminsQuery.isError
            ? undefined
            : activeAdmins.filter((admin) => admin.parkingLotId === device.lotId)}
          onEdit={openEdit}
        />);

  return (
    <main className="device-admin-page">
      <style>{`
        .device-admin-page {
          --device-ink: #182923;
          --device-muted: #78847e;
          --device-paper: #f3f5ef;
          --device-panel: #fbfcf8;
          --device-line: #dfe5dc;
          --device-accent: #b8dc68;
          --device-deep: #2a493a;
          color: var(--device-ink);
          font-family: "DM Sans", "Avenir Next", sans-serif;
          min-height: 100%;
          padding: clamp(20px, 3vw, 38px);
          background:
            radial-gradient(ellipse at 90% -5%, rgba(190, 217, 147, .22), transparent 37%),
            var(--device-paper);
        }
        .device-admin-page * { box-sizing: border-box; }
        .device-admin-page button, .device-admin-page input, .device-admin-page select { font: inherit; }
        .device-page-shell { max-width: 1480px; margin: 0 auto; }
        .device-masthead { display:flex; justify-content:space-between; align-items:flex-start; gap:24px; margin-bottom:28px; }
        .device-title-block { display:flex; align-items:flex-start; gap:17px; }
        .device-title-mark { width:48px; height:48px; flex:none; display:grid; place-items:center; color:#294837; background:#dce9c9; border:1px solid #cbdcb5; border-radius:14px; }
        .eyebrow { margin:0 0 7px; font:700 10px/1.2 "Space Mono", monospace; letter-spacing:.17em; text-transform:uppercase; color:#748176; }
        .device-masthead h1 { margin:0; color:var(--device-ink); font:600 clamp(27px, 3vw, 36px)/1.08 "Manrope", sans-serif; letter-spacing:-.045em; }
        .device-description { margin:9px 0 0; color:#748078; font-size:14px; line-height:1.5; }
        .button-primary,.button-secondary { display:inline-flex; align-items:center; justify-content:center; gap:9px; border:0; border-radius:9px; padding:11px 15px; font-weight:700; font-size:13px; cursor:pointer; transition:transform .16s ease,background .16s ease,opacity .16s ease; }
        .button-primary { background:#2c4c3b; color:#f8fbf3; box-shadow:0 4px 12px rgba(36,68,48,.12); }
        .button-primary:hover:not(:disabled) { background:#203b2d; transform:translateY(-1px); }
        .button-secondary { background:#edf1e9; color:#3f5145; border:1px solid #dbe2d7; }
        .button-secondary:hover:not(:disabled) { background:#e4eadf; }
        .button-primary:disabled,.button-secondary:disabled { cursor:not-allowed; opacity:.55; }
        .device-summary { background:var(--device-panel); border:1px solid var(--device-line); border-radius:13px; display:flex; align-items:center; min-height:73px; padding:13px 20px; gap:14px; margin-bottom:22px; box-shadow:0 5px 18px rgba(34,55,40,.025); }
        .summary-icon { width:37px;height:37px;border-radius:10px;display:grid;place-items:center;background:#edf3e5;color:#42644a; }
        .summary-value { font:600 22px/1 "Space Mono",monospace; letter-spacing:-.06em; }
        .summary-label { color:var(--device-muted); font-size:12px; margin-top:5px; }
        .summary-divider { width:1px;height:34px;background:var(--device-line);margin:0 4px; }
        .summary-scope { color:#657269;font-size:12px; }
        .summary-scope strong { color:#394a3e;font-weight:700; }
        .filter-panel { padding:15px; border:1px solid var(--device-line); border-radius:13px; background:#f8faf5; margin-bottom:14px; }
        .filter-heading { display:flex; align-items:center; gap:8px; color:#526258; font:700 10px/1.2 "Space Mono",monospace; letter-spacing:.12em; text-transform:uppercase; margin:0 0 12px 2px; }
        .filter-grid { display:grid; grid-template-columns:minmax(210px,1.55fr) repeat(4,minmax(145px,1fr)) auto; gap:9px; }
        .search-control,.filter-control { position:relative; }
        .search-control > svg { position:absolute; left:12px;top:50%;transform:translateY(-50%);color:#87948a;pointer-events:none; }
        .search-control input,.filter-control select { height:42px;width:100%;border:1px solid #dfe5dc;border-radius:8px;background:#fff;color:#35453b;outline:none;font-size:12px; }
        .search-control input { padding:0 12px 0 37px; }
        .filter-control select { padding:0 31px 0 12px;appearance:none; }
        .filter-control > svg { pointer-events:none;position:absolute;right:10px;top:50%;transform:translateY(-50%);color:#87948a; }
        .search-control input:focus,.filter-control select:focus,.device-form input:focus,.device-form select:focus { border-color:#8cae6f;box-shadow:0 0 0 3px rgba(163,193,126,.16); }
        .filter-control select:disabled { color:#919a92;background:#f3f5f1; }
        .filter-reset { border:0;background:transparent;color:#728077;display:flex;align-items:center;gap:6px;padding:0 8px;font-size:11px;font-weight:700;cursor:pointer;white-space:nowrap; }
        .filter-reset:hover { color:#294837; }
        .assignment-note { display:flex;align-items:flex-start;gap:10px;margin:0 0 14px;padding:12px 14px;border:1px solid #e4dfc9;border-radius:9px;background:#faf8ef;color:#766d4d;font-size:12px;line-height:1.45; }
        .assignment-note strong { color:#5e573e; }
        .inventory-frame { border:1px solid var(--device-line); border-radius:13px; overflow:hidden; background:var(--device-panel); box-shadow:0 8px 26px rgba(36,56,41,.035); }
        .inventory-topline { display:flex;align-items:center;justify-content:space-between;padding:14px 18px;border-bottom:1px solid var(--device-line); }
        .inventory-caption { display:flex;align-items:center;gap:9px;font-weight:700;font-size:12px;color:#425349; }
        .inventory-caption svg { color:#788c73; }
        .inventory-result { color:#8a958d;font:11px "Space Mono",monospace; }
        .table-scroll { overflow-x:auto; }
        .device-table { width:100%;border-collapse:collapse;min-width:800px; }
        .device-table th { height:39px;padding:0 17px;text-align:left;color:#89948b;background:#f7f9f4;border-bottom:1px solid #e7ebe4;font:700 9px/1 "Space Mono",monospace;letter-spacing:.12em;text-transform:uppercase; }
        .device-table td { padding:14px 17px;border-bottom:1px solid #edf0ea;vertical-align:middle; }
        .device-table tbody tr:last-child td { border-bottom:0; }
        .device-row:hover { background:#f8faf5; }
        .device-identity { display:flex;align-items:center;gap:11px;min-width:220px; }
        .device-type-icon { width:35px;height:35px;display:grid;place-items:center;flex:none;border-radius:9px;background:#edf2e8;color:#49664c; }
        .device-name { color:#293a30;font-weight:700;font-size:12px;line-height:1.35; }
        .device-code { margin-top:4px;color:#8a958d;font:10px "Space Mono",monospace; }
        .device-type-label { font-size:11px;color:#57665c; }
        .lot-cell { display:flex;align-items:flex-start;gap:8px;min-width:150px; }
        .lot-cell > svg { color:#8c9a8d;flex:none;margin-top:1px; }
        .lot-name { color:#405145;font-weight:600;font-size:11px;line-height:1.4; }
        .lot-partner { color:#929b93;font-size:10px;margin-top:3px; }
        .device-network { color:#536359;font:10px "Space Mono",monospace;white-space:normal;overflow-wrap:anywhere; }
        .device-network .firmware { color:#939c94;font:10px "DM Sans",sans-serif;margin-top:4px; }
        .status-pill { display:inline-flex;align-items:center;gap:7px;padding:5px 8px;border:1px solid transparent;border-radius:999px;font-size:10px;font-weight:700;white-space:nowrap; }
        .status-pill:before { content:"";width:6px;height:6px;border-radius:50%;background:currentColor; }
        .status-online { color:#3d7652;background:#edf6ec;border-color:#dcebd9; }
        .status-offline { color:#717c77;background:#f0f2ef;border-color:#e3e7e2; }
        .status-error { color:#a15448;background:#fbefec;border-color:#f2deda; }
        .status-maintenance { color:#8a7042;background:#f8f3e6;border-color:#eee5cb; }
        .last-online { color:#768178;font-size:10px;white-space:nowrap; }
        .row-action { width:31px;height:31px;display:grid;place-items:center;border:1px solid transparent;border-radius:7px;background:transparent;color:#7e8b80;cursor:pointer; }
        .row-action:hover { border-color:#dce5d8;background:#eef3e9;color:#35553d; }
        .table-state { min-height:225px;display:flex;align-items:center;justify-content:center;flex-direction:column;text-align:center;padding:34px 18px; }
        .table-error { min-height:170px;flex-direction:row;gap:14px;text-align:left; }
        .state-symbol { width:42px;height:42px;border-radius:12px;display:grid;place-items:center;margin-bottom:12px;background:#edf3e9;color:#667c5e; }
        .table-error .state-symbol { margin:0;background:#faeeea;color:#a45a4e; }
        .table-state strong { color:#37483c;font-size:13px; }
        .table-state p { color:#839087;font-size:11px;margin:6px 0 0;max-width:380px;line-height:1.5; }
        .table-error .button-secondary { margin-left:auto; }
        .compact-button { padding:8px 10px;font-size:11px; }
        .text-button { margin-top:12px;border:0;background:none;color:#49664c;font-size:11px;font-weight:700;cursor:pointer; }
        .device-skeleton { display:grid;grid-template-columns:2fr 1fr 1.15fr 1.1fr .8fr 1fr;gap:18px;align-items:center;padding:16px 17px;border-bottom:1px solid #edf0ea; }
        .skeleton-line { height:10px;border-radius:6px;background:linear-gradient(90deg,#e9ede6 25%,#f2f4ef 45%,#e9ede6 65%);background-size:220% 100%;animation:skeleton-shift 1.4s ease-in-out infinite; }
        @keyframes skeleton-shift { to { background-position:-220% 0; } }
        .device-dialog-backdrop { position:fixed;inset:0;z-index:1000;display:grid;place-items:center;padding:18px;background:rgba(23,37,29,.46);backdrop-filter:blur(4px);animation:veil-in .18s ease-out; }
        @keyframes veil-in { from { opacity:0; } to { opacity:1; } }
        .device-dialog { width:min(660px,100%);max-height:min(92dvh,820px);overflow-y:auto;background:#fbfcf8;border:1px solid rgba(255,255,255,.65);border-radius:15px;box-shadow:0 25px 90px rgba(20,34,25,.25);animation:dialog-in .2s ease-out; }
        @keyframes dialog-in { from { opacity:0;transform:translateY(8px) scale(.99); } to { opacity:1;transform:translateY(0) scale(1); } }
        .dialog-header { display:flex;align-items:center;gap:12px;padding:20px 23px;border-bottom:1px solid #e7ebe3; }
        .dialog-mark { width:39px;height:39px;display:grid;place-items:center;border-radius:10px;background:#eaf1e3;color:#3e6045; }
        .dialog-header h2 { margin:0;color:#27382e;font:600 20px "Manrope",sans-serif;letter-spacing:-.03em; }
        .dialog-header .eyebrow { margin-bottom:4px;font-size:9px; }
        .icon-button { display:grid;place-items:center;border:0;background:transparent;color:#7b887d;cursor:pointer; }
        .dialog-close { width:34px;height:34px;margin-left:auto;border-radius:7px; }
        .dialog-close:hover { background:#eef2ea;color:#344d39; }
        .device-form { padding:21px 23px 20px; }
        .form-intro { display:flex;align-items:center;gap:9px;margin-bottom:13px; }
        .form-intro-later { margin-top:23px; }
        .form-step { color:#8b9a83;font:10px "Space Mono",monospace; }
        .form-intro p { margin:0;color:#506055;font-size:11px;font-weight:700; }
        .form-rule { height:1px;flex:1;background:#e7ebe4; }
        .form-grid { display:grid;grid-template-columns:1fr 1fr;gap:14px 13px; }
        .field-block { min-width:0; }
        .device-field-label { display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:6px;color:#48594d;font-size:10px;font-weight:700; }
        .device-field-label span { color:#96a096;font-size:9px;font-weight:500; }
        .device-form input,.device-form select { width:100%;height:39px;border:1px solid #dfe5dc;border-radius:7px;background:#fff;padding:0 11px;color:#38493e;font-size:11px;outline:none; }
        .device-form input::placeholder { color:#a1aaa2; }
        .select-wrap { position:relative; }
        .select-wrap select { appearance:none;padding-right:31px; }
        .select-wrap > svg { position:absolute;right:10px;top:50%;transform:translateY(-50%);color:#89968b;pointer-events:none; }
        .form-error { display:flex;align-items:flex-start;gap:8px;margin-top:15px;padding:10px 11px;border:1px solid #efdbd5;border-radius:7px;background:#fbefec;color:#9d5248;font-size:11px;line-height:1.4; }
        .connection-guidance { margin:14px 0 0;padding:10px 12px;border-radius:8px;background:#f0f4eb;color:#647363;font-size:10px;line-height:1.55; }
        .form-error svg { flex:none; }
        .dialog-actions { display:flex;justify-content:flex-end;gap:9px;margin-top:22px;padding-top:16px;border-top:1px solid #e7ebe4; }
        .spin { animation:spin .8s linear infinite; }
        @keyframes spin { to { transform:rotate(360deg); } }
        @media (max-width:1100px) {
          .filter-grid { grid-template-columns:repeat(3,minmax(145px,1fr)); }
          .search-control { grid-column:span 2; }
          .filter-reset { justify-content:flex-start; }
        }
        @media (max-width:720px) {
          .device-admin-page { padding:18px 14px 28px; }
          .device-masthead { flex-direction:column;align-items:stretch;margin-bottom:20px;gap:17px; }
          .device-title-mark { width:42px;height:42px; }
          .device-masthead h1 { font-size:28px; }
          .device-masthead > .button-primary { width:100%; }
          .device-summary { padding:12px;gap:11px; }
          .summary-icon { width:33px;height:33px; }
          .summary-divider { margin:0 0 0 auto; }
          .summary-scope { max-width:38%;line-height:1.4; }
          .filter-grid { grid-template-columns:1fr 1fr;gap:8px; }
          .search-control { grid-column:span 2; }
          .filter-reset { min-height:38px; }
          .inventory-topline { padding:12px 13px; }
          .inventory-caption { font-size:11px; }
          .inventory-result { font-size:10px; }
          .table-scroll { overflow:visible; }
          .device-table { min-width:0; }
          .device-table thead { display:none; }
          .device-table tbody,.device-table tr,.device-table td { display:block;width:100%; }
          .device-table tr.device-row { position:relative;padding:13px 13px 12px;border-bottom:1px solid #e9ede6; }
          .device-table tr.device-row:last-child { border-bottom:0; }
          .device-table td { padding:0;border:0; }
          .device-table td.device-type-cell { display:none; }
          .device-table td.device-primary-cell { padding-right:38px; }
          .device-table td.device-lot-cell { margin:12px 0 8px 46px; }
          .device-table td.device-network-cell { display:inline-block;width:auto;max-width:55%;margin-left:46px; }
          .device-table td.device-status-cell { position:absolute;right:12px;top:14px; }
          .device-table td.device-last-cell { display:inline-block;width:auto;margin-left:12px;padding-left:12px;border-left:1px solid #e1e7df; }
          .device-table td.device-action-cell { position:absolute;right:11px;bottom:12px; }
          .device-identity { gap:10px;min-width:0; }
          .device-type-icon { width:34px;height:34px; }
          .device-name { font-size:12px; }
          .table-error { flex-wrap:wrap;padding:22px 15px; }
          .table-error .button-secondary { margin:4px 0 0 55px; }
          .device-skeleton { grid-template-columns:1fr;gap:8px;padding:15px; }
          .device-skeleton .skeleton-line:nth-child(n+3) { display:none; }
        }
        @media (max-width:430px) {
          .device-summary { flex-wrap:wrap; }
          .summary-divider { display:none; }
          .summary-scope { max-width:none;width:100%;padding-left:45px; }
          .filter-grid { grid-template-columns:1fr; }
          .search-control { grid-column:auto; }
          .filter-reset { grid-column:auto; }
          .form-grid { grid-template-columns:1fr;gap:12px; }
          .device-dialog-backdrop { padding:9px; }
          .dialog-header { padding:16px; }
          .device-form { padding:18px 16px 16px; }
        }
        @media (prefers-reduced-motion:reduce) {
          .device-admin-page *, .device-admin-page *:before,.device-admin-page *:after { animation-duration:.01ms !important;transition-duration:.01ms !important; }
        }
      `}</style>
      <div className="device-page-shell">
        <header className="device-masthead">
          <div className="device-title-block">
            <div className="device-title-mark"><Cpu size={22} strokeWidth={1.7} /></div>
            <div>
              <p className="eyebrow">Super Admin / quản lý thiết bị</p>
              <h1>Thiết bị và cấu hình</h1>
              <p className="device-description">Quản lý hồ sơ thiết bị tập trung và lọc theo bãi xe hoặc Local Admin.</p>
            </div>
          </div>
          <button className="button-primary" onClick={openCreate} disabled={lotsQuery.isLoading || lotsQuery.isError || lots.length === 0} data-testid="button-add-device">
            <Plus size={16} strokeWidth={2.2} /> Thêm thiết bị
          </button>
          <Link href="/super-admin/device-catalog" className="button-primary" data-testid="link-device-model-catalog">Danh mục model tương thích</Link>
        </header>

        <section className="device-summary" aria-label="Inventory summary" data-testid="summary-device-inventory">
          <span className="summary-icon"><Activity size={18} /></span>
          <div>
            <div className="summary-value" data-testid="text-device-count">{devicesQuery.isLoading ? "—" : devices.length}</div>
          <div className="summary-label">Thiết bị trong phạm vi</div>
          </div>
          <span className="summary-divider" />
          <div className="summary-scope">
            {selectedAdmin
              ? <>Bãi của Local Admin <strong>{selectedAdmin.name}</strong></>
              : selectedLot
                ? <>Bãi đang chọn <strong>{selectedLot.name}</strong></>
                : <>Phạm vi <strong>Tất cả bãi xe</strong></>}
          </div>
        </section>

        <section className="filter-panel" aria-label="Device filters">
          <p className="filter-heading"><SlidersHorizontal size={13} /> Lọc danh sách thiết bị</p>
          <div className="filter-grid">
            <div className="search-control">
              <Search size={15} />
              <input aria-label="Tìm thiết bị" data-testid="input-search-devices" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Tìm theo tên, mã, IP, firmware…" />
            </div>
            <div className="filter-control">
              <select aria-label="Lọc theo bãi xe" data-testid="select-filter-lot" value={lotFilter} onChange={(event) => { setLotFilter(event.target.value); setAdminFilter(""); }}>
                <option value="">Tất cả bãi xe</option>
                {lots.map((lot) => <option value={lot.id} key={lot.id}>{lot.name} · {lot.partnerName}</option>)}
              </select>
              <ChevronDown size={14} />
            </div>
            <div className="filter-control">
              <select aria-label="Lọc theo Local Admin" data-testid="select-filter-local-admin" value={adminFilter} onChange={(event) => setAdminFilter(event.target.value)} disabled={adminsQuery.isLoading || adminsQuery.isError}>
                <option value="">{adminsQuery.isLoading ? "Đang tải Local Admin…" : "Tất cả Local Admin"}</option>
                {adminsForFilter.map((admin) => <option key={admin.id} value={admin.id}>{admin.name} · {admin.parkingLotName ?? "Bãi được phân công"}</option>)}
              </select>
              <ChevronDown size={14} />
            </div>
            <div className="filter-control">
              <select aria-label="Lọc theo trạng thái" data-testid="select-filter-status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
                <option value="">Tất cả trạng thái</option>
                {DEVICE_STATUSES.map((status) => <option key={status.value} value={status.value}>{status.label}</option>)}
              </select>
              <ChevronDown size={14} />
            </div>
            <div className="filter-control">
              <select aria-label="Lọc theo loại thiết bị" data-testid="select-filter-type" value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)}>
                <option value="">Tất cả loại thiết bị</option>
                {DEVICE_TYPES.map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}
              </select>
              <ChevronDown size={14} />
            </div>
            {hasFilters && <button className="filter-reset" onClick={clearFilters} data-testid="button-clear-device-filters"><X size={13} /> Xóa bộ lọc</button>}
          </div>
        </section>

        {lotsQuery.isLoading && <div className="assignment-note" data-testid="status-parking-lots-loading">
          <LoaderCircle size={15} className="spin" /><span>Đang tải danh sách bãi xe…</span>
        </div>}
        {lotsQuery.isError && <div className="assignment-note" role="alert" data-testid="status-parking-lots-error">
          <AlertCircle size={16} /><span>Không tải được danh sách bãi xe. Vẫn xem được thiết bị, nhưng cần danh sách bãi thật để thêm hoặc sửa. <button className="text-button" onClick={() => void lotsQuery.refetch()} data-testid="button-retry-parking-lots">Thử lại</button></span>
        </div>}
        {!lotsQuery.isLoading && !lotsQuery.isError && lots.length === 0 && <div className="assignment-note" data-testid="status-parking-lots-empty">
          <Building2 size={16} /><span>Chưa có bãi xe để phân công. Chức năng thêm thiết bị sẽ mở khi có bãi xe.</span>
        </div>}
        {adminsQuery.isError && <div className="assignment-note" role="alert" data-testid="status-local-admin-error">
          <AlertCircle size={16} />
          <span>Không tải được phân công Local Admin. Vẫn có thể tìm thiết bị và lọc theo bãi xe. <button className="text-button" onClick={() => void adminsQuery.refetch()} data-testid="button-retry-local-admins">Thử lại</button></span>
        </div>}
        {!adminsQuery.isError && !adminsQuery.isLoading && effectiveLotId && !selectedLotHasAdmin && <div className="assignment-note" data-testid="status-lot-no-local-admin">
          <AlertCircle size={16} />
          <span><strong>Chưa có Local Admin hoạt động được phân công.</strong> {selectedLot?.name ?? "Bãi xe này"} chưa có Local Admin đang hoạt động. Thiết bị vẫn thuộc bãi này; bộ lọc không chuyển hoặc phân công lại thiết bị.</span>
        </div>}
        {!adminsQuery.isError && !adminsQuery.isLoading && effectiveLotId && selectedLotHasAdmin && !selectedAdmin && <div className="assignment-note" data-testid="status-lot-local-admin-info">
          <CircleDot size={15} />
          <span>Thiết bị thuộc <strong>{selectedLot?.name ?? "bãi đang chọn"}</strong>. Có {activeAdmins.filter((admin) => admin.parkingLotId === effectiveLotId).length} Local Admin đang hoạt động được phân công.</span>
        </div>}

        <section className="inventory-frame" aria-label="Danh sách thiết bị">
          <div className="inventory-topline">
            <div className="inventory-caption"><Building2 size={15} /> Hồ sơ thiết bị</div>
            <span className="inventory-result" data-testid="text-device-result-count">{devicesQuery.isLoading ? "Đang tải" : `${filteredDevices.length} thiết bị`}</span>
          </div>
          <div className="table-scroll">
            <table className="device-table">
              <thead>
                <tr><th>Thiết bị</th><th>Loại</th><th>Bãi xe</th><th>Kết nối / firmware</th><th>Trạng thái</th><th>Lần cuối trực tuyến</th><th aria-label="Thao tác" /></tr>
              </thead>
              <tbody>{deviceRows}</tbody>
            </table>
          </div>
        </section>
        {dialogOpen && <DeviceDialog
          key={editingDevice?.id ?? "new-device"}
          device={editingDevice}
          lots={lots}
          onClose={closeDialog}
          onSave={saveDevice}
          saving={busy}
          error={mutationError}
        />}
      </div>
    </main>
  );
}

function DeviceRow({
  device,
  lot,
  localAdmins,
  onEdit,
}: {
  device: Device;
  lot?: { id: number; name: string; partnerName: string };
  localAdmins: LocalAdmin[] | undefined;
  onEdit: (device: Device) => void;
}) {
  const dateText = device.lastOnline ? new Date(device.lastOnline).toLocaleString("vi-VN", { dateStyle: "medium", timeStyle: "short" }) : "Chưa ghi nhận";
  return (
    <tr className="device-row" data-testid={`row-device-${device.id}`}>
      <td className="device-primary-cell">
        <div className="device-identity">
          <span className="device-type-icon"><Radio size={17} strokeWidth={1.8} /></span>
          <div>
            <div className="device-name" data-testid={`text-device-name-${device.id}`}>{device.name}</div>
            <div className="device-code">{device.deviceId}</div>
            {(device.vendor || device.model) && <div className="device-code">{[device.vendor, device.model].filter(Boolean).join(" · ")}</div>}
            {device.serialNumber && <div className="device-code">Serial: {device.serialNumber}</div>}
          </div>
        </div>
      </td>
      <td className="device-type-cell"><span className="device-type-label">{TYPE_LABELS[device.type] ?? device.type}</span></td>
      <td className="device-lot-cell">
        <div className="lot-cell"><MapPin size={14} /><div>
          <div className="lot-name">{device.lotName}</div>
          {lot?.partnerName && <div className="lot-partner">{lot.partnerName}</div>}
          <div className="lot-partner" data-testid={`text-device-local-admin-${device.id}`}>
            {localAdmins === undefined
              ? "Không tải được phân công Local Admin"
              : localAdmins.length
                ? `Local Admin: ${localAdmins.map((admin) => admin.name).join(", ")}`
                : "Chưa có Local Admin hoạt động"}
          </div>
        </div></div>
      </td>
      <td className="device-network-cell">
        <div className="device-network">
          <div>{device.connectionType ? CONNECTION_TYPE_LABELS[device.connectionType] : "Chưa chọn kiểu kết nối"} · {device.protocol || "Chưa chọn giao thức"}</div>
          {device.ipAddress && <div className="firmware">IP / Host: {device.ipAddress}</div>}
          {device.port != null && <div className="firmware">Cổng: {device.port}</div>}
          {device.firmwareVersion && <div className="firmware">Firmware: {device.firmwareVersion}</div>}
          {device.compatibility && <div className={`mt-1 text-xs font-semibold ${device.compatibility.status === "compatible" ? "text-emerald-700" : "text-amber-700"}`}>
            {device.compatibility.status === "compatible" ? "Model tương thích" : device.compatibility.status === "unregistered" ? "Chưa có hồ sơ model" : device.compatibility.status === "incomplete" ? "Thiếu thông tin để đối chiếu" : "Có sai lệch tương thích"}
            {device.compatibility.issues.map((issue, index) => <div key={index} className="font-normal">{issue}</div>)}
          </div>}
        </div>
      </td>
      <td className="device-status-cell"><span className={`status-pill ${STATUS_STYLES[device.status]}`} data-testid={`status-device-${device.id}`}>{STATUS_LABELS[device.status]}</span></td>
      <td className="device-last-cell"><span className="last-online" data-testid={`text-last-online-${device.id}`}>{dateText}</span></td>
      <td className="device-action-cell">
        <button className="row-action" onClick={() => onEdit(device)} aria-label={`Chỉnh sửa ${device.name}`} title="Chỉnh sửa thiết bị" data-testid={`button-edit-device-${device.id}`}><Pencil size={15} /></button>
      </td>
    </tr>
  );
}

function DeviceSkeletonRows() {
  return <>{[0, 1, 2, 3].map((row) => (
    <tr key={row} aria-hidden="true"><td colSpan={7} style={{ padding: 0 }}>
      <div className="device-skeleton">
        <span className="skeleton-line" style={{ width: "76%" }} /><span className="skeleton-line" style={{ width: "64%" }} />
        <span className="skeleton-line" style={{ width: "82%" }} /><span className="skeleton-line" style={{ width: "70%" }} />
        <span className="skeleton-line" style={{ width: "55%" }} /><span className="skeleton-line" style={{ width: "76%" }} />
      </div>
    </td></tr>
  ))}</>;
}
