// ============================================================================
// ชนิดข้อมูลและค่าตั้งต้น ระบบจัดซื้อจัดจ้างและเบิกจ่ายงบประมาณ
// โรงเรียนบ้านคลองมดแดง สังกัด สพป.กำแพงเพชร เขต 2
// ============================================================================

import {
  DIRECTOR_NAME,
  DIRECTOR_POSITION,
  SCHOOL_ADDRESS,
  SCHOOL_AFFILIATION,
  SCHOOL_NAME,
} from '../../config/siteLinks.ts';

/** ประเภทงาน: จัดซื้อวัสดุ / จัดจ้าง / จ้างเหมา */
/** BUY = ซื้อจากผู้ขายรายเดียว, ADVANCE_BUY = ครูสำรองจ่ายซื้อจากหลายร้านแล้วเบิกชดเชย */
export type ProcurementType = 'BUY' | 'HIRE' | 'CONTRACT_HIRE' | 'ADVANCE_BUY';

/** สถานะการอนุมัติและเบิกจ่ายในระบบโรงเรียน */
export type ProcurementApprovalStatus = 'draft' | 'pending' | 'approved' | 'received' | 'paid' | 'rejected';

export const PROCUREMENT_APPROVAL_LABEL: Record<ProcurementApprovalStatus, string> = {
  draft: 'ฉบับร่าง',
  pending: 'รออนุมัติ (เสนอ ผอ./พัสดุ)',
  approved: 'อนุมัติจัดซื้อ/จัดจ้างแล้ว',
  received: 'ตรวจรับพัสดุแล้ว',
  paid: 'เบิกจ่ายเสร็จสิ้น',
  rejected: 'ส่งกลับแก้ไข',
};

/** งานจัดซื้อ (รวมแบบสำรองจ่าย) */
export function isBuyType(t: ProcurementType): boolean {
  return t === 'BUY' || t === 'ADVANCE_BUY';
}

/** โหมดภาษีมูลค่าเพิ่ม */
export type VatMode = 'NONE' | 'INCLUDED' | 'EXCLUDED';

/** ผู้รับรายงานผลการพิจารณาและขออนุมัติซื้อ/จ้าง */
export type ReportRecipient = 'DIRECTOR' | 'HEAD_OFFICER';

/** รูปแบบใบเสนอราคา */
export type QuotationForm = 'STANDARD' | 'SCHOOL_WRITTEN';

/** หมวดรายจ่าย (งบดำเนินงาน) */
export type ExpenseCategory = 'COMPENSATION' | 'SERVICE' | 'MATERIAL' | 'UTILITY' | 'OTHER';

/** แหล่งงบประมาณ */
export type BudgetSource = 'SUBSIDY' | 'ACTIVITY' | 'SUPPORT' | 'INCOME' | 'OTHER';

export type VendorKind = 'PERSON' | 'SHOP' | 'COMPANY';

export type CommitteeRole = 'CHAIR' | 'MEMBER' | 'SOLE';

// ---------------------------------------------------------------------------
// บุคลากร / การตั้งค่าโรงเรียน
// ---------------------------------------------------------------------------

export interface Person {
  name: string;
  position: string;
}

export interface SchoolConfig {
  schoolName: string;
  affiliationShort: string;
  affiliationFull: string;
  address: string;
  phone: string;
  /** รหัสหนังสือราชการ เช่น "ศธ.04024.137" */
  docPrefix: string;
  director: Person;
  /** รองผู้อำนวยการ (ว่าง = ไม่แสดงช่องความเห็นรอง ผอ.) */
  deputyDirector: Person;
  headOfficer: Person;
  officer: Person;
  planHead: Person;
  financeOfficer: Person;
  generalAdminHead: Person;
  /** แสดงช่องความเห็น/ลงนามรองผู้อำนวยการ (แบบฟอร์มปี 2569 ไม่มี) */
  showDeputy?: boolean;
  /** รายชื่อครู/บุคลากรสำหรับเลือกชื่อ (ผู้รับผิดชอบ กรรมการ ฯลฯ) */
  teachers?: Person[];
  /** อีเมลเจ้าหน้าที่พัสดุ/หัวหน้าเจ้าหน้าที่/ผู้บริหาร ที่มีสิทธิ์จัดการงานพัสดุร่วมกับแอดมิน */
  officerEmails?: string[];
}

