// ============================================================================
// Pure helpers สำหรับงานทะเบียนครุภัณฑ์ ยืม-คืน ซ่อมบำรุง ค่าเสื่อมราคา
// บัญชีวัสดุ (ยกมา/รับ/จ่าย/คงเหลือ) ตรวจนับรายเดือน ใบเบิก ตรวจนับประจำปี และปิดปีงบ
// (ไม่ผูก React/Firebase เพื่อทดสอบด้วย node --test ได้โดยตรง)
// ============================================================================

import type {
  AnnualAudit,
  AssetBorrowRecord,
  AssetCategoryCode,
  FiscalYearClosureSnapshot,
  InventoryAsset,
  InventoryMaterial,
  RequisitionKind,
  StockLog,
  StockTxType,
} from './types.ts';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** คำนวณปีงบประมาณ พ.ศ. จากวันที่ ISO (1 ต.ค. - 30 ก.ย. เช่น 2026-10-01 -> "2570") */
export function fiscalYearOfDate(isoDate?: string): string {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}/.test(isoDate)) {
    const d = new Date();
    const be = d.getFullYear() + 543;
    return String(d.getMonth() >= 9 ? be + 1 : be);
  }
  const [y, m] = isoDate.split('-').map(Number);
  const be = y + 543;
  return String(m >= 10 ? be + 1 : be);
}

/** สร้างเลขทะเบียนครุภัณฑ์อัตโนมัติในรูปแบบ <หมวด>-001-<ลำดับ 4 หลัก>/<ปีงบ> เช่น 7440-001-0001/2569 */
export function nextAssetCode(
  existingCodes: string[],
  categoryCode: AssetCategoryCode,
  fiscalYear: string,
): string {
  const yr = (fiscalYear || '2569').trim();
  const prefix = `${categoryCode}-001-`;
  let maxSeq = 0;
  for (const raw of existingCodes) {
    const code = (raw || '').trim();
    const m = /^(\d{4})-(\d{3})-(\d{1,5})\/(\d{4})$/.exec(code);
    if (m && m[1] === categoryCode && m[4] === yr) {
      const n = Number.parseInt(m[3], 10);
      if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
    }
  }
  return `${prefix}${String(maxSeq + 1).padStart(4, '0')}/${yr}`;
}

/** สร้างรหัสวัสดุอัตโนมัติ เช่น วสด-001 */
export function nextMaterialCode(existingCodes: string[]): string {
  let maxSeq = 0;
  for (const raw of existingCodes) {
    const m = /(\d+)$/.exec((raw || '').trim());
    if (m) {
      const n = Number.parseInt(m[1], 10);
      if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
    }
  }
  return `วสด-${String(maxSeq + 1).padStart(3, '0')}`;
}

/** สร้างเลขที่เอกสารรับ-จ่ายวัสดุ เช่น ร.1/2570, จ.1/2570, ป.1/2570 */
export function nextStockDocNo(existingDocNos: string[], type: StockTxType, fiscalYear: string): string {
  const prefix = type === 'receive' ? 'ร.' : type === 'issue' ? 'จ.' : 'ป.';
  const yr = (fiscalYear || '2570').trim();
  const re = new RegExp(`^${prefix.replace('.', '\\.')}(\\d+)\\/${yr}$`);
  let maxSeq = 0;
  for (const raw of existingDocNos) {
    const m = re.exec((raw || '').trim());
    if (m) {
      const n = Number.parseInt(m[1], 10);
      if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
    }
  }
  return `${prefix}${maxSeq + 1}/${yr}`;
}

/** สร้างเลขที่ใบเบิก/ใบแจ้งซ่อม/ใบขอซื้อ เช่น บก-2569-001, ซม-2569-001, ซอ-2569-001 */
export function nextRequisitionNo(
  existingNos: string[],
  kind: RequisitionKind,
  fiscalYear: string,
): string {
  const prefix = kind === 'material' ? 'บก' : kind === 'repair' ? 'ซม' : 'ซอ';
  const yr = (fiscalYear || '2569').trim();
  let maxSeq = 0;
  for (const raw of existingNos) {
    const m = new RegExp(`^${prefix}-${yr}-(\\d+)$`).exec((raw || '').trim());
    if (m) {
      const n = Number.parseInt(m[1], 10);
      if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
    }
  }
  return `${prefix}-${yr}-${String(maxSeq + 1).padStart(3, '0')}`;
}

