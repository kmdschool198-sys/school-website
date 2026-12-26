export type SuppliesFormId =
  // วัสดุ (6)
  | 'stock_card'
  | 'stock_summary'
  | 'requisition_form'
  | 'receive_receipt'
  | 'monthly_count'
  | 'fy_rollover'
  // ครุภัณฑ์ (7)
  | 'asset_register'
  | 'asset_card'
  | 'asset_labels'
  | 'borrow_form'
  | 'handover_form'
  | 'repair_history'
  | 'depreciation_report'
  // ตรวจสอบพัสดุประจำปี (8)
  | 'audit_1_proposal'
  | 'audit_2_order'
  | 'audit_3_material_sheet'
  | 'audit_4_asset_sheet'
  | 'audit_5_abnormal'
  | 'audit_6_report_memo'
  | 'audit_7_transmittal'
  | 'audit_8_investigation';

export interface SuppliesFormMeta {
  id: SuppliesFormId;
  num: number;
  group: 'material' | 'asset' | 'annual';
  title: string;
  subtitle: string;
  landscape: boolean;
  fileName: (fy: string) => string;
}

export const SUPPLIES_FORMS: SuppliesFormMeta[] = [
  // หมวดวัสดุ (6)
  { id: 'stock_card', num: 1, group: 'material', title: 'บัญชีวัสดุ (รายตัว)', subtitle: 'ทะเบียนคุมรับ-จ่าย-คงเหลือ และมูลค่าคงเหลือ', landscape: true, fileName: (fy) => `01-บัญชีวัสดุรายตัว-${fy}` },
  { id: 'stock_summary', num: 2, group: 'material', title: 'ทะเบียนสรุปวัสดุคงคลัง', subtitle: 'สรุปยอดยกมา รับ จ่าย คงเหลือ และมูลค่าทั้งโรงเรียน', landscape: true, fileName: (fy) => `02-ทะเบียนสรุปวัสดุคงคลัง-${fy}` },
  { id: 'requisition_form', num: 3, group: 'material', title: 'ใบเบิกพัสดุ', subtitle: 'แบบฟอร์มขอเบิก อนุมัติ และลงนามรับวัสดุ', landscape: false, fileName: (fy) => `03-ใบเบิกพัสดุ-${fy}` },
  { id: 'receive_receipt', num: 4, group: 'material', title: 'หลักฐานรับวัสดุเข้าคลัง', subtitle: 'ใบรับวัสดุเข้าคลังตามเอกสารรับเข้า/ใบสั่งซื้อ', landscape: false, fileName: (fy) => `04-หลักฐานรับวัสดุเข้าคลัง-${fy}` },
  { id: 'monthly_count', num: 5, group: 'material', title: 'รายงานตรวจนับวัสดุรายเดือน', subtitle: 'เทียบยอดตามบัญชีกับยอดนับจริง พร้อมผลต่างขาด/เกิน', landscape: true, fileName: (fy) => `05-ตรวจนับวัสดุรายเดือน-${fy}` },
  { id: 'fy_rollover', num: 6, group: 'material', title: 'รายงานปิดปีงบประมาณและยกยอด', subtitle: 'สรุปยอดวัสดุคงเหลือยกยอดไปปีงบประมาณถัดไป', landscape: true, fileName: (fy) => `06-ปิดปีงบประมาณยกยอด-${fy}` },
  // หมวดครุภัณฑ์ (7)
  { id: 'asset_register', num: 7, group: 'asset', title: 'ทะเบียนคุมทรัพย์สิน (รวม)', subtitle: 'บัญชีครุภัณฑ์ทั้งหมดในโรงเรียน พร้อมมูลค่าและผู้ดูแล', landscape: true, fileName: (fy) => `07-ทะเบียนคุมทรัพย์สิน-${fy}` },
  { id: 'asset_card', num: 8, group: 'asset', title: 'ทะเบียนคุมทรัพย์สินรายตัว', subtitle: 'การ์ดคุมครุภัณฑ์รายชิ้น ประวัติซ่อม และค่าเสื่อมราคา', landscape: true, fileName: (fy) => `08-ทะเบียนคุมทรัพย์สินรายตัว-${fy}` },
  { id: 'asset_labels', num: 9, group: 'asset', title: 'ป้ายรหัส & QR ติดครุภัณฑ์', subtitle: 'สติ๊กเกอร์ A4 แบบ 2 คอลัมน์ พร้อมรหัส วันที่ ราคา และ QR', landscape: false, fileName: (fy) => `09-ป้ายรหัสครุภัณฑ์-${fy}` },
  { id: 'borrow_form', num: 10, group: 'asset', title: 'ใบยืมพัสดุ / ครุภัณฑ์', subtitle: 'หลักฐานการขอยืมและอนุมัติยืมครุภัณฑ์ไปใช้งาน', landscape: false, fileName: (fy) => `10-ใบยืมพัสดุ-${fy}` },
  { id: 'handover_form', num: 11, group: 'asset', title: 'ใบส่งมอบและรับคืนครุภัณฑ์', subtitle: 'หลักฐานการส่งมอบและตรวจรับคืนสภาพครุภัณฑ์', landscape: false, fileName: (fy) => `11-ใบส่งมอบรับคืนครุภัณฑ์-${fy}` },
  { id: 'repair_history', num: 12, group: 'asset', title: 'บันทึกประวัติการซ่อมบำรุง', subtitle: 'ประวัติการส่งซ่อม อาการชำรุด ร้านซ่อม และค่าซ่อมสะสม', landscape: true, fileName: (fy) => `12-ประวัติการซ่อมบำรุง-${fy}` },
  { id: 'depreciation_report', num: 13, group: 'asset', title: 'รายงานค่าเสื่อมราคาครุภัณฑ์', subtitle: 'คำนวณค่าเสื่อมวิธีเส้นตรง ประจำปี สะสม และมูลค่าสุทธิ', landscape: true, fileName: (fy) => `13-รายงานค่าเสื่อมราคา-${fy}` },
  // หมวดตรวจสอบพัสดุประจำปี (8 ฉบับครบชุด)
  { id: 'audit_1_proposal', num: 14, group: 'annual', title: '1. บันทึกเสนอแต่งตั้งกรรมการ', subtitle: 'บันทึกข้อความขอแต่งตั้งคณะกรรมการตรวจสอบพัสดุประจำปี', landscape: false, fileName: (fy) => `14-บันทึกเสนอแต่งตั้งกรรมการตรวจพัสดุ-${fy}` },
  { id: 'audit_2_order', num: 15, group: 'annual', title: '2. คำสั่งแต่งตั้งกรรมการตรวจพัสดุ', subtitle: 'คำสั่งโรงเรียนแต่งตั้งคณะกรรมการตรวจสอบพัสดุประจำปี', landscape: false, fileName: (fy) => `15-คำสั่งแต่งตั้งกรรมการตรวจพัสดุ-${fy}` },
  { id: 'audit_3_material_sheet', num: 16, group: 'annual', title: '3. ใบตรวจนับวัสดุประจำปี', subtitle: 'ตารางตรวจนับวัสดุคงเหลือ ณ สิ้นปีงบประมาณ', landscape: true, fileName: (fy) => `16-ใบตรวจนับวัสดุประจำปี-${fy}` },
  { id: 'audit_4_asset_sheet', num: 17, group: 'annual', title: '4. บัญชีผลการตรวจครุภัณฑ์', subtitle: 'สรุปสภาพครุภัณฑ์ทุกรายการจากการตรวจนับประจำปี', landscape: true, fileName: (fy) => `17-ผลการตรวจครุภัณฑ์ประจำปี-${fy}` },
  { id: 'audit_5_abnormal', num: 18, group: 'annual', title: '5. รายการพัสดุผิดปกติ/ชำรุด', subtitle: 'บัญชีพัสดุชำรุด เสื่อมสภาพ สูญหาย หรือไม่จำเป็นต้องใช้', landscape: true, fileName: (fy) => `18-รายการพัสดุชำรุดผิดปกติ-${fy}` },
  { id: 'audit_6_report_memo', num: 19, group: 'annual', title: '6. บันทึกรายงานผลการตรวจสอบ', subtitle: 'บันทึกข้อความรายงานผลการตรวจสอบพัสดุประจำปี เสนอ ผอ.', landscape: false, fileName: (fy) => `19-รายงานผลการตรวจสอบพัสดุประจำปี-${fy}` },
  { id: 'audit_7_transmittal', num: 20, group: 'annual', title: '7. หนังสือนำส่งรายงานต่อ สพป.', subtitle: 'หนังสือราชการนำส่งรายงานตรวจสอบพัสดุถึงเขตพื้นที่ฯ', landscape: false, fileName: (fy) => `20-หนังสือนำส่งรายงานพัสดุ-${fy}` },
  { id: 'audit_8_investigation', num: 21, group: 'annual', title: '8. บันทึกสอบหาข้อเท็จจริง', subtitle: 'บันทึกข้อความแต่งตั้งกรรมการสอบหาข้อเท็จจริงกรณีพัสดุขาด/สูญหาย', landscape: false, fileName: (fy) => `21-บันทึกสอบหาข้อเท็จจริงพัสดุ-${fy}` },
];