export const DEFAULT_SCHOOL_CONFIG: SchoolConfig = {
  schoolName: SCHOOL_NAME,
  affiliationShort: 'สพป.กำแพงเพชร เขต 2',
  affiliationFull: SCHOOL_AFFILIATION.replace(/^สังกัด/, ''),
  address: SCHOOL_ADDRESS,
  phone: '',
  docPrefix: 'ศธ.04024.137',
  director: { name: DIRECTOR_NAME, position: DIRECTOR_POSITION },
  deputyDirector: { name: 'นางสาวเจนจีรา บุญเกตุ', position: `รองผู้อำนวยการ${SCHOOL_NAME}` },
  headOfficer: { name: 'นายธิติวุฒิ เตยไธสง', position: 'หัวหน้าเจ้าหน้าที่' },
  officer: { name: 'นางสาวธญาภรณ์ คล้ายเพ็ง', position: 'เจ้าหน้าที่' },
  planHead: { name: 'นางสาวธิดารัตน์ แรตสอน', position: 'หัวหน้างานแผนงาน' },
  financeOfficer: { name: 'นางสาวไอยรดา อาจจีน', position: 'เจ้าหน้าที่การเงิน' },
  generalAdminHead: { name: 'นายพีระ เดชะผล', position: 'หัวหน้ากลุ่มบริหารงานทั่วไป' },
  teachers: [
    { name: 'นายอนันตชัย เพ็ชรรี่', position: 'ครู' },
    { name: 'นางสาวอาริษา ฉิมสุพร', position: 'ครู' },
    { name: 'นายพิศุทธิ์ เชาวลิตโรจน์', position: 'ครูผู้ช่วย' },
  ],
  officerEmails: [],
};

// ---------------------------------------------------------------------------
// ผู้ขาย / ผู้รับจ้าง
// ---------------------------------------------------------------------------

export interface Vendor {
  id: string;
  kind: VendorKind;
  /** ชื่อร้าน/บริษัท หรือชื่อบุคคล (กรณีบุคคลธรรมดา) */
  name: string;
  /** ผู้มีอำนาจลงนาม / ผู้จัดการ (ถ้าว่าง ใช้ชื่อผู้ขาย) */
  representative: string;
  representativeTitle: string;
  taxId: string;
  /** ทะเบียนการค้าเลขที่ */
  tradeRegNo?: string;
  address: string;
  phone: string;
  mobile: string;
  age: string;
  nationality: string;
  bankAccountNo: string;
  bankAccountName: string;
  bankName: string;
  bankBranch: string;
}

export function emptyVendor(): Vendor {
  return {
    id: uid(),
    kind: 'SHOP',
    name: '',
    representative: '',
    representativeTitle: 'ผู้จัดการ',
    taxId: '',
    address: '',
    phone: '',
    mobile: '',
    age: '',
    nationality: 'ไทย',
    bankAccountNo: '',
    bankAccountName: '',
    bankName: '',
    bankBranch: '',
  };
}

// ---------------------------------------------------------------------------
// โครงการ / งบประมาณ
// ---------------------------------------------------------------------------

export interface Project {
  id: string;
  name: string;
  academicYear: string;
  budgetSource: BudgetSource;
  /** งบประมาณที่ได้รับจัดสรร */
  allocated: number;
  /** ยอดที่ใช้ไปก่อนเริ่มบันทึกในระบบ (ยกมา) */
  usedBeforeSystem: number;
  owner: string;
}

// ---------------------------------------------------------------------------
// รายการพัสดุ / คณะกรรมการ
// ---------------------------------------------------------------------------

