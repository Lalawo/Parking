/**
 * Parking 360 BI model.
 *
 * Turns raw parking records into one "fact" row per parking session (a vehicle entering a lot), enriched with
 * every dimension people slice by: month, day, hour, weekday, partner, province/city, site, zone, vehicle type,
 * customer segment (monthly pass holder or visitor) and payment method. Every report, the on-screen pivot and the
 * Excel workbook are built from these facts, so all numbers agree with each other.
 *
 * Pure functions only (no database access), so the rules can be unit tested.
 */

export type LotDim = {
  id: number;
  name: string;
  siteCode: string | null;
  city: string;
  siteType: string;
  status: string;
  partnerId: number;
  partnerName: string;
  partnerCode?: string | null;
  address?: string | null;
  parkingMode?: string | null;
  deploymentMode?: string | null;
  paymentMode?: string | null;
  /** Parking Lot Type from the applied Parking Model (falls back to the site type label). */
  lotTypeName?: string | null;
  /** Lane Type of the lot from the applied Parking Model (e.g. "1 IN + 1 OUT"). */
  laneModeName?: string | null;
  modelCode?: string | null;
  entryLaneCount?: number;
  exitLaneCount?: number;
  capacity: number;
  carCapacity: number;
  motorbikeCapacity: number;
};

export type SessionIn = {
  id: number;
  plateNumber: string;
  vehicleType: string;
  lotId: number;
  zone: string | null;
  entryTime: Date;
  exitTime: Date | null;
  duration: number | null;
  fee: string | number | null;
  paymentMethod: string | null;
  status: string;
  operatorId?: number | null;
  entryGateId?: number | null;
  exitGateId?: number | null;
};

export type PaymentIn = { sessionId: number; amount: string | number; status: string };

/** One lane (gate) of a lot: the "trạm" a vehicle passes. */
export type GateDim = { id: number; lotId: number; name: string; laneKey: string | null; gateType: string; status: string };

export type TransactionIn = {
  id: number;
  sessionId: number;
  lotId: number;
  amount: string | number;
  paymentMethod: string;
  status: string;
  createdAt: Date;
  refundedAt: Date | null;
  failureReason: string | null;
  providerPaymentId?: string | null;
  paymentOrderId: number | null;
  operatorShiftId: number | null;
  cashierName: string | null;
};

export const GATE_TYPE_LABELS: Record<string, string> = { entry: "Làn vào", exit: "Làn ra", both: "Làn hai chiều" };
/** Site types of a lot (Cấu hình bãi), used when the lot has no Parking Model with a Parking Lot Type yet. */
export const SITE_TYPE_LABELS: Record<string, string> = {
  residential: "Khu dân cư / Chung cư", shopping_mall: "Trung tâm thương mại", university: "Trường học", factory: "Nhà máy / Khu công nghiệp",
  hospital: "Bệnh viện", airport: "Sân bay", bus_terminal: "Bến xe", hotel: "Khách sạn", urban_parking: "Bãi đô thị",
  independent_parking_lot: "Bãi giữ xe độc lập", other: "Khác",
};

/** "Bãi xe bệnh viện" → "Bệnh viện": the short Vietnamese name of a Parking Lot Type for reports. */
export function shortLotTypeName(nameVi: string) {
  const short = nameVi.replace(/^Bãi (đỗ |giữ )?xe\s+/i, "").trim();
  return short ? short.charAt(0).toUpperCase() + short.slice(1) : nameVi;
}

export type PassIn = {
  id: number;
  ticketNumber: string;
  lotId: number;
  plateNumber: string;
  vehicleType: string;
  customerId: number | null;
  ownerName?: string | null;
  ownerPhone?: string | null;
  parkingUserType: string | null;
  apartmentCode: string | null;
  department: string | null;
  cardNumber: string | null;
  monthlyFee: string | number | null;
  startsAt: string | null;
  expiresAt: string | null;
  membershipStatus: string | null;
  status: string;
  paymentStatus: string;
};

export type VehicleIn = { plateNumber: string; customerId: number | null; brand: string | null; model: string | null; color: string | null };

export type Segment = "monthly" | "visitor";