/** สร้างเลขที่ใบยืมครุภัณฑ์ เช่น ยม-2570-001 */
export function nextBorrowNo(existingNos: string[], fiscalYear: string): string {
  const yr = (fiscalYear || '2570').trim();
  let maxSeq = 0;
  for (const raw of existingNos) {
    const m = new RegExp(`^ยม-${yr}-(\\d+)$`).exec((raw || '').trim());
    if (m) {
      const n = Number.parseInt(m[1], 10);
      if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
    }
  }
  return `ยม-${yr}-${String(maxSeq + 1).padStart(3, '0')}`;
}

/** สร้างเลขที่ใบส่งซ่อมครุภัณฑ์ เช่น ซม-2570-001 */
export function nextRepairNo(existingNos: string[], fiscalYear: string): string {
  const yr = (fiscalYear || '2570').trim();
  let maxSeq = 0;
  for (const raw of existingNos) {
    const m = new RegExp(`^ซม-${yr}-(\\d+)$`).exec((raw || '').trim());
    if (m) {
      const n = Number.parseInt(m[1], 10);
      if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
    }
  }
  return `ซม-${yr}-${String(maxSeq + 1).padStart(3, '0')}`;
}

/** คำนวณยอดคงเหลือวัสดุหลังทำรายการรับ-จ่าย-ปรับยอด (กันยอดติดลบเมื่อเบิกจ่าย) */
export function applyStockDelta(
  currentQty: number,
  type: StockTxType,
  qty: number,
): { valid: boolean; nextQty: number; error?: string } {
  const cur = Number.isFinite(currentQty) ? currentQty : 0;
  const amount = Number.isFinite(qty) ? qty : 0;
  if (type === 'adjust') {
    if (amount < 0) return { valid: false, nextQty: cur, error: 'ยอดตรวจนับต้องไม่ติดลบ' };
    return { valid: true, nextQty: round2(amount) };
  }
  if (amount <= 0) {
    return { valid: false, nextQty: cur, error: 'จำนวนต้องมากกว่า 0' };
  }
  if (type === 'receive') {
    return { valid: true, nextQty: round2(cur + amount) };
  }
  // issue
  if (amount > cur) {
    return { valid: false, nextQty: cur, error: `ยอดคงเหลือไม่พอ (คงเหลือ ${cur} แต่ต้องการเบิก ${amount})` };
  }
  return { valid: true, nextQty: round2(cur - amount) };
}

/** ตรวจสอบว่าวัสดุใกล้หมด (คงเหลือ <= จุดสั่งซื้อขั้นต่ำ) */
export function isLowStock(material: Pick<InventoryMaterial, 'archived' | 'minStock' | 'quantityOnHand'>): boolean {
  if (material.archived) return false;
  if (material.minStock <= 0) return false;
  return material.quantityOnHand <= material.minStock;
}