export interface LineItem {
  id: string;
  description: string;
  quantity: number;
  unit: string;
  /** ราคาต่อหน่วยที่ตกลงซื้อ/จ้าง */
  unitPrice: number;
  /** ราคาที่สืบจากท้องตลาด (หน่วยละ) — ว่าง = เท่ากับ unitPrice */
  marketPrice?: number;
  category: ExpenseCategory;
  /** ร้านค้าที่ซื้อ (ชุดสำรองจ่าย) */
  shop?: string;
  /** ไม่มีใบเสร็จ — ใส่ในใบรับรองแทนใบเสร็จ (บก.111) */
  noReceipt?: boolean;
}

export interface CommitteeMember {
  name: string;
  position: string;
}

// ---------------------------------------------------------------------------
// รายการจัดซื้อจัดจ้าง (หนึ่งชุดเอกสาร)
// ---------------------------------------------------------------------------

export interface ProcurementRecord {
  id: string;
  createdAt: string;
  updatedAt: string;
  type: ProcurementType;
  academicYear: string;
  /** ปีในเลขที่หนังสือ/ใบสั่ง/คำสั่ง (ปีงบประมาณ) — ว่าง = ใช้ปีการศึกษา */
  docYear?: string;

  // โครงการ / กิจกรรม
  projectId: string;
  activityName: string;
  /** ชื่องาน เช่น "วัสดุสำหรับกิจกรรมพัฒนานวัตกรรม..." (ไม่ต้องขึ้นต้นด้วย ซื้อ/จ้าง) */
  title: string;
  reason: string;
  location: string;
  requester: Person;
  /** หัวหน้ากลุ่มงานที่เสนอความเห็นในหน้าแรก */
  groupHead: Person;

  // เลขที่หนังสือ
  /** เลขหนังสือขออนุญาตดำเนินกิจกรรม เช่น "กง016" */
  requestMemoNo: string;
  /** เลขฐานหนังสือชุดจัดซื้อ เช่น "กง098" → รันเป็น .1 .2 .3 */
  procurementMemoNo: string;
  commandNo: string;
  orderNo: string;
  quotationNo: string;
  deliveryNoteNo: string;

  // วันที่ (YYYY-MM-DD, ว่าง = เว้นจุดให้เขียนเอง)
  requestDate: string;
  activityDate: string;
  reportDate: string;
  commandDate: string;
  quotationDate: string;
  approvalDate: string;
  orderDate: string;
  dueDate: string;
  deliveryDate: string;
  inspectionDate: string;
  paymentDate: string;

  // รายการ / ราคา
  items: LineItem[];
  vatMode: VatMode;
  withholdingTaxPercent: number;
  deliveryDays: number;
  priceValidDays: number;
  warranty: string;

  // ผู้ขาย
  vendorId: string;
  /** ผู้สำรองจ่ายเงิน (ชุดสำรองจ่าย) */
  advancePayer?: { name: string; position: string; address: string };
  priceNegotiator: Person;
  quotationForm: QuotationForm;

  // คณะกรรมการตรวจรับ (1-3 คน)
  committeeSize: 1 | 2 | 3;
  committee: CommitteeMember[];

  reportRecipient: ReportRecipient;

  // ไฟล์แนบ (data URL)
  idCardImage: string;
  deliveryPhotos: string[];

  // สิ่งที่ส่งมาด้วย (หน้า 1)
  attachCommand: boolean;
  /** เลขที่คำสั่งที่แนบในบันทึกขออนุญาต (คำสั่งดำเนินงาน) — ว่าง = ใช้เลขคำสั่งแต่งตั้งผู้ตรวจรับ */
  attachCommandNo?: string;
  attachProjectCopy: boolean;
  attachEstimate: boolean;
  attachQuotation: boolean;
  attachOther: boolean;