export type Fact = {
  sessionId: number;
  year: number;
  quarter: string;
  month: string;
  day: string;
  hour: number;
  /** 0 = Monday … 6 = Sunday */
  weekday: number;
  dayType: "weekday" | "weekend";
  timeBand: string;
  partnerId: number;
  partnerCode: string | null;
  partnerName: string;
  city: string;
  lotId: number;
  siteCode: string;
  lotName: string;
  lotAddress: string | null;
  siteType: string;
  parkingMode: string | null;
  lotCapacity: number;
  lotTypeName: string;
  laneModeName: string;
  parkingModel: string | null;
  deploymentMode: string | null;
  zone: string;
  entryLane: string | null;
  entryLaneType: string | null;
  exitLane: string | null;
  exitLaneType: string | null;
  operatorName: string | null;
  vehicleType: string;
  plateNumber: string;
  plateKey: string;
  brand: string | null;
  vehicleModel: string | null;
  color: string | null;
  customerId: number | null;
  segment: Segment;
  passTicketNumber: string | null;
  passUserType: string | null;
  passUnit: string | null;
  passMonthlyFee: number | null;
  passExpiresAt: string | null;
  exitDay: string | null;
  exitHour: number | null;
  durationBand: string;
  overnight: boolean;
  entryTime: Date;
  exitTime: Date | null;
  durationMinutes: number | null;
  fee: number;
  paid: number;
  paymentMethod: string;
  status: string;
};

/** Dimensions a cube row is keyed by. Kept small so the cube stays compact enough to ship to the browser. */
export const CUBE_DIMENSIONS = ["month", "partnerId", "city", "lotType", "laneMode", "lotId", "zone", "vehicleType", "segment", "paymentMethod"] as const;
export type CubeDimension = typeof CUBE_DIMENSIONS[number];

export type CubeRow = {
  month: string;
  partnerId: number;
  city: string;
  lotType: string;
  laneMode: string;
  lotId: number;
  zone: string;
  vehicleType: string;
  segment: Segment;
  paymentMethod: string;
  entries: number;
  exits: number;
  active: number;
  fee: number;
  paid: number;
  durationSum: number;
  durationCount: number;
};

export type PassState = "active" | "expiring" | "expired" | "scheduled" | "cancelled";

export type PassRow = PassIn & {
  state: PassState;
  plateKey: string;
  lotName: string;
  siteCode: string;
  partnerName: string;
  city: string;
  entriesInPeriod: number;
  lastEntry: Date | null;
};

export type VehicleRow = {
  plateKey: string;
  plateNumber: string;
  vehicleType: string;
  customerId: number | null;
  brand: string | null;
  model: string | null;
  color: string | null;
  segment: Segment;
  activePass: string | null;
  lots: number;
  lotNames: string;
  entries: number;
  monthlyEntries: number;
  visitorEntries: number;
  totalMinutes: number;
  paid: number;
  firstEntry: Date;
  lastEntry: Date;
};

export type LotRow = LotDim & {
  lotType: string;
  laneMode: string;
  entries: number;
  exits: number;
  active: number;
  uniqueVehicles: number;
  monthlyEntries: number;
  visitorEntries: number;
  fee: number;
  paid: number;
  avgMinutes: number | null;
  passesActive: number;
  passesExpiring: number;
  passesExpired: number;
  passValue: number;
  /** Entries per capacity space in the period (turnover). */
  turnover: number | null;
};

export const VN_OFFSET_MS = 7 * 3_600_000;
export const compactPlate = (value: unknown) => String(value ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "");
const num = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

/** Vietnam has no daylight saving, so a fixed +7 h offset gives exact local calendar parts. */
export function vnParts(date: Date) {
  const local = new Date(date.getTime() + VN_OFFSET_MS);
  const iso = local.toISOString();
  return {
    month: iso.slice(0, 7),
    day: iso.slice(0, 10),
    hour: local.getUTCHours(),
    weekday: (local.getUTCDay() + 6) % 7,
  };
}

/** All months (YYYY-MM) between two calendar days, inclusive. */
export function monthsBetween(fromDay: string, toDay: string): string[] {
  const months: string[] = [];
  let [year, month] = fromDay.slice(0, 7).split("-").map(Number);
  const [endYear, endMonth] = toDay.slice(0, 7).split("-").map(Number);
  while (year < endYear || (year === endYear && month <= endMonth)) {
    months.push(`${year}-${String(month).padStart(2, "0")}`);
    month += 1;
    if (month > 12) { month = 1; year += 1; }
    if (months.length > 240) break;
  }
  return months;
}

