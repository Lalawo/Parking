import { useState, useCallback, useEffect, useRef } from "react";
import { BarrierStatus, type BarrierOpenResult } from "@/components/barrier-status";
import { autoRefreshAllowed } from "@/lib/auto-refresh";
import { motion, AnimatePresence } from "framer-motion";
import { format, differenceInMinutes } from "date-fns";
import { formatCurrency } from "@/lib/utils";
import {
  Camera, AlertTriangle, RefreshCw, CreditCard, Banknote,
  Wallet, QrCode, LogOut, Clock, X, Edit2, Keyboard, TrendingUp
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LocalCoreSyncStatus } from "./LocalCoreSyncStatus";
import { StaffWorkflowNav } from "@/components/staff/StaffWorkflowNav";
import { LaneWorkflowDemo } from "@/components/staff/LaneWorkflowDemo";
import { LaneOperationPanel } from "@/components/lane-operation-panel";
import { MonthlyPassGateCard, MonthlyPassResult, verifyGateCard, type GateCard, type MonthlyPassCheck } from "@/components/card-pass/MonthlyPassGateCard";
import { useAuthStore } from "@/store/auth-store";
import { QRCodeSVG } from "qrcode.react";
import { configuredLaneLabel, getAssignedLaneGates, type ConfiguredLaneGate } from "@/store/portal-access";
import { askText } from "@/components/prompt-dialog";

type VehicleType = "car"|"motorbike"|"truck";
type Phase = "idle"|"scanning"|"found"|"payment"|"notfound";
type PayMethod = "cash"|"qr"|"card"|"wallet";
type LotPaymentMode = "cash" | "qr" | "cash_qr";

type ExitRecord = { id: number; plate: string; type: VehicleType; mins: number; fee: number; method: PayMethod; time: string };
type LocalVehicle = { localSessionId: string; cloudSessionId: number | null; plateNumber: string; vehicleType: VehicleType; zone?: string; entryTime: string };
type PaymentOrderView = {
  id: number;
  amount: number;
  currency: "VND";
  status: "pending" | "succeeded" | "failed" | "expired" | "cancelled" | "refunded";
  paymentMethod?: "cash" | "qr";
  expiresAt: string;
  orderReference: string;
  driverPaymentToken: string | null;
  qrCode: null | { providerId: string; qrPayload: string | null; expiresAt: string };
};
type CashShiftSnapshot = {
  shift: { id: number; status: "open" | "closed"; openingCash: number; expectedCash: number | null } | null;
  cash: { transactionCount: number; amount: number };
};
type SessionPaymentStatus = {
  sessionId: number;
  transactionId: number | null;
  paymentOrderId: number | null;
  paymentMethod: PayMethod | null;
  transactionStatus: string | null;
  paymentStatus: string;
  amount: number | null;
  updatedAt: string | null;
};
type PricingQuote = { sessionId:number; baseAmount:number; discountAmount:number; totalAmount:number; promotionCode:string|null; promotionVersion:number|null; promotionReason:string|null; approvedById:number|null; currency:"VND"; monthlyPass?: MonthlyPassCheck | null };
type ExitGate = { id: number; name: string; laneKey: string; gateType: "exit" | "both"; deviceId: number };
type ExitAuthorization = {
  id: number; sessionId: number; laneKey: string; gateId: number; controllerDeviceId: number;
  status: "pending_manual_review" | "manual_approved" | "barrier_open_confirmed" | "vehicle_passed" | "completed" | "denied" | "device_error";
  gatewayState: string; approvalReason: string | null; manualOnly: boolean;
  events: Array<{ eventType: string; actorUserId: number | null; reason: string | null; occurredAt: string }>;
};