  note: string;
  /** รายงานผลการดำเนินโครงการ/กิจกรรม (ส่งหลังดำเนินกิจกรรม) */
  report?: ActivityReport;
  /** พิมพ์วันที่ลงในเอกสาร (ค่าเริ่มต้น: ไม่พิมพ์ — เว้นให้เขียนด้วยมือตามแบบฟอร์มโรงเรียน) */
  printDates?: boolean;
  /** สถานะอนุมัติ/ดำเนินการในระบบโรงเรียน */
  approvalStatus?: ProcurementApprovalStatus;
  approvalNote?: string;
  approvedBy?: string;
  approvedAt?: string;
  /** ข้อมูลผู้สร้างเอกสาร (สำหรับตรวจสอบสิทธิ์แก้ไขฉบับร่างของครู) */
  createdByEmail?: string;
  createdByName?: string;
  /** บันทึกรับเข้าคลังวัสดุ/ทะเบียนครุภัณฑ์แล้วหรือยัง */
  syncedToInventory?: boolean;
}

// ---------------------------------------------------------------------------
// ป้ายชื่อ / คำศัพท์
// ---------------------------------------------------------------------------

export const PROCUREMENT_TYPE_LABEL: Record<ProcurementType, string> = {
  BUY: 'จัดซื้อวัสดุ',
  HIRE: 'จัดจ้าง',
  CONTRACT_HIRE: 'จ้างเหมา',
  ADVANCE_BUY: 'จัดซื้อ (สำรองจ่าย)',
};

export const VAT_MODE_LABEL: Record<VatMode, string> = {
  NONE: 'ไม่มี VAT',
  INCLUDED: 'รวม VAT 7% แล้ว',
  EXCLUDED: 'แยก VAT 7%',
};

export const EXPENSE_CATEGORY_LABEL: Record<ExpenseCategory, string> = {
  COMPENSATION: 'ค่าตอบแทน',
  SERVICE: 'ค่าใช้สอย',
  MATERIAL: 'ค่าวัสดุ',
  UTILITY: 'ค่าสาธารณูปโภค',
  OTHER: 'อื่น ๆ',
};

export const BUDGET_SOURCE_LABEL: Record<BudgetSource, string> = {
  SUBSIDY: 'เงินอุดหนุนรายหัว',
  ACTIVITY: 'เงินกิจกรรมพัฒนาฯ',
  SUPPORT: 'เงินสนับสนุนฯ',
  INCOME: 'เงินรายได้',
  OTHER: 'เงินอื่น ๆ',
};

export const VENDOR_KIND_LABEL: Record<VendorKind, string> = {
  PERSON: 'บุคคลธรรมดา',
  SHOP: 'ร้านค้า',
  COMPANY: 'บริษัท / หจก.',
};

/** คำศัพท์ที่สลับอัตโนมัติตามประเภทงาน */
export interface ProcurementTerms {
  /** ซื้อ / จ้าง / จ้างเหมา */
  verb: string;
  /** ซื้อ / จ้าง (ใช้ในชื่อเรื่องตามระเบียบ) */
  shortVerb: string;
  /** จัดซื้อ / จัดจ้าง / จ้างเหมา */
  action: string;
  /** ผู้ขาย / ผู้รับจ้าง */
  party: string;
  /** ผู้ซื้อ / ผู้จ้าง */
  buyer: string;
  /** ใบสั่งซื้อ / ใบสั่งจ้าง */
  order: string;
  /** พัสดุ / งานจ้าง */
  goods: string;
  /** ส่งมอบพัสดุ / ส่งมอบงาน */
  deliverVerb: string;
  /** ค่าพัสดุ / ค่าจ้าง */
  cost: string;
  /** ร้อยละค่าปรับต่อวัน */
  penaltyRate: string;
  penaltyBase: string;
  defaultCategory: ExpenseCategory;
}

