// ============================================================================
// ชนิดข้อมูลระบบพัสดุครบวงจร:
// ทะเบียนครุภัณฑ์ · ยืม-คืน · ซ่อมบำรุง · ค่าเสื่อมราคา · บัญชีวัสดุ · ตรวจนับรายเดือน
// ใบเบิก/แจ้งซ่อม 3 ขั้น · ตรวจนับประจำปี 8 ฉบับ · ปิดปีงบประมาณยกยอด
// โรงเรียนบ้านคลองมดแดง สังกัด สพป.กำแพงเพชร เขต 2
// ============================================================================

export type AssetCategoryCode =
  | '7110' // ครุภัณฑ์สำนักงาน
  | '7440' // ครุภัณฑ์คอมพิวเตอร์
  | '7730' // ครุภัณฑ์โสตทัศนูปกรณ์
  | '6640' // ครุภัณฑ์การศึกษา/วิทยาศาสตร์
  | '4120' // ครุภัณฑ์ไฟฟ้าและวิทยุ
  | '7310' // ครุภัณฑ์งานบ้านงานครัว
  | '7810' // ครุภัณฑ์กีฬา/ดนตรี
  | '3750' // ครุภัณฑ์การเกษตร/ก่อสร้าง
  | '9999'; // ครุภัณฑ์อื่น ๆ

export const ASSET_CATEGORIES: Array<{ code: AssetCategoryCode; label: string }> = [
  { code: '7110', label: 'ครุภัณฑ์สำนักงาน' },
  { code: '7440', label: 'ครุภัณฑ์คอมพิวเตอร์' },
  { code: '7730', label: 'ครุภัณฑ์โสตทัศนูปกรณ์' },
  { code: '6640', label: 'ครุภัณฑ์การศึกษา/วิทยาศาสตร์' },
  { code: '4120', label: 'ครุภัณฑ์ไฟฟ้าและวิทยุ' },
  { code: '7310', label: 'ครุภัณฑ์งานบ้านงานครัว' },
  { code: '7810', label: 'ครุภัณฑ์กีฬา/ดนตรี' },
  { code: '3750', label: 'ครุภัณฑ์การเกษตร/ก่อสร้าง' },
  { code: '9999', label: 'ครุภัณฑ์อื่น ๆ' },
];

export const ASSET_CATEGORY_MAP: Record<AssetCategoryCode, string> = Object.fromEntries(
  ASSET_CATEGORIES.map((c) => [c.code, c.label]),
) as Record<AssetCategoryCode, string>;

export type AssetStatus = 'active' | 'repairing' | 'damaged' | 'disposed';

export const ASSET_STATUS_LABEL: Record<AssetStatus, string> = {
  active: 'ใช้งานได้ปกติ',
  repairing: 'กำลังส่งซ่อม',
  damaged: 'ชำรุด/รอจำหน่าย',
  disposed: 'จำหน่ายแล้ว',
};

export type DisposalMethod = 'ขายทอดตลาด' | 'แลกเปลี่ยน' | 'โอน' | 'แปรสภาพหรือทำลาย';

export const DISPOSAL_METHODS: DisposalMethod[] = ['ขายทอดตลาด', 'โอน', 'แลกเปลี่ยน', 'แปรสภาพหรือทำลาย'];

