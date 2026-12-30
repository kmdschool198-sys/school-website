// ข้อมูลตัวอย่างจากชุดเบิกจริงปี 2569 (ใช้ทดลองระบบ)
import {
  type LineItem,
  type ProcurementRecord,
  type Project,
  type SchoolConfig,
  type Vendor,
  emptyRecord,
  emptyReport,
  emptyVendor,
  uid,
} from './types/procurement.ts';

export function buildSampleData(config: SchoolConfig): {
  project: Project;
  vendors: Vendor[];
  record: ProcurementRecord;
} {
  const project: Project = {
    id: uid(),
    name: 'โครงการกิจกรรมพัฒนาผู้เรียนเพื่อเสริมสร้างสมรรถนะและทักษะในศตวรรษที่ 21',
    academicYear: '2569',
    budgetSource: 'SUBSIDY',
    allocated: 52167,
    usedBeforeSystem: 0,
    owner: 'นายอนันตชัย เพ็ชรรี่',
  };

  const shop: Vendor = {
    ...emptyVendor(),
    kind: 'COMPANY',
    name: 'บริษัท ตัวอย่างวัสดุการศึกษา จำกัด',
    representative: 'นางสาวตัวอย่าง ผู้จัดการ',
    representativeTitle: 'ผู้จัดการ',
    taxId: '0000000000000',
    address: '99/1 ตำบลตัวอย่าง อำเภอเมือง จังหวัดกำแพงเพชร',
  };

  const person: Vendor = {
    ...emptyVendor(),
    kind: 'PERSON',
    name: 'นายสมชาย ตัวอย่างดี',
    representative: '',
    representativeTitle: '',
    taxId: '1-0000-00000-00-0',
    address: '99 หมู่ 1 ตำบลตัวอย่าง อำเภอคลองลาน จังหวัดกำแพงเพชร',
    mobile: '080-000-0000',
    age: '35',
  };

  const raw: Array<[string, number, string, number]> = [
    ['ถุงขยะดำ ขนาด 30×40 นิ้ว', 2, 'แพ็ค', 80],
    ['ฟิวเจอร์บอร์ด ขนาด 65×122 ซม.', 2, 'แผ่น', 52],
    ['สติ๊กเกอร์ใสแผ่นใหญ่ ขนาด 53×70 ซม.', 20, 'แผ่น', 20],
    ['กระดาษ DOUBLE A 80 แกรม (1 กล่องมี 5 รีม)', 1, 'กล่อง', 625],
    ['กระดาษการ์ดขาว 180 แกรม A4 แพ็ค 100 แผ่น', 1, 'แพ็ค', 138],
    ['กระดาษโฟโต้ GLOSSY A4 150 แกรม 1 หน้า แพ็ค 100 แผ่น', 1, 'แพ็ค', 235],
    ['เทปใสแกนเล็ก 1 นิ้ว Scotch', 4, 'ม้วน', 40],
    ['ฟิวเจอร์บอร์ดแผ่นใหญ่ ขนาด 130×245 ซม.', 2, 'แผ่น', 185],
    ['กระดาษน้ำตาลห่อพัสดุ ขนาด 35×47 นิ้ว', 10, 'แผ่น', 8],
    ['โต๊ะญี่ปุ่น ขนาด 30×30 นิ้ว', 5, 'ตัว', 420],
    ['กระดาษ 100 ปอนด์ A4 แพ็ค 100 แผ่น 210 G./มาสเตอร์อาร์ต', 1, 'แพ็ค', 255],
    ['กระดาษ 100 ปอนด์ FIVINI White 200 แกรม A3 แพ็ค 50 แผ่น', 2, 'แพ็ค', 300],
    ['ปากกา Deli Xtream Q03336 0.7 สีน้ำเงิน', 250, 'ด้าม', 5],
    ['ดินสอ 2B สเต็ดเลอร์นีออน 50 แท่ง/กระปุก', 2, 'กระปุก', 210],
    ['ไม้บรรทัดพลาสติก 30 ซม.', 36, 'อัน', 5],
    ['กระดาษกาวสองหน้าบาง 12 มม.×20 หลา คร็อคโคร์', 12, 'ม้วน', 26],
    ['บิ๊กเกอร์ 600 ml. (SCI)', 2, 'ใบ', 155],
    ['ขวดรูปชมพู่ 250 มล. (SCI)', 2, 'ใบ', 90],
    ['แปรงล้างหลอดทดลอง กลาง', 2, 'อัน', 25],
    ['แท่งแก้วคนสาร 8 นิ้ว (SCI)', 10, 'แท่ง', 35],
    ['ผ้าฉากหลัก สีดำ สีเขียว', 2, 'ผืน', 398],
  ];
  const items: LineItem[] = raw.map(([description, quantity, unit, unitPrice]) => ({
    id: uid(),
    description,
    quantity,
    unit,
    unitPrice,
    category: 'MATERIAL',
  }));

  const record: ProcurementRecord = {
    ...emptyRecord(config, 'BUY'),
    academicYear: '2569',
    projectId: project.id,
    activityName: 'กิจกรรมพัฒนานวัตกรรมด้านวิทยาศาสตร์และเทคโนโลยี เพื่อส่งเสริมศักยภาพผู้เรียน ปีการศึกษา 2569',
    title: 'วัสดุสำหรับกิจกรรมพัฒนานวัตกรรมด้านวิทยาศาสตร์และเทคโนโลยี',
    requester: { name: 'นายอนันตชัย เพ็ชรรี่', position: 'ครูโรงเรียนบ้านคลองมดแดง' },
    requestMemoNo: 'กง097',
    procurementMemoNo: 'กง098',
    commandNo: '265/2569',
    orderNo: '051/2569',
    deliveryNoteNo: 'QU6900892',
    items,
    vatMode: 'INCLUDED',
    vendorId: shop.id,
    priceNegotiator: { name: 'นายพิศุทธิ์ เชาวลิตโรจน์', position: 'ครูผู้ช่วย' },
    report: {
      ...emptyReport(),
      classLevel: 'ป.6',
      subjectGroup: 'วิทยาศาสตร์และเทคโนโลยี',
      adminGroup: 'วิชาการ',
      responsibles: 'นายอนันตชัย เพ็ชรรี่ นายพิศุทธิ์ เชาวลิตโรจน์',
      period: '10 - 14 สิงหาคม 2569',
      objectives: [
        'เพื่อส่งเสริมให้นักเรียนพัฒนานวัตกรรมด้านวิทยาศาสตร์และเทคโนโลยี',
        'เพื่อพัฒนาทักษะกระบวนการทางวิทยาศาสตร์และการแก้ปัญหาอย่างสร้างสรรค์',
      ].join('\n'),
      quantTargets: 'นักเรียนร้อยละ 90 เข้าร่วมกิจกรรม\nนักเรียนร้อยละ 85 มีผลงานนวัตกรรมอย่างน้อย 1 ชิ้น',
      qualTargets: 'นักเรียนมีความรู้ ความเข้าใจ และเจตคติที่ดีต่อวิทยาศาสตร์และเทคโนโลยี',
      indicators: [
        { text: 'ร้อยละของนักเรียนที่เข้าร่วมกิจกรรม', target: '90', result: '' },
        { text: 'ร้อยละของนักเรียนที่มีผลงานนวัตกรรม', target: '85', result: '' },
        { text: 'ร้อยละความพึงพอใจของผู้เข้าร่วมกิจกรรม', target: '85', result: '' },
      ],
    },
    committeeSize: 3,
    committee: [
      { name: 'นายอนันตชัย เพ็ชรรี่', position: 'ครู' },
      { name: 'นางสาวอาริษา ฉิมสุพร', position: 'ครู' },
      { name: 'นายพิศุทธิ์ เชาวลิตโรจน์', position: 'ครูผู้ช่วย' },
    ],
  };

  return { project, vendors: [shop, person], record };
}