export function getTerms(type: ProcurementType): ProcurementTerms {
  if (isBuyType(type)) {
    return {
      verb: 'ซื้อ',
      shortVerb: 'ซื้อ',
      action: 'จัดซื้อ',
      party: 'ผู้ขาย',
      buyer: 'ผู้ซื้อ',
      order: 'ใบสั่งซื้อ',
      goods: 'พัสดุ',
      deliverVerb: 'ส่งมอบพัสดุ',
      cost: 'ค่าพัสดุ',
      penaltyRate: '0.20',
      penaltyBase: 'ของราคาสิ่งของที่ยังไม่ได้รับมอบ',
      defaultCategory: 'MATERIAL',
    };
  }
  const contract = type === 'CONTRACT_HIRE';
  return {
    verb: contract ? 'จ้างเหมา' : 'จ้าง',
    shortVerb: 'จ้าง',
    action: contract ? 'จ้างเหมา' : 'จัดจ้าง',
    party: 'ผู้รับจ้าง',
    buyer: 'ผู้จ้าง',
    order: 'ใบสั่งจ้าง',
    goods: 'งานจ้าง',
    deliverVerb: 'ส่งมอบงาน',
    cost: 'ค่าจ้าง',
    penaltyRate: '0.10',
    penaltyBase: 'ของราคาค่าจ้างทั้งหมด',
    defaultCategory: 'SERVICE',
  };
}

/** บทบาทกรรมการตามลำดับและจำนวน */
export function committeeRoleLabel(index: number, size: number): string {
  if (size === 1) return 'ผู้ตรวจรับพัสดุ';
  return index === 0 ? 'ประธานกรรมการ' : 'กรรมการ';
}

// ---------------------------------------------------------------------------
// ตัวช่วยสร้างข้อมูล
// ---------------------------------------------------------------------------

export function uid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

