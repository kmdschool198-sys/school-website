import { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { collection, doc, onSnapshot, getDocs, query, where } from 'firebase/firestore';
import { db } from '../firebase';
import { calculateStudentGPA, calculateClassRanks, effectiveGrade } from '../data/academicData';
import { useAcademicData } from '../utils/academicStorage';
import { useSchoolRoster } from '../utils/useSchoolRoster';
import { useSchoolDays } from '../utils/useSchoolDays';
import { Printer, Download, Calendar, Layers, Package } from 'lucide-react';
import SmartSchoolLayout from '../components/SmartSchoolLayout';
import TeacherLoginGate from '../components/TeacherLoginGate';
import { useTeacherAuth } from '../utils/teacherAuth';
import { useFirestoreAuthed } from '../utils/useSignedIn';
import { useStaffScope } from '../utils/staffScope';
import { downloadCsvReport } from '../utils/csvReport';
import { DIRECTOR_NAME, DIRECTOR_POSITION, SCHOOL_AFFILIATION, SCHOOL_NAME } from '../config/siteLinks';
import { OfficialDocument, OfficialHeader, SignatureBlock, WordExportButton } from '../components/print/Official';
import { DIRECTOR_SIGNER, OFFICIAL_DATE_LINE, OFFICIAL_DOTS, officialTh, officialTd, officialTdLeft, SHADE } from '../components/print/officialStyles';
import { toast } from '../components/GlobalToast';
import type { BehaviorLogEntry } from './BehaviorPage';
import { resolveSchoolDay } from '../data/schoolCalendar';
import { FORM_INFO, type FormType } from './MonthlyFormPrint';
import { sameStudent } from '../utils/studentKey';
import { buildOfficialDocxZip, type DocxSectionModel, type DocxTableRowModel } from '../utils/officialDocx';
import type { HomeroomDoc } from '../data/homeroom';

const THAI_MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];

interface AttDoc {
  classId: string;
  date: string;
  records: Record<string, { status: string; noMilk?: boolean; noBrush?: boolean; noLunch?: boolean; noDuty?: boolean }>;
}

type InstantDocType =
  | 'milk'
  | 'brush'
  | 'lunch'
  | 'duty'
  | 'attendance'
  | 'academic_class'
  | 'behavior_class';

const INSTANT_DOCS: Array<{
  id: InstantDocType;
  label: string;
  icon: string;
  orientation: 'landscape' | 'portrait';
  color: string;
}> = [
  { id: 'milk', label: 'บันทึกดื่มนม (รายเดือน)', icon: '🥛', orientation: 'landscape', color: '#2563EB' },
  { id: 'brush', label: 'บันทึกแปรงฟัน (รายเดือน)', icon: '🦷', orientation: 'landscape', color: '#0891B2' },
  { id: 'lunch', label: 'บันทึกอาหารกลางวัน (รายเดือน)', icon: '🍱', orientation: 'landscape', color: '#EA580C' },
  { id: 'duty', label: 'บันทึกเวรความสะอาด (รายเดือน)', icon: '🧹', orientation: 'landscape', color: '#16A34A' },
  { id: 'attendance', label: 'บันทึกเวลาเรียน/เช็คชื่อ (รายเดือน)', icon: '📋', orientation: 'landscape', color: '#4F46E5' },
  { id: 'academic_class', label: 'สรุปเกรดเฉลี่ย & ผลการเรียนประจำชั้น', icon: '📊', orientation: 'portrait', color: '#D97706' },
  { id: 'behavior_class', label: 'สรุปคะแนนความประพฤติประจำชั้น', icon: '🛡️', orientation: 'portrait', color: '#DC2626' },
];

export default function PrintHubPage() {
  const auth = useTeacherAuth();
  if (!auth.authed) {
    return <TeacherLoginGate title="🖨️ ศูนย์รวมการพิมพ์ (One-Stop Print Hub)" />;
  }
  return <OneStopPrintHub auth={auth} />;
}