export interface InventoryAsset {
  id: string;
  /** เลขทะเบียนครุภัณฑ์ เช่น 7440-001-0001/2569 */
  assetCode: string;
  /** รหัส GFMIS (ถ้ามี) */
  gfmisCode?: string;
  name: string;
  categoryCode: AssetCategoryCode;
  brandModel: string;
  serialNo: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  /** วันที่ได้มา (YYYY-MM-DD) */
  acquiredDate: string;
  /** ปีงบประมาณ พ.ศ. เช่น 2569 */
  fiscalYear: string;
  /** แหล่งเงิน เช่น เงินงบประมาณ / เงินอุดหนุน / เงินบริจาค */
  budgetSource: string;
  vendorName: string;
  /** อ้างอิงเลขที่เอกสารจัดซื้อ/ใบสั่งซื้อ */
  docRef: string;
  procurementRecordId?: string;
  /** สถานที่ตั้ง/ห้องที่ใช้งาน */
  location: string;
  /** ผู้รับผิดชอบ/ผู้ดูแลครุภัณฑ์ */
  custodianName: string;
  custodianId?: string;
  status: AssetStatus;
  /** อายุการใช้งานโดยประมาณ (ปี) สำหรับคำนวณค่าเสื่อมราคาวิธีเส้นตรง */
  usefulLifeYears?: number;
  /** มูลค่าซากตามเกณฑ์กรมบัญชีกลาง (ค่าเริ่มต้น 1 บาท) */
  salvageValue?: number;
  /** ข้อมูลการจำหน่ายครุภัณฑ์ออกจากทะเบียน */
  disposalDate?: string;
  disposalMethod?: DisposalMethod;
  disposalDocNo?: string;
  disposalProceeds?: number;
  notes: string;
  createdAt: string;
  updatedAt: string;
  createdByEmail?: string;
}

// ---------------------------------------------------------------------------
// ระบบยืม - คืนครุภัณฑ์ (Asset Borrow / Return)
// ---------------------------------------------------------------------------

export type BorrowStatus = 'borrowed' | 'returned';

export const BORROW_STATUS_LABEL: Record<BorrowStatus, string> = {
  borrowed: 'กำลังยืมใช้งาน',
  returned: 'คืนเรียบร้อยแล้ว',
};