export function todayISO(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** ปีงบประมาณ พ.ศ. (เริ่ม 1 ต.ค.) */
export function currentFiscalYear(): string {
  const d = new Date();
  const be = d.getFullYear() + 543;
  return String(d.getMonth() >= 9 ? be + 1 : be);
}

/** ปีที่ใช้ในเลขที่หนังสือ */
export function docYearOf(r: Pick<ProcurementRecord, 'docYear' | 'academicYear'>): string {
  return r.docYear?.trim() || r.academicYear;
}

export function currentAcademicYear(): string {
  // ปีการศึกษาไทยเริ่ม 16 พ.ค.
  const d = new Date();
  const be = d.getFullYear() + 543;
  return String(d.getMonth() < 4 ? be - 1 : be);
}

export function emptyLineItem(category: ExpenseCategory = 'MATERIAL'): LineItem {
  return { id: uid(), description: '', quantity: 1, unit: '', unitPrice: 0, category };
}

export function emptyRecord(config: SchoolConfig, type: ProcurementType = 'BUY'): ProcurementRecord {
  const now = new Date().toISOString();
  const year = currentAcademicYear();
  return {
    id: uid(),
    createdAt: now,
    updatedAt: now,
    type,
    academicYear: year,
    docYear: '',
    projectId: '',
    activityName: '',
    title: '',
    reason: 'ใช้ดำเนินตามโครงการ',
    location: config.schoolName,
    requester: { name: '', position: `ครู${config.schoolName}` },
    groupHead: { ...config.generalAdminHead },
    requestMemoNo: '',
    procurementMemoNo: '',
    commandNo: '',
    orderNo: '',
    quotationNo: '',
    deliveryNoteNo: '',
    requestDate: '',
    activityDate: '',
    reportDate: '',
    commandDate: '',
    quotationDate: '',
    approvalDate: '',
    orderDate: '',
    dueDate: '',
    deliveryDate: '',
    inspectionDate: '',
    paymentDate: '',
    items: [emptyLineItem(getTerms(type).defaultCategory)],
    vatMode: 'NONE',
    withholdingTaxPercent: 0,
    deliveryDays: isBuyType(type) ? 7 : 3,
    priceValidDays: isBuyType(type) ? 30 : 15,
    warranty: '-',
    vendorId: '',
    priceNegotiator: { ...config.officer },
    // แบบฟอร์มโรงเรียน: ชุดจัดซื้อใช้ใบเสนอราคาเขียนที่โรงเรียน + รายงานผลเรียนหัวหน้าเจ้าหน้าที่
    //                  ชุดจัดจ้างใช้แบบเสนอราคา (ข้อ 1–4) + รายงานผลเรียนผู้อำนวยการ
    quotationForm: isBuyType(type) ? 'SCHOOL_WRITTEN' : 'STANDARD',
    committeeSize: 3,
    committee: [
      { name: '', position: 'ครู' },
      { name: '', position: 'ครู' },
      { name: '', position: 'ครู' },
    ],
    reportRecipient: isBuyType(type) ? 'HEAD_OFFICER' : 'DIRECTOR',
    idCardImage: '',
    deliveryPhotos: [],
    attachCommand: true,
    attachProjectCopy: true,
    attachEstimate: true,
    attachQuotation: true,
    attachOther: false,
    note: '',
  };
}

export function emptyProject(): Project {
  return {
    id: uid(),
    name: '',
    academicYear: currentAcademicYear(),
    budgetSource: 'SUBSIDY',
    allocated: 0,
    usedBeforeSystem: 0,
    owner: '',
  };
}

/** ช่องวันที่ทั้งหมดในชุดเอกสาร */
export const DATE_FIELDS = [
  'requestDate',
  'activityDate',
  'reportDate',
  'commandDate',
  'quotationDate',
  'approvalDate',
  'orderDate',
  'dueDate',
  'deliveryDate',
  'inspectionDate',
  'paymentDate',
] as const satisfies ReadonlyArray<keyof ProcurementRecord>;

// ---------------------------------------------------------------------------
// รายงานผลการดำเนินโครงการ/กิจกรรม (สรุปกิจกรรม)
// ---------------------------------------------------------------------------

export interface IndicatorRow {
  text: string;
  target: string;
  result: string;
}

export interface AttendanceRow {
  level: string;
  total: number;
  attended: number;
}

export interface ReportPhoto {
  src: string;
  caption: string;
}

export type ActivityStatus = 'DONE' | 'PARTIAL' | 'NOT_DONE';

export interface ActivityReport {
  memoNo: string;
  reportDate: string;
  /** ระดับชั้นที่สอน */
  classLevel: string;
  /** กลุ่มสาระการเรียนรู้ */
  subjectGroup: string;
  /** กลุ่มบริหารงาน (วิชาการ / งบประมาณ / บุคคล / ทั่วไป) */
  adminGroup: string;
  /** รายชื่อผู้รับผิดชอบโครงการ/กิจกรรม */
  responsibles: string;
  /** ระยะเวลาดำเนินการ เช่น "10 - 14 สิงหาคม 2569" */
  period: string;
  /** สนองนโยบาย/กลยุทธ์/จุดเน้น/มาตรฐาน — 1 บรรทัดต่อ 1 ข้อ เว้นวรรคนำหน้า 2 ช่องต่อระดับย่อหน้า */
  alignment: string;
  objectives: string;
  status: ActivityStatus;
  notDoneReason: string;
  quantTargets: string;
  qualTargets: string;
  indicators: IndicatorRow[];
  overallPercent: string;
  satisfactionMean: string;
  satisfactionLevel: string;
  /** งบที่ได้รับอนุมัติสำหรับกิจกรรมนี้ (ว่าง = ใช้ยอดขอใช้ในบันทึกขออนุญาต) */
  approvedBudget: number | null;
  strengths: string;
  improvements: string;
  suggestions: string;
  /** ข้อคำถามประเมินข้อ 3.4 และ 3.5 ที่เจ้าของโครงการกำหนดเอง */
  extraEvalItems: [string, string];
  /** รายการประเมินความพึงพอใจ (1 บรรทัด/ข้อ, ขึ้นต้น # = หัวข้อด้าน) — ว่าง = ใช้ชุดมาตรฐาน */
  evalItems?: string;
  /** ค่าเฉลี่ยรายข้อ (เรียงตามข้อที่ไม่ใช่หัวข้อ) */
  evalMeans?: string[];
  /** หัวแบบสำรวจ: ข้อความใต้ชื่อโรงเรียน เช่น "ภาคเรียนที่ 2 ปีการศึกษา 2569" และวันที่จัด */
  evalSubtitle?: string;
  /** ส่วนที่ 1 ของแบบสำรวจ: กลุ่มผู้ตอบ คั่นด้วย , เช่น "อนุบาล, ป.1-3, ป.4-6, ม.1-3" */
  evalGroups?: string;
  /** จำนวนผู้ตอบแบบสำรวจ */
  evalRespondents?: number;
  /** ตารางสรุปผู้เข้าร่วมรายชั้น */
  attendance?: AttendanceRow[];
  /** เอกสารภาคผนวกแบบสแกน (ใบลงทะเบียน ฯลฯ) หน้าละ 1 ภาพ */
  appendixScans?: ReportPhoto[];
  photos: ReportPhoto[];
}

export const ACTIVITY_STATUS_LABEL: Record<ActivityStatus, string> = {
  DONE: 'แล้วเสร็จครบถ้วนทุกกิจกรรม',
  PARTIAL: 'จบภาคการศึกษา ยังมีบางกิจกรรมที่ไม่ได้ดำเนินการ',
  NOT_DONE: 'ไม่ได้ดำเนินโครงการ/กิจกรรม',
};

export const DEFAULT_ALIGNMENT = [
  'สนองนโยบายและจุดเน้น สพฐ.',
  '  นโยบายข้อที่ ',
  'สนองจุดเน้นและกลยุทธ์ สพป.กำแพงเพชร เขต 2',
  '  จุดเน้นที่ ',
  '  กลยุทธ์ที่ ',
  'สอดคล้องมาตรฐาน สมศ.',
  '  มาตรฐานที่ ',
  'กลยุทธ์สถานศึกษา',
  '  กลยุทธ์ที่ ',
].join('\n');

export function emptyReport(): ActivityReport {
  return {
    memoNo: '',
    reportDate: '',
    classLevel: '',
    subjectGroup: '',
    adminGroup: '',
    responsibles: '',
    period: '',
    alignment: DEFAULT_ALIGNMENT,
    objectives: '',
    status: 'DONE',
    notDoneReason: '',
    quantTargets: '',
    qualTargets: '',
    indicators: [
      { text: 'ร้อยละของนักเรียนที่เข้าร่วมกิจกรรม', target: '90', result: '' },
      { text: 'ร้อยละความพึงพอใจของผู้เข้าร่วมกิจกรรม', target: '85', result: '' },
    ],
    overallPercent: '',
    satisfactionMean: '',
    satisfactionLevel: '',
    approvedBudget: null,
    strengths: '',
    improvements: '',
    suggestions: '',
    extraEvalItems: ['', ''],
    photos: [],
  };
}

export const DEFAULT_EVAL_ITEMS = [
  '# ด้านความเหมาะสมของการดำเนินโครงการ',
  'เป็นโครงการที่เกิดประโยชน์แก่ผู้เรียน ผู้ปกครอง ชุมชน ฯลฯ',
  'โครงการ/กิจกรรม มีความเหมาะสมกับสภาพปัจจุบันของโรงเรียน',
  'ความเหมาะสมของการจัดสรรงบประมาณในโครงการ/กิจกรรม',
  'วัสดุอุปกรณ์เพียงพอสำหรับการดำเนินงานโครงการ/กิจกรรม',
  'ความเหมาะสมของสถานที่ที่ใช้ในการดำเนินงานโครงการ/กิจกรรม',
  '# ด้านความพึงพอใจของการดำเนินโครงการ',
  'โครงการ/กิจกรรม ให้ความสำคัญแก่ผู้เข้าร่วมกิจกรรม',
  'ลำดับขั้นตอน พิธีการ เหมาะสม ถูกต้อง ครบถ้วน',
  'ขั้นตอนและระยะเวลาในการดำเนินการกิจกรรม',
  'ได้รับความรู้และประโยชน์จากการเข้าร่วมกิจกรรม',
  '# ภาพรวมของการดำเนินกิจกรรม',
  'ความพึงพอใจโดยรวมต่อการจัดกิจกรรมในครั้งนี้',
].join('\n');

export function evalItemsOf(rp: ActivityReport): string {
  return rp.evalItems?.trim() ? rp.evalItems : DEFAULT_EVAL_ITEMS;
}

export function reportOf(r: ProcurementRecord): ActivityReport {
  return { ...emptyReport(), ...(r.report ?? {}) };
}