const addDays = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** Time-of-day band of an entry (Vietnam time). */
export function timeBand(hour: number) {
  if (hour < 6) return "Đêm (0–6h)";
  if (hour < 9) return "Sáng sớm (6–9h)";
  if (hour < 12) return "Sáng (9–12h)";
  if (hour < 14) return "Trưa (12–14h)";
  if (hour < 17) return "Chiều (14–17h)";
  if (hour < 20) return "Tối (17–20h)";
  return "Khuya (20–24h)";
}

/** Parking-duration band, for "how long do people stay" analysis. */
export function durationBand(minutes: number | null) {
  if (minutes === null) return "Đang gửi";
  if (minutes < 30) return "< 30 phút";
  if (minutes < 60) return "30–60 phút";
  if (minutes < 120) return "1–2 giờ";
  if (minutes < 240) return "2–4 giờ";
  if (minutes < 480) return "4–8 giờ";
  if (minutes < 1440) return "8–24 giờ";
  return "> 24 giờ";
}

export function passState(pass: Pick<PassIn, "startsAt" | "expiresAt" | "membershipStatus" | "status">, today: string): PassState {
  const membership = (pass.membershipStatus ?? "").toLowerCase();
  if (pass.status === "cancelled" || ["cancelled", "suspended", "terminated"].includes(membership)) return "cancelled";
  if (pass.startsAt && pass.startsAt > today) return "scheduled";
  if (pass.expiresAt && pass.expiresAt < today) return "expired";
  if (pass.expiresAt && pass.expiresAt <= addDays(today, 7)) return "expiring";
  return "active";
}

const passCoversDay = (pass: PassIn, day: string) =>
  pass.status !== "cancelled"
  && (!pass.startsAt || pass.startsAt <= day)
  && (!pass.expiresAt || pass.expiresAt >= day);

export const lotTypeOf = (lot: LotDim) => lot.lotTypeName || SITE_TYPE_LABELS[lot.siteType] || lot.siteType;
export const laneModeOf = (lot: LotDim) => lot.laneModeName
  || (lot.entryLaneCount !== undefined && lot.exitLaneCount !== undefined ? `${lot.entryLaneCount} IN + ${lot.exitLaneCount} OUT` : "Chưa cấu hình");
const gateLabel = (gate: GateDim | undefined) => gate ? (gate.laneKey && gate.laneKey !== gate.name ? `${gate.name} (${gate.laneKey})` : gate.name) : null;

export type BuildInput = {
  lots: LotDim[];
  sessions: SessionIn[];
  payments: PaymentIn[];
  gates?: GateDim[];
  transactions?: TransactionIn[];
  /** User names by id, for operators. */
  users?: Map<number, string>;
  passes: PassIn[];
  vehicles: VehicleIn[];
  /** Reporting period as Vietnam calendar days. */
  fromDay: string;
  toDay: string;
  today: string;
};