/** คำนวณ ยอดยกมา / รับ / จ่าย / คงเหลือ / มูลค่าคงเหลือ รายปีงบประมาณของวัสดุ 1 รายการ */
export function computeMaterialFiscalSummary(
  material: InventoryMaterial,
  allLogs: StockLog[],
  fiscalYear: string,
): {
  openingQty: number;
  receivedQty: number;
  issuedQty: number;
  adjustDelta: number;
  receivedValue: number;
  issuedValue: number;
  closingQty: number;
  closingValue: number;
  logs: Array<StockLog & { valueAfterComputed: number }>;
} {
  const fyLogs = allLogs
    .filter((l) => l.materialId === material.id && (l.fiscalYear || fiscalYearOfDate(l.date)) === fiscalYear)
    .slice()
    .sort((a, b) => (a.date || a.createdAt).localeCompare(b.date || b.createdAt) || a.createdAt.localeCompare(b.createdAt));

  let receivedQty = 0;
  let issuedQty = 0;
  let receivedValue = 0;
  let issuedValue = 0;
  for (const l of fyLogs) {
    const val = Number.isFinite(l.totalPrice) ? l.totalPrice : l.quantity * (l.unitPrice || material.unitPrice);
    if (l.type === 'receive') {
      receivedQty = round2(receivedQty + l.quantity);
      receivedValue = round2(receivedValue + val);
    } else if (l.type === 'issue') {
      issuedQty = round2(issuedQty + l.quantity);
      issuedValue = round2(issuedValue + val);
    }
  }

  const explicitOpening = material.openingBalances?.[fiscalYear];
  let openingQty: number;
  if (typeof explicitOpening === 'number' && Number.isFinite(explicitOpening)) {
    openingQty = round2(explicitOpening);
  } else if (fyLogs.length > 0) {
    // หากยังไม่ได้กำหนดยอดยกมาเฉพาะปี ให้คำนวณย้อนจากรายการแรกในปีนั้น
    const first = fyLogs[0];
    if (typeof first.previousBalance === 'number' && Number.isFinite(first.previousBalance)) {
      openingQty = round2(Math.max(0, first.previousBalance));
    } else if (first.type === 'receive') {
      openingQty = round2(Math.max(0, first.balanceAfter - first.quantity));
    } else if (first.type === 'issue') {
      openingQty = round2(first.balanceAfter + first.quantity);
    } else {
      openingQty = round2(material.quantityOnHand);
    }
  } else {
    openingQty = round2(material.quantityOnHand);
  }

  let adjustDelta = 0;
  let running = openingQty;
  for (const l of fyLogs) {
    if (l.type === 'receive') {
      running = round2(running + l.quantity);
    } else if (l.type === 'issue') {
      running = round2(running - l.quantity);
    } else if (l.type === 'adjust') {
      const delta =
        typeof l.adjustDelta === 'number' && Number.isFinite(l.adjustDelta)
          ? l.adjustDelta
          : typeof l.previousBalance === 'number' && Number.isFinite(l.previousBalance)
            ? l.balanceAfter - l.previousBalance
            : l.balanceAfter - running;
      adjustDelta = round2(adjustDelta + delta);
      running = round2(running + delta);
    }
  }

  const closingQty =
    fyLogs.length > 0
      ? round2(Math.max(0, openingQty + receivedQty - issuedQty + adjustDelta))
      : round2(typeof explicitOpening === 'number' && Number.isFinite(explicitOpening) ? explicitOpening : material.quantityOnHand);

  const logs = fyLogs.map((l) => ({
    ...l,
    valueAfterComputed: round2(l.valueAfter ?? l.balanceAfter * (l.unitPrice || material.unitPrice)),
  }));

  return {
    openingQty,
    receivedQty,
    issuedQty,
    adjustDelta,
    receivedValue,
    issuedValue,
    closingQty,
    closingValue: round2(closingQty * material.unitPrice),
    logs,
  };
}

/** สร้างชุดข้อมูลกราฟแท่งเปรียบเทียบมูลค่ารับเข้า vs เบิกจ่าย (บาท) รายเดือนตลอดปีงบประมาณ (ต.ค. – ก.ย.) */
export function buildMonthlyReceiveIssueChart(
  logs: StockLog[],
  fiscalYear: string,
): Array<{ monthKey: string; label: string; receivedValue: number; issuedValue: number }> {
  const fyNum = Number.parseInt(fiscalYear, 10) || 2570;
  const startAD = fyNum - 543 - 1; // ต.ค. ของปี พ.ศ. ก่อนหน้า
  const THAI_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

  const buckets: Array<{ monthKey: string; label: string; receivedValue: number; issuedValue: number }> = [];
  for (let i = 0; i < 12; i += 1) {
    const m0 = (9 + i) % 12; // 9=Oct, 10=Nov, 11=Dec, 0=Jan..8=Sep
    const yrAD = m0 >= 9 ? startAD : startAD + 1;
    const monthKey = `${yrAD}-${String(m0 + 1).padStart(2, '0')}`;
    buckets.push({ monthKey, label: THAI_SHORT[m0], receivedValue: 0, issuedValue: 0 });
  }

  const map = new Map(buckets.map((b) => [b.monthKey, b]));
  for (const l of logs) {
    if (!l.date || l.date.length < 7) continue;
    const b = map.get(l.date.slice(0, 7));
    if (!b) continue;
    const val = Number.isFinite(l.totalPrice) ? l.totalPrice : l.quantity * l.unitPrice;
    if (l.type === 'receive') b.receivedValue = round2(b.receivedValue + val);
    else if (l.type === 'issue') b.issuedValue = round2(b.issuedValue + val);
  }
  return buckets;
}

/**
 * คำนวณค่าเสื่อมราคาครุภัณฑ์วิธีเส้นตรง (ตามเกณฑ์กรมบัญชีกลาง/สพฐ. คงเหลือมูลค่าซาก 1 บาท)
 * คำนวณ ณ สิ้นปีงบประมาณ fiscalYear (30 กันยายน ของปี ค.ศ. = fiscalYear - 543)
 */