export interface AssetBorrowRecord {
  id: string;
  borrowNo: string;
  assetId: string;
  assetCode: string;
  assetName: string;
  borrowerName: string;
  borrowerPosition: string;
  borrowerEmail?: string;
  department: string;
  purpose: string;
  borrowDate: string;
  dueDate: string;
  returnDate?: string;
  returnCondition?: 'normal' | 'damaged';
  status: BorrowStatus;
  approverName?: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// ประวัติการซ่อมบำรุงครุภัณฑ์และค่าใช้จ่าย (Asset Repairs & Maintenance)
// ---------------------------------------------------------------------------

export type RepairStatus = 'reported' | 'in_repair' | 'completed' | 'unrepairable';

export const REPAIR_STATUS_LABEL: Record<RepairStatus, string> = {
  reported: 'แจ้งซ่อมแล้ว',
  in_repair: 'กำลังส่งซ่อม',
  completed: 'ซ่อมเสร็จสิ้น',
  unrepairable: 'ซ่อมไม่ได้ (ควรจำหน่าย)',
};

export interface AssetRepairRecord {
  id: string;
  repairNo: string;
  assetId: string;
  assetCode: string;
  assetName: string;
  reportDate: string;
  reporterName: string;
  symptom: string;
  vendorName: string;
  cost: number;
  sentDate?: string;
  completedDate?: string;
  status: RepairStatus;
  requisitionId?: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// บัญชีวัสดุคงคลัง (Consumables Stock Ledger)
// ---------------------------------------------------------------------------

export type MaterialCategory =
  | 'วัสดุสำนักงาน'
  | 'วัสดุการศึกษา'
  | 'วัสดุคอมพิวเตอร์'
  | 'วัสดุงานบ้านงานครัว'
  | 'วัสดุไฟฟ้าและวิทยุ'
  | 'วัสดุกีฬา'
  | 'วัสดุวิทยาศาสตร์/การแพทย์'
  | 'วัสดุอื่น ๆ';

export const MATERIAL_CATEGORIES: MaterialCategory[] = [
  'วัสดุสำนักงาน',
  'วัสดุการศึกษา',
  'วัสดุคอมพิวเตอร์',
  'วัสดุงานบ้านงานครัว',
  'วัสดุไฟฟ้าและวิทยุ',
  'วัสดุกีฬา',
  'วัสดุวิทยาศาสตร์/การแพทย์',
  'วัสดุอื่น ๆ',
];

export interface InventoryMaterial {
  id: string;
  /** รหัสวัสดุ เช่น วสด-001 */
  code: string;
  name: string;
  /** ขนาด / ลักษณะ เช่น A4 80 แกรม */
  spec?: string;
  category: MaterialCategory;
  unit: string;
  unitPrice: number;
  quantityOnHand: number;
  /** จุดสั่งซื้อขั้นต่ำ (เตือนเมื่อคงเหลือ <= minStock) */
  minStock: number;
  /** จำนวนสูงสุดในคลัง (0 = ไม่จำกัด) */
  maxStock?: number;
  /** ยอดยกมาแยกตามปีงบประมาณ พ.ศ. เช่น { "2569": 28, "2570": 11 } */
  openingBalances?: Record<string, number>;
  location: string;
  notes: string;
  archived?: boolean;
  createdAt: string;
  updatedAt: string;
}

export type StockTxType = 'receive' | 'issue' | 'adjust';

export const STOCK_TX_LABEL: Record<StockTxType, string> = {
  receive: 'รับเข้าคลัง',
  issue: 'เบิกจ่าย',
  adjust: 'ปรับยอดตรวจนับ',
};

export interface StockLog {
  id: string;
  materialId: string;
  materialCode: string;
  materialName: string;
  unit: string;
  type: StockTxType;
  /** วันที่รับ-จ่าย (YYYY-MM-DD) */
  date: string;
  /** ปีงบประมาณ พ.ศ. (คำนวณอัตโนมัติจากวันที่ 1 ต.ค. - 30 ก.ย.) */
  fiscalYear?: string;
  /** เลขที่เอกสาร (เช่น ร.1/2570, จ.1/2570, ใบสั่งซื้อ) */
  docNo: string;
  /** รับจาก / จ่ายให้ */
  referenceText: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  previousBalance?: number;
  adjustDelta?: number;
  balanceAfter: number;
  valueAfter?: number;
  actorName: string;
  actorEmail?: string;
  requisitionId?: string;
  procurementRecordId?: string;
  notes: string;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// การตรวจนับวัสดุรายเดือน (Monthly Material Stock Count)
// ---------------------------------------------------------------------------

export interface MonthlyCountEntry {
  bookQty: number;
  actualQty: number;
  diff: number;
  note?: string;
  checkedAt?: string;
}

export interface MonthlyStockCount {
  /** รูปแบบ {fiscalYear}_{YYYY-MM} เช่น 2570_2026-12 */
  id: string;
  fiscalYear: string;
  monthKey: string;
  countDate: string;
  counterName: string;
  items: Record<string, MonthlyCountEntry>;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// การปิดปีงบประมาณและยกยอดวัสดุ (Fiscal Year Closing & Rollover)
// ---------------------------------------------------------------------------

export interface FiscalYearClosureSnapshot {
  materialId: string;
  code: string;
  name: string;
  unit: string;
  unitPrice: number;
  openingQty: number;
  receivedQty: number;
  issuedQty: number;
  closingQty: number;
  closingValue: number;
}

export interface FiscalYearClosure {
  id: string;
  fromFiscalYear: string;
  toFiscalYear: string;
  closedAt: string;
  closedBy: string;
  materialCount: number;
  totalCarriedValue: number;
  snapshots: FiscalYearClosureSnapshot[];
}

// ---------------------------------------------------------------------------
// คำขอเบิกพัสดุ / แจ้งซ่อมครุภัณฑ์ / ขอเสนอจัดซื้อ (Requisitions — 3 ขั้นตอน)
// ---------------------------------------------------------------------------

export type RequisitionKind = 'material' | 'repair' | 'purchase_request';

export const REQUISITION_KIND_LABEL: Record<RequisitionKind, string> = {
  material: 'เบิกวัสดุจากคลัง',
  repair: 'แจ้งซ่อมครุภัณฑ์',
  purchase_request: 'ขอเสนอจัดซื้อ/จัดจ้าง',
};

export type RequisitionStatus = 'pending' | 'approved' | 'issued' | 'in_repair' | 'completed' | 'rejected';

export const REQUISITION_STATUS_LABEL: Record<RequisitionStatus, string> = {
  pending: 'ขั้นที่ 1: รออนุมัติ',
  approved: 'ขั้นที่ 2: อนุมัติแล้ว (รอส่งมอบ)',
  issued: 'ขั้นที่ 3: ส่งมอบและตัดยอดแล้ว',
  in_repair: 'อยู่ระหว่างซ่อม',
  completed: 'เสร็จสิ้น',
  rejected: 'ไม่อนุมัติ/ส่งกลับ',
};

export interface RequisitionItem {
  id: string;
  materialId?: string;
  materialCode?: string;
  description: string;
  quantity: number;
  unit: string;
  estimatedPrice?: number;
  approvedQty?: number;
}

export interface SupplyRequisition {
  id: string;
  reqNo: string;
  kind: RequisitionKind;
  requestDate: string;
  requesterName: string;
  requesterPosition: string;
  requesterEmail: string;
  department: string;
  purpose: string;
  urgency: 'normal' | 'urgent';
  items: RequisitionItem[];
  /** กรณีแจ้งซ่อมครุภัณฑ์ */
  assetId?: string;
  assetCode?: string;
  assetName?: string;
  damageDetail?: string;
  status: RequisitionStatus;
  approverName?: string;
  approvedAt?: string;
  approverNote?: string;
  /** ข้อมูลการส่งมอบ (ขั้นที่ 3) */
  deliveredBy?: string;
  deliveredAt?: string;
  deliveryDocNo?: string;
  linkedProcurementId?: string;
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// การตรวจสอบพัสดุประจำปี ครบชุด 8 เอกสาร (Annual Stocktake Report เสนอ ผอ.)
// ---------------------------------------------------------------------------

export type AuditAssetCondition = 'good' | 'damaged' | 'deteriorated' | 'not_found' | 'unnecessary';

export const AUDIT_CONDITION_LABEL: Record<AuditAssetCondition, string> = {
  good: 'ใช้งานได้ปกติ',
  damaged: 'ชำรุด (ซ่อมแซมได้)',
  deteriorated: 'เสื่อมสภาพ (ควรจำหน่าย)',
  not_found: 'ไม่พบ/สูญหาย',
  unnecessary: 'ไม่จำเป็นต้องใช้ในราชการ',
};

export interface AuditCommitteeMember {
  name: string;
  position: string;
  role: string;
}

export interface AnnualAudit {
  id: string;
  fiscalYear: string;
  auditDate: string;
  /** เลขที่บันทึกข้อความเสนอแต่งตั้งกรรมการ */
  proposalMemoNo?: string;
  /** เลขที่คำสั่งแต่งตั้งกรรมการตรวจสอบพัสดุประจำปี */
  orderNo: string;
  orderDate: string;
  /** เลขที่บันทึกข้อความรายงานผลการตรวจสอบ */
  reportMemoNo?: string;
  /** เลขที่หนังสือนำส่ง สพป. */
  transmittalNo?: string;
  /** เลขที่บันทึกเสนอแต่งตั้งกรรมการสอบหาข้อเท็จจริง (กรณีมีพัสดุสูญหาย/ขาด) */
  investigationMemoNo?: string;
  committee: AuditCommitteeMember[];
  assetChecks: Record<string, { condition: AuditAssetCondition; note?: string; checkedAt?: string }>;
  materialChecks: Record<string, { countedQty: number; note?: string; checkedAt?: string }>;
  summaryNote: string;
  status: 'in_progress' | 'submitted' | 'acknowledged';
  sentToAreaOffice?: boolean;
  directorNote?: string;
  updatedAt: string;
  updatedBy?: string;
}
