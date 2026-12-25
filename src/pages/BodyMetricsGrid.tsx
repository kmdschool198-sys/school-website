import { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { collection, doc, onSnapshot, setDoc, deleteDoc, writeBatch } from 'firebase/firestore';
import { db } from '../firebase';
import { useSchoolRoster } from '../utils/useSchoolRoster';
import { findStudentDetails, useStudentDetails } from '../data/studentDetails';
import { bmiInterpretation } from '../utils/bmi';
import { sameStudent } from '../utils/studentKey';
import { ChevronLeft, LogOut, Printer, Download, ClipboardPaste, Sparkles } from 'lucide-react';
import { useTeacherAuth } from '../utils/teacherAuth';
import TeacherLoginGate from '../components/TeacherLoginGate';
import { THAI_MONTHS_FULL, downloadCsvReport, makeSectionedReportRows, monthLabel, yearLabel } from '../utils/csvReport';
import { SCHOOL_NAME } from '../config/siteLinks';
import { toast } from '../components/GlobalToast';
import ExcelPasteModal from '../components/ExcelPasteModal';
import { parseClipboardTable, cleanNumeric, isTabularPaste } from '../utils/excelPaste';
import { useStaffScope } from '../utils/staffScope';
import type { Role } from '../utils/teacherAuth';

const COLOR = '#EC4899';
const THAI_MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];

interface Student { id: string; code?: string; name: string; emoji?: string; weight?: number; height?: number; bmi?: number; }
interface LogEntry { id: string; classLabel?: string; studentName?: string; studentId?: string; studentCode?: string; weight?: number; height?: number; bmi?: number; date?: string; }
type CsvPeriod = 'month' | 'year';
type CsvScope = 'class' | 'all';

export default function BodyMetricsGridPage() {
  const auth = useTeacherAuth();
  if (!auth.authed) return <TeacherLoginGate title="⚖️ บันทึกน้ำหนัก-ส่วนสูง" subtitle="กรอกในตารางต่อชั้น+เดือน" />;
  return <App userName={auth.name} role={auth.role} onLogout={auth.logout} />;
}

