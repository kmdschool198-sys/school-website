import { useState, useEffect, useMemo, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { collection, doc, onSnapshot, setDoc, deleteDoc, writeBatch } from 'firebase/firestore';
import { db } from '../firebase';
import { useSchoolRoster, type UnifiedStudent } from '../utils/useSchoolRoster';
import { findStudentDetails, useStudentDetails } from '../data/studentDetails';
import { bmiColor, bmiInterpretation, resolveStudentAge } from '../utils/bmi';
import { sameStudent } from '../utils/studentKey';
import { ChevronLeft, LogOut, Printer, Download, ClipboardPaste, Sparkles, CopyCheck } from 'lucide-react';
import { useTeacherAuth, type Role } from '../utils/teacherAuth';
import { useFirestoreAuthed } from '../utils/useSignedIn';
import TeacherLoginGate from '../components/TeacherLoginGate';
import { THAI_MONTHS_FULL, downloadCsvReport, makeSectionedReportRows, monthLabel, yearLabel } from '../utils/csvReport';
import { SCHOOL_NAME } from '../config/siteLinks';
import { toast } from '../components/GlobalToast';
import ExcelPasteModal from '../components/ExcelPasteModal';
import { parseClipboardTable, cleanNumeric, isTabularPaste } from '../utils/excelPaste';
import { useStaffScope } from '../utils/staffScope';

const COLOR = '#EC4899';
const THAI_MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const WEIGHT_MIN = 8;
const WEIGHT_MAX = 150;
const HEIGHT_MIN = 70;
const HEIGHT_MAX = 210;

interface LogEntry {
  id: string;
  classLabel?: string;
  studentName?: string;
  studentId?: string;
  studentCode?: string;
  weight?: number;
  height?: number;
  bmi?: number;
  date?: string;
  teacherName?: string;
  createdAt?: number;
}
type CsvPeriod = 'month' | 'year';
type CsvScope = 'class' | 'all';

const errorMessage = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

function previousMonthOf(monthIso: string): string {
  const [y, m] = monthIso.split('-').map(Number);
  if (!y || !m) return monthIso;
  if (m === 1) return `${y - 1}-12`;
  return `${y}-${String(m - 1).padStart(2, '0')}`;
}

export default function BodyMetricsGridPage() {
  const auth = useTeacherAuth();
  if (!auth.authed) return <TeacherLoginGate title="⚖️ บันทึกน้ำหนัก-ส่วนสูง" subtitle="กรอกในตารางต่อชั้น+เดือน" />;
  return <App userName={auth.name} role={auth.role} onLogout={auth.logout} />;
}

function App({ userName, role, onLogout }: { userName: string; role: Role; onLogout: () => void }) {
  const { classes: allRosterClasses, loaded: rosterLoaded } = useSchoolRoster();
  // a teacher sees and changes only the classes they are homeroom teacher of; admins see every class
  const staffScope = useStaffScope({ role, name: userName, authed: true }, allRosterClasses);
  const availableClasses = useMemo(() => allRosterClasses.filter(c => staffScope.canManageClass(c)), [allRosterClasses, staffScope]);
  const studentDetails = useStudentDetails();
  const [classId, setClassId] = useState('');
  const [month, setMonth] = useState(thisMonth);
  const [csvPeriod, setCsvPeriod] = useState<CsvPeriod>('month');
  const [csvScope, setCsvScope] = useState<CsvScope>('class');
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [cloudLogsLoaded, setCloudLogsLoaded] = useState(false);
  const firestoreAuthed = useFirestoreAuthed();
  const logsLoaded = !firestoreAuthed || cloudLogsLoaded;
  const [copyingPrev, setCopyingPrev] = useState(false);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [healthConsentOk] = useState(true);
  const [showPasteModal, setShowPasteModal] = useState(false);

  const activeClassId = availableClasses.some(c => c.id === classId) ? classId : (availableClasses[0]?.id || '');
  const effectiveCsvScope: CsvScope = availableClasses.length <= 1 ? 'class' : csvScope;

  useEffect(() => {
    if (!firestoreAuthed) return;
    return onSnapshot(
      collection(db, 'log_body_metrics'),
      snap => {
        const arr: LogEntry[] = [];
        snap.forEach(d => arr.push({ ...(d.data() as Omit<LogEntry, 'id'>), id: d.id }));
        setLogs(arr);
        setCloudLogsLoaded(true);
      },
      err => {
        console.error('[BodyMetricsGrid] onSnapshot error:', err);
        toast.error('โหลดข้อมูลน้ำหนัก-ส่วนสูงไม่สำเร็จ: ' + errorMessage(err));
      }
    );
  }, [firestoreAuthed]);

  const current = availableClasses.find(c => c.id === activeClassId);
  const students = useMemo(() => current?.students || [], [current]);

  const monthDocId = useCallback((s: UnifiedStudent) => `bm_${activeClassId}_${month}_${s.id}`, [activeClassId, month]);

  // Find existing cloud log entry for a student in a given month (prefers matching classLabel,
  // falls back to cross-class studentId/studentCode match so history survives grade promotion)
  const findCloudEntryForMonth = useCallback((s: UnifiedStudent, targetMonth: string, classLabel?: string): LogEntry | undefined => {
    const monthMatches = logs.filter(l => l.date?.startsWith(targetMonth) && sameStudent(l, s));
    const sameClass = monthMatches.filter(l => l.classLabel === classLabel || !l.classLabel);
    const pool = sameClass.length > 0 ? sameClass : monthMatches;
    return pool.find(l => !l.id.startsWith('dmc_')) || pool[0];
  }, [logs]);

  const findCloudEntry = useCallback((s: UnifiedStudent): LogEntry | undefined =>
    findCloudEntryForMonth(s, month, current?.label), [findCloudEntryForMonth, month, current?.label]);

  // Preserve existing cloud doc ID when editing so edits never create duplicate records
  const resolveDocId = useCallback((s: UnifiedStudent, existing?: LogEntry): string =>
    existing && !existing.id.startsWith('dmc_') ? existing.id : monthDocId(s), [monthDocId]);

  const buildMetricPayload = useCallback((
    id: string,
    s: UnifiedStudent,
    weight: number | undefined,
    height: number | undefined,
    existing?: LogEntry,
  ): LogEntry => {
    const bmi = (weight && height && height > 0) ? Math.round((weight / Math.pow(height / 100, 2)) * 10) / 10 : undefined;
    const payload: LogEntry = {
      id,
      classLabel: current?.label || '',
      studentId: s.id,
      studentCode: s.code || s.id,
      studentName: s.name,
      date: `${month}-15`,
      teacherName: userName,
      createdAt: existing?.createdAt || Date.now(),
    };
    if (weight !== undefined) payload.weight = weight;
    if (height !== undefined) payload.height = height;
    if (bmi !== undefined) payload.bmi = bmi;
    return payload;
  }, [current?.label, month, userName]);

  // Read-only DMC 1/2569 baseline hint (NEVER used as a Firestore doc ID or copied to CSV)
  const dmcFallbackHint = (s: UnifiedStudent): { weight?: number; height?: number; bmi?: number } | undefined => {
    const dmc = findStudentDetails(studentDetails, s.code || s.id, s.name);
    const w = s.weight ?? dmc?.weight;
    const h = s.height ?? dmc?.height;
    if (!w && !h) return undefined;
    const bmi = (w && h && h > 0) ? Math.round((w / Math.pow(h / 100, 2)) * 10) / 10 : undefined;
    return { weight: w, height: h, bmi };
  };

  const updateMetric = async (s: UnifiedStudent, patch: { weight?: number; height?: number }): Promise<boolean> => {
    if (!logsLoaded || !rosterLoaded) {
      toast.warn('กรุณารอข้อมูลเดิมโหลดเสร็จก่อนบันทึก');
      return false;
    }
    if (!healthConsentOk) {
      alert('กรุณารับทราบ notice ข้อมูลสุขภาพก่อนบันทึกน้ำหนัก-ส่วนสูง');
      return false;
    }
    if (!current) return false;
    if ('weight' in patch && patch.weight !== undefined) {
      if (patch.weight <= 0 || patch.weight < WEIGHT_MIN || patch.weight > WEIGHT_MAX) {
        toast.error(`น้ำหนักไม่ถูกต้อง (${patch.weight} กก.) — ต้องอยู่ระหว่าง ${WEIGHT_MIN}–${WEIGHT_MAX} กก.`);
        return false;
      }
    }
    if ('height' in patch && patch.height !== undefined) {
      if (patch.height <= 0 || patch.height < HEIGHT_MIN || patch.height > HEIGHT_MAX) {
        toast.error(`ส่วนสูงไม่ถูกต้อง (${patch.height} ซม.) — ต้องอยู่ระหว่าง ${HEIGHT_MIN}–${HEIGHT_MAX} ซม.`);
        return false;
      }
    }

    const existing = findCloudEntry(s);
    const id = resolveDocId(s, existing);
    const weight = 'weight' in patch ? patch.weight : existing?.weight;
    const height = 'height' in patch ? patch.height : existing?.height;

    try {
      if (weight == null && height == null) {
        // delete only a real month-scoped cloud entry (never dmc_*)
        if (existing && !existing.id.startsWith('dmc_')) {
          await deleteDoc(doc(db, 'log_body_metrics', existing.id));
        }
      } else {
        const docData = buildMetricPayload(id, s, weight, height, existing);
        await setDoc(doc(db, 'log_body_metrics', id), docData);
        setSavedAt(new Date());
      }
      return true;
    } catch (e: unknown) {
      toast.error('❌ บันทึกไม่สำเร็จ: ' + errorMessage(e));
      return false;
    }
  };

  const handleDirectPaste = async (e: React.ClipboardEvent<HTMLInputElement>, startIdx: number, field: 'weight' | 'height') => {
    const text = e.clipboardData.getData('text');
    if (!isTabularPaste(text)) return;
    e.preventDefault();

    if (!logsLoaded || !rosterLoaded) {
      toast.warn('กรุณารอข้อมูลเดิมโหลดเสร็จก่อนวางข้อมูล');
      return;
    }
    if (!healthConsentOk) {
      alert('กรุณารับทราบ notice ข้อมูลสุขภาพก่อนบันทึกน้ำหนัก-ส่วนสูง');
      return;
    }
    if (!current) return;

    const rows = parseClipboardTable(text);
    if (rows.length === 0) return;

    const batch = writeBatch(db);
    let updatedCount = 0;
    let skippedInvalid = 0;

    for (let r = 0; r < rows.length; r++) {
      const sIdx = startIdx + r;
      if (sIdx >= students.length) break;
      const s = students[sIdx];
      const existing = findCloudEntry(s);
      const id = resolveDocId(s, existing);

      let weight = existing?.weight;
      let height = existing?.height;
      let rowChanged = false;

      const cells = rows[r];
      if (field === 'weight') {
        if (cells.length >= 2) {
          const w = cleanNumeric(cells[0]);
          const h = cleanNumeric(cells[1]);
          if (w !== null) {
            if (w >= WEIGHT_MIN && w <= WEIGHT_MAX) { weight = w; rowChanged = true; }
            else skippedInvalid++;
          }
          if (h !== null) {
            if (h >= HEIGHT_MIN && h <= HEIGHT_MAX) { height = h; rowChanged = true; }
            else skippedInvalid++;
          }
        } else {
          const w = cleanNumeric(cells[0]);
          if (w !== null) {
            if (w >= WEIGHT_MIN && w <= WEIGHT_MAX) { weight = w; rowChanged = true; }
            else skippedInvalid++;
          }
        }
      } else {
        const h = cleanNumeric(cells[0]);
        if (h !== null) {
          if (h >= HEIGHT_MIN && h <= HEIGHT_MAX) { height = h; rowChanged = true; }
          else skippedInvalid++;
        }
      }

      if (!rowChanged) continue;

      if (weight == null && height == null) {
        if (existing && !existing.id.startsWith('dmc_')) batch.delete(doc(db, 'log_body_metrics', existing.id));
      } else {
        batch.set(doc(db, 'log_body_metrics', id), buildMetricPayload(id, s, weight, height, existing));
      }
      updatedCount++;
    }

    if (updatedCount === 0) {
      toast.warn('ไม่มีตัวเลขที่อยู่ในเกณฑ์ (น้ำหนัก 8–150 กก., ส่วนสูง 70–210 ซม.)');
      return;
    }

    try {
      await batch.commit();
      setSavedAt(new Date());
      toast.success(
        skippedInvalid > 0
          ? `วางข้อมูลสำเร็จ ${updatedCount} คน (ข้าม ${skippedInvalid} ช่องที่ค่านอกเกณฑ์)`
          : `วางข้อมูลจาก Excel สำเร็จ ${updatedCount} คน`
      );
    } catch (err: unknown) {
      toast.error('วางข้อมูลไม่สำเร็จ: ' + errorMessage(err));
    }
  };

  const handleModalApply = async (records: Array<{ studentId: string; values: Record<string, number | null> }>) => {
    if (!logsLoaded || !rosterLoaded) {
      toast.warn('กรุณารอข้อมูลเดิมโหลดเสร็จก่อนบันทึก');
      return;
    }
    if (!healthConsentOk) {
      alert('กรุณารับทราบ notice ข้อมูลสุขภาพก่อนบันทึกน้ำหนัก-ส่วนสูง');
      return;
    }
    if (!current) return;

    const batch = writeBatch(db);
    let count = 0;
    let skippedInvalid = 0;

    for (const rec of records) {
      const s = students.find(st => st.id === rec.studentId);
      if (!s) continue;
      const existing = findCloudEntry(s);
      const id = resolveDocId(s, existing);

      let weight = existing?.weight;
      let height = existing?.height;
      let changed = false;

      if (rec.values.weight !== undefined && rec.values.weight !== null) {
        if (rec.values.weight >= WEIGHT_MIN && rec.values.weight <= WEIGHT_MAX) {
          weight = rec.values.weight;
          changed = true;
        } else {
          skippedInvalid++;
        }
      }
      if (rec.values.height !== undefined && rec.values.height !== null) {
        if (rec.values.height >= HEIGHT_MIN && rec.values.height <= HEIGHT_MAX) {
          height = rec.values.height;
          changed = true;
        } else {
          skippedInvalid++;
        }
      }

      if (!changed) continue;
      batch.set(doc(db, 'log_body_metrics', id), buildMetricPayload(id, s, weight, height, existing));
      count++;
    }

    if (count === 0) {
      toast.warn(`ไม่มีตัวเลขที่อยู่ในเกณฑ์ (น้ำหนัก ${WEIGHT_MIN}–${WEIGHT_MAX} กก., ส่วนสูง ${HEIGHT_MIN}–${HEIGHT_MAX} ซม.)`);
      return;
    }

    try {
      await batch.commit();
      setSavedAt(new Date());
      toast.success(
        skippedInvalid > 0
          ? `บันทึกน้ำหนัก-ส่วนสูง ${count} คนแล้ว (ข้ามค่านอกเกณฑ์ ${skippedInvalid} ช่อง)`
          : `บันทึกข้อมูลน้ำหนัก-ส่วนสูง ${count} คน เรียบร้อย`
      );
    } catch (err: unknown) {
      toast.error('บันทึกไม่สำเร็จ: ' + errorMessage(err));
    }
  };

  // Workload Upgrade: 1-Click copy previous month's (or latest prior month's) measurements into unfilled students
  const copyFromPreviousMonth = async () => {
    if (!logsLoaded || !rosterLoaded || !current || copyingPrev) return;
    const directPrev = previousMonthOf(month);

    // Collect candidate prior entries per unfilled student (prefer directPrev, else latest month < month)
    const candidates: Array<{ student: UnifiedStudent; source: LogEntry; sourceMonth: string }> = [];
    for (const s of students) {
      if (findCloudEntry(s)) continue; // never overwrite students who already have data this month
      const fromDirect = findCloudEntryForMonth(s, directPrev, current.label);
      if (fromDirect && (fromDirect.weight || fromDirect.height)) {
        candidates.push({ student: s, source: fromDirect, sourceMonth: directPrev });
        continue;
      }
      const older = logs
        .filter(l =>
          !l.id.startsWith('dmc_') &&
          l.date &&
          l.date.slice(0, 7) < month &&
          (l.classLabel === current.label || !l.classLabel) &&
          sameStudent(l, s) &&
          ((l.weight && l.weight > 0) || (l.height && l.height > 0))
        )
        .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
      if (older[0]) {
        candidates.push({ student: s, source: older[0], sourceMonth: (older[0].date || '').slice(0, 7) });
      }
    }

    if (candidates.length === 0) {
      toast.warn(`ไม่พบข้อมูลเดือนก่อนหน้าสำหรับนักเรียนที่ยังไม่กรอกในเดือน ${monthLabel(month)}`);
      return;
    }

    const sampleMonth = candidates[0].sourceMonth;
    if (!window.confirm(
      `ดึงค่าน้ำหนัก-ส่วนสูงจากเดือนก่อน (${monthLabel(sampleMonth)}) มาตั้งต้นให้ ${candidates.length} คนที่ยังไม่มีข้อมูลเดือนนี้?\n(นักเรียนที่กรอกข้อมูลเดือนนี้แล้วจะไม่ถูกเขียนทับ)`
    )) return;

    setCopyingPrev(true);
    try {
      const batch = writeBatch(db);
      for (const { student, source } of candidates) {
        const id = monthDocId(student);
        const w = source.weight && source.weight > 0 ? source.weight : undefined;
        const h = source.height && source.height > 0 ? source.height : undefined;
        batch.set(doc(db, 'log_body_metrics', id), buildMetricPayload(id, student, w, h));
      }
      await batch.commit();
      setSavedAt(new Date());
      toast.success(`ดึงค่าเดือนก่อนมาตั้งต้นให้ ${candidates.length} คนเรียบร้อย`);
    } catch (err: unknown) {
      toast.error('ดึงค่าเดือนก่อนไม่สำเร็จ: ' + errorMessage(err));
    } finally {
      setCopyingPrev(false);
    }
  };

  const pasteStudentRows = useMemo(() => {
    return students.map(s => {
      const e = findCloudEntry(s);
      return {
        id: s.id,
        code: s.code,
        name: s.name,
        currentValues: {
          weight: e?.weight ?? null,
          height: e?.height ?? null,
        },
      };
    });
  }, [students, findCloudEntry]);

  const filledCount = students.filter(s => !!findCloudEntry(s)).length;
  const [yr, mn] = month.split('-').map(Number);

  const exportCsv = () => {
    if (!current) return;
    if (!healthConsentOk) {
      alert('กรุณารับทราบ notice ข้อมูลสุขภาพก่อนดาวน์โหลด CSV');
      return;
    }
    const year = month.slice(0, 4);
    const targetClasses = effectiveCsvScope === 'all' ? availableClasses : [current];
    const sections = targetClasses.map(classItem => {
      const rows = csvPeriod === 'month'
        ? classItem.students.map((s, i) => {
          const e = findCloudEntryForMonth(s, month, classItem.label);
          const dmc = findStudentDetails(studentDetails, s.code || s.id, s.name);
          const age = resolveStudentAge(s, dmc, monthRefDate);
          return [
            String(i + 1),
            s.code || '',
            s.name,
            e?.weight !== undefined ? String(e.weight) : '-',
            e?.height !== undefined ? String(e.height) : '-',
            e?.bmi !== undefined ? String(e.bmi) : '-',
            e?.bmi ? bmiInterpretation(e.bmi, age, s.gender) : '-',
          ];
        })
        : classItem.students.map((s, i) => {
          const row = [
            String(i + 1),
            s.code || '',
            s.name,
          ];
          let filled = 0;
          Array.from({ length: 12 }, (_, idx) => idx + 1).forEach(m => {
            const targetMonth = `${year}-${String(m).padStart(2, '0')}`;
            const e = findCloudEntryForMonth(s, targetMonth, classItem.label);
            const hasData = e !== undefined && (e.weight !== undefined || e.height !== undefined || e.bmi !== undefined);
            if (hasData) filled++;
            row.push(hasData ? `${e.weight ?? '-'}/${e.height ?? '-'}/${e.bmi ?? '-'}` : '');
          });
          row.push(String(filled));
          return row;
        });

      return {
        title: `ชั้น ${classItem.label}`,
        headers: csvPeriod === 'month'
          ? ['เลขที่', 'รหัส', 'ชื่อ-สกุล', 'น้ำหนัก (กก.)', 'ส่วนสูง (ซม.)', 'BMI', 'สถานะ (เกณฑ์เด็กไทย กรมอนามัย)']
          : ['เลขที่', 'รหัส', 'ชื่อ-สกุล', ...THAI_MONTHS_FULL.map(m => `${m} (นน./สส./BMI)`), 'จำนวนเดือนที่บันทึก'],
        rows: rows.length ? rows : [['-', '-', 'ยังไม่มีรายชื่อนักเรียน']],
      };
    });
    const reportRows = makeSectionedReportRows({
      title: `รายงานน้ำหนัก-ส่วนสูง-BMI ${SCHOOL_NAME}`,
      subtitle: csvPeriod === 'month' ? `รายเดือน ${monthLabel(month)}` : `รายปี ${yearLabel(year)}`,
      meta: [['ขอบเขต', effectiveCsvScope === 'all' ? 'ทุกชั้น' : `ชั้น ${current.label}`], ['ผู้ส่งออก', userName], ['วันที่สร้างไฟล์', new Date().toLocaleString('th-TH')]],
      sections,
      footerRows: [['หมายเหตุ', csvPeriod === 'year' ? 'ช่องรายปีแสดง น้ำหนัก/ส่วนสูง/BMI' : 'แปลผลตามเกณฑ์การเจริญเติบโตเด็กไทย (กรมอนามัย ตามอายุและเพศ)']],
    });
    downloadCsvReport(`น้ำหนักส่วนสูง_${effectiveCsvScope === 'all' ? 'ทุกชั้น' : current.label}_${csvPeriod === 'month' ? `รายเดือน_${month}` : `รายปี_${year}`}`, reportRows);
  };

  const monthRefDate = useMemo(() => {
    const [y, m] = month.split('-').map(Number);
    return y && m ? new Date(y, m - 1, 15) : new Date();
  }, [month]);

  const inputsDisabled = !healthConsentOk || !logsLoaded || !rosterLoaded;

  return (
    <div style={{ minHeight: '100vh', background: '#FFF7ED' }}>
      <header style={{ background: `linear-gradient(135deg,${COLOR},#F472B6)`, color: 'white', padding: '1.2rem 1.25rem' }}>
        <div style={{ maxWidth: 1200, margin: '0 auto', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <Link to="/teacher-hub" style={lnk}><ChevronLeft size={16} />Hub</Link>
          <div style={{ flex: 1, minWidth: 200 }}>
            <div style={{ fontSize: '1.3rem', fontWeight: 900 }}>⚖️ บันทึกน้ำหนัก-ส่วนสูง</div>
            <div style={{ fontSize: '0.78rem', opacity: 0.9 }}>เกณฑ์เด็กไทย (กรมอนามัย ตามอายุ-เพศ) · บันทึกอัตโนมัติ · {userName}</div>
          </div>
          <Link to="/print-body-metrics" style={{ ...btnLogout, textDecoration: 'none' }}>
            <Printer size={12} /> พิมพ์ฟอร์ม
          </Link>
          <button onClick={onLogout} style={btnLogout}><LogOut size={12} />ออก</button>
        </div>
      </header>

      <main style={{ maxWidth: 1200, margin: '0 auto', padding: '1.25rem' }}>
        <div style={{
          marginBottom: 14, background: '#FDF2F8', border: '1px solid #FBCFE8', borderRadius: 12,
          padding: '10px 14px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10,
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.84rem', fontWeight: 800, color: '#9D174D' }}>
            <Sparkles size={16} /> ⚡ ค่าตั้งต้นจากทะเบียน DMC 1/2569 แสดงเป็นตัวเลขจางเพื่อช่วยเทียบ · แปลผลตามเกณฑ์การเจริญเติบโตเด็กไทย (กรมอนามัย)
          </div>
          <Link
            to="/print-body-metrics"
            style={{
              background: '#BE185D', color: 'white', textDecoration: 'none',
              padding: '6px 14px', borderRadius: 8, fontWeight: 800, fontSize: '0.78rem',
              display: 'inline-flex', alignItems: 'center', gap: 6,
            }}
          >
            <Printer size={14} /> พิมพ์ฟอร์มราชการ (A4)
          </Link>
        </div>

        {!logsLoaded && (
          <div style={{
            marginBottom: 12, background: '#EFF6FF', border: '1px solid #BFDBFE', color: '#1E40AF',
            borderRadius: 10, padding: '9px 14px', fontSize: '0.84rem', fontWeight: 700,
          }}>
            ⏳ กำลังโหลดข้อมูลน้ำหนัก-ส่วนสูงเดิมจากฐานข้อมูล… (ล็อกการแก้ไขชั่วคราวจนกว่าจะโหลดเสร็จ)
          </div>
        )}

        {/* Filters */}
        <div style={{ background: 'white', borderRadius: 12, padding: '1rem', marginBottom: 14, display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(190px,1fr))', gap: 10 }}>
          <div>
            <label style={lbl}>ชั้นเรียน</label>
            <select value={activeClassId} onChange={e => setClassId(e.target.value)} style={inp}>
              {availableClasses.map(c => <option key={c.id} value={c.id}>{c.label} ({c.students.length} คน)</option>)}
            </select>
          </div>
          <div>
            <label style={lbl}>เดือน</label>
            <input type="month" value={month} onChange={e => { if (e.target.value) setMonth(e.target.value); }} style={inp} />
            <div style={{ fontSize: '0.72rem', color: '#94A3B8', marginTop: 4 }}>
              📅 {THAI_MONTHS[(mn || 1) - 1]} พ.ศ.{(yr || new Date().getFullYear()) + 543}
            </div>
          </div>
          <div>
            <label style={lbl}>ช่วง CSV</label>
            <select value={csvPeriod} onChange={e => setCsvPeriod(e.target.value as CsvPeriod)} style={inp}>
              <option value="month">รายเดือน ({monthLabel(month)})</option>
              <option value="year">รายปี ({yearLabel(month.slice(0, 4))})</option>
            </select>
          </div>
          {availableClasses.length > 1 && (
            <div>
              <label style={lbl}>ขอบเขต CSV</label>
              <select value={csvScope} onChange={e => setCsvScope(e.target.value as CsvScope)} style={inp}>
                <option value="class">ห้องนี้ ({current?.label || '-'})</option>
                <option value="all">ทุกชั้น</option>
              </select>
            </div>
          )}
          <div style={{ display: 'flex', alignItems: 'center' }}>
            <div style={{ background: '#FFF7ED', borderRadius: 8, padding: '10px 14px', fontSize: '0.85rem', color: '#7C2D12', flex: 1 }}>
              ✏️ กรอกแล้ว <b>{filledCount}/{students.length}</b> คน
              {savedAt && <span style={{ color: '#10B981', marginLeft: 8 }}>✓ บันทึก {savedAt.toLocaleTimeString('th-TH')}</span>}
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              disabled={inputsDisabled || copyingPrev}
              onClick={() => void copyFromPreviousMonth()}
              title="ดึงค่าน้ำหนัก-ส่วนสูงจากเดือนก่อนมาตั้งต้นเฉพาะคนที่ยังไม่ได้กรอกเดือนนี้"
              style={{
                flex: '1 1 160px',
                background: '#0284C7',
                color: 'white',
                border: 'none',
                borderRadius: 8,
                padding: '10px 12px',
                fontWeight: 700,
                fontSize: '0.82rem',
                cursor: inputsDisabled || copyingPrev ? 'not-allowed' : 'pointer',
                opacity: inputsDisabled || copyingPrev ? 0.55 : 1,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
              }}
            >
              <CopyCheck size={14} /> {copyingPrev ? 'กำลังดึงข้อมูล…' : '📥 ดึงค่าเดือนก่อนมาตั้งต้น'}
            </button>
            <button
              type="button"
              disabled={inputsDisabled}
              onClick={() => setShowPasteModal(true)}
              style={{
                flex: '1 1 120px',
                background: '#0F172A',
                color: 'white',
                border: 'none',
                borderRadius: 8,
                padding: '10px 12px',
                fontWeight: 700,
                fontSize: '0.82rem',
                cursor: inputsDisabled ? 'not-allowed' : 'pointer',
                opacity: inputsDisabled ? 0.55 : 1,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
              }}
            >
              <ClipboardPaste size={14} /> วางจาก Excel
            </button>
            <button
              type="button"
              onClick={exportCsv}
              style={{
                flex: '1 1 110px',
                background: COLOR,
                color: 'white',
                border: 'none',
                borderRadius: 8,
                padding: '10px 12px',
                fontWeight: 700,
                fontSize: '0.82rem',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
              }}
            >
              <Download size={14} /> โหลด CSV
            </button>
          </div>
        </div>

        {students.length === 0 ? (
          <div style={{ background: 'white', padding: '3rem', textAlign: 'center', color: '#94A3B8', borderRadius: 12 }}>
            ยังไม่มีรายชื่อในชั้นนี้
          </div>
        ) : (
          <div style={{ background: 'white', borderRadius: 12, overflow: 'hidden' }}>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.88rem' }}>
                <thead>
                  <tr style={{ background: 'linear-gradient(135deg,#0F172A,#1E3A8A)', color: 'white' }}>
                    <th style={th}>#</th>
                    <th style={th}>รหัส</th>
                    <th className="bm-sticky-col" style={{ ...th, textAlign: 'left', minWidth: 190, position: 'sticky', left: 0, background: '#0F172A', zIndex: 3, boxShadow: '2px 0 4px rgba(0,0,0,0.12)' }}>ชื่อ-สกุล</th>
                    <th style={th}>น้ำหนัก (กก.)</th>
                    <th style={th}>ส่วนสูง (ซม.)</th>
                    <th style={th}>BMI</th>
                    <th style={th}>สถานะ (กรมอนามัย)</th>
                  </tr>
                </thead>
                <tbody>
                  {students.map((s, i) => {
                    const cloud = findCloudEntry(s);
                    const hint = cloud ? undefined : dmcFallbackHint(s);
                    const dmc = findStudentDetails(studentDetails, s.code || s.id, s.name);
                    const age = resolveStudentAge(s, dmc, monthRefDate);
                    const bmi = cloud?.bmi;
                    const hintBmi = !cloud ? hint?.bmi : undefined;
                    const rowBg = i % 2 ? '#FFFFFF' : '#FFFBF5';
                    const color = bmi ? bmiColor(bmi, age, s.gender) : '#94A3B8';
                    return (
                      <tr key={s.id} style={{ borderBottom: '1px solid #FFF7ED', background: rowBg }}>
                        <td style={td}>{i + 1}</td>
                        <td style={{ ...td, fontSize: '0.78rem' }}>{s.code}</td>
                        <td className="bm-sticky-col" style={{ ...td, textAlign: 'left', fontWeight: 700, position: 'sticky', left: 0, background: rowBg, zIndex: 1, boxShadow: '2px 0 4px rgba(15,23,42,0.06)' }}>
                          <div>{s.emoji} {s.name}</div>
                          {age !== undefined && (
                            <div style={{ fontSize: '0.7rem', color: '#64748B', fontWeight: 600 }}>อายุ {age} ปี</div>
                          )}
                        </td>
                        <td style={td}>
                          <input type="number" min={WEIGHT_MIN} max={WEIGHT_MAX} step="0.1"
                            key={`w_${activeClassId}_${month}_${s.id}_${cloud?.weight ?? ''}`}
                            defaultValue={cloud?.weight ?? ''}
                            placeholder={hint?.weight !== undefined ? String(hint.weight) : ''}
                            disabled={inputsDisabled}
                            onPaste={ev => void handleDirectPaste(ev, i, 'weight')}
                            onBlur={async ev => {
                              const inputEl = ev.currentTarget;
                              const raw = inputEl.value.trim();
                              const nextVal = raw === '' ? undefined : Number(raw);
                              if (nextVal !== undefined && !Number.isFinite(nextVal)) return;
                              if (nextVal !== undefined && (nextVal <= 0 || nextVal < WEIGHT_MIN || nextVal > WEIGHT_MAX)) {
                                toast.error(`น้ำหนักต้องอยู่ระหว่าง ${WEIGHT_MIN}–${WEIGHT_MAX} กก.`);
                                inputEl.value = cloud?.weight !== undefined ? String(cloud.weight) : '';
                                return;
                              }
                              if (nextVal === cloud?.weight) return;
                              const ok = await updateMetric(s, { weight: nextVal });
                              if (!ok) inputEl.value = cloud?.weight !== undefined ? String(cloud.weight) : '';
                            }}
                            title={hint?.weight !== undefined ? `DMC 1/2569: ${hint.weight} กก. (แสดงเป็นค่าอ้างอิง · กด Ctrl+V วางจาก Excel ได้)` : 'สามารถกด Ctrl+V เพื่อวางคอลัมน์จาก Excel ได้'}
                            style={{ ...inpNum, opacity: inputsDisabled ? 0.55 : 1 }} />
                        </td>
                        <td style={td}>
                          <input type="number" min={HEIGHT_MIN} max={HEIGHT_MAX} step="0.1"
                            key={`h_${activeClassId}_${month}_${s.id}_${cloud?.height ?? ''}`}
                            defaultValue={cloud?.height ?? ''}
                            placeholder={hint?.height !== undefined ? String(hint.height) : ''}
                            disabled={inputsDisabled}
                            onPaste={ev => void handleDirectPaste(ev, i, 'height')}
                            onBlur={async ev => {
                              const inputEl = ev.currentTarget;
                              const raw = inputEl.value.trim();
                              const nextVal = raw === '' ? undefined : Number(raw);
                              if (nextVal !== undefined && !Number.isFinite(nextVal)) return;
                              if (nextVal !== undefined && (nextVal <= 0 || nextVal < HEIGHT_MIN || nextVal > HEIGHT_MAX)) {
                                toast.error(`ส่วนสูงต้องอยู่ระหว่าง ${HEIGHT_MIN}–${HEIGHT_MAX} ซม.`);
                                inputEl.value = cloud?.height !== undefined ? String(cloud.height) : '';
                                return;
                              }
                              if (nextVal === cloud?.height) return;
                              const ok = await updateMetric(s, { height: nextVal });
                              if (!ok) inputEl.value = cloud?.height !== undefined ? String(cloud.height) : '';
                            }}
                            title={hint?.height !== undefined ? `DMC 1/2569: ${hint.height} ซม. (แสดงเป็นค่าอ้างอิง · กด Ctrl+V วางจาก Excel ได้)` : 'สามารถกด Ctrl+V เพื่อวางคอลัมน์จาก Excel ได้'}
                            style={{ ...inpNum, opacity: inputsDisabled ? 0.55 : 1 }} />
                        </td>
                        <td style={{ ...td, fontWeight: 800, color }}>
                          {bmi ? bmi : hintBmi ? <span title="ค่าอ้างอิงจาก DMC 1/2569 (ยังไม่ได้บันทึกเดือนนี้)" style={{ fontWeight: 600, opacity: 0.7 }}>{hintBmi} <small>(DMC)</small></span> : '-'}
                        </td>
                        <td style={td}>
                          {bmi ? (
                            <span style={{ background: color + '22', color, padding: '2px 8px', borderRadius: 999, fontSize: '0.72rem', fontWeight: 700 }}>
                              {bmiInterpretation(bmi, age, s.gender)}
                            </span>
                          ) : hintBmi ? (
                            <span style={{ background: '#F1F5F9', color: '#64748B', padding: '2px 8px', borderRadius: 999, fontSize: '0.7rem', fontWeight: 600 }}>
                              {bmiInterpretation(hintBmi, age, s.gender)} (DMC)
                            </span>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div style={{ padding: '10px 14px', background: '#FFF7ED', fontSize: '0.78rem', color: '#7C2D12' }}>
              💡 กรอกตัวเลข → กดออกจากช่อง = <b>บันทึกอัตโนมัติ</b> · สามารถกด <b>📥 ดึงค่าเดือนก่อนมาตั้งต้น</b> หรือวางจาก Excel ได้ทันที · เกณฑ์แปลผลใช้เกณฑ์การเจริญเติบโตเด็กไทย (กรมอนามัย) ตามอายุและเพศ
            </div>
          </div>
        )}

        <ExcelPasteModal
          isOpen={showPasteModal}
          onClose={() => setShowPasteModal(false)}
          title={`📋 วางน้ำหนัก-ส่วนสูงจาก Excel (ห้อง ${current?.label || ''})`}
          subtitle="คัดลอกเซลล์จาก Excel (1 หรือ 2 คอลัมน์) แล้ววางเพื่ออัปเดตทั้งตารางพร้อมกัน"
          themeColor={COLOR}
          students={pasteStudentRows}
          columns={[
            { key: 'weight', label: 'น้ำหนัก', unit: 'กก.', min: WEIGHT_MIN, max: WEIGHT_MAX },
            { key: 'height', label: 'ส่วนสูง', unit: 'ซม.', min: HEIGHT_MIN, max: HEIGHT_MAX },
          ]}
          onApply={handleModalApply}
        />
      </main>

      <style>{`
        @media (max-width: 640px) {
          .bm-sticky-col {
            min-width: 124px !important;
            max-width: 138px !important;
            width: 130px !important;
            font-size: 0.78rem !important;
          }
        }
      `}</style>
    </div>
  );
}

function thisMonth() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; }

const lnk: React.CSSProperties = { color: 'white', display: 'inline-flex', alignItems: 'center', gap: 4, textDecoration: 'none', fontSize: '0.85rem', opacity: 0.9 };
const inp: React.CSSProperties = { width: '100%', padding: '8px 12px', borderRadius: 8, border: '1px solid #E2E8F0', fontSize: '0.9rem' };
const inpNum: React.CSSProperties = { width: 80, padding: '4px 8px', borderRadius: 6, border: '1px solid #E2E8F0', fontSize: '0.85rem', textAlign: 'center' };
const lbl: React.CSSProperties = { display: 'block', fontSize: '0.78rem', color: '#64748B', marginBottom: 4, fontWeight: 700 };
const btnLogout: React.CSSProperties = { background: 'rgba(255,255,255,0.2)', color: 'white', border: '1px solid rgba(255,255,255,0.4)', padding: '6px 12px', borderRadius: 8, fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4 };
const th: React.CSSProperties = { padding: '10px 12px', fontWeight: 800, fontSize: '0.8rem', textAlign: 'center' };
const td: React.CSSProperties = { padding: '8px 10px', textAlign: 'center' };
