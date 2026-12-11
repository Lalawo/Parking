import ExcelJS from "exceljs";
import {
  PASS_STATE_LABELS, PAYMENT_LABELS, SEGMENT_LABELS, VEHICLE_TYPE_LABELS, VN_OFFSET_MS, WEEKDAY_LABELS,
  type Parking360Model,
} from "./parking360-analytics";

/**
 * Parking 360 BI workbook: a report people can read straight away (overview, site → lot hierarchy,
 * lot × month matrix, zones and vehicle types, customers/vehicles, monthly passes, peak hours) plus the flat
 * entry/exit fact table formatted as an Excel Table so anyone can build their own PivotTable from it.
 */

const BRAND = "FF174B45";
const BRAND_SOFT = "FFE6F0EC";
const SUBTOTAL = "FFF3F6F4";
const MONEY = "#,##0";
const COUNT = "#,##0";
const DATE_TIME = "dd/mm/yyyy hh:mm";
const DATE = "dd/mm/yyyy";

/** Excel has no time zones: write Vietnam wall-clock time so the sheet shows what staff saw on site. */
const vnTime = (value: Date | null) => value ? new Date(value.getTime() + VN_OFFSET_MS) : null;
const day = (value: string | null) => value ? new Date(`${value}T00:00:00Z`) : null;
const monthLabel = (month: string) => `${month.slice(5, 7)}/${month.slice(0, 4)}`;
const label = (map: Record<string, string>, value: string) => map[value] ?? value;

export type WorkbookMeta = {
  scopeLabel: string;
  fromDay: string;
  toDay: string;
  generatedAt: Date;
  generatedBy: string;
  includeOwner: boolean;
};

type Column = { header: string; key: string; width?: number; numFmt?: string };

function styleHeader(row: ExcelJS.Row) {
  row.font = { bold: true, color: { argb: "FFFFFFFF" } };
  row.fill = { type: "pattern", pattern: "solid", fgColor: { argb: BRAND } };
  row.alignment = { vertical: "middle", wrapText: true };
  row.height = 30;
}

function titleBlock(sheet: ExcelJS.Worksheet, title: string, subtitle: string, span: number) {
  sheet.mergeCells(1, 1, 1, Math.max(span, 2));
  sheet.mergeCells(2, 1, 2, Math.max(span, 2));
  const titleCell = sheet.getCell(1, 1);
  titleCell.value = title;
  titleCell.font = { bold: true, size: 14, color: { argb: BRAND } };
  const subCell = sheet.getCell(2, 1);
  subCell.value = subtitle;
  subCell.font = { italic: true, color: { argb: "FF5F6B66" } };
  sheet.addRow([]);
}

function table(sheet: ExcelJS.Worksheet, columns: Column[], rows: Array<Record<string, unknown>>, options: { freeze?: boolean; filter?: boolean } = {}) {
  const headerRow = sheet.addRow(columns.map((column) => column.header));
  styleHeader(headerRow);
  columns.forEach((column, index) => {
    const sheetColumn = sheet.getColumn(index + 1);
    sheetColumn.width = Math.max(sheetColumn.width ?? 0, column.width ?? 14);
  });
  const first = headerRow.number;
  for (const values of rows) {
    const row = sheet.addRow(columns.map((column) => values[column.key] ?? null));
    columns.forEach((column, index) => { if (column.numFmt) row.getCell(index + 1).numFmt = column.numFmt; });
    if (typeof values.__level === "number") row.outlineLevel = values.__level;
    if (values.__bold) row.font = { bold: true };
    if (values.__fill) row.eachCell({ includeEmpty: true }, (cell) => { cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: String(values.__fill) } }; });
  }
  if (options.freeze !== false) sheet.views = [{ state: "frozen", ySplit: first }];
  if (options.filter) sheet.autoFilter = { from: { row: first, column: 1 }, to: { row: first, column: columns.length } };
  return first;
}

/** A raw-data sheet: an Excel Table (filter buttons, banded rows) so it can feed a PivotTable directly. */
function rawTable(sheet: ExcelJS.Worksheet, name: string, columns: Column[], rows: Array<Record<string, unknown>>, emptyNote: string) {
  columns.forEach((column, index) => { sheet.getColumn(index + 1).width = column.width ?? 12; });
  if (rows.length) {
    sheet.addTable({
      name, ref: "A1", headerRow: true,
      style: { theme: "TableStyleMedium2", showRowStripes: true },
      columns: columns.map((column) => ({ name: column.header, filterButton: true })),
      rows: rows.map((row) => columns.map((column) => row[column.key] ?? null)),
    });
    columns.forEach((column, index) => { if (column.numFmt) sheet.getColumn(index + 1).numFmt = column.numFmt; });
  } else {
    table(sheet, columns, []);
    sheet.addRow([emptyNote]);
  }
  sheet.views = [{ state: "frozen", ySplit: 1 }];
}