export interface AssetDepreciationResult {
  cost: number;
  usefulLifeYears: number;
  annualRatePct: number;
  yearlyDepreciation: number;
  accumulatedDepreciation: number;
  netBookValue: number;
  isFullyDepreciated: boolean;
  monthsElapsed: number;
  notYetAcquired?: boolean;
}

export function calculateAssetDepreciation(
  asset: Pick<InventoryAsset, 'quantity' | 'unitPrice' | 'acquiredDate' | 'usefulLifeYears' | 'salvageValue' | 'status'>,
  fiscalYear: string,
): AssetDepreciationResult {
  const cost = round2((Number(asset.quantity) || 0) * (Number(asset.unitPrice) || 0));
  const usefulLifeYears = Math.max(1, Number(asset.usefulLifeYears) || 5);
  const salvage = cost >= 1 ? Math.min(cost, Math.max(0, asset.salvageValue ?? 1)) : 0;
  const depreciableBase = Math.max(0, cost - salvage);
  const annualRatePct = round2(100 / usefulLifeYears);

  const fyEndAD = (Number.parseInt(fiscalYear, 10) || 2570) - 543;
  const fyEndDate = new Date(fyEndAD, 8, 30); // 30 กันยายน
  const fyStartDate = new Date(fyEndAD - 1, 9, 1); // 1 ตุลาคม

  if (!asset.acquiredDate || !/^\d{4}-\d{2}-\d{2}/.test(asset.acquiredDate) || cost <= 0) {
    return {
      cost,
      usefulLifeYears,
      annualRatePct,
      yearlyDepreciation: 0,
      accumulatedDepreciation: 0,
      netBookValue: cost,
      isFullyDepreciated: false,
      monthsElapsed: 0,
      notYetAcquired: false,
    };
  }

  const [ay, am, ad] = asset.acquiredDate.split('-').map(Number);
  const acqDate = new Date(ay, am - 1, ad);

  // ยังไม่ได้มา ณ สิ้นปีงบประมาณนี้
  if (acqDate > fyEndDate) {
    return {
      cost,
      usefulLifeYears,
      annualRatePct,
      yearlyDepreciation: 0,
      accumulatedDepreciation: 0,
      netBookValue: 0,
      isFullyDepreciated: false,
      monthsElapsed: 0,
      notYetAcquired: true,
    };
  }

  // จำนวนเดือนเต็มตั้งแต่ได้มาจนถึง 30 ก.ย. (นับเดือนที่ได้มาถ้าวันที่ <= 15 ตามหลักบัญชีภาครัฐ)
  const rawMonths = (fyEndDate.getFullYear() - acqDate.getFullYear()) * 12 + (fyEndDate.getMonth() - acqDate.getMonth()) + (ad <= 15 ? 1 : 0);
  const monthsElapsed = Math.max(0, rawMonths);
  const totalLifeMonths = usefulLifeYears * 12;

  const priorMonths =
    acqDate < fyStartDate
      ? Math.max(0, (fyStartDate.getFullYear() - acqDate.getFullYear()) * 12 + (fyStartDate.getMonth() - acqDate.getMonth()) - (ad > 15 ? 1 : 0))
      : 0;

  const prevAccum = round2(Math.min(depreciableBase, (depreciableBase * Math.min(priorMonths, totalLifeMonths)) / totalLifeMonths));
  const curAccum = round2(Math.min(depreciableBase, (depreciableBase * Math.min(monthsElapsed, totalLifeMonths)) / totalLifeMonths));
  const yearlyDepreciation = asset.status === 'disposed' ? 0 : round2(Math.max(0, curAccum - prevAccum));
  const netBookValue = round2(Math.max(salvage, cost - curAccum));
  const isFullyDepreciated = curAccum >= depreciableBase && depreciableBase > 0;

  return {
    cost,
    usefulLifeYears,
    annualRatePct,
    yearlyDepreciation,
    accumulatedDepreciation: curAccum,
    netBookValue,
    isFullyDepreciated,
    monthsElapsed,
    notYetAcquired: false,
  };
}

/** ตรวจสอบว่าใบยืมครุภัณฑ์เลยกำหนดคืนหรือยัง */
export function isBorrowOverdue(borrow: Pick<AssetBorrowRecord, 'status' | 'dueDate'>, todayIso: string): boolean {
  if (borrow.status !== 'borrowed') return false;
  if (!borrow.dueDate) return false;
  return borrow.dueDate < todayIso;
}