export default function LotExit() {
  const { user, token } = useAuthStore();
  const lotId = user?.parkingLotId ?? null;
  const [laneGates, setLaneGates] = useState<ConfiguredLaneGate[]>([]);
  const [activeLaneKey, setActiveLaneKey] = useState<string | null>(null);
  const activeLane = laneGates.find((lane) => lane.laneKey === activeLaneKey) ?? null;
  const routeParams = new URLSearchParams(window.location.search);
  const initialPlate = routeParams.get("plate")?.trim().toUpperCase() ?? "";
  const requestedPaymentMethod = routeParams.get("method");
  const [phase, setPhase] = useState<Phase>("idle");
  const [plate, setPlate] = useState("");
  const [vtype, setVtype] = useState<VehicleType>("car");
  const [entryTime, setEntryTime] = useState<Date | null>(null);
  const [mins, setMins] = useState(0);
  const [fee, setFee] = useState(0);
  const [promotionCode, setPromotionCode] = useState("");
  const [pricingQuote, setPricingQuote] = useState<PricingQuote | null>(null);
  const [quoteBusy, setQuoteBusy] = useState(false);
  const [cloudSessionId, setCloudSessionId] = useState<number | null>(null);
  const [paymentOrder, setPaymentOrder] = useState<PaymentOrderView | null>(null);
  const [cashTransactionId, setCashTransactionId] = useState<number | null>(null);
  const [cashPaymentOrderId, setCashPaymentOrderId] = useState<number | null>(null);
  const [paymentBusy, setPaymentBusy] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [paymentNotice, setPaymentNotice] = useState<string | null>(null);
  const [cashShiftSnapshot, setCashShiftSnapshot] = useState<CashShiftSnapshot | null>(null);
  const [cashShiftRefreshError, setCashShiftRefreshError] = useState<string | null>(null);
  const [paymentStatusSyncError, setPaymentStatusSyncError] = useState<string | null>(null);
  const [exitGates, setExitGates] = useState<ExitGate[]>([]);
  const [exitAuthorization, setExitAuthorization] = useState<ExitAuthorization | null>(null);
  const [selectedGateId, setSelectedGateId] = useState<number | null>(null);
  const [exitBusy, setExitBusy] = useState(false);
  const [payMethod, setPayMethod] = useState<PayMethod>("qr");
  const [lotPaymentMode, setLotPaymentMode] = useState<LotPaymentMode | null>(null);
  const [paymentModeLoading, setPaymentModeLoading] = useState(true);
  const [paymentModeError, setPaymentModeError] = useState<string | null>(null);
  const [qrProviderReady, setQrProviderReady] = useState(false);
  const [manualInput, setManualInput] = useState(initialPlate);
  const [manualOpen, setManualOpen] = useState(Boolean(initialPlate));
  const [activeVehicles, setActiveVehicles] = useState<LocalVehicle[]>([]);
  const [history] = useState<ExitRecord[]>([]);
  const [stats] = useState({ exitToday: 0, revenueToday: 0, cashRevenue: 0, qrRevenue: 0, cardRevenue: 0, walletRevenue: 0 });
  useEffect(() => {
    let alive = true;
    if (!lotId || !token) { setLaneGates([]); setActiveLaneKey(null); return () => { alive = false; }; }
    void fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/parking-gates?lotId=${lotId}`, {
      headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
    }).then(async (response) => {
      if (!response.ok) throw new Error("Không tải được làn được phân công.");
      const gates = await response.json() as ConfiguredLaneGate[];
      const lanes = getAssignedLaneGates(gates, user, "exit");
      if (alive) {
        setLaneGates(lanes);
        setActiveLaneKey((current) => lanes.some((lane) => lane.laneKey === current) ? current : lanes[0]?.laneKey ?? null);
      }
    }).catch(() => { if (alive) { setLaneGates([]); setActiveLaneKey(null); } });
    return () => { alive = false; };
  }, [lotId, token, user?.assignedLanes]);
  useEffect(() => {
    let alive = true;
    setLotPaymentMode(null);
    setQrProviderReady(false);
    setPaymentModeError(null);
    setPaymentModeLoading(true);
    setPaymentOrder(null);
    setCashTransactionId(null);
    setCashPaymentOrderId(null);
    setPaymentError(null);
    setPaymentNotice(null);
    setCashShiftSnapshot(null);
    setCashShiftRefreshError(null);
    setPaymentStatusSyncError(null);
    setCloudSessionId(null);
    setPhase("idle");
    setPlate("");
    setFee(0);
    if (!lotId || !token) { setPaymentModeLoading(false); return () => { alive = false; }; }
    void fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/parking-lots/${lotId}`, {
      headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
    }).then(async (response) => {
      const data = await response.json() as { paymentMode?: LotPaymentMode; qrProviderReady?: boolean; error?: string };
      if (!response.ok || !["cash", "qr", "cash_qr"].includes(data.paymentMode ?? "")) {
        throw new Error(data.error ?? "Cấu hình phương thức thanh toán của bãi không hợp lệ.");
      }
      const configuredMode = data.paymentMode as LotPaymentMode;
      if (!alive) return;
      setLotPaymentMode(configuredMode);
      setQrProviderReady(data.qrProviderReady === true);
      const requestedAllowed = requestedPaymentMethod === "cash"
        ? configuredMode === "cash" || configuredMode === "cash_qr"
        : requestedPaymentMethod === "qr" && (configuredMode === "qr" || configuredMode === "cash_qr");
      setPayMethod(requestedAllowed
        ? requestedPaymentMethod as PayMethod
        : configuredMode === "cash" ? "cash" : configuredMode === "qr" ? "qr" : data.qrProviderReady ? "qr" : "cash");
    }).catch((error) => {
      if (alive) setPaymentModeError(error instanceof Error ? error.message : "Không tải được cấu hình thanh toán.");
    }).finally(() => { if (alive) setPaymentModeLoading(false); });
    return () => { alive = false; };
  }, [lotId, token]);
  useEffect(() => {
    if (!token || !cloudSessionId) return;
    let active = true;
    let inFlight = false;
    let lastPaymentStatus: string | null = null;
    const syncPaymentStatus = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const response = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/parking-sessions/${cloudSessionId}/payment-status`, {
          headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
        });
        if (!response.ok) throw new Error("Không tải được trạng thái thanh toán của phiên.");
        const snapshot = await response.json() as SessionPaymentStatus;
        if (!active) return;
        setPaymentStatusSyncError(null);
        if (!snapshot.transactionId || !snapshot.paymentOrderId) return;
        if (snapshot.paymentMethod === "cash") setCashTransactionId(snapshot.transactionId);
        setCashPaymentOrderId(snapshot.paymentOrderId);
        const orderResponse = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/payment-orders/${snapshot.paymentOrderId}`, {
          headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
        });
        if (!orderResponse.ok) throw new Error("Không tải được đơn thanh toán của phiên.");
        const order = await orderResponse.json() as PaymentOrderView;
        if (!active) return;
        if (order.paymentMethod === "cash" || order.paymentMethod === "qr") setPayMethod(order.paymentMethod);
        setPaymentOrder((current) => current?.id === order.id
          && current.status === order.status
          && current.qrCode?.qrPayload === order.qrCode?.qrPayload
          ? current
          : order);
        setFee(order.amount);
        if (order.status === "succeeded" && lastPaymentStatus !== "succeeded") {
          setPaymentNotice(order.amount === 0
            ? pricingQuote?.monthlyPass?.allowed
              ? `Xe có vé tháng hợp lệ (${pricingQuote.monthlyPass.pass?.ticketNumber ?? ""}); miễn phí, không thu tiền.`
              : pricingQuote?.promotionCode
              ? `Số dư bằng 0 theo mã ${pricingQuote.promotionCode}; không phát sinh khoản thu.`
              : "Số dư bằng 0 đã được ghi nhận; không phát sinh khoản thu."
            : order.paymentMethod === "cash"
            ? "Khoản tiền mặt đã được xác nhận trên hệ thống. Không thu lại khoản tiền."
            : "Thanh toán QR đã được xác nhận. Có thể tiếp tục quy trình ra bãi.");
          if (order.paymentMethod === "cash" && user?.role === "staff") {
            const shiftResponse = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/cashier-shifts/current`, {
              headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
            });
            if (active && shiftResponse.ok) {
              setCashShiftSnapshot(await shiftResponse.json() as CashShiftSnapshot);
              setCashShiftRefreshError(null);
            } else if (active) {
              setCashShiftSnapshot(null);
              setCashShiftRefreshError("Không tải được số liệu ca hiện tại; hãy kiểm tra lại trước khi tiếp tục.");
            }
          }
        }
        lastPaymentStatus = order.status;
      } catch {
        if (active) setPaymentStatusSyncError("Mất kết nối trạng thái thanh toán; ParkOS sẽ tự thử đồng bộ lại.");
      } finally {
        inFlight = false;
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void syncPaymentStatus();
    };
    void syncPaymentStatus();
    const poll = window.setInterval(() => void syncPaymentStatus(), 4000);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
      window.clearInterval(poll);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [cloudSessionId, token, user?.role]);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      if (!lotId || !token || !activeLaneKey) {
        if (alive) setActiveVehicles([]);
        return;
      }
      try {
        const response = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/local-core/sessions?lotId=${lotId}&laneKey=${encodeURIComponent(activeLaneKey)}`, {
          cache: "no-store",
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!response.ok) throw new Error("Local Core session list unavailable");
        const vehicles = await response.json() as LocalVehicle[];
        if (alive) setActiveVehicles(vehicles);
      } catch {
        // Keep the last known list while the sync status panel reports connectivity.
      }
    };
    void load();
    const timer = window.setInterval(() => { if (autoRefreshAllowed()) void load(); }, 5000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [lotId, token, activeLaneKey]);

  const doScan = useCallback((manualPlate?: string) => {
    const normalizedPlate = manualPlate?.trim().toUpperCase();
    if (!normalizedPlate || normalizedPlate.length < 7) {
      setPaymentError("Nhập biển số hợp lệ để tra cứu phiên xe đang hoạt động.");
      setPhase("notfound");
      return;
    }
    setPaymentError(null);
    // Same vehicle whatever separators the camera or the operator used ("30E-123.45" ≡ "30E12345").
    const compact = (value: string) => value.toUpperCase().replace(/[^0-9A-Z]/g, "");
    const found = activeVehicles.find((vehicle) => compact(vehicle.plateNumber) === compact(normalizedPlate));
    setPlate(found ? found.plateNumber.trim().toUpperCase() : normalizedPlate);
    if (!found) {
      setPhase("notfound");
      return;
    }
    const enteredAt = new Date(found.entryTime);
    const durationMinutes = Math.max(0, differenceInMinutes(new Date(), enteredAt));
    setVtype(found.vehicleType);
    setEntryTime(enteredAt);
    setMins(durationMinutes);
    setFee(0);
    setPhase("found");
  }, [activeVehicles]);

  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const [gateCard, setGateCard] = useState<GateCard | null>(null);
  const [gateResetKey, setGateResetKey] = useState(0);
  const doScanRef = useRef(doScan);
  doScanRef.current = doScan;
  // A plate sent by the lane camera starts the session lookup, unless a vehicle is already being handled.
  const onCameraPlate = useCallback((plateNumber: string) => {
    if (phaseRef.current !== "idle" && phaseRef.current !== "notfound") return;
    doScanRef.current(plateNumber);
  }, []);

  const refreshPricingQuote = async (sessionId: number | null, rawCode = promotionCode) => {
    if (!token || !sessionId) {
      setPaymentError("Phiên xe chưa đồng bộ; không thể kiểm tra mã ưu đãi trực tuyến.");
      return;
    }
    setQuoteBusy(true);
    setPaymentError(null);
    try {
      const response = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/parking-sessions/${sessionId}/quote`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ promotionCode: rawCode.trim() || undefined }),
        cache: "no-store",
      });
      const result = await response.json() as PricingQuote & { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Không thể kiểm tra giá phiên xe.");
      setPricingQuote(result);
      setFee(result.totalAmount);
    } catch (error) {
      setPricingQuote(null);
      setPaymentError(error instanceof Error ? error.message : "Không thể kiểm tra mã ưu đãi.");
    } finally {
      setQuoteBusy(false);
    }
  };

  const confirmVehicle = () => {
    const matched = activeVehicles.find((vehicle) => vehicle.plateNumber.toUpperCase() === plate.trim().toUpperCase());
    if (!matched) {
      setPhase("notfound");
      return;
    }
    const enteredAt = new Date(matched.entryTime);
    const duration = differenceInMinutes(new Date(), enteredAt);
    setVtype(matched.vehicleType);
    setEntryTime(enteredAt);
    setMins(duration);
    setFee(0);
    setCloudSessionId(matched.cloudSessionId);
    setPromotionCode("");
    setPricingQuote(null);
    setPaymentOrder(null);
    setCashTransactionId(null);
    setCashPaymentOrderId(null);
    setPaymentError(null);
    setPaymentNotice(null);
    setCashShiftSnapshot(null);
    setCashShiftRefreshError(null);
    setPaymentStatusSyncError(null);
    setExitAuthorization(null);
    setSelectedGateId(null);
    setPhase("payment");
    if (matched.cloudSessionId) void refreshPricingQuote(matched.cloudSessionId, "");
  };

  const resetAll = () => {
    setGateCard(null);
    setGateResetKey((key) => key + 1);
    setPhase("idle");
    setPlate("");
    setManualInput("");
    setManualOpen(false);
    setCloudSessionId(null);
    setPromotionCode("");
    setPricingQuote(null);
    setPaymentOrder(null);
    setCashTransactionId(null);
    setCashPaymentOrderId(null);
    setPaymentError(null);
    setPaymentNotice(null);
    setCashShiftSnapshot(null);
    setCashShiftRefreshError(null);
    setPaymentStatusSyncError(null);
    // A finished or cancelled exit must not leave its authorization or gate on screen for the next vehicle.
    setExitAuthorization(null);
    setExitGates([]);
    setSelectedGateId(null);
    setFee(0);
  };
  const refreshCashPaymentState = async (orderId: number) => {
    if (!token) throw new Error("Phiên đăng nhập đã hết hạn.");
    const orderRequest = fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/payment-orders/${orderId}`, {
      headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
    });
    const shiftRequest = user?.role === "staff"
      ? fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/cashier-shifts/current`, {
          headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
        })
      : Promise.resolve(null);
    const [orderResult, shiftResult] = await Promise.allSettled([orderRequest, shiftRequest]);
    if (orderResult.status === "rejected") throw orderResult.reason;
    const orderResponse = orderResult.value;
    const order = await orderResponse.json() as PaymentOrderView & { error?: string };
    if (!orderResponse.ok) throw new Error(order.error ?? "Không tải được trạng thái giao dịch.");
    setPaymentOrder(order);
    setCashPaymentOrderId(order.id);
    setFee(order.amount);
    const shiftResponse = shiftResult.status === "fulfilled" ? shiftResult.value : null;
    if (shiftResponse?.ok) {
      try {
        setCashShiftSnapshot(await shiftResponse.json() as CashShiftSnapshot);
        setCashShiftRefreshError(null);
      } catch {
        setCashShiftSnapshot(null);
        setCashShiftRefreshError("Không tải được số liệu ca hiện tại; không thu lại tiền. Hãy kiểm tra lại ca trước khi tiếp tục.");
      }
    } else {
      setCashShiftSnapshot(null);
      setCashShiftRefreshError(user?.role === "staff" ? "Không tải được số liệu ca hiện tại; không thu lại tiền. Hãy kiểm tra lại ca trước khi tiếp tục." : null);
    }
    return order;
  };
  const createQrPayment = async () => {
    if (!pricingQuote || pricingQuote.sessionId !== cloudSessionId) {
      setPaymentError("Chưa có báo giá hợp lệ từ máy chủ. Không thể tạo giao dịch.");
      return;
    }
    if (fee > 0 && (!(lotPaymentMode === "qr" || lotPaymentMode === "cash_qr") || !qrProviderReady)) {
      setPaymentError("QR chưa được bật cho bãi này hoặc nhà cung cấp MoMo chưa sẵn sàng. Không tạo giao dịch.");
      return;
    }
    if (!token || !cloudSessionId || paymentBusy) {
      setPaymentError("Phiên xe chưa được đồng bộ lên máy chủ; không thể tạo QR trực tuyến.");
      return;
    }
    setPaymentBusy(true);
    setPaymentError(null);
    setPaymentNotice(null);
    setCashShiftSnapshot(null);
    setCashShiftRefreshError(null);
    setPaymentStatusSyncError(null);
    try {
      const response = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/parking-sessions/${cloudSessionId}/exit`, {
        method: "POST",
        credentials: "include",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({ laneKey: activeLaneKey ?? undefined, paymentMethod: "qr", promotionCode: promotionCode.trim() || undefined }),
      });
      const result = await response.json() as { payment?: { paymentOrderId?: number }; paymentOrderId?: number; error?: string };
      if (!response.ok && result.paymentOrderId) {
        const pendingResponse = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/payment-orders/${result.paymentOrderId}`, {
          credentials: "include",
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        });
        if (pendingResponse.ok) {
          const pendingOrder = await pendingResponse.json() as PaymentOrderView;
          setPaymentOrder(pendingOrder);
          setFee(pendingOrder.amount);
        }
        throw new Error(result.error ?? "Chưa nhận được QR; hãy kiểm tra trạng thái trước khi thử lại.");
      }
      if (!response.ok || !result.payment?.paymentOrderId) throw new Error(result.error ?? "Không tạo được yêu cầu thanh toán MoMo.");
      const orderResponse = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/payment-orders/${result.payment.paymentOrderId}`, {
        credentials: "include",
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const order = await orderResponse.json() as PaymentOrderView & { error?: string };
      if (!orderResponse.ok) throw new Error(order.error ?? "Không tải được mã QR.");
      setPaymentOrder(order);
      setFee(order.amount);
    } catch (error) {
      setPaymentError(error instanceof Error ? error.message : "Không thể tạo yêu cầu thanh toán.");
    } finally {
      setPaymentBusy(false);
    }
  };
  const recordZeroBalance = async () => {
    if (!token || !cloudSessionId || !pricingQuote || pricingQuote.totalAmount !== 0 || paymentBusy) return;
    setPaymentBusy(true); setPaymentError(null); setPaymentNotice(null);
    try {
      const method: PayMethod = lotPaymentMode === "qr" ? "qr" : payMethod === "qr" && qrProviderReady ? "qr" : "cash";
      const response = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/parking-sessions/${cloudSessionId}/exit`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({ laneKey: activeLaneKey ?? undefined, paymentMethod: method, promotionCode: promotionCode.trim() || undefined }),
      });
      const result = await response.json() as { payment?: { paymentOrderId?: number }; error?: string };
      const orderId = result.payment?.paymentOrderId;
      if (!response.ok || !orderId) throw new Error(result.error ?? "Không thể xác nhận số dư bằng 0.");
      const orderResponse = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/payment-orders/${orderId}`, {
        headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
      });
      const order = await orderResponse.json() as PaymentOrderView & { error?: string };
      if (!orderResponse.ok || order.status !== "succeeded") throw new Error(order.error ?? "Số dư bằng 0 chưa được ghi nhận.");
      setPaymentOrder(order); setFee(order.amount); setPayMethod(method);
      setPaymentNotice(pricingQuote?.monthlyPass?.allowed
        ? `Đã xác nhận xe vé tháng (${pricingQuote.monthlyPass.pass?.ticketNumber ?? ""}); miễn phí, không thu tiền.`
        : pricingQuote?.promotionCode
        ? `Đã xác nhận số dư bằng 0 theo mã ${pricingQuote.promotionCode}; không phát sinh khoản thu.`
        : "Đã xác nhận số dư bằng 0; không phát sinh khoản thu.");
    } catch (error) {
      setPaymentError(error instanceof Error ? error.message : "Không thể ghi nhận phiên miễn phí.");
    } finally {
      setPaymentBusy(false);
    }
  };
  const confirmCashPayment = async () => {
    if (!token || !cloudSessionId || !pricingQuote || pricingQuote.sessionId !== cloudSessionId || paymentBusy) return;
    const reason = (await askText("Ghi lý do/biên nhận xác nhận đã nhận tiền mặt (ít nhất 8 ký tự):", `Đã nhận đủ ${pricingQuote.totalAmount.toLocaleString("vi-VN")} đ tiền mặt tại làn ra.`));
    if (!reason?.trim() || reason.trim().length < 8) return;
    setPaymentBusy(true);
    setPaymentError(null);
    setPaymentNotice(null);
    setCashShiftSnapshot(null);
    setCashShiftRefreshError(null);
    try {
      let transactionId = cashTransactionId;
      let paymentOrderId = cashPaymentOrderId ?? paymentOrder?.id ?? null;
      if (!transactionId || !paymentOrderId) {
        const initResponse = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/parking-sessions/${cloudSessionId}/exit`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
          body: JSON.stringify({ laneKey: activeLaneKey ?? undefined, paymentMethod: "cash", promotionCode: promotionCode.trim() || undefined }),
        });
        const init = await initResponse.json() as { payment?: { transactionId?: number; paymentOrderId?: number }; paymentOrderId?: number; error?: string };
        if (!initResponse.ok || !init.payment?.transactionId || !init.payment.paymentOrderId) {
          throw new Error(init.error ?? "Không tạo được giao dịch tiền mặt.");
        }
        transactionId = init.payment.transactionId;
        paymentOrderId = init.payment.paymentOrderId;
        setCashTransactionId(transactionId);
        setCashPaymentOrderId(paymentOrderId);
      }
      const confirmResponse = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/parking-sessions/${cloudSessionId}/cash-payment/confirm`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ transactionId, reason: reason.trim() }),
      });
      const confirmed = await confirmResponse.json() as { error?: string; audited?: boolean };
      if (!confirmResponse.ok) {
        let refreshedOrder: PaymentOrderView | null = null;
        if (confirmResponse.status === 409 && paymentOrderId) {
          try {
            refreshedOrder = await refreshCashPaymentState(paymentOrderId);
          } catch {
            // Keep the original conflict visible if the status cannot be reloaded.
          }
        }
        if (refreshedOrder?.status === "succeeded") {
          setPaymentError(null);
          setPaymentNotice("Giao dịch này đã được xử lý. Trạng thái thanh toán đã được làm mới; không thu lại khoản tiền.");
          return;
        }
        const errorMessage = confirmed.error ?? "Không ghi nhận được khoản tiền mặt.";
        throw new Error(confirmed.audited
          ? `${errorMessage} Lần thử đã được ghi vào nhật ký kiểm toán; không thu lại khoản tiền.`
          : errorMessage);
      }
      const orderResponse = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/payment-orders/${paymentOrderId}`, {
        headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
      });
      const order = await orderResponse.json() as PaymentOrderView & { error?: string };
      if (!orderResponse.ok) throw new Error(order.error ?? "Không tải được trạng thái giao dịch.");
      setPaymentOrder(order);
      setCashPaymentOrderId(order.id);
      setFee(order.amount);
    } catch (error) {
      setPaymentError(error instanceof Error ? error.message : "Không thể xác nhận tiền mặt.");
    } finally {
      setPaymentBusy(false);
    }
  };
  const refreshPaymentOrder = async () => {
    if (!token || !paymentOrder || paymentBusy) return;
    setPaymentBusy(true);
    try {
      const response = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/payment-orders/${paymentOrder.id}/refresh`, {
        credentials: "include",
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const updated = await response.json() as PaymentOrderView & { error?: string };
      if (!response.ok) throw new Error(updated.error ?? "Không tra cứu được trạng thái với MoMo.");
      setPaymentOrder(updated);
      setFee(updated.amount);
    } catch (error) {
      setPaymentError(error instanceof Error ? error.message : "Không thể tra cứu trạng thái.");
    } finally {
      setPaymentBusy(false);
    }
  };
  useEffect(() => {
    if (!token || !cloudSessionId) return;
    let alive = true;
    void Promise.all([
      fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/parking-sessions/${cloudSessionId}/exit-authorization/gates`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" }),
      fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/parking-sessions/${cloudSessionId}/exit-authorization`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" }),
    ]).then(async ([gateResponse, authResponse]) => {
        const gateRows = gateResponse.ok ? (await gateResponse.json() as ExitGate[]).filter((gate) => gate.laneKey === activeLaneKey) : [];
      const auth = authResponse.ok ? await authResponse.json() as ExitAuthorization : null;
      if (alive) {
        setExitGates(gateRows);
          setSelectedGateId(gateRows[0]?.id ?? null);
        setExitAuthorization(auth);
      }
    }).catch(() => {});
    return () => { alive = false; };
  }, [token, cloudSessionId, activeLaneKey]);
  const requestExitAuthorization = async () => {
    if (!token || !cloudSessionId || !selectedGateId || exitBusy) {
      setPaymentError("Chưa cấu hình cổng ra có controller và laneKey phù hợp.");
      return;
    }
    const gate = exitGates.find((item) => item.id === selectedGateId);
    if (!gate || gate.laneKey !== activeLaneKey) {
      setPaymentError("Cổng ra không thuộc làn đang được chọn hoặc không nằm trong phạm vi được phân công.");
      return;
    }
    setExitBusy(true);
    try {
      const response = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/parking-sessions/${cloudSessionId}/exit-authorization`, {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({ gateId: gate.id, laneKey: gate.laneKey }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Không tạo được yêu cầu quyền ra.");
      const refreshed = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/parking-sessions/${cloudSessionId}/exit-authorization`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
      setExitAuthorization(refreshed.ok ? await refreshed.json() as ExitAuthorization : body as ExitAuthorization);
    } catch (error) {
      setPaymentError(error instanceof Error ? error.message : "Không tạo được yêu cầu quyền ra.");
    } finally { setExitBusy(false); }
  };
  const [exitBarrier, setExitBarrier] = useState<BarrierOpenResult | null>(null);
  useEffect(() => { if (!exitAuthorization) setExitBarrier(null); }, [exitAuthorization]);
  const runManualExitStep = async (step: "approve" | "barrier-open" | "vehicle-passed" | "device-error" | "review-device") => {
    if (!token || !cloudSessionId || !exitAuthorization || exitBusy) return;
    const reason = (await askText(step === "approve" ? "Lý do duyệt quyền ra (ngoại lệ thanh toán cần nêu rõ):" : step === "barrier-open" ? "Ghi chú khi mở barie cho xe ra:" : step === "vehicle-passed" ? "Xác nhận xe đã qua (sensor hoặc xác minh thủ công):" : step === "device-error" ? "Mô tả sự cố thiết bị:" : "Kết quả kiểm tra thiết bị trước khi đưa lại vào hàng chờ:",
      step === "barrier-open" ? "Nhân viên cho xe ra tại làn." : step === "vehicle-passed" ? "Nhân viên xác nhận xe đã qua làn ra an toàn." : ""));
    if (!reason?.trim()) return;
    setExitBusy(true);
    try {
      const response = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/parking-sessions/${cloudSessionId}/exit-authorization/${exitAuthorization.id}/${step}`, {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Không cập nhật được trạng thái quyền ra.");
      if (step === "barrier-open") setExitBarrier((body.barrier as BarrierOpenResult | null | undefined) ?? null);
      if (step === "vehicle-passed" && gateCard?.verdict.recorded) {
        setPaymentNotice(`Thẻ ${gateCard.verdict.card?.cardCode ?? gateCard.credential} được cho qua thủ công cùng lượt ra này.`);
        setGateCard(null);
      } else if (step === "vehicle-passed" && gateCard && lotId) {
        // The card read at the exit lane is recorded with this exit, so it shows in the card access history.
        const card = gateCard;
        setGateCard(null);
        void verifyGateCard(token, { lotId, laneKey: activeLaneKey, direction: "EXIT", credential: card.credential, plateNumber: plate, record: true, eventId: crypto.randomUUID() })
          .then((recorded) => setPaymentNotice(recorded.decision === "GRANTED" ? `Đã ghi thẻ ${card.verdict.card?.cardCode ?? card.credential} cùng lượt ra.` : `Thẻ ${card.verdict.card?.cardCode ?? card.credential}: ${recorded.reasonLabel}.`))
          .catch(() => setPaymentNotice("Xe đã ra nhưng chưa ghi được thẻ vào lịch sử truy cập thẻ."));
      }
      const refreshed = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? ""}/api/parking-sessions/${cloudSessionId}/exit-authorization`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
      setExitAuthorization(refreshed.ok ? await refreshed.json() as ExitAuthorization : body as ExitAuthorization);
    } catch (error) {
      setPaymentError(error instanceof Error ? error.message : "Không cập nhật được trạng thái quyền ra.");
    } finally { setExitBusy(false); }
  };
  const submitManual = () => {
    if (manualInput.trim().length < 7) return;
    setManualOpen(false);
    doScan(manualInput.toUpperCase());
  };

  const PAY_METHODS = [
    { id: "qr"     as PayMethod, label: "QR Code",       icon: QrCode,    color: "bg-blue-500/10   border-blue-500/30   text-blue-400"   },
    { id: "cash"   as PayMethod, label: "Tiền Mặt",      icon: Banknote,  color: "bg-yellow-500/10 border-yellow-500/30 text-yellow-400" },
    { id: "card"   as PayMethod, label: "Thẻ",           icon: CreditCard,color: "bg-violet-500/10 border-violet-500/30 text-violet-400" },
    { id: "wallet" as PayMethod, label: "Ví Điện Tử",    icon: Wallet,    color: "bg-emerald-500/10 border-emerald-500/30 text-emerald-400" },
  ];
  const enabledPayMethods = PAY_METHODS.filter((method) => method.id === "cash"
    ? lotPaymentMode === "cash" || lotPaymentMode === "cash_qr"
    : method.id === "qr" && (lotPaymentMode === "qr" || lotPaymentMode === "cash_qr"));

  return (
    <>
    <LocalCoreSyncStatus />
    <div className="mx-auto mt-4 max-w-7xl px-4 sm:px-6"><StaffWorkflowNav current="/staff/exit" /></div>
    {user?.role === "staff" && <LaneWorkflowDemo direction="exit" />}
    {laneGates.length === 0 ? (
      <div className="mx-auto mt-8 max-w-2xl rounded-xl border border-dashed border-border p-8 text-center">
        <h1 className="text-xl font-bold">Chưa có làn ra được phân công</h1>
        <p className="mt-2 text-sm text-muted-foreground">Hãy kiểm tra phân quyền làn và cấu hình cổng ra của bãi xe.</p>
      </div>
    ) : <>
    <div className="mb-4 flex flex-wrap gap-2" aria-label="Chọn làn ra">
      {laneGates.map((lane) => <Button key={lane.laneKey} variant={lane.laneKey === activeLaneKey ? "default" : "outline"} size="sm" onClick={() => {
        setActiveLaneKey(lane.laneKey);
        setGateCard(null); setGateResetKey((key) => key + 1);
        setPhase("idle"); setPlate(""); setCloudSessionId(null); setPaymentOrder(null);
        setExitAuthorization(null); setExitGates([]); setSelectedGateId(null); setPaymentError(null); setActiveVehicles([]);
      }}>{configuredLaneLabel(lane)}</Button>)}
    </div>
    {/* The lane screen has no side column any more, so the camera and processing panel use the full width. */}
    <div className="grid grid-cols-1 gap-5">

      {/* ══ Camera + Xử lý ══ */}
      <div className="space-y-5">
        <div>
          <h1 className="text-2xl font-display font-black text-foreground">Cổng ra · Xác minh phiên & thanh toán</h1>
          <p className="text-muted-foreground text-sm mt-0.5">Cổng ra · {activeLane ? configuredLaneLabel(activeLane) : ""} · {format(new Date(),"HH:mm dd/MM/yyyy")}</p>
        </div>
        <LaneOperationPanel
          direction="exit"
          laneName={activeLane ? configuredLaneLabel(activeLane) : ""}
          lotId={lotId}
          laneKey={activeLaneKey}
          plateNumber={plate}
          hasVehicle={phase === "found" || phase === "notfound"}
          busy={false}
          onPlateNumberChange={setPlate}
          onConfirmVehicle={confirmVehicle}
          onPlateDetected={onCameraPlate}
          onRejectVehicle={() => {
            // Rejecting an ANPR result abandons this lookup; never carry its
            // session, quote, or authorization into the next vehicle check.
            setPhase("idle");
            setPlate("");
            setManualInput("");
            setCloudSessionId(null);
            setPaymentOrder(null);
            setExitAuthorization(null);
            setExitGates([]);
            setSelectedGateId(null);
            setPaymentError(null);
            setPaymentNotice(null);
            setPricingQuote(null);
            setFee(0);
            setActiveVehicles([]);
          }}
        />

        <MonthlyPassGateCard
          lotId={lotId}
          plate={plate}
          direction="exit"
          laneKey={activeLaneKey}
          autoCheckPlate={false}
          resetKey={gateResetKey}
          onCardChange={setGateCard}
          onUsePlate={(cardPlate) => doScanRef.current(cardPlate)}
        />

        {/* Camera */}
        {/* The payment step holds the fee, payment and exit-authorization steps; it can be taller than a
            16:9 frame, so the frame grows with it instead of clipping the operator's buttons. */}
        <div className={`relative rounded-2xl overflow-hidden border border-border bg-black ${phase === "payment" ? "min-h-[24rem]" : "min-h-[15rem] sm:min-h-0 sm:aspect-video"}`}>
          <div className="absolute inset-0 bg-gradient-to-br from-slate-950 via-slate-900 to-slate-950" />
          {["tl","tr","bl","br"].map(c => (
            <div key={c} className={`absolute w-7 h-7 border-blue-400/60 ${c[0]==="t"?"top-3":"bottom-3"} ${c[1]==="l"?"left-3":"right-3"} ${c[0]==="t"?"border-t":"border-b"}-2 ${c[1]==="l"?"border-l":"border-r"}-2`} />
          ))}
          <div className="absolute top-3 left-1/2 z-10 -translate-x-1/2 flex max-w-[calc(100%-5rem)] flex-wrap items-center justify-center gap-x-4 gap-y-0.5 whitespace-nowrap bg-black/60 px-4 py-1.5 rounded-full border border-white/10 text-[10px] font-mono text-white/50">
            <span className="flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-amber-400" />VIDEO CHƯA KẾT NỐI</span>
            <span className="hidden sm:inline">{activeLane ? configuredLaneLabel(activeLane).toLocaleUpperCase("vi-VN") : ""} · XỬ LÝ</span>
            <span>SẴN SÀNG</span>
          </div>

          <AnimatePresence mode="wait">
            {phase === "idle" && (
              <motion.div key="idle" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                className="absolute inset-0 flex flex-col items-center justify-center gap-4">
                  <Camera className="w-12 h-12 text-white/20 mb-2" />
                  <p className="text-sm font-mono text-white/50">Luồng hình ảnh trực tiếp chưa khả dụng</p>
                  <p className="text-center text-xs text-white/40">Chọn biển số từ sự kiện ANPR đã ghi nhận hoặc nhập tay để tra cứu phiên thật.</p>
              </motion.div>
            )}

            {phase === "payment" && (
              <motion.div key="payment" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                className="relative flex items-center justify-center pb-6 pt-20">
                <div className="w-full max-w-sm mx-4 bg-black/85 border border-white/10 rounded-2xl p-5 shadow-2xl">
                  <div className="text-center mb-4">
                    <div className="text-2xl font-black font-mono text-white">{plate}</div>
                    <div className="text-3xl font-black text-yellow-400 mt-1">
                      {pricingQuote ? fee === 0 ? "MIỄN PHÍ" : formatCurrency(fee) : quoteBusy ? "Đang tính phí…" : cloudSessionId ? "Chưa có báo giá" : "Chưa đồng bộ phiên"}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2 mb-4">
                    {enabledPayMethods.map(m => {
                      const Icon = m.icon;
                      return (
                        <button key={m.id} onClick={() => setPayMethod(m.id)} className={`p-3 rounded-xl border-2 transition-all flex items-center gap-2 text-sm font-bold ${payMethod === m.id ? m.color + " border-opacity-100 shadow-lg" : "border-white/10 text-white/40 hover:border-white/20"}`}>
                          <Icon className="w-4 h-4" />{m.label}
                        </button>
                      );
                    })}
                  </div>
                  {pricingQuote?.monthlyPass && <div className="mb-3"><MonthlyPassResult check={pricingQuote.monthlyPass} dark /></div>}
                  <div className="mb-3 rounded-xl border border-white/10 bg-white/5 p-3">
                    <label htmlFor="exit-promotion-code" className="text-xs font-semibold text-white/80">Mã ưu đãi / miễn phí</label>
                    <div className="mt-2 flex gap-2">
                      <Input id="exit-promotion-code" value={promotionCode} disabled={Boolean(paymentOrder)} onChange={event=>setPromotionCode(event.target.value.toUpperCase())} placeholder="Nhập mã đã được duyệt" className="h-9 min-w-0 border-white/15 bg-slate-900 text-white"/>
                      <Button size="sm" variant="outline" disabled={quoteBusy || paymentBusy || !cloudSessionId || Boolean(paymentOrder)} onClick={()=>void refreshPricingQuote(cloudSessionId)}>{quoteBusy?"Đang kiểm tra…":"Áp dụng"}</Button>
                    </div>
                    {pricingQuote && <div className="mt-2 space-y-1 text-xs text-white/70">
                      <div className="flex justify-between"><span>Phí gốc</span><span>{formatCurrency(pricingQuote.baseAmount)}</span></div>
                      {pricingQuote.discountAmount > 0 && <div className="flex justify-between text-emerald-300"><span>Ưu đãi{pricingQuote.promotionCode ? ` · ${pricingQuote.promotionCode}` : ""}</span><span>−{formatCurrency(pricingQuote.discountAmount)}</span></div>}
                      {pricingQuote.discountAmount > 0 && <p className="text-[11px] text-white/60">{pricingQuote.promotionReason || "Ưu đãi đã được duyệt"} · duyệt bởi {pricingQuote.approvedById ? `tài khoản #${pricingQuote.approvedById}` : "Super Admin"}</p>}
                      <div className="flex justify-between border-t border-white/10 pt-1 font-bold text-white"><span>Phải thu</span><span>{formatCurrency(pricingQuote.totalAmount)}</span></div>
                    </div>}
                    {paymentOrder && <p className="mt-2 text-[11px] text-amber-200">Mức phí đã được khóa theo đơn thanh toán; không thể đổi mã trong cùng phiên.</p>}
                  </div>
                  <div className="mb-4 rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 text-xs leading-relaxed text-amber-100">
                    {paymentModeLoading && <p role="status">Đang tải phương thức thanh toán của bãi…</p>}
                    {paymentModeError && <p role="alert" className="text-red-200">{paymentModeError}</p>}
                    {paymentStatusSyncError && <p role="status" className="mt-2 text-amber-200" data-testid="status-payment-sync-error">{paymentStatusSyncError}</p>}
                    {!paymentModeLoading && !paymentModeError && !lotPaymentMode && <p role="alert" className="text-red-200">Chưa có cấu hình thanh toán hợp lệ cho bãi.</p>}
                    {(lotPaymentMode === "qr" || lotPaymentMode === "cash_qr") && !qrProviderReady && <p role="alert" className="mt-1 font-semibold text-amber-200">QR được bật nhưng nhà cung cấp MoMo chưa sẵn sàng. Không thể tạo QR hay ghi nhận giao dịch giả.</p>}
                    {payMethod === "cash" && <p className="mt-1">Tiền mặt được bật cho bãi này. Không tạo giao dịch điện tử; hãy xử lý theo quy trình thu tiền mặt tại bãi.</p>}
                    {!cloudSessionId && <p>Phiên xe chưa đồng bộ lên máy chủ, nên không thể tạo QR trực tuyến.</p>}
                    {paymentError && <p role="alert" className="mt-2 text-red-200" data-testid="status-cash-payment-error">{paymentError}</p>}
                    {paymentNotice && <div role="status" className="mt-2 rounded-lg border border-emerald-300/30 bg-emerald-300/10 p-2 text-emerald-100" data-testid="status-cash-payment-already-processed">
                      <p>{paymentNotice}</p>
                      {cashShiftSnapshot && <p className="mt-1 text-xs text-emerald-100/80" data-testid="text-cash-shift-refreshed">
                        {cashShiftSnapshot.shift
                          ? `Ca #${cashShiftSnapshot.shift.id} · ${cashShiftSnapshot.cash.transactionCount} giao dịch tiền mặt · ${formatCurrency(cashShiftSnapshot.cash.amount)}`
                          : "Ca của bạn hiện không mở; không ghi nhận khoản thu vào ca hiện tại."}
                      </p>}
                      {cashShiftRefreshError && <p className="mt-1 text-xs text-amber-200" data-testid="status-cash-shift-refresh-error">{cashShiftRefreshError}</p>}
                    </div>}
                    {paymentOrder?.qrCode?.qrPayload && paymentOrder.status === "pending" && (
                      <div className="mt-3 flex flex-col items-center gap-2 rounded-xl bg-white p-3 text-slate-900">
                        <QRCodeSVG value={paymentOrder.qrCode.qrPayload} size={180} level="M" />
                        <span className="text-xs font-semibold">Mã {paymentOrder.orderReference} · {formatCurrency(paymentOrder.amount)}</span>
                        <span className="text-[11px]">Hết hạn {format(new Date(paymentOrder.expiresAt), "HH:mm:ss dd/MM")}</span>
                        {paymentOrder.driverPaymentToken ? <a
                          className="text-sm font-semibold text-primary underline underline-offset-4"
                          href={`${import.meta.env.BASE_URL}pay/${paymentOrder.driverPaymentToken}`}
                          target="_blank"
                          rel="noreferrer"
                        >Mở trang thanh toán cho tài xế</a> : null}
                      </div>
                    )}
                    {paymentOrder?.status === "succeeded" && !paymentNotice && <p role="status" className="mt-2 font-bold text-emerald-300">{paymentOrder.amount === 0 ? "Số dư bằng 0 đã được ghi nhận; không phát sinh khoản thu. Có thể tiếp tục xác nhận quyền ra." : payMethod === "cash" ? "Đã ghi nhận tiền mặt. Có thể tiếp tục xác nhận quyền ra." : "MoMo đã xác nhận giao dịch. Hãy tiếp tục quy trình xác nhận ra bãi."}</p>}
                    {paymentOrder && paymentOrder.status !== "pending" && paymentOrder.status !== "succeeded" && <p role="status" className="mt-2 font-bold text-red-200">Yêu cầu thanh toán: {paymentOrder.status}</p>}
                  </div>
                  {paymentOrder?.status === "succeeded" && cloudSessionId && (
                    <section className="mt-3 rounded-lg border border-white/15 p-3 text-left text-xs text-white">
                      <div className="font-bold">Bước 4 · Cho xe ra</div>
                      <p className="mt-1 text-white/60">Bấm “Mở barie cho xe ra”: làn có chương trình mở barie tại bãi thì barie tự mở; làn mở bằng tay thì nhân viên mở barie tại chốt.</p>
                      {!exitAuthorization && <div className="mt-2 flex gap-2">
                        <select value={selectedGateId ?? ""} onChange={(event) => setSelectedGateId(Number(event.target.value) || null)} className="min-w-0 flex-1 rounded bg-slate-800 px-2 py-2">
                          <option value="">Chọn cổng/làn đã cấu hình</option>
                          {exitGates.map((gate) => <option key={gate.id} value={gate.id}>{gate.name} · {gate.laneKey}</option>)}
                        </select>
                        <Button size="sm" onClick={requestExitAuthorization} disabled={exitBusy || !selectedGateId}>Cấp quyền ra</Button>
                      </div>}
                      {exitAuthorization && <div className="mt-2 space-y-2">
                        <div className="font-semibold">{({ pending_manual_review: "Chờ quản lý bãi duyệt (chưa xác minh đủ thanh toán)", manual_approved: "Đã duyệt · mở barie cho xe ra", barrier_open_confirmed: "Barie đã mở · chờ xe qua", vehicle_passed: "Xe đã qua", completed: "Hoàn tất lượt xe", denied: "Bị từ chối", device_error: "Lỗi thiết bị · chờ quản lý kiểm tra" } as Record<string, string>)[exitAuthorization.status] ?? exitAuthorization.status} · Cổng #{exitAuthorization.gateId}</div>
                        <BarrierStatus result={exitBarrier} />
                        {exitAuthorization.status === "pending_manual_review" && ["lot_admin", "super_admin"].includes(user?.role ?? "") && <Button size="sm" onClick={() => runManualExitStep("approve")} disabled={exitBusy}>Quản lý duyệt</Button>}
                        {exitAuthorization.status === "manual_approved" && <div className="flex gap-2">
                          <Button size="sm" onClick={() => runManualExitStep("barrier-open")} disabled={exitBusy}>Mở barie cho xe ra</Button>
                          <Button size="sm" variant="destructive" onClick={() => runManualExitStep("device-error")} disabled={exitBusy}>Ghi lỗi thiết bị</Button>
                        </div>}
                        {exitAuthorization.status === "barrier_open_confirmed" && <Button size="sm" onClick={() => runManualExitStep("vehicle-passed")} disabled={exitBusy}>Xác nhận xe đã qua</Button>}
                        {exitAuthorization.status === "device_error" && ["lot_admin", "super_admin"].includes(user?.role ?? "") && <Button size="sm" onClick={() => runManualExitStep("review-device")} disabled={exitBusy}>Kiểm tra rồi đưa lại vào hàng chờ</Button>}
                        {["vehicle_passed", "completed"].includes(exitAuthorization.status) && <Button size="sm" onClick={resetAll} className="bg-emerald-600 text-white" data-testid="button-exit-next-vehicle">Xong · Xe tiếp theo</Button>}
                        {exitAuthorization.events?.map((event, index) => <div key={`${event.eventType}-${index}`} className="text-white/50">{event.eventType} · {event.reason ?? "—"}</div>)}
                      </div>}
                    </section>
                  )}
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => setPhase("found")} variant="outline" className="border-white/20 text-white/70 hover:bg-white/10"><X className="w-3.5 h-3.5" /></Button>
                    {paymentModeLoading || paymentModeError || !lotPaymentMode ? (
                      <Button size="sm" disabled className="flex-1">Đang chờ cấu hình thanh toán</Button>
                    ) : pricingQuote?.totalAmount === 0 && paymentOrder?.status !== "succeeded" ? (
                      <Button size="sm" onClick={recordZeroBalance} disabled={paymentBusy || !cloudSessionId} className="flex-1 bg-emerald-700 text-white">
                        {paymentBusy ? "Đang ghi nhận…" : pricingQuote?.monthlyPass?.allowed ? "Xác nhận xe vé tháng (không thu tiền)" : "Xác nhận không thu tiền"}
                      </Button>
                    ) : !pricingQuote || pricingQuote.sessionId !== cloudSessionId ? (
                      <Button size="sm" disabled className="flex-1">{quoteBusy ? "Đang tính phí…" : "Chờ báo giá máy chủ"}</Button>
                    ) : paymentOrder?.status === "pending" && payMethod === "qr" ? (
                      <Button size="sm" onClick={refreshPaymentOrder} disabled={paymentBusy} className="flex-1 bg-blue-600 text-white">
                        <RefreshCw className={`w-3.5 h-3.5 mr-1 ${paymentBusy ? "animate-spin" : ""}`} />Kiểm tra MoMo
                      </Button>
                    ) : payMethod === "cash" ? (
                      <Button size="sm" onClick={confirmCashPayment} disabled={paymentBusy || !cloudSessionId || !pricingQuote || Boolean(paymentOrder?.status === "succeeded")} className="flex-1 bg-amber-600 text-white">
                        {paymentOrder?.status === "succeeded" ? "Đã ghi nhận tiền mặt" : paymentBusy ? "Đang ghi nhận…" : "Xác nhận đã thu tiền mặt"}
                      </Button>
                    ) : !qrProviderReady ? (
                      <Button size="sm" disabled className="flex-1">QR chưa sẵn sàng</Button>
                    ) : (
                      <Button size="sm" onClick={createQrPayment} disabled={paymentBusy || payMethod !== "qr" || !cloudSessionId || !pricingQuote || Boolean(paymentOrder?.status === "succeeded")} className="flex-1 bg-blue-600 text-white">
                        {paymentBusy ? <RefreshCw className="w-3.5 h-3.5 mr-1 animate-spin" /> : <QrCode className="w-3.5 h-3.5 mr-1" />}
                        {paymentOrder?.status === "succeeded" ? "Đã xác minh" : paymentBusy ? "Đang tạo QR" : "Tạo QR MoMo"}
                    </Button>
                    )}
                  </div>
                </div>
              </motion.div>
            )}

            {phase === "notfound" && (
              <motion.div key="notfound" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                className="absolute inset-x-5 bottom-12 flex items-center justify-between gap-4 rounded-xl border border-amber-500/30 bg-slate-950/90 p-4">
                <div className="flex items-start gap-3">
                  <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
                  <div>
                    <div className="text-sm font-bold text-amber-300">Không tìm thấy phiên xe đang hoạt động</div>
                    <p className="mt-1 text-xs text-white/60">Kiểm tra hoặc sửa biển số phía trên. Hệ thống sẽ không cho xe ra nếu chưa khớp phiên.</p>
                  </div>
                </div>
                <Button size="sm" onClick={resetAll} variant="outline" className="shrink-0 border-white/20 text-white/70">Hủy lượt</Button>
              </motion.div>
            )}
          </AnimatePresence>

          <div className="absolute bottom-3 left-4 flex items-center gap-1.5 text-[10px] font-mono text-blue-400/70">
            <LogOut className="w-3 h-3" /> CỔNG RA
          </div>
        </div>

        {/* Nhập tay */}
        <div className="bg-card border border-border rounded-2xl p-5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
            <Keyboard className="w-4 h-4 text-muted-foreground" />
            <h3 className="font-bold text-foreground text-sm">Tìm Kiếm Biển Số Thủ Công</h3>
            </div>
            <Button type="button" variant="ghost" size="sm" onClick={() => setManualOpen((open) => !open)}>
              {manualOpen ? "Đóng" : "Tìm biển số"}
            </Button>
          </div>
          {manualOpen && <div className="mt-4 flex gap-3">
            <Input data-testid="lane-manual-plate" value={manualInput} onChange={e => setManualInput(e.target.value.toUpperCase())}
              placeholder="VD: 29A-12345" maxLength={14}
              className="font-mono text-lg font-bold tracking-widest uppercase text-center flex-1"
              onKeyDown={e => e.key === "Enter" && submitManual()} />
            <Button onClick={submitManual} disabled={manualInput.trim().length < 7} className="bg-blue-500 hover:bg-blue-600 font-bold">
              <Edit2 className="w-4 h-4 mr-1" />Tra Cứu
            </Button>
          </div>}
        </div>

        {/* Lịch sử đầy đủ đã có tại Tra cứu xe & lượt gửi; không lặp danh sách tại trang xe ra. */}
        {false && <div className="bg-card border border-border rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-border flex items-center justify-between">
            <h3 className="font-bold text-foreground text-sm">Lịch Sử Lượt Xe Đã Hoàn Tất Hôm Nay</h3>
            <span className="text-xs text-muted-foreground">{history.length} lần</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-secondary/50 text-muted-foreground uppercase tracking-wider text-xs border-b border-border">
                <tr>
                  <th className="px-5 py-3 text-left">Biển Số</th>
                  <th className="px-5 py-3 text-left">Loại</th>
                  <th className="px-5 py-3 text-left">Thời Gian</th>
                  <th className="px-5 py-3 text-left">Phí</th>
                  <th className="px-5 py-3 text-left">T.Toán</th>
                  <th className="px-5 py-3 text-left">Ra Lúc</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                <AnimatePresence initial={false}>
                  {history.map(r => (
                    <motion.tr key={r.id} initial={{ opacity: 0, backgroundColor: "hsl(var(--primary)/0.1)" }} animate={{ opacity: 1, backgroundColor: "transparent" }} className="hover:bg-secondary/30 transition-colors">
                      <td className="px-5 py-3 font-black font-mono text-base text-foreground">{r.plate}</td>
                      <td className="px-5 py-3 text-muted-foreground">{r.type === "motorbike" ? "🏍️" : r.type === "car" ? "🚗" : "🚛"}</td>
                      <td className="px-5 py-3 text-muted-foreground">{Math.floor(r.mins/60)}h{r.mins%60}m</td>
                      <td className="px-5 py-3 font-black text-yellow-400">{formatCurrency(r.fee)}</td>
                      <td className="px-5 py-3">
                        <span className="text-xs px-2 py-0.5 rounded-full font-bold bg-secondary text-muted-foreground capitalize">
                          {r.method === "qr" ? "QR" : r.method === "cash" ? "Tiền Mặt" : r.method === "card" ? "Thẻ" : "Ví"}
                        </span>
                      </td>
                      <td className="px-5 py-3 font-mono text-muted-foreground text-sm">{r.time}</td>
                    </motion.tr>
                  ))}
                </AnimatePresence>
                {history.length === 0 && (
                  <tr><td colSpan={6} className="px-5 py-8 text-center text-sm text-muted-foreground">Chưa có lượt xe nào được xác nhận thanh toán.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>}
      </div>

      {/* ══ Cột phải: Thống kê doanh thu (đang ẩn) ══ */}
      <div className="hidden">
        {/* Thống kê tổng */}
        {false && <div className="bg-card border border-border rounded-2xl p-5">
          <div className="flex items-center gap-2 mb-4">
            <TrendingUp className="w-4 h-4 text-yellow-400" />
            <h3 className="font-bold text-foreground text-sm">Doanh Thu Đã Xác Nhận Hôm Nay</h3>
          </div>
          <div className="text-3xl font-black text-yellow-400 mb-4">{formatCurrency(stats.revenueToday)}</div>
          <div className="space-y-3">
            {[
              { label: "Lượt ra hôm nay", value: stats.exitToday.toLocaleString("vi"), color: "text-blue-400" },
              { label: "QR Code",          value: formatCurrency(stats.qrRevenue),       color: "text-blue-400"    },
              { label: "Tiền Mặt",         value: formatCurrency(stats.cashRevenue),     color: "text-yellow-400"  },
              { label: "Thẻ Ngân Hàng",    value: formatCurrency(stats.cardRevenue),     color: "text-violet-400"  },
              { label: "Ví Điện Tử",       value: formatCurrency(stats.walletRevenue),   color: "text-emerald-400" },
            ].map(s => (
              <div key={s.label} className="flex items-center justify-between border-b border-border/50 pb-2 last:border-0 last:pb-0">
                <span className="text-muted-foreground text-xs">{s.label}</span>
                <span className={`font-bold text-sm ${s.color}`}>{s.value}</span>
              </div>
            ))}
          </div>
        </div>}

        {/* Xe đang trong bãi */}
        {false && <div className="bg-card border border-border rounded-2xl p-5">
          <div className="flex items-center gap-2 mb-4">
            <Clock className="w-4 h-4 text-primary" />
            <h3 className="font-bold text-foreground text-sm">Xe Đang Trong Bãi ({activeVehicles.length})</h3>
          </div>
          <div className="space-y-2.5">
            {activeVehicles.map(v => {
              const enteredAt = new Date(v.entryTime);
              const m = differenceInMinutes(new Date(), enteredAt);
              const isLong = m > 180;
              return (
                <button key={v.localSessionId} onClick={() => { setManualInput(v.plateNumber); doScan(v.plateNumber); }} className="w-full text-left border border-border/40 hover:border-primary/40 hover:bg-primary/5 rounded-xl p-3 transition-all">
                  <div className="flex justify-between items-start">
                    <div>
                      <div className="font-black font-mono text-foreground text-sm">{v.plateNumber}</div>
                      <div className="text-[10px] text-muted-foreground mt-0.5">{v.vehicleType === "motorbike" ? "🏍️ Xe Máy" : v.vehicleType === "truck" ? "Xe tải" : "🚗 Ô Tô"} · Zone {v.zone ?? "—"}</div>
                    </div>
                    <div className="text-right">
                      <div className={`font-bold text-xs ${isLong ? "text-amber-400" : "text-muted-foreground"}`}>{Math.floor(m/60)}h{m%60}m</div>
                      <div className="max-w-32 text-[10px] text-muted-foreground">Phí sẽ được máy chủ tính khi xác minh phiên</div>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
          <p className="text-[10px] text-muted-foreground text-center mt-3">Nhấn vào xe để tự động quét</p>
        </div>}

        {/* Phương thức TT phân bổ */}
        <div className="bg-card border border-border rounded-2xl p-5">
          <div className="flex items-center gap-2 mb-4">
            <CreditCard className="w-4 h-4 text-primary" />
            <h3 className="font-bold text-foreground text-sm">Phân Bổ Thanh Toán</h3>
          </div>
          <div className="space-y-3">
            {[
              { label: "QR Code", value: stats.qrRevenue, color: "bg-blue-400" },
              { label: "Tiền Mặt", value: stats.cashRevenue, color: "bg-yellow-400" },
              { label: "Thẻ Ngân Hàng", value: stats.cardRevenue, color: "bg-violet-400" },
              { label: "Ví Điện Tử", value: stats.walletRevenue, color: "bg-emerald-400" },
            ].filter(p => p.value > 0).map(p => (
              <div key={p.label}>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-muted-foreground">{p.label}</span>
                  <span className="font-bold text-foreground">{Math.round(p.value / stats.revenueToday * 100)}%</span>
                </div>
                <div className="h-1.5 bg-secondary rounded-full overflow-hidden">
                  <div className={`h-full ${p.color} rounded-full`} style={{ width: `${Math.round(p.value / stats.revenueToday * 100)}%` }} />
                </div>
              </div>
            ))}
            {stats.revenueToday === 0 && <p className="text-xs text-muted-foreground">Chưa có khoản thu được xác nhận hôm nay.</p>}
          </div>
        </div>
      </div>
    </div>
    </>}
    </>
  );
}