export async function buildParking360Workbook(model: Parking360Model, meta: WorkbookMeta) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "ParkOS";
  workbook.created = meta.generatedAt;
  const period = `Kỳ báo cáo: ${day(meta.fromDay)!.toLocaleDateString("vi-VN", { timeZone: "UTC" })} – ${day(meta.toDay)!.toLocaleDateString("vi-VN", { timeZone: "UTC" })}`;
  const generated = `Xuất lúc ${vnTime(meta.generatedAt)!.toISOString().slice(0, 16).replace("T", " ")} (giờ Việt Nam) · ${meta.generatedBy}`;
  const subtitle = `${meta.scopeLabel} · ${period} · ${generated}`;
  const { totals } = model;

  // 1. Overview ---------------------------------------------------------------------------------
  const overview = workbook.addWorksheet("01 Tổng quan", { properties: { tabColor: { argb: BRAND } } });
  titleBlock(overview, "BÁO CÁO DỮ LIỆU PARKING 360°", subtitle, 10);
  table(overview, [
    { header: "Chỉ số", key: "metric", width: 40 }, { header: "Giá trị", key: "value", width: 20, numFmt: COUNT }, { header: "Ghi chú", key: "note", width: 60 },
  ], [
    { metric: "Đối tác", value: totals.partners },
    { metric: "Site / bãi xe", value: totals.lots },
    { metric: "Lượt xe vào", value: totals.entries },
    { metric: "Lượt xe ra", value: totals.exits },
    { metric: "Xe đang trong bãi (của kỳ)", value: totals.active, note: "Lượt vào trong kỳ chưa ghi nhận ra" },
    { metric: "Số xe khác nhau (biển số)", value: totals.uniqueVehicles },
    { metric: "Lượt vào bằng vé tháng", value: totals.monthlyEntries },
    { metric: "Lượt vào vãng lai", value: totals.visitorEntries },
    { metric: "Tỷ lệ vé tháng (%)", value: totals.entries ? Math.round((totals.monthlyEntries / totals.entries) * 1000) / 10 : 0 },
    { metric: "Thời gian gửi trung bình (phút)", value: totals.avgMinutes },
    { metric: "Đã thu từ lượt gửi (VND)", value: totals.paid, note: "Giao dịch thành công gắn với lượt gửi trong kỳ" },
    { metric: "Giá trị vé tháng trong kỳ (VND)", value: totals.passValue, note: "Phí tháng × số tháng vé còn hiệu lực trong kỳ" },
    { metric: "Tổng doanh thu (VND)", value: totals.paid + totals.passValue },
    { metric: "Vé tháng còn hiệu lực", value: totals.passesActive },
    { metric: "Vé tháng sắp hết hạn (≤7 ngày)", value: totals.passesExpiring },
    { metric: "Vé tháng đã hết hạn", value: totals.passesExpired },
  ], { freeze: false });
  overview.addRow([]);
  const trendTitle = overview.addRow(["XU HƯỚNG THEO THÁNG"]);
  trendTitle.font = { bold: true, color: { argb: BRAND } };
  const trendColumns: Column[] = [
    { header: "Tháng", key: "month" }, { header: "Lượt vào", key: "entries", numFmt: COUNT }, { header: "Lượt ra", key: "exits", numFmt: COUNT },
    { header: "Vé tháng", key: "monthlyEntries", numFmt: COUNT }, { header: "Vãng lai", key: "visitorEntries", numFmt: COUNT },
    { header: "Xe khác nhau", key: "uniqueVehicles", numFmt: COUNT }, { header: "Đã thu lượt (VND)", key: "paid", numFmt: MONEY },
    { header: "Vé tháng hiệu lực", key: "passesValid", numFmt: COUNT }, { header: "Giá trị vé tháng (VND)", key: "passValue", numFmt: MONEY },
    { header: "Tổng doanh thu (VND)", key: "total", numFmt: MONEY },
  ];
  table(overview, trendColumns, model.trend.map((row) => ({ ...row, month: monthLabel(row.month), total: row.paid + row.passValue })), { freeze: false });
  overview.addRow([]);
  const tocTitle = overview.addRow(["MỤC LỤC"]);
  tocTitle.font = { bold: true, color: { argb: BRAND } };

  // 2. Site → lot hierarchy -----------------------------------------------------------------------
  const sites = workbook.addWorksheet("02 Site - Bãi xe", { properties: { tabColor: { argb: "FF2F7D6D" } } });
  sites.properties.outlineProperties = { summaryBelow: false, summaryRight: false };
  titleBlock(sites, "SITE / BÃI XE THEO ĐỐI TÁC", `${subtitle} · Bấm dấu +/− bên trái để mở hoặc gộp từng đối tác`, 20);
  const siteColumns: Column[] = [
    { header: "Đối tác", key: "partnerName", width: 28 }, { header: "Tỉnh/TP", key: "city", width: 16 },
    { header: "Mã site", key: "siteCode", width: 14 }, { header: "Bãi xe", key: "name", width: 30 },
    { header: "Parking lot type", key: "lotType", width: 18 }, { header: "Lane type", key: "laneMode", width: 14 },
    { header: "Parking model", key: "modelCode", width: 14 },
    { header: "Sức chứa", key: "capacity", numFmt: COUNT, width: 10 }, { header: "Lượt vào", key: "entries", numFmt: COUNT, width: 10 },
    { header: "Lượt ra", key: "exits", numFmt: COUNT, width: 10 }, { header: "Đang gửi", key: "active", numFmt: COUNT, width: 10 },
    { header: "Xe khác nhau", key: "uniqueVehicles", numFmt: COUNT, width: 11 }, { header: "Lượt vé tháng", key: "monthlyEntries", numFmt: COUNT, width: 11 },
    { header: "Lượt vãng lai", key: "visitorEntries", numFmt: COUNT, width: 11 }, { header: "Đã thu lượt (VND)", key: "paid", numFmt: MONEY, width: 16 },
    { header: "Giá trị vé tháng (VND)", key: "passValue", numFmt: MONEY, width: 16 }, { header: "Tổng doanh thu (VND)", key: "total", numFmt: MONEY, width: 16 },
    { header: "TB phút/lượt", key: "avgMinutes", numFmt: COUNT, width: 10 }, { header: "Vòng quay chỗ", key: "turnover", numFmt: "0.00", width: 10 },
    { header: "Vé tháng hiệu lực", key: "passesActive", numFmt: COUNT, width: 11 }, { header: "Sắp hết hạn", key: "passesExpiring", numFmt: COUNT, width: 10 },
    { header: "Đã hết hạn", key: "passesExpired", numFmt: COUNT, width: 10 },
  ];
  const sumKeys = ["capacity", "entries", "exits", "active", "monthlyEntries", "visitorEntries", "paid", "passValue", "passesActive", "passesExpiring", "passesExpired"] as const;
  const siteRows: Array<Record<string, unknown>> = [];
  const byPartner = new Map<string, typeof model.lots>();
  for (const lot of model.lots) byPartner.set(lot.partnerName, [...(byPartner.get(lot.partnerName) ?? []), lot]);
  for (const [partnerName, lots] of byPartner) {
    const subtotal: Record<string, unknown> = { partnerName, city: [...new Set(lots.map((lot) => lot.city))].join(", "), name: `${lots.length} bãi`, __bold: true, __fill: SUBTOTAL, __level: 0 };
    for (const key of sumKeys) subtotal[key] = lots.reduce((sum, lot) => sum + Number(lot[key] ?? 0), 0);
    subtotal.total = Number(subtotal.paid) + Number(subtotal.passValue);
    siteRows.push(subtotal);
    for (const lot of lots) siteRows.push({ ...lot, partnerName: "", total: lot.paid + lot.passValue, __level: 1 });
  }
  const grand: Record<string, unknown> = { partnerName: "TỔNG CỘNG", name: `${model.lots.length} bãi`, __bold: true, __fill: BRAND_SOFT };
  for (const key of sumKeys) grand[key] = model.lots.reduce((sum, lot) => sum + Number(lot[key] ?? 0), 0);
  grand.total = Number(grand.paid) + Number(grand.passValue);
  grand.uniqueVehicles = totals.uniqueVehicles;
  grand.avgMinutes = totals.avgMinutes;
  siteRows.push(grand);
  table(sites, siteColumns, siteRows);

  // 3. Lot × month matrix ----------------------------------------------------------------------------
  const matrix = workbook.addWorksheet("03 Bãi x Tháng", { properties: { tabColor: { argb: "FF3E6FA3" } } });
  titleBlock(matrix, "MA TRẬN BÃI XE × THÁNG", subtitle, model.months.length + 4);
  const monthCols = model.months.map((month) => ({ header: monthLabel(month), key: month, numFmt: COUNT, width: 11 }));
  const entriesByLotMonth = new Map<string, number>();
  const paidByLotMonth = new Map<string, number>();
  for (const row of model.cube) {
    const key = `${row.lotId}|${row.month}`;
    entriesByLotMonth.set(key, (entriesByLotMonth.get(key) ?? 0) + row.entries);
    paidByLotMonth.set(key, (paidByLotMonth.get(key) ?? 0) + row.paid);
  }
  const matrixBlock = (heading: string, source: Map<string, number>, numFmt: string) => {
    const head = matrix.addRow([heading]);
    head.font = { bold: true, color: { argb: BRAND } };
    const rows = model.lots.map((lot) => {
      const values: Record<string, unknown> = { partnerName: lot.partnerName, name: lot.name };
      let total = 0;
      for (const month of model.months) { const value = source.get(`${lot.id}|${month}`) ?? 0; values[month] = value; total += value; }
      values.total = total;
      return values;
    });
    const sumRow: Record<string, unknown> = { partnerName: "TỔNG CỘNG", __bold: true, __fill: BRAND_SOFT };
    for (const key of [...model.months, "total"]) sumRow[key] = rows.reduce((sum, row) => sum + Number(row[key] ?? 0), 0);
    table(matrix, [
      { header: "Đối tác", key: "partnerName", width: 26 }, { header: "Bãi xe", key: "name", width: 30 },
      ...monthCols.map((column) => ({ ...column, numFmt })), { header: "Tổng", key: "total", numFmt, width: 14 },
    ], [...rows, sumRow], { freeze: false });
    matrix.addRow([]);
  };
  matrixBlock("LƯỢT XE VÀO", entriesByLotMonth, COUNT);
  matrixBlock("ĐÃ THU TỪ LƯỢT GỬI (VND)", paidByLotMonth, MONEY);

  // 4. Zones & vehicle types ----------------------------------------------------------------------
  const zones = workbook.addWorksheet("04 Khu & Loại xe", { properties: { tabColor: { argb: "FF7A5FA0" } } });
  zones.properties.outlineProperties = { summaryBelow: false, summaryRight: false };
  titleBlock(zones, "BÃI XE → PHÂN KHU → LOẠI XE", `${subtitle} · Bấm dấu +/− để mở từng bãi`, 10);
  type Agg = { entries: number; monthly: number; visitor: number; paid: number; durationSum: number; durationCount: number };
  const blank = (): Agg => ({ entries: 0, monthly: 0, visitor: 0, paid: 0, durationSum: 0, durationCount: 0 });
  const add = (target: Agg, row: (typeof model.cube)[number]) => {
    target.entries += row.entries; target.paid += row.paid; target.durationSum += row.durationSum; target.durationCount += row.durationCount;
    if (row.segment === "monthly") target.monthly += row.entries; else target.visitor += row.entries;
  };
  const zoneRows: Array<Record<string, unknown>> = [];
  const toRow = (agg: Agg, extra: Record<string, unknown>) => ({
    ...extra, entries: agg.entries, monthly: agg.monthly, visitor: agg.visitor, paid: agg.paid,
    avg: agg.durationCount ? Math.round(agg.durationSum / agg.durationCount) : null,
    share: agg.entries ? Math.round((agg.monthly / agg.entries) * 1000) / 10 : 0,
  });
  for (const lot of model.lots) {
    const lotCube = model.cube.filter((row) => row.lotId === lot.id);
    if (!lotCube.length) continue;
    const lotAgg = blank();
    lotCube.forEach((row) => add(lotAgg, row));
    zoneRows.push(toRow(lotAgg, { lot: lot.name, zone: "", vehicleType: "", __bold: true, __fill: SUBTOTAL, __level: 0 }));
    for (const zone of [...new Set(lotCube.map((row) => row.zone))].sort()) {
      const zoneCube = lotCube.filter((row) => row.zone === zone);
      const zoneAgg = blank();
      zoneCube.forEach((row) => add(zoneAgg, row));
      zoneRows.push(toRow(zoneAgg, { lot: "", zone, vehicleType: "", __bold: true, __level: 1 }));
      for (const vehicleType of [...new Set(zoneCube.map((row) => row.vehicleType))].sort()) {
        const typeAgg = blank();
        zoneCube.filter((row) => row.vehicleType === vehicleType).forEach((row) => add(typeAgg, row));
        zoneRows.push(toRow(typeAgg, { lot: "", zone: "", vehicleType: label(VEHICLE_TYPE_LABELS, vehicleType), __level: 2 }));
      }
    }
  }
  table(zones, [
    { header: "Bãi xe", key: "lot", width: 30 }, { header: "Phân khu", key: "zone", width: 18 }, { header: "Loại xe", key: "vehicleType", width: 12 },
    { header: "Lượt vào", key: "entries", numFmt: COUNT }, { header: "Vé tháng", key: "monthly", numFmt: COUNT }, { header: "Vãng lai", key: "visitor", numFmt: COUNT },
    { header: "% vé tháng", key: "share", numFmt: "0.0" }, { header: "Đã thu (VND)", key: "paid", numFmt: MONEY, width: 16 }, { header: "TB phút/lượt", key: "avg", numFmt: COUNT },
  ], zoneRows);

  // 5. Customers & vehicles ---------------------------------------------------------------------------
  const vehicles = workbook.addWorksheet("05 Khách hàng - Xe", { properties: { tabColor: { argb: "FFB7792B" } } });
  titleBlock(vehicles, "KHÁCH HÀNG / XE", `${subtitle} · Mỗi dòng là một biển số; sắp xếp theo số lượt vào`, 16);
  table(vehicles, [
    { header: "Biển số", key: "plateNumber", width: 14 }, { header: "Loại xe", key: "vehicleType", width: 10 },
    { header: "Mã khách hàng", key: "customerId", width: 12 }, { header: "Nhóm khách", key: "segment", width: 11 },
    { header: "Vé tháng hiện tại", key: "activePass", width: 16 }, { header: "Hãng", key: "brand", width: 12 }, { header: "Dòng xe", key: "model", width: 12 }, { header: "Màu", key: "color", width: 10 },
    { header: "Số bãi đã gửi", key: "lots", numFmt: COUNT, width: 10 }, { header: "Các bãi", key: "lotNames", width: 40 },
    { header: "Lượt vào", key: "entries", numFmt: COUNT, width: 10 }, { header: "Lượt bằng vé tháng", key: "monthlyEntries", numFmt: COUNT, width: 12 },
    { header: "Lượt vãng lai", key: "visitorEntries", numFmt: COUNT, width: 11 }, { header: "Tổng phút gửi", key: "totalMinutes", numFmt: COUNT, width: 12 },
    { header: "Đã thanh toán (VND)", key: "paid", numFmt: MONEY, width: 16 },
    { header: "Lần vào đầu", key: "firstEntry", numFmt: DATE_TIME, width: 17 }, { header: "Lần vào gần nhất", key: "lastEntry", numFmt: DATE_TIME, width: 17 },
  ], model.vehicles.map((row) => ({
    ...row, vehicleType: label(VEHICLE_TYPE_LABELS, row.vehicleType), segment: SEGMENT_LABELS[row.segment],
    firstEntry: vnTime(row.firstEntry), lastEntry: vnTime(row.lastEntry),
  })), { filter: true });

  // 6. Monthly passes ---------------------------------------------------------------------------------------
  const passes = workbook.addWorksheet("06 Vé tháng", { properties: { tabColor: { argb: "FF9C3D54" } } });
  titleBlock(passes, "VÉ THÁNG (GỬI XE HÀNG THÁNG)", `${subtitle} · Trạng thái tính tại ngày xuất`, 18);
  table(passes, [
    { header: "Đối tác", key: "partnerName", width: 24 }, { header: "Mã trạm (site)", key: "siteCode", width: 12 }, { header: "Trạm (Bãi xe)", key: "lotName", width: 28 },
    { header: "Số vé", key: "ticketNumber", width: 14 }, { header: "Biển số", key: "plateNumber", width: 13 }, { header: "Loại xe", key: "vehicleType", width: 10 },
    { header: "Mã khách hàng", key: "customerId", width: 12 },
    ...(meta.includeOwner ? [{ header: "Chủ xe", key: "ownerName", width: 22 }, { header: "Điện thoại", key: "ownerPhone", width: 14 }] : []),
    { header: "Đối tượng", key: "parkingUserType", width: 14 }, { header: "Căn hộ/Phòng ban", key: "unit", width: 16 }, { header: "Số thẻ", key: "cardNumber", width: 14 },
    { header: "Phí tháng (VND)", key: "monthlyFee", numFmt: MONEY, width: 14 }, { header: "Từ ngày", key: "startsAt", numFmt: DATE, width: 12 },
    { header: "Đến ngày", key: "expiresAt", numFmt: DATE, width: 12 }, { header: "Trạng thái", key: "state", width: 20 },
    { header: "Thanh toán", key: "paymentStatus", width: 12 }, { header: "Lượt vào trong kỳ", key: "entriesInPeriod", numFmt: COUNT, width: 12 },
    { header: "Lần vào gần nhất", key: "lastEntry", numFmt: DATE_TIME, width: 17 },
  ], model.passes.map((pass) => ({
    ...pass, vehicleType: label(VEHICLE_TYPE_LABELS, pass.vehicleType), unit: pass.apartmentCode ?? pass.department ?? null,
    monthlyFee: pass.monthlyFee === null ? null : Number(pass.monthlyFee), startsAt: day(pass.startsAt), expiresAt: day(pass.expiresAt),
    state: PASS_STATE_LABELS[pass.state], lastEntry: vnTime(pass.lastEntry),
  })), { filter: true });

  // 7. Fact table: one row per entry, every dimension as a column, ready for PivotTables ---------------------
  const facts = workbook.addWorksheet("07 Ra vào (dữ liệu gốc)", { properties: { tabColor: { argb: "FF4B5563" } } });
  const factColumns: Column[] = [
    // Time
    { header: "Mã lượt", key: "sessionId", width: 9 }, { header: "Năm", key: "year", width: 7 }, { header: "Quý", key: "quarter", width: 9 },
    { header: "Tháng", key: "month", width: 9 }, { header: "Ngày vào", key: "day", numFmt: DATE, width: 11 }, { header: "Thứ", key: "weekday", width: 9 },
    { header: "Ngày thường/Cuối tuần", key: "dayType", width: 12 }, { header: "Giờ vào", key: "hour", width: 7 }, { header: "Khung giờ", key: "timeBand", width: 16 },
    // Partner & site
    { header: "Mã đối tác", key: "partnerCode", width: 11 }, { header: "Đối tác", key: "partnerName", width: 24 }, { header: "Tỉnh/TP", key: "city", width: 14 },
    { header: "Mã trạm (site)", key: "siteCode", width: 12 }, { header: "Trạm (Bãi xe)", key: "lotName", width: 26 }, { header: "Địa chỉ bãi", key: "lotAddress", width: 30 },
    { header: "Parking lot type (Loại bãi)", key: "lotTypeName", width: 18 }, { header: "Lane type (Loại lane)", key: "laneModeName", width: 16 },
    { header: "Parking model", key: "parkingModel", width: 14 }, { header: "Chế độ triển khai", key: "deploymentMode", width: 13 },
    { header: "Sức chứa bãi", key: "lotCapacity", numFmt: COUNT, width: 9 }, { header: "Phân khu", key: "zone", width: 12 },
    { header: "Làn vào", key: "entryLane", width: 14 }, { header: "Loại làn vào", key: "entryLaneType", width: 12 },
    { header: "Làn ra", key: "exitLane", width: 14 }, { header: "Loại làn ra", key: "exitLaneType", width: 12 },
    { header: "Nhân viên vận hành", key: "operatorName", width: 16 },
    // Vehicle & customer
    { header: "Loại xe", key: "vehicleType", width: 9 }, { header: "Biển số", key: "plateNumber", width: 13 }, { header: "Hãng xe", key: "brand", width: 11 },
    { header: "Dòng xe", key: "vehicleModel", width: 11 }, { header: "Màu xe", key: "color", width: 9 }, { header: "Mã khách hàng", key: "customerId", width: 11 },
    { header: "Nhóm khách", key: "segment", width: 10 },
    // Monthly pass
    { header: "Số vé tháng", key: "passTicketNumber", width: 13 }, { header: "Đối tượng vé tháng", key: "passUserType", width: 13 },
    { header: "Căn hộ/Phòng ban", key: "passUnit", width: 13 }, { header: "Phí vé tháng (VND)", key: "passMonthlyFee", numFmt: MONEY, width: 12 },
    { header: "Vé tháng hết hạn", key: "passExpiresAt", numFmt: DATE, width: 11 },
    // Entry / exit
    { header: "Thời điểm vào", key: "entryTime", numFmt: DATE_TIME, width: 16 }, { header: "Thời điểm ra", key: "exitTime", numFmt: DATE_TIME, width: 16 },
    { header: "Giờ ra", key: "exitHour", width: 7 }, { header: "Qua đêm", key: "overnight", width: 8 },
    { header: "Thời gian (phút)", key: "durationMinutes", numFmt: COUNT, width: 10 }, { header: "Thời gian (giờ)", key: "durationHours", numFmt: "0.0", width: 9 },
    { header: "Nhóm thời gian gửi", key: "durationBand", width: 12 },
    // Money
    { header: "Phí (VND)", key: "fee", numFmt: MONEY, width: 12 }, { header: "Đã thu (VND)", key: "paid", numFmt: MONEY, width: 12 },
    { header: "Còn phải thu (VND)", key: "outstanding", numFmt: MONEY, width: 12 }, { header: "Hình thức thanh toán", key: "paymentMethod", width: 14 },
    { header: "Trạng thái", key: "status", width: 10 }, { header: "Số lượt", key: "count", width: 7 },
  ];
  const factRows = model.facts.map((fact) => ({
    ...fact, month: monthLabel(fact.month), day: day(fact.day), weekday: WEEKDAY_LABELS[fact.weekday],
    dayType: fact.dayType === "weekend" ? "Cuối tuần" : "Ngày thường",
    vehicleType: label(VEHICLE_TYPE_LABELS, fact.vehicleType), segment: SEGMENT_LABELS[fact.segment],
    passExpiresAt: day(fact.passExpiresAt), overnight: fact.overnight ? "Có" : "Không",
    durationHours: fact.durationMinutes === null ? null : Math.round((fact.durationMinutes / 60) * 10) / 10,
    outstanding: fact.segment === "monthly" ? 0 : Math.max(0, fact.fee - fact.paid),
    entryTime: vnTime(fact.entryTime), exitTime: vnTime(fact.exitTime), paymentMethod: label(PAYMENT_LABELS, fact.paymentMethod),
    status: fact.status === "active" ? "Đang gửi" : "Đã ra", count: 1,
  }));
  rawTable(facts, "RaVao", factColumns, factRows, "Không có lượt ra vào nào trong phạm vi và kỳ đã chọn.");

  // 8. Raw transactions: every payment record with the dimensions of its parking session ------------------------
  const txSheet = workbook.addWorksheet("08 Giao dịch (dữ liệu gốc)", { properties: { tabColor: { argb: "FF4B5563" } } });
  const txColumns: Column[] = [
    { header: "Mã giao dịch", key: "id", width: 10 }, { header: "Năm", key: "year", width: 7 }, { header: "Quý", key: "quarter", width: 9 },
    { header: "Tháng", key: "monthText", width: 9 }, { header: "Ngày", key: "dayValue", numFmt: DATE, width: 11 }, { header: "Giờ", key: "hour", width: 6 },
    { header: "Thời điểm giao dịch", key: "createdAtVn", numFmt: DATE_TIME, width: 16 },
    { header: "Mã đối tác", key: "partnerCode", width: 11 }, { header: "Đối tác", key: "partnerName", width: 24 }, { header: "Tỉnh/TP", key: "city", width: 14 },
    { header: "Mã trạm (site)", key: "siteCode", width: 12 }, { header: "Trạm (Bãi xe)", key: "lotName", width: 26 },
    { header: "Parking lot type (Loại bãi)", key: "lotTypeName", width: 18 }, { header: "Lane type (Loại lane)", key: "laneModeName", width: 16 },
    { header: "Parking model", key: "parkingModel", width: 14 }, { header: "Phân khu", key: "zone", width: 12 },
    { header: "Làn vào", key: "entryLane", width: 14 }, { header: "Loại làn vào", key: "entryLaneType", width: 12 },
    { header: "Làn ra", key: "exitLane", width: 14 }, { header: "Loại làn ra", key: "exitLaneType", width: 12 },
    { header: "Mã lượt gửi", key: "sessionId", width: 9 }, { header: "Biển số", key: "plateNumber", width: 13 }, { header: "Loại xe", key: "vehicleType", width: 9 },
    { header: "Nhóm khách", key: "segment", width: 10 }, { header: "Thời điểm vào", key: "entryTime", numFmt: DATE_TIME, width: 16 },
    { header: "Thời điểm ra", key: "exitTime", numFmt: DATE_TIME, width: 16 }, { header: "Thời gian (phút)", key: "durationMinutes", numFmt: COUNT, width: 10 },
    { header: "Phí lượt gửi (VND)", key: "sessionFee", numFmt: MONEY, width: 12 }, { header: "Số tiền giao dịch (VND)", key: "amount", numFmt: MONEY, width: 13 },
    { header: "Doanh thu ghi nhận (VND)", key: "revenue", numFmt: MONEY, width: 13 }, { header: "Hình thức thanh toán", key: "paymentMethodText", width: 14 },
    { header: "Trạng thái giao dịch", key: "statusText", width: 13 }, { header: "Lý do lỗi", key: "failureReason", width: 20 },
    { header: "Thời điểm hoàn tiền", key: "refundedAtVn", numFmt: DATE_TIME, width: 16 }, { header: "Mã đơn thanh toán", key: "paymentOrderId", width: 10 },
    { header: "Ca thu ngân", key: "operatorShiftId", width: 9 }, { header: "Thu ngân", key: "cashierName", width: 16 },
    { header: "Mã giao dịch cổng thanh toán", key: "providerPaymentId", width: 18 }, { header: "Số giao dịch", key: "count", width: 7 },
  ];
  const TX_STATUS: Record<string, string> = { succeeded: "Thành công", pending: "Đang chờ", failed: "Thất bại", refunded: "Đã hoàn tiền" };
  const txRows = model.transactions.map((tx) => ({
    ...tx, monthText: monthLabel(tx.month), dayValue: day(tx.day), createdAtVn: vnTime(tx.createdAt), refundedAtVn: vnTime(tx.refundedAt),
    zone: tx.fact?.zone ?? null, entryLane: tx.fact?.entryLane ?? null, entryLaneType: tx.fact?.entryLaneType ?? null,
    exitLane: tx.fact?.exitLane ?? null, exitLaneType: tx.fact?.exitLaneType ?? null,
    plateNumber: tx.fact?.plateNumber ?? null, vehicleType: tx.fact ? label(VEHICLE_TYPE_LABELS, tx.fact.vehicleType) : null,
    segment: tx.fact ? SEGMENT_LABELS[tx.fact.segment] : null, entryTime: vnTime(tx.fact?.entryTime ?? null), exitTime: vnTime(tx.fact?.exitTime ?? null),
    durationMinutes: tx.fact?.durationMinutes ?? null, sessionFee: tx.fact?.fee ?? null,
    revenue: tx.status === "succeeded" ? tx.amount : 0, paymentMethodText: label(PAYMENT_LABELS, tx.paymentMethod),
    statusText: TX_STATUS[tx.status] ?? tx.status, count: 1,
  }));
  rawTable(txSheet, "GiaoDich", txColumns, txRows, "Không có giao dịch nào trong phạm vi và kỳ đã chọn.");

  // 9. Site & lane catalogue ------------------------------------------------------------------------------------
  const laneSheet = workbook.addWorksheet("09 Site & Làn", { properties: { tabColor: { argb: "FF2F7D6D" } } });
  const laneColumns: Column[] = [
    { header: "Mã đối tác", key: "partnerCode", width: 11 }, { header: "Đối tác", key: "partnerName", width: 24 }, { header: "Tỉnh/TP", key: "city", width: 14 },
    { header: "Mã trạm (site)", key: "siteCode", width: 12 }, { header: "Trạm (Bãi xe)", key: "lotName", width: 26 },
    { header: "Parking lot type (Loại bãi)", key: "lotTypeName", width: 18 }, { header: "Lane type (Loại lane)", key: "laneModeName", width: 16 },
    { header: "Parking model", key: "parkingModel", width: 14 }, { header: "Mã làn", key: "id", width: 8 }, { header: "Làn", key: "name", width: 16 },
    { header: "Lane key", key: "laneKey", width: 12 }, { header: "Loại làn", key: "gateTypeLabel", width: 13 }, { header: "Trạng thái làn", key: "status", width: 11 },
    { header: "Lượt vào qua làn", key: "entries", numFmt: COUNT, width: 11 }, { header: "Lượt ra qua làn", key: "exits", numFmt: COUNT, width: 11 },
  ];
  const lotsWithoutLanes = model.lots.filter((lot) => !model.lanes.some((lane) => lane.lotId === lot.id)).map((lot) => ({
    partnerCode: lot.partnerCode ?? null, partnerName: lot.partnerName, city: lot.city, siteCode: lot.siteCode ?? `LOT-${lot.id}`, lotName: lot.name,
    lotTypeName: lot.lotType, laneModeName: lot.laneMode, parkingModel: lot.modelCode ?? lot.parkingMode ?? null, name: "Chưa khai báo làn",
  }));
  const GATE_STATUS: Record<string, string> = { open: "Mở", closed: "Đóng", error: "Lỗi", maintenance: "Bảo trì" };
  rawTable(laneSheet, "SiteLan", laneColumns, [...model.lanes.map((lane) => ({ ...lane, status: GATE_STATUS[lane.status] ?? lane.status })), ...lotsWithoutLanes], "Không có site trong phạm vi.");

  // 10. Peak hours heatmap -------------------------------------------------------------------------------------
  const peak = workbook.addWorksheet("10 Giờ cao điểm", { properties: { tabColor: { argb: "FFD97706" } } });
  titleBlock(peak, "LƯỢT XE VÀO THEO THỨ × GIỜ", subtitle, 26);
  const hourColumns: Column[] = Array.from({ length: 24 }, (_, hour) => ({ header: `${String(hour).padStart(2, "0")}h`, key: `h${hour}`, numFmt: COUNT, width: 6 }));
  const peakFirst = table(peak, [{ header: "Thứ", key: "weekday", width: 11 }, ...hourColumns, { header: "Tổng", key: "total", numFmt: COUNT, width: 9 }],
    model.heatmap.map((hours, weekday) => {
      const row: Record<string, unknown> = { weekday: WEEKDAY_LABELS[weekday], total: hours.reduce((sum, value) => sum + value, 0) };
      hours.forEach((value, hour) => { row[`h${hour}`] = value; });
      return row;
    }), { freeze: false });
  peak.addConditionalFormatting({
    ref: `B${peakFirst + 1}:Y${peakFirst + 7}`,
    rules: [{ type: "colorScale", priority: 1, cfvo: [{ type: "min" }, { type: "max" }], color: [{ argb: "FFFFFFFF" }, { argb: "FFE0703A" }] } as ExcelJS.ConditionalFormattingRule],
  });

  // 11. Data dictionary ----------------------------------------------------------------------------------------
  const dictionary = workbook.addWorksheet("11 Từ điển dữ liệu");
  titleBlock(dictionary, "TỪ ĐIỂN DỮ LIỆU & CÁCH TÍNH", subtitle, 3);
  table(dictionary, [{ header: "Mục", key: "item", width: 30 }, { header: "Giải thích", key: "note", width: 110 }], [
    { item: "Chiều phân tích", note: "Thời gian: Năm · Quý · Tháng · Ngày · Thứ · Ngày thường/Cuối tuần · Giờ · Khung giờ. Địa điểm: Đối tác · Tỉnh/TP · Site/Bãi xe · Loại site · Mô hình vận hành · Phân khu. Xe & khách: Loại xe · Biển số · Hãng/Dòng/Màu xe · Mã khách hàng · Nhóm khách · Đối tượng vé tháng · Căn hộ/Phòng ban. Ra vào: Giờ ra · Qua đêm · Nhóm thời gian gửi · Hình thức thanh toán · Trạng thái." },
    { item: "Chỉ số", note: "Số lượt · Thời gian (phút/giờ) · Phí · Đã thu · Còn phải thu · Phí vé tháng · Sức chứa bãi. Cộng 'Số lượt' để đếm lượt, cộng 'Đã thu' để ra doanh thu." },
    { item: "Parking lot type · Lane type · Parking model", note: "Lấy từ Parking Model đã áp dụng cho bãi ở bước triển khai site. Loại bãi ghi theo tên tiếng Việt: Khu dân cư, Chung cư, Bệnh viện, Trường học, Trung tâm thương mại… Bãi chưa áp model: Loại bãi lấy theo loại site, Lane type ghi theo số làn (vd. 1 IN + 1 OUT), Parking model ghi chế độ MODE_x." },
    { item: "Trạm", note: "Trạm là parking lot / bãi xe (cột 'Trạm (Bãi xe)' và 'Mã trạm (site)')." },
    { item: "Làn vào – ra", note: "Làn (cổng) xe đi qua trong trạm, lấy theo thứ tự: cổng ghi trên vé, cổng của lệnh cho xe ra, cổng của camera làn đọc biển số. Để trống khi hệ thống không ghi nhận làn. Danh mục đầy đủ ở sheet '09 Site & Làn'." },
    { item: "Giao dịch (dữ liệu gốc)", note: "Mỗi bản ghi thanh toán một dòng, kể cả thất bại, đang chờ và đã hoàn tiền. 'Doanh thu ghi nhận' chỉ tính giao dịch thành công. Bảng Excel tên 'GiaoDich'." },
    { item: "Khung giờ", note: "Đêm 0–6h · Sáng sớm 6–9h · Sáng 9–12h · Trưa 12–14h · Chiều 14–17h · Tối 17–20h · Khuya 20–24h (theo giờ vào)." },
    { item: "Còn phải thu", note: "Phí lượt gửi trừ số đã thu, chỉ với khách vãng lai. Lượt vé tháng không phát sinh phí lượt." },
    { item: "Lượt vào / Lượt ra", note: "Mỗi lượt gửi xe (parking session) có thời điểm vào trong kỳ là một lượt vào. Lượt ra là lượt đã hoàn tất. Xe vào trong kỳ nhưng chưa ra được tính là 'Đang gửi'." },
    { item: "Nhóm khách: Vé tháng", note: "Lượt vào của biển số có vé tháng tại đúng bãi đó và vé còn hiệu lực vào ngày xe vào (so sánh biển số bỏ dấu -, ., khoảng trắng). Các lượt khác là Vãng lai." },
    { item: "Đã thu lượt", note: "Tổng giao dịch thanh toán thành công gắn với lượt gửi. Giao dịch lỗi hoặc đã hoàn tiền không được tính." },
    { item: "Giá trị vé tháng", note: "Phí tháng của mỗi vé được tính một lần cho mỗi tháng vé còn hiệu lực trong kỳ báo cáo. Đây là giá trị theo hợp đồng vé, chưa phải đối soát tiền thực thu." },
    { item: "Trạng thái vé tháng", note: "Tính tại ngày xuất: Còn hiệu lực · Sắp hết hạn (còn ≤7 ngày) · Hết hạn · Chưa bắt đầu · Đã hủy/tạm ngưng." },
    { item: "Vòng quay chỗ", note: "Lượt vào trong kỳ chia cho sức chứa cấu hình của bãi." },
    { item: "Giờ", note: "Mọi thời điểm hiển thị theo giờ Việt Nam (UTC+7)." },
    { item: "Mã khách hàng", note: "Khóa liên kết xe, vé tháng và khách hàng. Tên và số điện thoại chủ xe chỉ có khi tài khoản xuất được cấp quyền xem dữ liệu chủ xe." },
    { item: "Tự phân tích bằng PivotTable", note: "Các sheet dữ liệu gốc là bảng Excel: '07 Ra vào' (RaVao), '08 Giao dịch' (GiaoDich), '09 Site & Làn' (SiteLan). Chọn một ô trong bảng → Insert/Chèn → PivotTable, kéo các chiều (Tháng, Bãi xe, Nhóm khách…) vào Rows/Columns và 'Số lượt' hoặc 'Đã thu' vào Values." },
    { item: "Giới hạn", note: "Mỗi lần xuất đọc tối đa 100.000 lượt gửi. Thu hẹp kỳ báo cáo hoặc chọn từng đối tác/bãi nếu dữ liệu lớn hơn." },
  ], { freeze: false });
  dictionary.getColumn(2).alignment = { wrapText: true, vertical: "top" };

  // Table of contents with links on the overview sheet.
  for (const sheet of workbook.worksheets.slice(1)) {
    const row = overview.addRow([{ text: sheet.name, hyperlink: `#'${sheet.name}'!A1` }]);
    row.getCell(1).font = { color: { argb: "FF1D4ED8" }, underline: true };
  }

  const counts: Record<string, number> = {
    "Lượt ra vào": model.facts.length, "Giao dịch": model.transactions.length, "Làn": model.lanes.length, "Bãi xe": model.lots.length, "Xe": model.vehicles.length, "Vé tháng": model.passes.length,
  };
  const buffer = await workbook.xlsx.writeBuffer();
  return { buffer: Buffer.from(buffer), counts };
}