/** สรุปภาพรวมทะเบียนครุภัณฑ์ */
export function summarizeAssets(assets: InventoryAsset[], borrows: AssetBorrowRecord[] = []) {
  const activeBorrowedIds = new Set(borrows.filter((b) => b.status === 'borrowed').map((b) => b.assetId));
  let totalUnits = 0;
  let totalValue = 0;
  let activeCount = 0;
  let borrowedCount = 0;
  let repairingCount = 0;
  let damagedCount = 0;
  let disposedCount = 0;

  for (const a of assets) {
    const qty = Number(a.quantity) || 0;
    const val = qty * (Number(a.unitPrice) || 0);
    if (a.status !== 'disposed') {
      totalUnits += qty;
      totalValue += val;
    }
    if (a.status === 'disposed') disposedCount += 1;
    else if (a.status === 'repairing') repairingCount += 1;
    else if (a.status === 'damaged') damagedCount += 1;
    else if (activeBorrowedIds.has(a.id)) borrowedCount += 1;
    else activeCount += 1;
  }

  return {
    totalItems: assets.filter((a) => a.status !== 'disposed').length,
    totalUnits,
    totalValue: round2(totalValue),
    activeCount,
    borrowedCount,
    repairingCount,
    damagedCount,
    disposedCount,
  };
}

/** สรุปผลการตรวจสอบพัสดุประจำปี */
export function summarizeAudit(
  assets: InventoryAsset[],
  materials: InventoryMaterial[],
  audit: AnnualAudit | null | undefined,
  stockLogs: StockLog[] = [],
  fiscalYear?: string,
) {
  const activeAssets = assets.filter((a) => a.status !== 'disposed');
  const activeMaterials = materials.filter((m) => !m.archived);
  const assetChecks = audit?.assetChecks ?? {};
  const materialChecks = audit?.materialChecks ?? {};
  const targetFY = fiscalYear || audit?.fiscalYear;

  let assetsChecked = 0;
  let goodCount = 0;
  let damagedCount = 0;
  let deterioratedCount = 0;
  let notFoundCount = 0;
  let unnecessaryCount = 0;

  for (const a of activeAssets) {
    const chk = assetChecks[a.id];
    if (!chk) continue;
    assetsChecked += 1;
    if (chk.condition === 'good') goodCount += 1;
    else if (chk.condition === 'damaged') damagedCount += 1;
    else if (chk.condition === 'deteriorated') deterioratedCount += 1;
    else if (chk.condition === 'not_found') notFoundCount += 1;
    else if (chk.condition === 'unnecessary') unnecessaryCount += 1;
  }

  let materialsChecked = 0;
  let materialsDiscrepancy = 0;
  for (const m of activeMaterials) {
    const chk = materialChecks[m.id];
    if (!chk) continue;
    materialsChecked += 1;
    const expectedQty = targetFY
      ? computeMaterialFiscalSummary(m, stockLogs, targetFY).closingQty
      : m.quantityOnHand;
    if (round2(chk.countedQty) !== round2(expectedQty)) {
      materialsDiscrepancy += 1;
    }
  }

  return {
    assetsTotal: activeAssets.length,
    assetsChecked,
    goodCount,
    damagedCount,
    deterioratedCount,
    notFoundCount,
    unnecessaryCount,
    materialsTotal: activeMaterials.length,
    materialsChecked,
    materialsDiscrepancy,
  };
}