function App({ userName, role, onLogout }: { userName: string; role: Role; onLogout: () => void }) {
  const { classes: allRosterClasses } = useSchoolRoster();
  // a teacher sees and changes only the classes they are homeroom teacher of; admins see every class
  const staffScope = useStaffScope({ role, name: userName, authed: true }, allRosterClasses);
  const availableClasses = useMemo(() => allRosterClasses.filter(c => staffScope.canManageClass(c)), [allRosterClasses, staffScope]);
  const studentDetails = useStudentDetails();
  const [classId, setClassId] = useState('');
  const [month, setMonth] = useState(thisMonth());
  const [csvPeriod, setCsvPeriod] = useState<CsvPeriod>('month');
  const [csvScope, setCsvScope] = useState<CsvScope>('class');
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [healthConsentOk] = useState(true);
  const [showPasteModal, setShowPasteModal] = useState(false);

  useEffect(() => {
    return onSnapshot(
      collection(db, 'log_body_metrics'),
      snap => {
        const arr: LogEntry[] = [];
        snap.forEach(d => arr.push({ id: d.id, ...(d.data() as any) }));
        setLogs(arr);
      },
      err => {
        console.error('[BodyMetricsGrid] onSnapshot error:', err);
        toast.error('โหลดข้อมูลน้ำหนัก-ส่วนสูงไม่สำเร็จ: ' + (err?.message || err));
      }
    );
  }, []);

  useEffect(() => {
    if (!classId && availableClasses.length) setClassId(availableClasses[0].id);
  }, [availableClasses, classId]);

  const current = availableClasses.find(c => c.id === classId);
  const students = current?.students || [];

  // Find existing cloud log entry for a student in a given month (never returns a DMC fallback)
  const matchesInClass = (l: LogEntry, s: Student, classLabel?: string) =>
    (l.classLabel === classLabel || !l.classLabel) &&
    sameStudent(l, s);

  const monthDocId = (s: Student) => `bm_${classId}_${month}_${s.id}`;

  const findCloudEntryForMonth = (s: Student, targetMonth: string, classLabel?: string): LogEntry | undefined => {
    const matched = logs.filter(l =>
      l.date?.startsWith(targetMonth) &&
      matchesInClass(l, s, classLabel)
    );
    return matched.find(l => !l.id.startsWith('dmc_')) || matched[0];
  };

  const findCloudEntry = (s: Student): LogEntry | undefined =>
    findCloudEntryForMonth(s, month, current?.label);

  // Read-only DMC 1/2569 baseline hint (NEVER used as a Firestore doc ID or copied to CSV)
  const dmcFallbackHint = (s: Student): { weight?: number; height?: number; bmi?: number } | undefined => {
    const dmc = findStudentDetails(studentDetails, s.code || s.id, s.name);
    const w = s.weight ?? dmc?.weight;
    const h = s.height ?? dmc?.height;
    if (!w && !h) return undefined;
    const bmi = (w && h && h > 0) ? Math.round((w / Math.pow(h / 100, 2)) * 10) / 10 : undefined;
    return { weight: w, height: h, bmi };
  };

  const updateMetric = async (s: Student, patch: { weight?: number; height?: number }) => {
    if (!healthConsentOk) {
      alert('กรุณารับทราบ notice ข้อมูลสุขภาพก่อนบันทึกน้ำหนัก-ส่วนสูง');
      return;
    }
    if (!current) return;
    const existing = findCloudEntry(s);
    const id = monthDocId(s);
    const weight = 'weight' in patch ? patch.weight : existing?.weight;
    const height = 'height' in patch ? patch.height : existing?.height;
    const bmi = (weight && height && height > 0) ? Math.round((weight / Math.pow(height / 100, 2)) * 10) / 10 : undefined;
    const docData: any = {
      id, classLabel: current.label, studentId: s.id, studentCode: s.code || s.id,
      studentName: s.name, date: `${month}-15`, teacherName: userName,
      createdAt: existing ? (existing as any).createdAt || Date.now() : Date.now(),
    };
    if (weight !== undefined && weight !== null) docData.weight = weight;
    if (height !== undefined && height !== null) docData.height = height;
    if (bmi !== undefined) docData.bmi = bmi;
    try {
      // Remove undefined values
      if (weight == null && height == null) {
        // delete only a real month-scoped cloud entry (never dmc_*)
        if (existing && !existing.id.startsWith('dmc_')) {
          await deleteDoc(doc(db, 'log_body_metrics', existing.id));
        }
      } else {
        await setDoc(doc(db, 'log_body_metrics', id), docData);
        setSavedAt(new Date());
      }
    } catch (e: any) { alert('❌ ' + (e?.message || e)); }
  };

  const handleDirectPaste = async (e: React.ClipboardEvent<HTMLInputElement>, startIdx: number, field: 'weight' | 'height') => {
    const text = e.clipboardData.getData('text');
    if (!isTabularPaste(text)) return;
    e.preventDefault();

    if (!healthConsentOk) {
      alert('กรุณารับทราบ notice ข้อมูลสุขภาพก่อนบันทึกน้ำหนัก-ส่วนสูง');
      return;
    }
    if (!current) return;

    const rows = parseClipboardTable(text);
    if (rows.length === 0) return;

    const batch = writeBatch(db);
    let updatedCount = 0;

    for (let r = 0; r < rows.length; r++) {
      const sIdx = startIdx + r;
      if (sIdx >= students.length) break;
      const s = students[sIdx];
      const existing = findCloudEntry(s);
      const id = monthDocId(s);

      let weight = existing?.weight;
      let height = existing?.height;

      const cells = rows[r];
      if (field === 'weight') {
        if (cells.length >= 2) {
          const w = cleanNumeric(cells[0]);
          const h = cleanNumeric(cells[1]);
          if (w !== null) weight = w;
          if (h !== null) height = h;
        } else {
          const w = cleanNumeric(cells[0]);
          if (w !== null) weight = w;
        }
      } else {
        const h = cleanNumeric(cells[0]);
        if (h !== null) height = h;
      }

      const bmi = (weight && height && height > 0) ? Math.round((weight / Math.pow(height / 100, 2)) * 10) / 10 : undefined;
      const docData: any = {
        id, classLabel: current.label, studentId: s.id, studentCode: s.code || s.id,
        studentName: s.name, date: `${month}-15`, teacherName: userName,
        createdAt: existing ? (existing as any).createdAt || Date.now() : Date.now(),
      };
      if (weight !== undefined && weight !== null) docData.weight = weight;
      if (height !== undefined && height !== null) docData.height = height;
      if (bmi !== undefined) docData.bmi = bmi;

      if (weight == null && height == null) {
        if (existing && !existing.id.startsWith('dmc_')) batch.delete(doc(db, 'log_body_metrics', existing.id));
      } else {
        batch.set(doc(db, 'log_body_metrics', id), docData);
      }
      updatedCount++;
    }

    try {
      await batch.commit();
      setSavedAt(new Date());
      toast.success(`วางข้อมูลจาก Excel สำเร็จ ${updatedCount} คน`);
    } catch (err: any) {
      toast.error('วางข้อมูลไม่สำเร็จ: ' + (err?.message || err));
    }
  };

  const handleModalApply = async (records: Array<{ studentId: string; values: Record<string, number | null> }>) => {
    if (!healthConsentOk) {
      alert('กรุณารับทราบ notice ข้อมูลสุขภาพก่อนบันทึกน้ำหนัก-ส่วนสูง');
      return;
    }
    if (!current) return;

    const batch = writeBatch(db);
    let count = 0;

    for (const rec of records) {
      const s = students.find(st => st.id === rec.studentId);
      if (!s) continue;
      const existing = findCloudEntry(s);
      const id = monthDocId(s);

      let weight = rec.values.weight !== undefined ? (rec.values.weight ?? undefined) : existing?.weight;
      let height = rec.values.height !== undefined ? (rec.values.height ?? undefined) : existing?.height;
      const bmi = (weight && height && height > 0) ? Math.round((weight / Math.pow(height / 100, 2)) * 10) / 10 : undefined;

      const docData: any = {
        id, classLabel: current.label, studentId: s.id, studentCode: s.code || s.id,
        studentName: s.name, date: `${month}-15`, teacherName: userName,
        createdAt: existing ? (existing as any).createdAt || Date.now() : Date.now(),
      };
      if (weight !== undefined && weight !== null) docData.weight = weight;
      if (height !== undefined && height !== null) docData.height = height;
      if (bmi !== undefined) docData.bmi = bmi;

      if (weight == null && height == null) {
        if (existing && !existing.id.startsWith('dmc_')) batch.delete(doc(db, 'log_body_metrics', existing.id));
      } else {
        batch.set(doc(db, 'log_body_metrics', id), docData);
      }
      count++;
    }

    try {
      await batch.commit();
      setSavedAt(new Date());
      toast.success(`บันทึกข้อมูลน้ำหนัก-ส่วนสูง ${count} คน เรียบร้อย`);
    } catch (err: any) {
      toast.error('บันทึกไม่สำเร็จ: ' + (err?.message || err));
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
  }, [students, logs, month, current]);

  const filledCount = students.filter(s => !!findCloudEntry(s)).length;
  const [yr, mn] = month.split('-').map(Number);

  const exportCsv = () => {
    if (!current) return;
    if (!healthConsentOk) {
      alert('กรุณารับทราบ notice ข้อมูลสุขภาพก่อนดาวน์โหลด CSV');
      return;
    }
    const year = month.slice(0, 4);
    const targetClasses = csvScope === 'all' ? availableClasses : [current];
    const sections = targetClasses.map(classItem => {
      const rows = csvPeriod === 'month'
        ? classItem.students.map((s, i) => {
        const e = findCloudEntryForMonth(s, month, classItem.label);
        return [
          String(i + 1),
          s.code || '',
          s.name,
          e?.weight !== undefined ? String(e.weight) : '-',
          e?.height !== undefined ? String(e.height) : '-',
          e?.bmi !== undefined ? String(e.bmi) : '-',
          e?.bmi ? bmiInterpretation(e.bmi) : '-',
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
          ? ['เลขที่', 'รหัส', 'ชื่อ-สกุล', 'น้ำหนัก (กก.)', 'ส่วนสูง (ซม.)', 'BMI', 'สถานะ']
          : ['เลขที่', 'รหัส', 'ชื่อ-สกุล', ...THAI_MONTHS_FULL.map(m => `${m} (นน./สส./BMI)`), 'จำนวนเดือนที่บันทึก'],
        rows: rows.length ? rows : [['-', '-', 'ยังไม่มีรายชื่อนักเรียน']],
      };
    });
    const reportRows = makeSectionedReportRows({
      title: `รายงานน้ำหนัก-ส่วนสูง-BMI ${SCHOOL_NAME}`,
      subtitle: csvPeriod === 'month' ? `รายเดือน ${monthLabel(month)}` : `รายปี ${yearLabel(year)}`,
      meta: [['ขอบเขต', csvScope === 'all' ? 'ทุกชั้น' : `ชั้น ${current.label}`], ['ผู้ส่งออก', userName], ['วันที่สร้างไฟล์', new Date().toLocaleString('th-TH')]],
      sections,
      footerRows: [['หมายเหตุ', csvPeriod === 'year' ? 'ช่องรายปีแสดง น้ำหนัก/ส่วนสูง/BMI' : 'ข้อมูลสุขภาพ ใช้ภายในโรงเรียนเท่านั้น']],
    });
    downloadCsvReport(`น้ำหนักส่วนสูง_${csvScope === 'all' ? 'ทุกชั้น' : current.label}_${csvPeriod === 'month' ? `รายเดือน_${month}` : `รายปี_${year}`}`, reportRows);
  };

  return (
    <div style={{ minHeight: '100vh', background: '#FFF7ED' }}>
      <header style={{ background: `linear-gradient(135deg,${COLOR},#F472B6)`, color: 'white', padding: '1.2rem 1.25rem' }}>
        <div style={{ maxWidth: 1200, margin: '0 auto', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <Link to="/teacher-hub" style={lnk}><ChevronLeft size={16} />Hub</Link>
          <div style={{ flex: 1, minWidth: 200 }}>
            <div style={{ fontSize: '1.3rem', fontWeight: 900 }}>⚖️ บันทึกน้ำหนัก-ส่วนสูง</div>
            <div style={{ fontSize: '0.78rem', opacity: 0.9 }}>กรอกในตาราง · บันทึกอัตโนมัติ · {userName}</div>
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
            <Sparkles size={16} /> ⚡ ค่าตั้งต้นจากทะเบียน DMC 1/2569 แสดงเป็นตัวเลขจางเพื่อช่วยเทียบ (กรอกหรือวางจาก Excel เพื่อบันทึกของเดือนนี้)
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

        {/* Filters */}
        <div style={{ background: 'white', borderRadius: 12, padding: '1rem', marginBottom: 14, display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))', gap: 10 }}>
          <div>
            <label style={lbl}>ชั้นเรียน</label>
            <select value={classId} onChange={e => setClassId(e.target.value)} style={inp}>
              {availableClasses.map(c => <option key={c.id} value={c.id}>{c.label} ({c.students.length} คน)</option>)}
            </select>
          </div>
          <div>
            <label style={lbl}>เดือน</label>
            <input type="month" value={month} onChange={e => setMonth(e.target.value)} style={inp} />
            <div style={{ fontSize: '0.72rem', color: '#94A3B8', marginTop: 4 }}>
              📅 {THAI_MONTHS[mn - 1]} พ.ศ.{yr + 543}
            </div>
          </div>
          <div>
            <label style={lbl}>ช่วง CSV</label>
            <select value={csvPeriod} onChange={e => setCsvPeriod(e.target.value as CsvPeriod)} style={inp}>
              <option value="month">รายเดือน ({monthLabel(month)})</option>
              <option value="year">รายปี ({yearLabel(month.slice(0, 4))})</option>
            </select>
          </div>
          <div>
            <label style={lbl}>ขอบเขต CSV</label>
            <select value={csvScope} onChange={e => setCsvScope(e.target.value as CsvScope)} style={inp}>
              <option value="class">ห้องนี้ ({current?.label || '-'})</option>
              <option value="all">ทุกชั้น</option>
            </select>
          </div>
          <div style={{ display: 'flex', alignItems: 'center' }}>
            <div style={{ background: '#FFF7ED', borderRadius: 8, padding: '10px 14px', fontSize: '0.85rem', color: '#7C2D12', flex: 1 }}>
              ✏️ กรอกแล้ว <b>{filledCount}/{students.length}</b> คน
              {savedAt && <span style={{ color: '#10B981', marginLeft: 8 }}>✓ บันทึก {savedAt.toLocaleTimeString('th-TH')}</span>}
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              onClick={() => {
                if (!healthConsentOk) {
                  alert('กรุณารับทราบ notice ข้อมูลสุขภาพก่อนใช้งาน');
                  return;
                }
                setShowPasteModal(true);
              }}
              style={{
                flex: 1,
                background: '#0F172A',
                color: 'white',
                border: 'none',
                borderRadius: 8,
                padding: '10px 14px',
                fontWeight: 700,
                fontSize: '0.85rem',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
              }}
            >
              <ClipboardPaste size={14} /> วางจาก Excel
            </button>
            <button
              onClick={exportCsv}
              style={{
                flex: 1,
                background: COLOR,
                color: 'white',
                border: 'none',
                borderRadius: 8,
                padding: '10px 14px',
                fontWeight: 700,
                fontSize: '0.85rem',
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
                    <th style={{ ...th, textAlign: 'left', minWidth: 200, position: 'sticky', left: 0, background: '#0F172A', zIndex: 3, boxShadow: '2px 0 4px rgba(0,0,0,0.12)' }}>ชื่อ-สกุล</th>
                    <th style={th}>น้ำหนัก (กก.)</th>
                    <th style={th}>ส่วนสูง (ซม.)</th>
                    <th style={th}>BMI</th>
                    <th style={th}>สถานะ</th>
                  </tr>
                </thead>
                <tbody>
                  {students.map((s, i) => {
                    const cloud = findCloudEntry(s);
                    const hint = cloud ? undefined : dmcFallbackHint(s);
                    const bmi = cloud?.bmi;
                    const hintBmi = !cloud ? hint?.bmi : undefined;
                    const rowBg = i % 2 ? '#FFFFFF' : '#FFFBF5';
                    return (
                      <tr key={s.id} style={{ borderBottom: '1px solid #FFF7ED', background: rowBg }}>
                        <td style={td}>{i + 1}</td>
                        <td style={{ ...td, fontSize: '0.78rem' }}>{s.code}</td>
                        <td style={{ ...td, textAlign: 'left', fontWeight: 700, position: 'sticky', left: 0, background: rowBg, zIndex: 1, boxShadow: '2px 0 4px rgba(15,23,42,0.06)' }}>{s.emoji} {s.name}</td>
                        <td style={td}>
                          <input type="number" min={0} max={200} step="0.1"
                            key={`w_${classId}_${month}_${s.id}_${cloud?.weight ?? ''}`}
                            defaultValue={cloud?.weight ?? ''}
                            placeholder={hint?.weight !== undefined ? String(hint.weight) : ''}
                            disabled={!healthConsentOk}
                            onPaste={ev => handleDirectPaste(ev, i, 'weight')}
                            onBlur={ev => {
                              const raw = ev.target.value.trim();
                              const nextVal = raw === '' ? undefined : Number(raw);
                              if (nextVal !== undefined && !Number.isFinite(nextVal)) return;
                              if (nextVal === cloud?.weight) return;
                              updateMetric(s, { weight: nextVal });
                            }}
                            title={hint?.weight !== undefined ? `DMC 1/2569: ${hint.weight} กก. (แสดงเป็นค่าอ้างอิง · กด Ctrl+V วางจาก Excel ได้)` : 'สามารถกด Ctrl+V เพื่อวางคอลัมน์จาก Excel ได้'}
                            style={{ ...inpNum, opacity: healthConsentOk ? 1 : 0.55 }} />
                        </td>
                        <td style={td}>
                          <input type="number" min={0} max={250} step="0.1"
                            key={`h_${classId}_${month}_${s.id}_${cloud?.height ?? ''}`}
                            defaultValue={cloud?.height ?? ''}
                            placeholder={hint?.height !== undefined ? String(hint.height) : ''}
                            disabled={!healthConsentOk}
                            onPaste={ev => handleDirectPaste(ev, i, 'height')}
                            onBlur={ev => {
                              const raw = ev.target.value.trim();
                              const nextVal = raw === '' ? undefined : Number(raw);
                              if (nextVal !== undefined && !Number.isFinite(nextVal)) return;
                              if (nextVal === cloud?.height) return;
                              updateMetric(s, { height: nextVal });
                            }}
                            title={hint?.height !== undefined ? `DMC 1/2569: ${hint.height} ซม. (แสดงเป็นค่าอ้างอิง · กด Ctrl+V วางจาก Excel ได้)` : 'สามารถกด Ctrl+V เพื่อวางคอลัมน์จาก Excel ได้'}
                            style={{ ...inpNum, opacity: healthConsentOk ? 1 : 0.55 }} />
                        </td>
                        <td style={{ ...td, fontWeight: 800, color: bmi ? bmiColor(bmi) : '#94A3B8' }}>
                          {bmi ? bmi : hintBmi ? <span title="ค่าอ้างอิงจาก DMC 1/2569 (ยังไม่ได้บันทึกเดือนนี้)" style={{ fontWeight: 600, opacity: 0.7 }}>{hintBmi} <small>(DMC)</small></span> : '-'}
                        </td>
                        <td style={td}>
                          {bmi ? (
                            <span style={{ background: bmiColor(bmi) + '22', color: bmiColor(bmi), padding: '2px 8px', borderRadius: 999, fontSize: '0.72rem', fontWeight: 700 }}>{bmiInterpretation(bmi)}</span>
                          ) : hintBmi ? (
                            <span style={{ background: '#F1F5F9', color: '#64748B', padding: '2px 8px', borderRadius: 999, fontSize: '0.7rem', fontWeight: 600 }}>{bmiInterpretation(hintBmi)} (DMC)</span>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div style={{ padding: '10px 14px', background: '#FFF7ED', fontSize: '0.78rem', color: '#7C2D12' }}>
              💡 กรอกตัวเลข → กดออกจากช่อง = <b>บันทึกอัตโนมัติ</b> · สามารถกด <b>Ctrl+V</b> ที่ช่องเพื่อวางรวดเดียว หรือกดปุ่ม <b>วางจาก Excel</b> ด้านบน · BMI คำนวณให้เอง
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
            { key: 'weight', label: 'น้ำหนัก', unit: 'กก.' },
            { key: 'height', label: 'ส่วนสูง', unit: 'ซม.' },
          ]}
          onApply={handleModalApply}
        />
      </main>
    </div>
  );
}

function thisMonth() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; }
function bmiColor(b: number) {
  if (b < 16) return '#EF4444'; if (b < 18.5) return '#F59E0B';
  if (b < 25) return '#10B981'; if (b < 30) return '#F59E0B'; return '#EF4444';
}

const lnk: React.CSSProperties = { color: 'white', display: 'inline-flex', alignItems: 'center', gap: 4, textDecoration: 'none', fontSize: '0.85rem', opacity: 0.9 };
const inp: React.CSSProperties = { width: '100%', padding: '8px 12px', borderRadius: 8, border: '1px solid #E2E8F0', fontSize: '0.9rem' };
const inpNum: React.CSSProperties = { width: 80, padding: '4px 8px', borderRadius: 6, border: '1px solid #E2E8F0', fontSize: '0.85rem', textAlign: 'center' };
const lbl: React.CSSProperties = { display: 'block', fontSize: '0.78rem', color: '#64748B', marginBottom: 4, fontWeight: 700 };
const btnLogout: React.CSSProperties = { background: 'rgba(255,255,255,0.2)', color: 'white', border: '1px solid rgba(255,255,255,0.4)', padding: '6px 12px', borderRadius: 8, fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4 };
const th: React.CSSProperties = { padding: '10px 12px', fontWeight: 800, fontSize: '0.8rem', textAlign: 'center' };
const td: React.CSSProperties = { padding: '8px 10px', textAlign: 'center' };