function OneStopPrintHub({ auth }: { auth: ReturnType<typeof useTeacherAuth> }) {
  const { classesData } = useAcademicData();
  const { classes: allRosterRooms } = useSchoolRoster();
  const staffScope = useStaffScope(auth, allRosterRooms);
  const availableRooms = useMemo(() => {
    if (staffScope.isAdmin) return allRosterRooms;
    return allRosterRooms.filter(r => staffScope.canManageClass(r));
  }, [allRosterRooms, staffScope]);
  const [selectedRoomId, setSelectedRoomId] = useState<string>('');
  const [month, setMonth] = useState<string>(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });
  const [instantDoc, setInstantDoc] = useState<InstantDocType>('milk');
  const [docs, setDocs] = useState<AttDoc[]>([]);
  const [bundleBusy, setBundleBusy] = useState(false);
  const { holidays, schoolDays } = useSchoolDays();
  const firestoreAuthed = useFirestoreAuthed();
  useEffect(() => {
    if (availableRooms.length && !availableRooms.some(r => r.id === selectedRoomId)) {
      setSelectedRoomId(availableRooms[0].id);
    }
  }, [availableRooms, selectedRoomId]);

  useEffect(() => {
    if (!firestoreAuthed || !selectedRoomId || !month) return;
    let alive = true;
    const start = `${month}-01`;
    const end = `${month}-31`;
    (async () => {
      try {
        const snap = await getDocs(
          query(
            collection(db, 'attendance'),
            where('date', '>=', start),
            where('date', '<=', end),
          ),
        );
        if (!alive) return;
        const arr: AttDoc[] = [];
        snap.forEach(d => {
          const data = d.data() as AttDoc;
          if (data.classId === selectedRoomId) arr.push(data);
        });
        setDocs(arr);
      } catch (e) {
        console.error(e);
      }
    })();
    return () => { alive = false; };
  }, [firestoreAuthed, selectedRoomId, month]);

  const [behaviorLogs, setBehaviorLogs] = useState<BehaviorLogEntry[]>(() => {
    try {
      const raw = localStorage.getItem('kmd_behavior_logs_v2_dmc');
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    if (!firestoreAuthed) return;
    return onSnapshot(doc(db, 'config', 'behavior_logs'), snap => {
      if (snap.exists() && Array.isArray(snap.data()?.logs)) {
        setBehaviorLogs(snap.data().logs as BehaviorLogEntry[]);
      }
    }, err => {
      console.error('Failed to load behavior_logs in PrintHub:', err);
    });
  }, [firestoreAuthed]);

  const getStudentBehaviorSummary = (st: { id?: string; code?: string; name: string }) => {
    const ref = { id: st.id || '', code: st.code, name: st.name };
    const stLogs = behaviorLogs.filter(l => sameStudent(l, ref));
    const added = stLogs.filter(l => l.type === 'add').reduce((s, l) => s + l.points, 0);
    const deducted = stLogs.filter(l => l.type === 'deduct').reduce((s, l) => s + l.points, 0);
    const netScore = 100 + added - deducted;
    const statusLabel =
      netScore > 100 ? 'ดีเยี่ยม' :
      netScore < 70 ? 'ต้องเชิญผู้ปกครอง' :
      netScore < 85 ? 'เฝ้าระวัง' : 'ปกติ (เรียบร้อย)';
    return { added, deducted, netScore, statusLabel };
  };

  const currentRoom = availableRooms.find(r => r.id === selectedRoomId) || availableRooms[0];
  // Never silently fall back to ป.1/1 when kindergarten (อ.2/1, อ.3/1) is selected
  const currentAcadClass = useMemo(
    () => (currentRoom?.acadId ? classesData.find(c => c.classId === currentRoom.acadId) ?? null : null),
    [classesData, currentRoom]
  );
  const homeroomTeacher = currentAcadClass
    ? currentAcadClass.homeroomTeachers.join(' / ')
    : (currentRoom?.homeroomTeacher || '');

  const [yearStr, monStr] = month.split('-');
  const year = Number(yearStr) || new Date().getFullYear();
  const monthNum = Number(monStr) || 1;
  const daysInMonthCount = new Date(year, monthNum, 0).getDate();
  const days = Array.from({ length: daysInMonthCount }, (_, i) => i + 1);

  const isMonthlyGridDoc =
    instantDoc === 'milk' ||
    instantDoc === 'brush' ||
    instantDoc === 'lunch' ||
    instantDoc === 'duty' ||
    instantDoc === 'attendance';

  const isUnavailableForRoom =
    instantDoc === 'academic_class' && !currentAcadClass;

  const formInfo = isMonthlyGridDoc ? FORM_INFO[instantDoc as FormType] : FORM_INFO.milk;

  const didTargetFor = (
    formType: FormType,
    rec: { status: string; noMilk?: boolean; noBrush?: boolean; noLunch?: boolean; noDuty?: boolean },
  ) => {
    if (rec.status !== 'present') return false;
    if (formType === 'milk') return !rec.noMilk;
    if (formType === 'brush') return !rec.noBrush;
    if (formType === 'lunch') return !rec.noLunch;
    if (formType === 'duty') return !rec.noDuty;
    return true;
  };

  const statusForType = (formType: FormType, studentId: string, day: number): string => {
    const info = FORM_INFO[formType];
    const dateStr = `${yearStr}-${monStr}-${String(day).padStart(2, '0')}`;
    const closed = !resolveSchoolDay(dateStr, schoolDays, holidays).open;
    const docItem = docs.find(d => d.date === dateStr);
    if (!docItem) return closed ? '/' : '';
    const rec = docItem.records?.[studentId];
    if (!rec) return closed ? '/' : '';
    if (rec.status === 'present') return didTargetFor(formType, rec) ? info.mark : info.missMark;
    if (rec.status === 'absent') return info.missMark;
    if (rec.status === 'leave') return formType === 'attendance' ? 'ล' : info.missMark;
    return '';
  };

  const summaryForType = (formType: FormType, studentId: string) => {
    let present = 0;
    let totalDays = 0;
    days.forEach(d => {
      const dateStr = `${yearStr}-${monStr}-${String(d).padStart(2, '0')}`;
      if (!resolveSchoolDay(dateStr, schoolDays, holidays).open) return;
      const docItem = docs.find(x => x.date === dateStr);
      const rec = docItem?.records?.[studentId];
      if (!rec?.status) return;
      totalDays++;
      if (didTargetFor(formType, rec)) present++;
    });
    return { present, totalDays };
  };

  const statusFor = (studentId: string, day: number): string =>
    statusForType((isMonthlyGridDoc ? instantDoc : 'milk') as FormType, studentId, day);

  const summaryFor = (studentId: string) =>
    summaryForType((isMonthlyGridDoc ? instantDoc : 'milk') as FormType, studentId);

  // Readiness badge: checked school days vs total open school days in selected month
  const monthlyReadiness = useMemo(() => {
    let openDays = 0;
    let checkedDays = 0;
    for (let d = 1; d <= daysInMonthCount; d++) {
      const dateStr = `${yearStr}-${monStr}-${String(d).padStart(2, '0')}`;
      if (!resolveSchoolDay(dateStr, schoolDays, holidays).open) continue;
      openDays++;
      const docItem = docs.find(x => x.date === dateStr);
      if (docItem && docItem.records && Object.keys(docItem.records).length > 0) {
        checkedDays++;
      }
    }
    return { openDays, checkedDays };
  }, [daysInMonthCount, yearStr, monStr, schoolDays, holidays, docs]);

  const downloadMonthlyBundleDocx = async () => {
    if (!currentRoom || bundleBusy) return;
    setBundleBusy(true);
    try {
      const start = `${month}-01`;
      const end = `${month}-31`;
      const monthLabelText = `${THAI_MONTHS[monthNum - 1]} พ.ศ. ${year + 543}`;
      const blankNameDots = OFFICIAL_DOTS.slice(3);
      const signers = [
        {
          signLine: `ลงชื่อ${OFFICIAL_DOTS}`,
          nameLine: `(${homeroomTeacher || blankNameDots})`,
          positionLine: `ตำแหน่ง ครูประจำชั้น${currentRoom.label ? ` ${currentRoom.label}` : ''}`,
          dateLine: OFFICIAL_DATE_LINE,
        },
        {
          signLine: `ลงชื่อ${OFFICIAL_DOTS}`,
          nameLine: `(${DIRECTOR_NAME})`,
          positionLine: `ตำแหน่ง ${DIRECTOR_POSITION}`,
          dateLine: OFFICIAL_DATE_LINE,
        },
      ];

      // Fetch school logo bytes (optional; gracefully skips if unavailable)
      let logoBytes: Uint8Array | null = null;
      try {
        const res = await fetch(`${import.meta.env.BASE_URL}images/school-logo.png`);
        if (res.ok) logoBytes = new Uint8Array(await res.arrayBuffer());
      } catch { /* ignore logo fetch failure */ }

      // Fetch homeroom logs for this class & month
      let homeroomLogs: HomeroomDoc[] = [];
      try {
        const hrSnap = await getDocs(
          query(
            collection(db, 'homeroom'),
            where('date', '>=', start),
            where('date', '<=', end),
          ),
        );
        hrSnap.forEach(d => {
          const item = { id: d.id, ...(d.data() as Omit<HomeroomDoc, 'id'>) };
          if (item.classId === currentRoom.id) homeroomLogs.push(item);
        });
        homeroomLogs = homeroomLogs.sort((a, b) => a.date.localeCompare(b.date));
      } catch (e) {
        console.error('Failed to fetch homeroom logs for monthly bundle:', e);
      }

      const dayColWidth = Number((66 / daysInMonthCount).toFixed(2));
      const bundleGridForms: FormType[] = ['attendance', 'milk', 'brush', 'lunch', 'duty'];
      const sections: DocxSectionModel[] = [];

      for (const fType of bundleGridForms) {
        const info = FORM_INFO[fType];
        const headerCells = [
          { text: 'ที่', bold: true, align: 'center' as const, shade: 'header' as const, widthPct: 4 },
          { text: 'ชื่อ - นามสกุล', bold: true, align: 'left' as const, shade: 'header' as const, widthPct: 20 },
          ...days.map(d => {
            const dateStr = `${yearStr}-${monStr}-${String(d).padStart(2, '0')}`;
            const dt = new Date(year, monthNum - 1, d);
            const closed = !resolveSchoolDay(dateStr, schoolDays, holidays).open;
            const dayName = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'][dt.getDay()];
            return {
              text: `${d}\n${dayName}`,
              bold: true,
              align: 'center' as const,
              shade: (closed ? 'shade' : 'header') as 'shade' | 'header',
              widthPct: dayColWidth,
              sizePt: 9.5,
            };
          }),
          { text: 'สรุปผล', bold: true, align: 'center' as const, shade: 'shade' as const, widthPct: 10 },
        ];

        const bodyRows: DocxTableRowModel[] = currentRoom.students.map((st, idx) => {
          const sum = summaryForType(fType, st.id);
          return {
            cells: [
              { text: String(idx + 1), align: 'center' as const },
              { text: st.name, align: 'left' as const },
              ...days.map(d => {
                const dateStr = `${yearStr}-${monStr}-${String(d).padStart(2, '0')}`;
                const closed = !resolveSchoolDay(dateStr, schoolDays, holidays).open;
                const val = statusForType(fType, st.id, d);
                return {
                  text: val,
                  bold: Boolean(val && val !== '/'),
                  align: 'center' as const,
                  shade: (closed ? 'shade' : 'none') as 'shade' | 'none',
                };
              }),
              {
                text: fType === 'attendance' ? `${sum.present}/${sum.totalDays}` : `${sum.present} ครั้ง`,
                bold: true,
                align: 'center' as const,
                shade: 'shade' as const,
              },
            ],
          };
        });

        sections.push({
          landscape: true,
          blocks: [
            { type: 'logo', widthCm: 1.5, heightCm: 1.5 },
            { type: 'paragraph', runs: [{ text: info.title, bold: true, sizePt: 17 }], align: 'center', sizePt: 17, spaceAfter: 20 },
            { type: 'paragraph', runs: [{ text: `${SCHOOL_NAME} ${SCHOOL_AFFILIATION}`, bold: true, sizePt: 15 }], align: 'center', sizePt: 15, spaceAfter: 20 },
            {
              type: 'paragraph',
              runs: [{ text: `ระดับชั้น ${currentRoom.label}   ประจำเดือน ${monthLabelText}   จำนวนนักเรียน ${currentRoom.students.length} คน`, sizePt: 15 }],
              align: 'center',
              sizePt: 15,
              spaceAfter: 60,
            },
            {
              type: 'table',
              fontSizePt: 10.5,
              rows: [{ isHeader: true, cells: headerCells }, ...bodyRows],
            },
            {
              type: 'paragraph',
              runs: [
                { text: 'คำอธิบาย: ', bold: true, sizePt: 13 },
                { text: `${info.legendDesc}   ช่องแรเงา = วันหยุด/ปิดเรียน`, sizePt: 13 },
              ],
              align: 'left',
              sizePt: 13,
              spaceBefore: 60,
              spaceAfter: 40,
            },
            { type: 'signatures', columns: 2, fontSizePt: 14.5, signers },
          ],
        });
      }

      // Section 6 (A4 Portrait): Monthly Homeroom Summary
      const hrRows: DocxTableRowModel[] = homeroomLogs.length > 0
        ? homeroomLogs.map((log, idx) => {
            const [, mm, dd] = (log.date || '').split('-').map(Number);
            const dateDisp = dd && mm ? `${dd}/${mm}/${year + 543}` : log.date;
            const solText = [log.solutions, log.suggestions ? `ข้อเสนอแนะ: ${log.suggestions}` : '']
              .filter(Boolean)
              .join('\n');
            const attText = typeof log.presentCount === 'number' && typeof log.totalCount === 'number'
              ? `${log.presentCount}/${log.totalCount}`
              : '-';
            return {
              cells: [
                { text: String(idx + 1), align: 'center' as const },
                { text: dateDisp, align: 'center' as const },
                { text: log.topic || '-', align: 'left' as const },
                { text: log.problems || '-', align: 'left' as const },
                { text: solText || '-', align: 'left' as const },
                { text: attText, align: 'center' as const },
              ],
            };
          })
        : [
            {
              cells: [
                { text: 'ยังไม่มีบันทึกกิจกรรมโฮมรูมในเดือนนี้', align: 'center' as const, colSpan: 6 },
              ],
            },
          ];

      sections.push({
        landscape: false,
        blocks: [
          { type: 'logo', widthCm: 1.8, heightCm: 1.8 },
          { type: 'paragraph', runs: [{ text: 'แบบบันทึกสรุปกิจกรรมโฮมรูมประจำเดือน', bold: true, sizePt: 18 }], align: 'center', sizePt: 18, spaceAfter: 20 },
          { type: 'paragraph', runs: [{ text: `${SCHOOL_NAME} ${SCHOOL_AFFILIATION}`, bold: true, sizePt: 16 }], align: 'center', sizePt: 16, spaceAfter: 20 },
          {
            type: 'paragraph',
            runs: [{ text: `ระดับชั้น ${currentRoom.label}   ประจำเดือน ${monthLabelText}   รวม ${homeroomLogs.length} ครั้ง`, sizePt: 16 }],
            align: 'center',
            sizePt: 16,
            spaceAfter: 80,
          },
          {
            type: 'table',
            fontSizePt: 13.5,
            rows: [
              {
                isHeader: true,
                cells: [
                  { text: 'ที่', bold: true, align: 'center', shade: 'header', widthPct: 6 },
                  { text: 'วันที่', bold: true, align: 'center', shade: 'header', widthPct: 14 },
                  { text: 'หัวข้อกิจกรรมโฮมรูม', bold: true, align: 'left', shade: 'header', widthPct: 22 },
                  { text: 'ปัญหาที่พบ', bold: true, align: 'left', shade: 'header', widthPct: 25 },
                  { text: 'แนวทางแก้ไข / ข้อเสนอแนะ', bold: true, align: 'left', shade: 'header', widthPct: 24 },
                  { text: 'มาเรียน', bold: true, align: 'center', shade: 'header', widthPct: 9 },
                ],
              },
              ...hrRows,
            ],
          },
          { type: 'signatures', columns: 2, fontSizePt: 15.5, signers },
        ],
      });

      const zip = await buildOfficialDocxZip({ sections, logoBytes });
      const blob = await zip.generateAsync({
        type: 'blob',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      });
      const safeName = `ชุดส่งสิ้นเดือน_${currentRoom.label}_${month}`.replace(/[\\/:*?"<>|]/g, '-').replace(/\s+/g, '_');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${safeName}.docx`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast.success(`ดาวน์โหลดชุดส่งสิ้นเดือนครบชุด (6 แบบฟอร์ม) ชั้น ${currentRoom.label} เรียบร้อยแล้ว`);
    } catch (err) {
      console.error('Failed to build monthly Word bundle:', err);
      toast.error('สร้างไฟล์ชุดส่งสิ้นเดือนไม่สำเร็จ กรุณาลองใหม่');
    } finally {
      setBundleBusy(false);
    }
  };

  const exportCurrentPreviewCsv = () => {
    if (!currentRoom) return;
    if (isMonthlyGridDoc) {
      const rows: Array<Array<string | number>> = [
        [`${formInfo.title} ${SCHOOL_NAME}`],
        [`ชั้น ${currentRoom.label}`, `ประจำเดือน ${THAI_MONTHS[monthNum - 1]} พ.ศ. ${year + 543}`],
        [],
        ['ที่', 'รหัสนักเรียน', 'ชื่อ-สกุล', ...days.map(String), 'สรุปผล'],
        ...currentRoom.students.map((st, idx) => {
          const sum = summaryFor(st.id);
          return [
            idx + 1,
            st.code || st.id,
            st.name,
            ...days.map(d => statusFor(st.id, d) || '-'),
            instantDoc === 'attendance' ? `${sum.present}/${sum.totalDays}` : `${sum.present} ครั้ง`,
          ];
        }),
      ];
      downloadCsvReport(`${formInfo.title}_${currentRoom.label}_${month}`, rows);
    } else if (instantDoc === 'academic_class') {
      if (!currentAcadClass) {
        toast.info(`ระดับชั้น ${currentRoom.label} (ปฐมวัย) ไม่มีผลการเรียนแบบ ปพ.5 / ปพ.6`);
        return;
      }
      const ranks = calculateClassRanks(currentAcadClass.students, currentAcadClass.subjects);
      const rows: Array<Array<string | number>> = [
        [`สรุปผลการเรียนและเกรดเฉลี่ยประจำชั้น ${currentAcadClass.className} ${SCHOOL_NAME}`],
        ['เลขที่', 'รหัส', 'ชื่อ-สกุล', ...currentAcadClass.subjects.map(s => s.code), 'GPA', 'ลำดับที่'],
        ...currentAcadClass.students.map(st => {
          const gpaInfo = calculateStudentGPA(st, currentAcadClass.subjects, true);
          const rInfo = ranks[st.code];
          return [
            st.no,
            st.code,
            st.name,
            ...currentAcadClass.subjects.map(s => effectiveGrade(st.scores[s.code]) || '-'),
            gpaInfo.gpaFormatted,
            rInfo?.hasGrades ? rInfo.rank : '-',
          ];
        }),
      ];
      downloadCsvReport(`สรุปผลการเรียน_${currentAcadClass.shortName}`, rows);
    } else if (instantDoc === 'behavior_class') {
      if (!currentAcadClass) {
        toast.info(`ระดับชั้น ${currentRoom.label} (ปฐมวัย) ไม่มีแบบสรุปคะแนนความประพฤติ/คุณลักษณะแบบ ปพ.5 / ปพ.6`);
        return;
      }
      const rows: Array<Array<string | number>> = [
        [`สรุปคะแนนความประพฤติและคุณลักษณะอันพึงประสงค์ประจำชั้น ${currentAcadClass.className} ${SCHOOL_NAME}`],
        ['เลขที่', 'รหัสนักเรียน', 'ชื่อ-สกุล', 'ตั้งต้น', 'ความดี (+)', 'ถูกหัก (-)', 'คะแนนสุทธิ', 'คุณลักษณะฯ', 'อ่านคิดวิเคราะห์', 'สรุปความประพฤติ'],
        ...currentAcadClass.students.map(st => {
          const beh = getStudentBehaviorSummary(st);
          return [
            st.no, st.code, st.name, 100, beh.added, beh.deducted, beh.netScore,
            st.traitResult, st.readThinkResult, beh.statusLabel,
          ];
        }),
      ];
      downloadCsvReport(`สรุปความประพฤติ_${currentAcadClass.shortName}_${month}`, rows);
    }
  };

  const currentDocConfig = INSTANT_DOCS.find(d => d.id === instantDoc) || INSTANT_DOCS[0];

  return (
    <SmartSchoolLayout pageTitle="ศูนย์รวมการพิมพ์ (One-Stop Print Portal)">
      <div className="no-print">
        {/* Title Banner */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, marginBottom: 16 }}>
          <div>
            <h1 style={{ margin: 0, fontSize: '1.38rem', fontWeight: 900, color: '#0F172A', display: 'flex', alignItems: 'center', gap: 10 }}>
              <Printer size={26} color="#EF4444" /> ศูนย์รวมการพิมพ์เอกสารราชการ (One-Stop Print Portal)
            </h1>
            <div style={{ fontSize: '0.84rem', color: '#64748B', marginTop: 2 }}>
              เลือก <b>ระดับชั้น + เดือน + ประเภทแบบฟอร์ม</b> แล้วกดสั่งพิมพ์กระดาษ A4 ได้ครบจบในหน้าเดียว
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              disabled={!currentRoom || bundleBusy}
              onClick={() => void downloadMonthlyBundleDocx()}
              style={{
                background: 'linear-gradient(135deg,#0F766E,#0D9488)', color: 'white', border: 'none',
                borderRadius: 999, padding: '10px 18px', fontWeight: 900, fontSize: '0.85rem',
                cursor: !currentRoom || bundleBusy ? 'wait' : 'pointer',
                opacity: !currentRoom || bundleBusy ? 0.65 : 1,
                display: 'inline-flex', alignItems: 'center', gap: 6,
                boxShadow: '0 4px 14px rgba(15,118,110,0.28)',
              }}
              title="รวม เช็คชื่อ + นม + แปรงฟัน + อาหารกลางวัน + เวร + โฮมรูม เป็นไฟล์ Word เล่มเดียว"
            >
              <Package size={16} /> {bundleBusy ? 'กำลังรวมชุดส่งสิ้นเดือน...' : '📦 ดาวน์โหลดชุดส่งสิ้นเดือนครบชุด (.docx ไฟล์เดียว)'}
            </button>
            <button
              type="button"
              disabled={isUnavailableForRoom}
              onClick={exportCurrentPreviewCsv}
              style={{
                background: '#15803D', color: 'white', border: 'none',
                borderRadius: 999, padding: '10px 18px', fontWeight: 800, fontSize: '0.85rem',
                cursor: isUnavailableForRoom ? 'not-allowed' : 'pointer',
                opacity: isUnavailableForRoom ? 0.5 : 1,
                display: 'inline-flex', alignItems: 'center', gap: 6,
              }}
            >
              <Download size={16} /> ส่งออก CSV ฟอร์มนี้
            </button>
            <WordExportButton
              fileName={`${currentDocConfig.label}_${currentRoom?.label || ''}_${month}`}
              selector=".print-hub-sheet"
              landscape={currentDocConfig.orientation === 'landscape'}
              disabled={isUnavailableForRoom}
              label="ดาวน์โหลด Word (.docx)"
              style={{ borderRadius: 999, padding: '10px 18px', fontSize: '0.85rem', background: '#0369A1' }}
            />
            <button
              type="button"
              disabled={isUnavailableForRoom}
              onClick={() => window.print()}
              style={{
                background: '#1D4ED8', color: 'white', border: 'none',
                borderRadius: 999, padding: '10px 22px', fontWeight: 900, fontSize: '0.9rem',
                cursor: isUnavailableForRoom ? 'not-allowed' : 'pointer',
                opacity: isUnavailableForRoom ? 0.5 : 1,
                display: 'inline-flex', alignItems: 'center', gap: 8,
                boxShadow: isUnavailableForRoom ? 'none' : '0 6px 18px rgba(29,78,216,0.3)',
              }}
            >
              <Printer size={18} /> สั่งพิมพ์แบบฟอร์มนี้ทันที (Print A4)
            </button>
          </div>
        </div>

        {/* Master Step 1 & 2: Select Class, Month, and Form Type */}
        <div style={{
          background: '#FFFFFF',
          borderRadius: 16,
          padding: 20,
          border: '1px solid #E2E8F0',
          boxShadow: '0 4px 16px rgba(15,23,42,0.04)',
          marginBottom: 18,
        }}>
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))',
            gap: 14,
            marginBottom: 16,
          }}>
            <div>
              <label style={lblStyle}>🏫 1. เลือกระดับชั้นเรียน</label>
              <select
                value={selectedRoomId}
                onChange={e => setSelectedRoomId(e.target.value)}
                style={selectStyle}
              >
                {availableRooms.map(r => (
                  <option key={r.id} value={r.id}>
                    ชั้น {r.label} ({r.students.length} คน)
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label style={lblStyle}>📅 2. เลือกเดือน / ปี พ.ศ. (สำหรับใบบันทึกรายเดือน)</label>
              <input
                type="month"
                value={month}
                onChange={e => e.target.value && setMonth(e.target.value)}
                style={selectStyle}
              />
            </div>

            <div style={{
              background: '#F8FAFC', borderRadius: 12, padding: '10px 14px',
              border: '1px solid #E2E8F0', display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 4,
            }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
                <span style={{ fontSize: '0.74rem', fontWeight: 800, color: '#64748B' }}>สถานะกระดาษที่พร้อมพิมพ์</span>
                <span style={{
                  padding: '2px 9px',
                  borderRadius: 999,
                  fontSize: '0.72rem',
                  fontWeight: 800,
                  background: monthlyReadiness.openDays > 0 && monthlyReadiness.checkedDays >= monthlyReadiness.openDays ? '#DCFCE7' : '#FEF3C7',
                  color: monthlyReadiness.openDays > 0 && monthlyReadiness.checkedDays >= monthlyReadiness.openDays ? '#166534' : '#92400E',
                }}>
                  {monthlyReadiness.openDays > 0 && monthlyReadiness.checkedDays >= monthlyReadiness.openDays ? '✅ ' : '📋 '}
                  เช็คชื่อแล้ว {monthlyReadiness.checkedDays} / {monthlyReadiness.openDays} วันเรียน
                </span>
              </div>
              <div style={{ fontSize: '0.92rem', fontWeight: 900, color: '#0F172A' }}>
                {currentDocConfig.icon} {currentDocConfig.label}
              </div>
              <div style={{ fontSize: '0.75rem', color: '#0284C7', fontWeight: 700 }}>
                ชั้น {currentRoom?.label} · เดือน{THAI_MONTHS[monthNum - 1]} {year + 543} · A4 {currentDocConfig.orientation === 'landscape' ? 'แนวนอน' : 'แนวตั้ง'}
              </div>
            </div>
          </div>

          <label style={lblStyle}>📄 3. คลิกเลือกแบบฟอร์มที่ต้องการแสดงและสั่งพิมพ์ทันที:</label>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {INSTANT_DOCS.map(docItem => {
              const active = instantDoc === docItem.id;
              return (
                <button
                  key={docItem.id}
                  type="button"
                  onClick={() => setInstantDoc(docItem.id)}
                  style={{
                    padding: '10px 16px',
                    borderRadius: 12,
                    border: active ? `2px solid ${docItem.color}` : '1px solid #CBD5E1',
                    background: active ? docItem.color : '#FFFFFF',
                    color: active ? '#FFFFFF' : '#1E293B',
                    fontWeight: 800,
                    fontSize: '0.84rem',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 8,
                    transition: 'all 0.15s',
                  }}
                >
                  <span>{docItem.icon}</span>
                  <span>{docItem.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Shortcut Bar to Specialized Multi-page Print Systems (ปพ.6 / ปพ.5 / BMI / โฮมรูม) */}
        <div style={{
          background: '#FFF7ED',
          border: '1px solid #FED7AA',
          borderRadius: 14,
          padding: '12px 16px',
          marginBottom: 18,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 10,
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.84rem', fontWeight: 800, color: '#9A3412' }}>
            <Layers size={18} color="#EA580C" />
            <span>ทางลัดเปิดพิมพ์สมุดพก ปพ.6 ทั้งห้อง / หน้าปก ปพ.5 / รายงานเฉพาะทาง:</span>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Link to="/porpor6" style={quickLinkBtn}>📄 พิมพ์สมุดพก ปพ.6 (รายคน/ทั้งห้อง)</Link>
            <Link to="/porpor5" style={quickLinkBtn}>📘 พิมพ์หน้าปก & คะแนน ปพ.5</Link>
            <Link to="/behavior" style={quickLinkBtn}>🛡️ พิมพ์ใบเตือน/เกียรติบัตรความดี</Link>
            <Link to="/print-body-metrics" style={quickLinkBtn}>⚖️ พิมพ์รายงาน BMI</Link>
            <Link to="/print-homeroom" style={quickLinkBtn}>🏫 พิมพ์บันทึกโฮมรูม</Link>
            <Link to="/print-club" style={quickLinkBtn}>🎯 พิมพ์รายงานชุมนุม/ลูกเสือ</Link>
            <Link to="/school-stats-report" style={quickLinkBtn}>📈 พิมพ์สถิติทั้งโรงเรียน</Link>
          </div>
        </div>
      </div>

      {/* ================= LIVE PRINTABLE A4 SHEET PREVIEW ================= */}
      <OfficialDocument
        landscape={currentDocConfig.orientation === 'landscape'}
        className="print-hub-sheet"
        style={{
          margin: '0 auto 24px',
          boxShadow: '0 8px 28px rgba(15,23,42,0.12)',
          borderRadius: 4,
        }}
      >
        {/* 1) MONTHLY GRID FORMS: MILK / BRUSH / LUNCH / DUTY / ATTENDANCE */}
        {isMonthlyGridDoc && (
          <div>
            <OfficialHeader
              title={formInfo.title}
              lines={[
                `ระดับชั้น ${currentRoom?.label || '-'}   ประจำเดือน ${THAI_MONTHS[monthNum - 1]} พ.ศ. ${year + 543}   จำนวนนักเรียน ${currentRoom?.students.length || 0} คน`,
              ]}
            />

            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5pt', tableLayout: 'fixed' }}>
              <thead>
                <tr>
                  <th style={{ ...officialTh, width: '4%' }}>ที่</th>
                  <th style={{ ...officialTh, width: '20%', textAlign: 'left', paddingLeft: 6 }}>ชื่อ - นามสกุล</th>
                  {days.map(d => {
                    const dateStr = `${yearStr}-${monStr}-${String(d).padStart(2, '0')}`;
                    const dt = new Date(year, monthNum - 1, d);
                    const dayInfo = resolveSchoolDay(dateStr, schoolDays, holidays);
                    const closed = !dayInfo.open;
                    const dayName = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'][dt.getDay()];
                    return (
                      <th
                        key={d}
                        title={closed ? dayInfo.label : ''}
                        className={closed ? 'shade' : undefined}
                        style={{
                          ...officialTh,
                          width: `${66 / daysInMonthCount}%`,
                          padding: '1px 0',
                          background: closed ? SHADE : '#EFEFEF',
                        }}
                      >
                        <div>{d}</div>
                        <div style={{ fontSize: '9.5pt', fontWeight: 400 }}>{dayName}</div>
                      </th>
                    );
                  })}
                  <th className="shade" style={{ ...officialTh, width: '10%', background: SHADE }}>สรุปผล</th>
                </tr>
              </thead>
              <tbody>
                {(currentRoom?.students || []).map((s, i) => {
                  const sum = summaryFor(s.id);
                  return (
                    <tr key={s.id}>
                      <td style={officialTd}>{i + 1}</td>
                      <td style={{ ...officialTdLeft, paddingLeft: 6, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.name}</td>
                      {days.map(d => {
                        const status = statusFor(s.id, d);
                        const dateStr = `${yearStr}-${monStr}-${String(d).padStart(2, '0')}`;
                        const closed = !resolveSchoolDay(dateStr, schoolDays, holidays).open;
                        return (
                          <td
                            key={d}
                            className={closed ? 'shade' : undefined}
                            style={{
                              ...officialTd,
                              padding: '1px 0',
                              background: closed ? SHADE : undefined,
                              fontWeight: status && status !== '/' ? 700 : 400,
                            }}
                          >
                            {status}
                          </td>
                        );
                      })}
                      <td className="shade" style={{ ...officialTd, background: SHADE, fontWeight: 700 }}>
                        {instantDoc === 'attendance'
                          ? `${sum.present}/${sum.totalDays}`
                          : `${sum.present} ครั้ง`}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            <div style={{ marginTop: 8, fontSize: '13pt', display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap' }}>
              <div><Calendar size={12} style={{ verticalAlign: 'middle' }} /> <b>คำอธิบาย</b> {formInfo.legendDesc} &nbsp; ช่องแรเงา = วันหยุด/ปิดเรียน</div>
              <div>จำนวนนักเรียนในชั้น: <b>{currentRoom?.students.length || 0}</b> คน</div>
            </div>

            <SignatureBlock signers={[
              { role: 'ครูประจำชั้น', name: homeroomTeacher, position: `ครูประจำชั้น${currentRoom?.label ? ` ${currentRoom.label}` : ''}` },
              DIRECTOR_SIGNER,
            ]} />
          </div>
        )}

        {/* 2) ACADEMIC CLASS SUMMARY FORM */}
        {instantDoc === 'academic_class' && (() => {
          if (!currentAcadClass) {
            return (
              <div style={{ padding: '40px 24px', textAlign: 'center', color: '#475569' }}>
                <div style={{ fontSize: '1.15rem', fontWeight: 900, color: '#0F172A', marginBottom: 8 }}>
                  ชั้น {currentRoom?.label} (ระดับปฐมวัย) ไม่มีแบบสรุปผลการเรียน ปพ.5 / ปพ.6
                </div>
                <div style={{ fontSize: '0.9rem' }}>
                  ระดับปฐมวัยประเมินพัฒนาการตามหลักสูตรการศึกษาปฐมวัย (ไม่ตัดเกรดรายวิชา) กรุณาเลือกชั้น ป.1/1 – ม.3/1 หรือเลือกแบบฟอร์มรายเดือน (เช็คชื่อ / ดื่มนม / แปรงฟัน / อาหารกลางวัน)
                </div>
              </div>
            );
          }
          const ranks = calculateClassRanks(currentAcadClass.students, currentAcadClass.subjects);
          return (
            <div>
              <OfficialHeader
                title="แบบสรุปผลการเรียนรายวิชาและเกรดเฉลี่ยประจำชั้น (ปพ.5 / ปพ.6)"
                lines={[
                  `ชั้น${currentAcadClass.className} (${currentAcadClass.shortName}/1)   ปีการศึกษา ${currentAcadClass.year}`,
                ]}
              />

              <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13pt' }}>
                <thead>
                  <tr>
                    <th style={officialTh}>เลขที่</th>
                    <th style={officialTh}>รหัส</th>
                    <th style={{ ...officialTh, textAlign: 'left', paddingLeft: 6 }}>ชื่อ - นามสกุล</th>
                    {currentAcadClass.subjects.map(sub => (
                      <th key={sub.code} style={officialTh}>
                        <div>{sub.code}</div>
                        <div style={{ fontSize: '10.5pt', fontWeight: 400 }}>{sub.name.slice(0, 8)}</div>
                      </th>
                    ))}
                    <th className="shade" style={{ ...officialTh, background: SHADE }}>GPA</th>
                    <th className="shade" style={{ ...officialTh, background: SHADE }}>ลำดับที่</th>
                  </tr>
                </thead>
                <tbody>
                  {currentAcadClass.students.map(st => {
                    const gpaInfo = calculateStudentGPA(st, currentAcadClass.subjects, true);
                    const rInfo = ranks[st.code];
                    return (
                      <tr key={st.code}>
                        <td style={officialTd}>{st.no}</td>
                        <td style={officialTd}>{st.code}</td>
                        <td style={{ ...officialTdLeft, paddingLeft: 6 }}>{st.name}</td>
                        {currentAcadClass.subjects.map(sub => (
                          <td key={sub.code} style={{ ...officialTd, fontWeight: 700 }}>
                            {effectiveGrade(st.scores[sub.code]) || '-'}
                          </td>
                        ))}
                        <td className="shade" style={{ ...officialTd, fontWeight: 700, background: SHADE }}>{gpaInfo.gpaFormatted}</td>
                        <td style={{ ...officialTd, fontWeight: 700 }}>{rInfo?.hasGrades ? rInfo.rank : '-'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </div>

              <SignatureBlock signers={[
                { role: 'ครูประจำชั้น', name: currentAcadClass.homeroomTeachers.join(' / '), position: `ครูประจำชั้น ${currentAcadClass.shortName}/1` },
                DIRECTOR_SIGNER,
              ]} />
            </div>
          );
        })()}

        {/* 3) BEHAVIOR CLASS SUMMARY FORM (supports อ.2–ม.3) */}
        {instantDoc === 'behavior_class' && currentRoom && (
          <div>
            <OfficialHeader
              title="แบบสรุปผลการประเมินคะแนนความประพฤติและคุณลักษณะอันพึงประสงค์ประจำชั้น"
              lines={[
                `ชั้น${currentAcadClass ? `${currentAcadClass.className} (${currentAcadClass.shortName}/1)` : `${currentRoom.fullClassName} (${currentRoom.label})`}   ประจำเดือน ${THAI_MONTHS[monthNum - 1]} พ.ศ. ${year + 543}`,
              ]}
            />

            <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '14pt' }}>
              <thead>
                <tr>
                  <th style={{ ...officialTh, width: '6%' }}>เลขที่</th>
                  <th style={{ ...officialTh, width: '10%' }}>รหัส</th>
                  <th style={{ ...officialTh, width: '28%', textAlign: 'left', paddingLeft: 6 }}>ชื่อ - นามสกุล</th>
                  <th style={{ ...officialTh, width: '8%' }}>ตั้งต้น</th>
                  <th style={{ ...officialTh, width: '8%' }}>ความดี (+)</th>
                  <th style={{ ...officialTh, width: '8%' }}>ถูกหัก (-)</th>
                  <th className="shade" style={{ ...officialTh, width: '9%', background: SHADE }}>คงเหลือ</th>
                  <th style={{ ...officialTh, width: '9%' }}>คุณลักษณะฯ</th>
                  <th style={{ ...officialTh, width: '14%' }}>สรุปความประพฤติ</th>
                </tr>
              </thead>
              <tbody>
                {(currentAcadClass
                  ? currentAcadClass.students.map(st => ({ id: st.code, no: st.no, code: st.code, name: st.name, traitResult: st.traitResult }))
                  : currentRoom.students.map(st => ({ id: st.id, no: st.no, code: st.code, name: st.name, traitResult: '-' }))
                ).map(st => {
                  const beh = getStudentBehaviorSummary(st);
                  return (
                    <tr key={st.id}>
                      <td style={officialTd}>{st.no}</td>
                      <td style={officialTd}>{st.code}</td>
                      <td style={{ ...officialTdLeft, paddingLeft: 6 }}>{st.name}</td>
                      <td style={officialTd}>100</td>
                      <td style={{ ...officialTd, fontWeight: 700 }}>{beh.added > 0 ? `+${beh.added}` : '-'}</td>
                      <td style={{ ...officialTd, fontWeight: 700 }}>{beh.deducted > 0 ? `-${beh.deducted}` : '-'}</td>
                      <td className="shade" style={{ ...officialTd, fontWeight: 700, background: SHADE }}>{beh.netScore}</td>
                      <td style={officialTd}>{st.traitResult}</td>
                      <td style={{ ...officialTd, fontWeight: 700 }}>{beh.statusLabel}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>

            <SignatureBlock signers={[
              { role: 'ครูประจำชั้น', name: homeroomTeacher, position: `ครูประจำชั้น ${currentRoom.label}` },
              DIRECTOR_SIGNER,
            ]} />
          </div>
        )}
      </OfficialDocument>

      <style>{`
        @media print {
          @page {
            size: A4 ${currentDocConfig.orientation};
            margin: ${currentDocConfig.orientation === 'landscape' ? '10mm 12mm 10mm 15mm' : '20mm 20mm 20mm 30mm'};
          }
          body {
            background: #FFFFFF !important;
          }
          .no-print {
            display: none !important;
          }
          .print-hub-sheet {
            box-shadow: none !important;
            margin: 0 !important;
            padding: 0 !important;
            max-width: 100% !important;
            width: 100% !important;
          }
        }
      `}</style>
    </SmartSchoolLayout>
  );
}

const lblStyle: React.CSSProperties = {
  display: 'block',
  fontSize: '0.78rem',
  fontWeight: 800,
  color: '#334155',
  marginBottom: 6,
};

const selectStyle: React.CSSProperties = {
  width: '100%',
  padding: '10px 14px',
  borderRadius: 10,
  border: '1.5px solid #CBD5E1',
  fontSize: '0.88rem',
  fontWeight: 800,
  color: '#0F172A',
};

const quickLinkBtn: React.CSSProperties = {
  background: '#FFFFFF',
  color: '#9A3412',
  border: '1px solid #FDBA74',
  borderRadius: 8,
  padding: '6px 12px',
  fontSize: '0.78rem',
  fontWeight: 800,
  textDecoration: 'none',
  display: 'inline-flex',
  alignItems: 'center',
  gap: 4,
};