/** ความคืบหน้าตรวจสอบพัสดุประจำปี 5 ขั้นตอน (เหมือนแดชบอร์ดในคลิป 3/5 ขั้น = 60%) */
export function computeAuditProgress(
  audit: AnnualAudit | null | undefined,
  assets: InventoryAsset[],
  materials: InventoryMaterial[],
  stockLogs: StockLog[] = [],
  fiscalYear?: string,
): {
  completedSteps: number;
  totalSteps: number;
  percent: number;
  steps: Array<{ key: string; label: string; done: boolean }>;
} {
  const stats = summarizeAudit(assets, materials, audit, stockLogs, fiscalYear);
  const hasOrder = !!(audit?.orderNo?.trim() && (audit?.committee?.filter((c) => c.name.trim()).length ?? 0) >= 1);
  const auditFinalized = audit?.status === 'submitted' || audit?.status === 'acknowledged';
  const materialsDone =
    stats.materialsTotal === 0
      ? auditFinalized
      : stats.materialsChecked >= stats.materialsTotal;
  const assetsDone =
    stats.assetsTotal === 0
      ? auditFinalized
      : stats.assetsChecked >= stats.assetsTotal;
  const reportedDirector = auditFinalized;
  const sentArea = !!audit?.sentToAreaOffice || audit?.status === 'acknowledged';

  const steps = [
    { key: 'appoint', label: '1. เสนอและออกคำสั่งแต่งตั้งกรรมการ', done: hasOrder },
    { key: 'materials', label: '2. ตรวจนับวัสดุคงคลังครบทุกรายการ', done: materialsDone },
    { key: 'assets', label: '3. ตรวจสอบสภาพครุภัณฑ์ครบทุกรายการ', done: assetsDone },
    { key: 'report', label: '4. เสนอรายงานผลการตรวจสอบต่อ ผอ.', done: reportedDirector },
    { key: 'area', label: '5. ผอ. รับทราบและนำส่ง สพป.', done: sentArea },
  ];
  const completedSteps = steps.filter((s) => s.done).length;
  return {
    completedSteps,
    totalSteps: steps.length,
    percent: Math.round((completedSteps / steps.length) * 100),
    steps,
  };
}

/** สร้างรายการ snapshot ปิดปีงบประมาณและยกยอดวัสดุไปปีถัดไป */
export function buildFiscalYearRolloverSnapshots(
  materials: InventoryMaterial[],
  logs: StockLog[],
  fromFiscalYear: string,
): { snapshots: FiscalYearClosureSnapshot[]; totalCarriedValue: number } {
  const active = materials.filter((m) => !m.archived);
  const snapshots: FiscalYearClosureSnapshot[] = active.map((m) => {
    const s = computeMaterialFiscalSummary(m, logs, fromFiscalYear);
    return {
      materialId: m.id,
      code: m.code,
      name: m.name,
      unit: m.unit,
      unitPrice: m.unitPrice,
      openingQty: s.openingQty,
      receivedQty: s.receivedQty,
      issuedQty: s.issuedQty,
      closingQty: s.closingQty,
      closingValue: s.closingValue,
    };
  });
  const totalCarriedValue = round2(snapshots.reduce((sum, x) => sum + x.closingValue, 0));
  return { snapshots, totalCarriedValue };
}