export function buildParking360(input: BuildInput) {
  const lotById = new Map(input.lots.map((lot) => [lot.id, lot]));
  const paidBySession = new Map<number, number>();
  for (const payment of input.payments) {
    if (payment.status !== "succeeded") continue;
    paidBySession.set(payment.sessionId, (paidBySession.get(payment.sessionId) ?? 0) + num(payment.amount));
  }
  const passesByLotPlate = new Map<string, PassIn[]>();
  for (const pass of input.passes) {
    const key = `${pass.lotId}|${compactPlate(pass.plateNumber)}`;
    const list = passesByLotPlate.get(key) ?? [];
    list.push(pass);
    passesByLotPlate.set(key, list);
  }
  const vehicleByPlate = new Map(input.vehicles.map((vehicle) => [compactPlate(vehicle.plateNumber), vehicle]));
  const gateById = new Map((input.gates ?? []).map((gate) => [gate.id, gate]));

  const facts: Fact[] = [];
  for (const session of input.sessions) {
    const lot = lotById.get(session.lotId);
    if (!lot) continue;
    const parts = vnParts(session.entryTime);
    const plateKey = compactPlate(session.plateNumber);
    const pass = (passesByLotPlate.get(`${session.lotId}|${plateKey}`) ?? []).find((candidate) => passCoversDay(candidate, parts.day)) ?? null;
    const vehicle = vehicleByPlate.get(plateKey);
    const durationMinutes = session.status === "active" ? null
      : session.duration ?? (session.exitTime ? Math.round((session.exitTime.getTime() - session.entryTime.getTime()) / 60_000) : null);
    const exitParts = session.exitTime ? vnParts(session.exitTime) : null;
    const [year, monthNumber] = parts.month.split("-").map(Number);
    facts.push({
      sessionId: session.id,
      year,
      quarter: `Q${Math.ceil(monthNumber / 3)}/${year}`,
      ...parts,
      dayType: parts.weekday >= 5 ? "weekend" : "weekday",
      timeBand: timeBand(parts.hour),
      partnerId: lot.partnerId,
      partnerCode: lot.partnerCode ?? null,
      partnerName: lot.partnerName,
      city: lot.city,
      lotId: lot.id,
      siteCode: lot.siteCode ?? `LOT-${lot.id}`,
      lotName: lot.name,
      lotAddress: lot.address ?? null,
      siteType: lot.siteType,
      parkingMode: lot.parkingMode ?? null,
      lotCapacity: lot.capacity,
      lotTypeName: lotTypeOf(lot),
      laneModeName: laneModeOf(lot),
      parkingModel: lot.modelCode ?? lot.parkingMode ?? null,
      deploymentMode: lot.deploymentMode ?? null,
      zone: session.zone?.trim() || "Chưa phân khu",
      entryLane: gateLabel(gateById.get(session.entryGateId ?? -1)),
      entryLaneType: session.entryGateId && gateById.has(session.entryGateId) ? GATE_TYPE_LABELS[gateById.get(session.entryGateId)!.gateType] ?? gateById.get(session.entryGateId)!.gateType : null,
      exitLane: gateLabel(gateById.get(session.exitGateId ?? -1)),
      exitLaneType: session.exitGateId && gateById.has(session.exitGateId) ? GATE_TYPE_LABELS[gateById.get(session.exitGateId)!.gateType] ?? gateById.get(session.exitGateId)!.gateType : null,
      operatorName: session.operatorId ? input.users?.get(session.operatorId) ?? `#${session.operatorId}` : null,
      vehicleType: session.vehicleType,
      plateNumber: session.plateNumber,
      plateKey,
      brand: vehicle?.brand ?? null,
      vehicleModel: vehicle?.model ?? null,
      color: vehicle?.color ?? null,
      customerId: pass?.customerId ?? vehicle?.customerId ?? null,
      segment: pass ? "monthly" : "visitor",
      passTicketNumber: pass?.ticketNumber ?? null,
      passUserType: pass?.parkingUserType ?? null,
      passUnit: pass ? pass.apartmentCode ?? pass.department ?? null : null,
      passMonthlyFee: pass?.monthlyFee === null || pass?.monthlyFee === undefined ? null : num(pass.monthlyFee),
      passExpiresAt: pass?.expiresAt ?? null,
      exitDay: exitParts?.day ?? null,
      exitHour: exitParts?.hour ?? null,
      durationBand: durationBand(durationMinutes),
      overnight: !!exitParts && exitParts.day !== parts.day,
      entryTime: session.entryTime,
      exitTime: session.exitTime,
      durationMinutes,
      fee: num(session.fee),
      paid: paidBySession.get(session.id) ?? 0,
      paymentMethod: pass ? "monthly_pass" : session.paymentMethod ?? (session.status === "active" ? "pending" : "unknown"),
      status: session.status,
    });
  }

  // Cube: one row per combination of dimensions actually present.
  const cubeMap = new Map<string, CubeRow>();
  for (const fact of facts) {
    const key = [fact.month, fact.partnerId, fact.city, fact.lotTypeName, fact.laneModeName, fact.lotId, fact.zone, fact.vehicleType, fact.segment, fact.paymentMethod].join("\u0001");
    let row = cubeMap.get(key);
    if (!row) {
      row = {
        month: fact.month, partnerId: fact.partnerId, city: fact.city, lotType: fact.lotTypeName, laneMode: fact.laneModeName, lotId: fact.lotId, zone: fact.zone,
        vehicleType: fact.vehicleType, segment: fact.segment, paymentMethod: fact.paymentMethod,
        entries: 0, exits: 0, active: 0, fee: 0, paid: 0, durationSum: 0, durationCount: 0,
      };
      cubeMap.set(key, row);
    }
    row.entries += 1;
    if (fact.status === "completed") row.exits += 1;
    if (fact.status === "active") row.active += 1;
    row.fee += fact.fee;
    row.paid += fact.paid;
    if (fact.durationMinutes !== null && fact.status === "completed") { row.durationSum += fact.durationMinutes; row.durationCount += 1; }
  }
  const cube = [...cubeMap.values()].sort((a, b) => a.month.localeCompare(b.month) || a.lotId - b.lotId);

  // Monthly passes with their state today and their use within the period.
  const entriesByPass = new Map<string, { count: number; last: Date | null }>();
  for (const fact of facts) {
    if (!fact.passTicketNumber) continue;
    const current = entriesByPass.get(fact.passTicketNumber) ?? { count: 0, last: null };
    current.count += 1;
    if (!current.last || fact.entryTime > current.last) current.last = fact.entryTime;
    entriesByPass.set(fact.passTicketNumber, current);
  }
  const passes: PassRow[] = input.passes.filter((pass) => lotById.has(pass.lotId)).map((pass) => {
    const lot = lotById.get(pass.lotId)!;
    const usage = entriesByPass.get(pass.ticketNumber);
    return {
      ...pass,
      state: passState(pass, input.today),
      plateKey: compactPlate(pass.plateNumber),
      lotName: lot.name,
      siteCode: lot.siteCode ?? `LOT-${lot.id}`,
      partnerName: lot.partnerName,
      city: lot.city,
      entriesInPeriod: usage?.count ?? 0,
      lastEntry: usage?.last ?? null,
    };
  }).sort((a, b) => a.lotName.localeCompare(b.lotName) || (a.expiresAt ?? "").localeCompare(b.expiresAt ?? ""));

  // Pass value per month: the monthly fee counted once for every month a pass is valid within the period.
  const periodMonths = monthsBetween(input.fromDay, input.toDay);
  const passValueByLotMonth = new Map<string, number>();
  const passesValidByLotMonth = new Map<string, number>();
  for (const pass of passes) {
    if (pass.state === "cancelled") continue;
    for (const month of periodMonths) {
      const monthStart = `${month}-01`;
      const monthEnd = `${month}-31`;
      if ((pass.startsAt && pass.startsAt > monthEnd) || (pass.expiresAt && pass.expiresAt < monthStart)) continue;
      const key = `${pass.lotId}|${month}`;
      passValueByLotMonth.set(key, (passValueByLotMonth.get(key) ?? 0) + num(pass.monthlyFee));
      passesValidByLotMonth.set(key, (passesValidByLotMonth.get(key) ?? 0) + 1);
    }
  }

  // Lot (site) summary.
  const lotRows: LotRow[] = input.lots.map((lot) => {
    const lotFacts = facts.filter((fact) => fact.lotId === lot.id);
    const completed = lotFacts.filter((fact) => fact.status === "completed" && fact.durationMinutes !== null);
    const lotPasses = passes.filter((pass) => pass.lotId === lot.id);
    const entries = lotFacts.length;
    return {
      ...lot,
      lotType: lotTypeOf(lot),
      laneMode: laneModeOf(lot),
      entries,
      exits: lotFacts.filter((fact) => fact.status === "completed").length,
      active: lotFacts.filter((fact) => fact.status === "active").length,
      uniqueVehicles: new Set(lotFacts.map((fact) => fact.plateKey)).size,
      monthlyEntries: lotFacts.filter((fact) => fact.segment === "monthly").length,
      visitorEntries: lotFacts.filter((fact) => fact.segment === "visitor").length,
      fee: lotFacts.reduce((sum, fact) => sum + fact.fee, 0),
      paid: lotFacts.reduce((sum, fact) => sum + fact.paid, 0),
      avgMinutes: completed.length ? Math.round(completed.reduce((sum, fact) => sum + (fact.durationMinutes ?? 0), 0) / completed.length) : null,
      passesActive: lotPasses.filter((pass) => pass.state === "active" || pass.state === "expiring").length,
      passesExpiring: lotPasses.filter((pass) => pass.state === "expiring").length,
      passesExpired: lotPasses.filter((pass) => pass.state === "expired").length,
      passValue: periodMonths.reduce((sum, month) => sum + (passValueByLotMonth.get(`${lot.id}|${month}`) ?? 0), 0),
      turnover: lot.capacity > 0 ? Math.round((entries / lot.capacity) * 100) / 100 : null,
    };
  }).sort((a, b) => a.partnerName.localeCompare(b.partnerName) || a.name.localeCompare(b.name));

  // Vehicle / customer view.
  const activePassByPlate = new Map<string, PassRow>();
  for (const pass of passes) {
    if (pass.state === "active" || pass.state === "expiring") activePassByPlate.set(pass.plateKey, pass);
  }
  const vehicleMap = new Map<string, VehicleRow & { lotSet: Set<string> }>();
  for (const fact of facts) {
    let row = vehicleMap.get(fact.plateKey);
    if (!row) {
      const vehicle = vehicleByPlate.get(fact.plateKey);
      const pass = activePassByPlate.get(fact.plateKey);
      row = {
        plateKey: fact.plateKey, plateNumber: fact.plateNumber, vehicleType: fact.vehicleType,
        customerId: fact.customerId, brand: vehicle?.brand ?? null, model: vehicle?.model ?? null, color: vehicle?.color ?? null,
        segment: pass ? "monthly" : "visitor", activePass: pass?.ticketNumber ?? null,
        lots: 0, lotNames: "", entries: 0, monthlyEntries: 0, visitorEntries: 0, totalMinutes: 0, paid: 0,
        firstEntry: fact.entryTime, lastEntry: fact.entryTime, lotSet: new Set(),
      };
      vehicleMap.set(fact.plateKey, row);
    }
    row.entries += 1;
    if (fact.segment === "monthly") row.monthlyEntries += 1; else row.visitorEntries += 1;
    row.totalMinutes += fact.durationMinutes ?? 0;
    row.paid += fact.paid;
    row.lotSet.add(fact.lotName);
    if (row.customerId === null && fact.customerId !== null) row.customerId = fact.customerId;
    if (fact.entryTime < row.firstEntry) row.firstEntry = fact.entryTime;
    if (fact.entryTime > row.lastEntry) row.lastEntry = fact.entryTime;
  }
  const vehicles: VehicleRow[] = [...vehicleMap.values()].map(({ lotSet, ...row }) => ({
    ...row, lots: lotSet.size, lotNames: [...lotSet].sort().join(", "),
  })).sort((a, b) => b.entries - a.entries || a.plateKey.localeCompare(b.plateKey));

  // Peak-hour heatmap: entries by weekday × hour.
  const heatmap = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));
  for (const fact of facts) heatmap[fact.weekday][fact.hour] += 1;

  // Monthly trend across the whole scope.
  const trend = periodMonths.map((month) => {
    const monthFacts = facts.filter((fact) => fact.month === month);
    let passValue = 0;
    let passesValid = 0;
    for (const lot of input.lots) {
      passValue += passValueByLotMonth.get(`${lot.id}|${month}`) ?? 0;
      passesValid += passesValidByLotMonth.get(`${lot.id}|${month}`) ?? 0;
    }
    return {
      month,
      entries: monthFacts.length,
      exits: monthFacts.filter((fact) => fact.status === "completed").length,
      monthlyEntries: monthFacts.filter((fact) => fact.segment === "monthly").length,
      visitorEntries: monthFacts.filter((fact) => fact.segment === "visitor").length,
      uniqueVehicles: new Set(monthFacts.map((fact) => fact.plateKey)).size,
      paid: monthFacts.reduce((sum, fact) => sum + fact.paid, 0),
      passValue,
      passesValid,
    };
  });

  const completedFacts = facts.filter((fact) => fact.status === "completed" && fact.durationMinutes !== null);
  const totals = {
    partners: new Set(input.lots.map((lot) => lot.partnerId)).size,
    lots: input.lots.length,
    entries: facts.length,
    exits: facts.filter((fact) => fact.status === "completed").length,
    active: facts.filter((fact) => fact.status === "active").length,
    uniqueVehicles: vehicleMap.size,
    monthlyEntries: facts.filter((fact) => fact.segment === "monthly").length,
    visitorEntries: facts.filter((fact) => fact.segment === "visitor").length,
    fee: facts.reduce((sum, fact) => sum + fact.fee, 0),
    paid: facts.reduce((sum, fact) => sum + fact.paid, 0),
    avgMinutes: completedFacts.length ? Math.round(completedFacts.reduce((sum, fact) => sum + (fact.durationMinutes ?? 0), 0) / completedFacts.length) : null,
    passesActive: passes.filter((pass) => pass.state === "active" || pass.state === "expiring").length,
    passesExpiring: passes.filter((pass) => pass.state === "expiring").length,
    passesExpired: passes.filter((pass) => pass.state === "expired").length,
    passValue: trend.reduce((sum, row) => sum + row.passValue, 0),
  };

  // Raw transactions: one row per payment record, carrying the dimensions of its parking session.
  const factBySession = new Map(facts.map((fact) => [fact.sessionId, fact]));
  const transactions = (input.transactions ?? []).map((transaction) => {
    const fact = factBySession.get(transaction.sessionId) ?? null;
    const lot = lotById.get(transaction.lotId);
    const parts = vnParts(transaction.createdAt);
    return {
      ...transaction,
      amount: num(transaction.amount),
      ...parts,
      year: Number(parts.month.slice(0, 4)),
      quarter: `Q${Math.ceil(Number(parts.month.slice(5, 7)) / 3)}/${parts.month.slice(0, 4)}`,
      partnerCode: lot?.partnerCode ?? null,
      partnerName: lot?.partnerName ?? null,
      city: lot?.city ?? null,
      siteCode: lot ? lot.siteCode ?? `LOT-${lot.id}` : null,
      lotName: lot?.name ?? null,
      lotTypeName: lot ? lotTypeOf(lot) : null,
      laneModeName: lot ? laneModeOf(lot) : null,
      parkingModel: lot ? lot.modelCode ?? lot.parkingMode ?? null : null,
      fact,
    };
  }).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

  // Lane catalogue: every lane of every lot in scope with its traffic in the period.
  const entriesByGate = new Map<number, number>();
  const exitsByGate = new Map<number, number>();
  for (const session of input.sessions) {
    if (session.entryGateId) entriesByGate.set(session.entryGateId, (entriesByGate.get(session.entryGateId) ?? 0) + 1);
    if (session.exitGateId) exitsByGate.set(session.exitGateId, (exitsByGate.get(session.exitGateId) ?? 0) + 1);
  }
  const lanes = (input.gates ?? []).filter((gate) => lotById.has(gate.lotId)).map((gate) => {
    const lot = lotById.get(gate.lotId)!;
    return {
      ...gate,
      gateTypeLabel: GATE_TYPE_LABELS[gate.gateType] ?? gate.gateType,
      partnerName: lot.partnerName, partnerCode: lot.partnerCode ?? null, city: lot.city, siteCode: lot.siteCode ?? `LOT-${lot.id}`, lotName: lot.name,
      lotTypeName: lotTypeOf(lot), laneModeName: laneModeOf(lot), parkingModel: lot.modelCode ?? lot.parkingMode ?? null,
      entries: entriesByGate.get(gate.id) ?? 0, exits: exitsByGate.get(gate.id) ?? 0,
    };
  }).sort((a, b) => a.lotName.localeCompare(b.lotName) || a.name.localeCompare(b.name));

  return { facts, cube, passes, lots: lotRows, vehicles, heatmap, trend, totals, months: periodMonths, transactions, lanes };
}

export type Parking360Model = ReturnType<typeof buildParking360>;

export const VEHICLE_TYPE_LABELS: Record<string, string> = {
  motorbike: "Xe máy", car: "Ô tô", truck: "Xe tải", bus: "Xe khách", bicycle: "Xe đạp",
};
export const SEGMENT_LABELS: Record<Segment, string> = { monthly: "Vé tháng", visitor: "Vãng lai" };
export const PAYMENT_LABELS: Record<string, string> = {
  cash: "Tiền mặt", qr: "QR", card: "Thẻ", wallet: "Ví điện tử", monthly_pass: "Vé tháng", pending: "Chưa thanh toán", unknown: "Không rõ",
};
export const PASS_STATE_LABELS: Record<PassState, string> = {
  active: "Còn hiệu lực", expiring: "Sắp hết hạn (≤7 ngày)", expired: "Hết hạn", scheduled: "Chưa bắt đầu", cancelled: "Đã hủy/tạm ngưng",
};
export const WEEKDAY_LABELS = ["Thứ 2", "Thứ 3", "Thứ 4", "Thứ 5", "Thứ 6", "Thứ 7", "Chủ nhật"];