/** ข้อความสำหรับ QR Code ติดสติ๊กเกอร์ครุภัณฑ์ */
export function buildAssetQrPayload(
  asset: Pick<InventoryAsset, 'assetCode' | 'name' | 'location' | 'custodianName' | 'acquiredDate'>,
  schoolName: string,
): string {
  return [
    schoolName,
    `รหัส: ${asset.assetCode}`,
    `รายการ: ${asset.name}`,
    `สถานที่: ${asset.location || '-'}`,
    `ผู้ดูแล: ${asset.custodianName || '-'}`,
    asset.acquiredDate ? `ได้มา: ${asset.acquiredDate}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/** สร้างชุดข้อมูลตัวอย่างสำหรับทดลองระบบคลังพัสดุและครุภัณฑ์ (โหลดเฉพาะเมื่อผู้ใช้กดปุ่ม) */
export function buildSampleInventory(fiscalYear: string, custodianName: string): {
  assets: InventoryAsset[];
  materials: InventoryMaterial[];
} {
  const now = new Date().toISOString();
  const yr = fiscalYear || '2570';
  const assets: InventoryAsset[] = [
    {
      id: `sample-asset-${yr}-1`,
      assetCode: `7440-001-0001/${yr}`,
      gfmisCode: '100000012345',
      name: 'เครื่องคอมพิวเตอร์สำหรับงานประมวลผล พร้อมจอภาพ 23.8 นิ้ว',
      categoryCode: '7440',
      brandModel: 'Lenovo ThinkCentre Neo 50s',
      serialNo: 'SN-KMD-PC-001',
      quantity: 1,
      unit: 'ชุด',
      unitPrice: 22000,
      acquiredDate: '2025-06-15',
      fiscalYear: yr,
      budgetSource: 'เงินงบประมาณ สพฐ.',
      vendorName: 'บริษัท คอมพิวเตอร์สยาม จำกัด',
      docRef: `ใบสั่งซื้อ 012/${yr}`,
      location: 'ห้องคอมพิวเตอร์',
      custodianName: custodianName || 'นายอนันตชัย เพ็ชรรี่',
      status: 'active',
      usefulLifeYears: 5,
      salvageValue: 1,
      notes: 'ใช้งานประจำห้องปฏิบัติการคอมพิวเตอร์',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: `sample-asset-${yr}-2`,
      assetCode: `7730-001-0001/${yr}`,
      gfmisCode: '100000012346',
      name: 'เครื่องฉายภาพโปรเจคเตอร์ ความสว่าง 4,000 ลูเมนส์',
      categoryCode: '7730',
      brandModel: 'Epson EB-X51',
      serialNo: 'SN-KMD-PJ-002',
      quantity: 1,
      unit: 'เครื่อง',
      unitPrice: 18500,
      acquiredDate: '2025-11-02',
      fiscalYear: yr,
      budgetSource: 'เงินอุดหนุนรายหัว',
      vendorName: 'ร้านกำแพงเพชร โอเอ ซัพพลาย',
      docRef: `ใบสั่งซื้อ 025/${yr}`,
      location: 'ห้องประชุมโรงเรียน',
      custodianName: custodianName || 'นายธิติวุฒิ เตยไธสง',
      status: 'active',
      usefulLifeYears: 5,
      salvageValue: 1,
      notes: 'ติดตั้งประจำห้องประชุม',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: `sample-asset-${yr}-3`,
      assetCode: `7110-001-0001/${yr}`,
      name: 'เครื่องพิมพ์มัลติฟังก์ชันชนิดฉีดหมึก (Ink Tank)',
      categoryCode: '7110',
      brandModel: 'Epson EcoTank L3250',
      serialNo: 'SN-KMD-PR-003',
      quantity: 1,
      unit: 'เครื่อง',
      unitPrice: 5490,
      acquiredDate: '2024-05-20',
      fiscalYear: yr,
      budgetSource: 'เงินอุดหนุนรายหัว',
      vendorName: 'ร้านกำแพงเพชร โอเอ ซัพพลาย',
      docRef: `ใบสั่งซื้อ 008/${yr}`,
      location: 'ห้องธุรการ/พัสดุ',
      custodianName: 'นางสาวธญาภรณ์ คล้ายเพ็ง',
      status: 'repairing',
      usefulLifeYears: 5,
      salvageValue: 1,
      notes: 'หัวพิมพ์อุดตัน ส่งล้างหัวพิมพ์',
      createdAt: now,
      updatedAt: now,
    },
  ];

  const materials: InventoryMaterial[] = [
    {
      id: `sample-mat-${yr}-1`,
      code: 'วสด-001',
      name: 'กระดาษถ่ายเอกสาร A4',
      spec: 'A4 80 แกรม',
      category: 'วัสดุสำนักงาน',
      unit: 'รีม',
      unitPrice: 115,
      quantityOnHand: 28,
      minStock: 12,
      maxStock: 100,
      openingBalances: { [yr]: 28 },
      location: 'ห้องพัสดุ ตู้ A1',
      notes: 'ใช้พิมพ์เอกสารราชการและใบงาน',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: `sample-mat-${yr}-2`,
      code: 'วสด-002',
      name: 'ปากกาไวท์บอร์ด สีน้ำเงิน/ดำ/แดง',
      spec: 'หัวกลม 2 มม.',
      category: 'วัสดุการศึกษา',
      unit: 'ด้าม',
      unitPrice: 22,
      quantityOnHand: 8,
      minStock: 12,
      maxStock: 60,
      openingBalances: { [yr]: 8 },
      location: 'ห้องพัสดุ ตู้ A2',
      notes: 'ใกล้หมด ควรสั่งซื้อเพิ่ม',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: `sample-mat-${yr}-3`,
      code: 'วสด-003',
      name: 'หมึกเติมเครื่องพิมพ์ Epson 003 (ชุด 4 สี)',
      spec: 'BK/C/M/Y 65 ml',
      category: 'วัสดุคอมพิวเตอร์',
      unit: 'ชุด',
      unitPrice: 890,
      quantityOnHand: 3,
      minStock: 2,
      maxStock: 12,
      openingBalances: { [yr]: 3 },
      location: 'ห้องพัสดุ ตู้ B1',
      notes: 'สำหรับเครื่องพิมพ์ Ink Tank',
      createdAt: now,
      updatedAt: now,
    },
  ];

  return { assets, materials };
}
