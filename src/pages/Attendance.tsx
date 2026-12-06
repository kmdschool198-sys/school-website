import { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { doc, onSnapshot, setDoc, deleteDoc, collection, query, where, getDocs } from 'firebase/firestore';
import { db } from '../firebase';
import { buildSeedRosters, mergeWithFirestoreClasses } from '../utils/useSchoolRoster';
import {
  Check, X as XIcon, Clock, Save, Download,
  Users, BarChart3, Calendar, ChevronLeft, AlertCircle, LogOut, Plus, Trash2, Edit2,
} from 'lucide-react';
import { useTeacherAuth, type Role } from '../utils/teacherAuth';
import { useStaffScope } from '../utils/staffScope';
import TeacherLoginGate from '../components/TeacherLoginGate';
import { PageLoading } from '../components/PageState';
import { THAI_MONTHS_FULL, daysInMonth, downloadCsvReport, makeSectionedReportRows, monthLabel, yearLabel } from '../utils/csvReport';
import { SCHOOL_NAME } from '../config/siteLinks';
import { attendanceDateIssue } from '../utils/dates';
import { useSchoolDays } from '../utils/useSchoolDays';

type Status = 'present' | 'absent' | 'leave';
interface Student { id: string; code?: string; name: string; emoji?: string; }
interface AttDoc {
  classId: string;
  date: string; // YYYY-MM-DD
  records: Record<string, { status: Status; note?: string; noMilk?: boolean; noBrush?: boolean; noLunch?: boolean; noDuty?: boolean }>;
  updatedAt?: number;
}
interface ClassRoster { classId: string; label: string; homeroomTeacher?: string; students: Student[]; }

const STATUS_COLORS: Record<Status, string> = {
  present: '#FF6A01',  // school orange
  absent: '#EF4444',
  leave: '#F59E0B',
};
const BRAND = '#FF6A01';
const BRAND_DARK = '#7C2D12';
const STATUS_LABELS: Record<Status, string> = {
  present: 'มาเรียน', absent: 'ขาด', leave: 'ลา',
};

const todayStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const fmtThai = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  const months = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  return `${d} ${months[m - 1]} ${y + 543}`;
};

async function loadAttendanceDocsForPeriod(period: CsvPeriod, month: string, year: string) {
  const start = period === 'month' ? `${month}-01` : `${year}-01-01`;
  const end = period === 'month' ? `${month}-31` : `${year}-12-31`;
  const snap = await getDocs(query(
    collection(db, 'attendance'),
    where('date', '>=', start),
    where('date', '<=', end),
  ));
  const docs: AttDoc[] = [];
  snap.forEach(d => docs.push(d.data() as AttDoc));
  return docs;
}

const seedClasses = (): ClassRoster[] => {
  return buildSeedRosters().map(r => ({
    classId: r.classId,
    label: r.label,
    homeroomTeacher: r.homeroomTeacher,
    students: r.students.map(s => ({ id: s.id, code: s.code, name: s.name, emoji: s.emoji })),
  }));
};

type Tab = 'check' | 'summary' | 'stats' | 'history' | 'school';
type CsvPeriod = 'month' | 'year';
type CsvScope = 'class' | 'all';

export default function Attendance() {
  const auth = useTeacherAuth();
  if (!auth.authed) return <TeacherLoginGate title="📋 ระบบเช็คชื่อนักเรียน" />;
  return <AttendanceApp role={auth.role} name={auth.name} onLogout={auth.logout} />;
}

function AttendanceApp({ role, name, onLogout }: { role: Role; name: string; onLogout: () => void }) {
  const isSuper = role === 'owner' || role === 'super' || role === 'admin';
  const today = todayStr();
  const [classes, setClasses] = useState<ClassRoster[]>(seedClasses);
  const [classId, setClassId] = useState<string>('');
  const [date, setDate] = useState<string>(todayStr());
  const [csvPeriod, setCsvPeriod] = useState<CsvPeriod>('month');
  const [csvScope, setCsvScope] = useState<CsvScope>('class');
  const [records, setRecords] = useState<AttDoc['records']>({});
  const [loadedDocKey, setLoadedDocKey] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('check');
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<Date | null>(null);


  const [history, setHistory] = useState<AttDoc[]>([]); // for stats
  // date -> holiday name, from the school calendar (term breaks included)
  const { holidays } = useSchoolDays();
  const [schoolDays, setSchoolDays] = useState<Record<string, { open?: boolean }>>({}); // school_calendar: make-up / closed days
  const [recentDocs, setRecentDocs] = useState<AttDoc[]>([]);

  // Load class roster from Firestore (subscribe) and merge with DMC master fallback
  useEffect(() => {
    return onSnapshot(doc(db, 'config', 'attendance_classes'), snap => {
      if (snap.exists()) {
        const d = snap.data() as { classes: ClassRoster[] };
        if (d.classes?.length) {
          const merged = mergeWithFirestoreClasses(d.classes);
          setClasses(merged.map(r => ({
            classId: r.classId,
            label: r.label,
            homeroomTeacher: r.homeroomTeacher,
            students: r.students.map(s => ({ id: s.id, code: s.code, name: s.name, emoji: s.emoji })),
          })));
        }
      }
    });
  }, []);

  // a teacher checks only the classes they are homeroom teacher of; admins check every class
  const scope = useStaffScope({ role, name, authed: true }, classes);
  const myClasses = useMemo(() => classes.filter(c => scope.canManageClass(c)), [classes, scope]);
  useEffect(() => {
    const pick = myClasses[0] || classes[0];
    if (pick && (!classId || !classes.some(c => c.classId === classId))) setClassId(pick.classId);
  }, [classes, myClasses]);
  const canEditClass = scope.canManageClass(classId);
  // read-only: not this teacher's class, or a past date for a non-admin
  const locked = !canEditClass || (!isSuper && date !== today);

  const docKey = classId ? `${classId}_${date}` : '';
  const docLoaded = !!docKey && loadedDocKey === docKey;
  const activeRecords = useMemo(() => (docLoaded ? records : {}), [docLoaded, records]);
  const cannotEdit = locked || !docLoaded;

  // Load attendance for current date — docLoaded resets to false immediately when classId/date changes
  useEffect(() => {
    if (!docKey) return;
    let active = true;
    const unsub = onSnapshot(
      doc(db, 'attendance', docKey),
      snap => {
        if (!active) return;
        setRecords(snap.exists() ? (snap.data() as AttDoc).records || {} : {});
        setLoadedDocKey(docKey);
        setLoadError(null);
      },
      err => {
        if (!active) return;
        console.error('Failed to load attendance doc:', err);
        setLoadedDocKey(null);
        setLoadError('โหลดข้อมูลเช็คชื่อไม่สำเร็จ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่');
      },
    );
    return () => {
      active = false;
      unsub();
    };
  }, [docKey]);

  // school_calendar: Saturdays opened for make-up classes and weekdays closed by the school
  useEffect(() => onSnapshot(collection(db, 'school_calendar'), snap => {
    const map: Record<string, { open?: boolean }> = {};
    snap.forEach(d => { map[d.id] = d.data() as { open?: boolean }; });
    setSchoolDays(map);
  }), []);

  // One check before every attendance write: never for a day that has not happened, and only after
  // a confirm for a weekend or closed day (a Sunday record for ป.6/1 was typed in three weeks early).
  const dateAllowed = (d: string) => {
    const issue = attendanceDateIssue(d, todayStr(), schoolDays[d], holidays[d]);
    if (issue === 'invalid') { alert('รูปแบบวันที่ไม่ถูกต้อง — ต้องเป็น YYYY-MM-DD'); return false; }
    if (issue === 'future') { alert(`ยังไม่ถึงวันที่ ${d} — บันทึกเช็คชื่อล่วงหน้าไม่ได้`); return false; }
    if (issue === 'weekend' || issue === 'closed') {
      return confirm(`${d} เป็น${issue === 'weekend' ? 'วันเสาร์-อาทิตย์' : 'วันหยุด/วันปิดเรียน'} — ยืนยันบันทึกเช็คชื่อวันนี้?`);
    }
    return true;
  };

  // A day needs a check only when the school is open: not a weekend, holiday or ปิดภาคเรียน day
  // (unless school_calendar opens it), and not in the future
  const isOpenDay = (d: string) => attendanceDateIssue(d, todayStr(), schoolDays[d], holidays[d]) === null;

  // Calculate recent dates (last 5 weekdays)
  const recentDates = useMemo(() => {
    const dates = [];
    const d = new Date();
    // Look back up to 10 calendar days to find 5 weekdays
    for (let i = 0; i < 10; i++) {
      const temp = new Date(d);
      temp.setDate(d.getDate() - i);
      const day = temp.getDay();
      if (day !== 0 && day !== 6) {
        const dateStr = `${temp.getFullYear()}-${String(temp.getMonth() + 1).padStart(2, '0')}-${String(temp.getDate()).padStart(2, '0')}`;
        dates.push(dateStr);
      }
      if (dates.length >= 5) break;
    }
    return dates;
  }, []);

  // Subscribe to attendance records of recent dates
  useEffect(() => {
    if (recentDates.length === 0) return;
    const q = query(collection(db, 'attendance'), where('date', 'in', recentDates));
    return onSnapshot(q, snap => {
      const arr: AttDoc[] = [];
      snap.forEach(d => arr.push(d.data() as AttDoc));
      setRecentDocs(arr);
    });
  }, [recentDates]);

  const todayDocs = useMemo(() => {
    const ids = new Set<string>();
    recentDocs
      .filter(d => d.date === today)
      .forEach(d => {
        if (d.records && Object.keys(d.records).length > 0) ids.add(d.classId);
      });
    return ids;
  }, [recentDocs, today]);

  const pastPending = useMemo(() => {
    const result: Array<{ date: string; pendingClasses: ClassRoster[] }> = [];
    
    // Only past school days can be overdue
    const pastDates = recentDates.filter(d => d !== today && isOpenDay(d));

    pastDates.forEach(d => {
      // Find docs for this date
      const dateDocs = recentDocs.filter(doc => doc.date === d);
      const checkedClassIds = new Set(
        dateDocs
          .filter(doc => doc.records && Object.keys(doc.records).length > 0)
          .map(doc => doc.classId)
      );

      const pending = classes.filter(c => !checkedClassIds.has(c.classId));
      if (pending.length > 0) {
        result.push({
          date: d,
          pendingClasses: pending
        });
      }
    });

    return result;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- isOpenDay reads holidays / schoolDays, listed here
  }, [recentDates, recentDocs, holidays, schoolDays, classes, today]);

  // Load all history for this class (for stats)
  useEffect(() => {
    if (!classId) return;
    (async () => {
      try {
        const q = query(collection(db, 'attendance'), where('classId', '==', classId));
        const snap = await getDocs(q);
        const docs: AttDoc[] = [];
        snap.forEach(d => docs.push(d.data() as AttDoc));
        setHistory(docs);
      } catch (e) { console.error(e); }
    })();
  }, [classId, savedAt]);

  const currentClass = classes.find(c => c.classId === classId);
  const students = currentClass?.students || [];

  const setStatus = (sid: string, status: Status) => {
    if (cannotEdit) return;
    setRecords(r => ({ ...r, [sid]: { ...r[sid], status } }));
  };
  const setNote = (sid: string, note: string) => {
    if (cannotEdit) return;
    setRecords(r => ({ ...r, [sid]: { ...(r[sid] || { status: 'present' }), note } }));
  };
  const setMilk = (sid: string, drank: boolean) => {
    if (cannotEdit) return;
    setRecords(r => ({ ...r, [sid]: { ...(r[sid] || { status: 'present' }), noMilk: !drank } }));
  };
  const setBrush = (sid: string, brushed: boolean) => {
    if (cannotEdit) return;
    setRecords(r => ({ ...r, [sid]: { ...(r[sid] || { status: 'present' }), noBrush: !brushed } }));
  };
  const markAll = (status: Status) => {
    if (cannotEdit) return;
    setRecords(prev => {
      const next: AttDoc['records'] = { ...prev };
      students.forEach(s => {
        // Preserve all shared fields (noLunch, noDuty, noMilk, noBrush, note)
        next[s.id] = { ...prev[s.id], status };
      });
      return next;
    });
  };

  // Strip undefined values and default to present before sending to Firestore
  const cleanRecords = (recs: AttDoc['records']): AttDoc['records'] => {
    const out: AttDoc['records'] = {};
    // Preserve any existing student entries (including fields from LunchPage / DutyPage)
    Object.entries(recs).forEach(([sid, v]) => {
      if (!v) return;
      const item: any = { ...v, status: v.status || 'present' };
      Object.keys(item).forEach(k => { if (item[k] === undefined) delete item[k]; });
      if (item.note === '') delete item.note;
      out[sid] = item;
    });
    students.forEach(s => {
      const v = recs[s.id] || { status: 'present' };
      // Keep fields other pages store in the same record (noLunch from LunchPage, noDuty from
      // DutyPage, noMilk, noBrush, note), or saving attendance would wipe them; Firestore rejects undefined values
      const item: any = { ...v, status: v.status || 'present' };
      Object.keys(item).forEach(k => { if (item[k] === undefined) delete item[k]; });
      if (item.note === '') delete item.note;
      out[s.id] = item;
    });
    return out;
  };
  const clearAll = () => {
    if (cannotEdit) return;
    setRecords(prev => {
      const next: AttDoc['records'] = {};
      Object.entries(prev).forEach(([sid, rec]) => {
        if (!rec) return;
        // Reset attendance status while preserving shared fields (noLunch, noDuty, noMilk, noBrush, note)
        next[sid] = { ...rec, status: 'present' };
      });
      return next;
    });
  };

  const save = async () => {
    if (!classId || locked || !docLoaded || !dateAllowed(date)) return;
    setSaving(true);
    try {
      const id = `${classId}_${date}`;
      await setDoc(doc(db, 'attendance', id), {
        classId, date, records: cleanRecords(records), updatedAt: Date.now(),
      }, { merge: true });
      setSavedAt(new Date());
    } catch (e: any) {
      alert('❌ บันทึกไม่สำเร็จ: ' + (e?.message || e));
    } finally {
      setSaving(false);
    }
  };

  const counts = useMemo(() => {
    const c = { present: 0, absent: 0, leave: 0, untracked: 0 };
    students.forEach(s => {
      const st = activeRecords[s.id]?.status || 'present';
      c[st]++;
    });
    return c;
  }, [activeRecords, students]);

  const total = students.length;
  const pct = total ? Math.round((counts.present / total) * 100) : 0;

  // Stats: per-student attendance rate over history
  const studentRates = useMemo(() => {
    return students.map(s => {
      let p = 0, a = 0, l = 0;
      history.forEach(h => {
        const r = h.records?.[s.id];
        if (!r) return;
        if (r.status === 'present') p++;
        else if (r.status === 'absent') a++;
        else if (r.status === 'leave') l++;
      });
      const tot = p + a + l;
      return { ...s, p, a, l, tot, rate: tot ? Math.round((p / tot) * 100) : 0 };
    });
  }, [students, history]);

  const dailyStats = useMemo(() => {
    return [...history]
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-14)
      .map(h => {
        let p = 0, a = 0, l = 0;
        Object.values(h.records || {}).forEach(r => {
          if (r.status === 'present') p++;
          else if (r.status === 'absent') a++;
          else if (r.status === 'leave') l++;
        });
        return { date: h.date, p, a, l };
      });
  }, [history]);

  // Super-only: delete an entire day's record
  const deleteDay = async (targetDate: string) => {
    if (!classId) return;
    if (!confirm(`ลบประวัติเช็คชื่อของ ${fmtThai(targetDate)} ทั้งหมด?\n\nการลบนี้ไม่สามารถย้อนกลับได้!`)) return;
    try {
      await deleteDoc(doc(db, 'attendance', `${classId}_${targetDate}`));
      setHistory(h => h.filter(x => x.date !== targetDate));
      if (date === targetDate) setRecords({});
      alert('✅ ลบเรียบร้อย');
    } catch (e: any) {
      alert('❌ ลบไม่สำเร็จ: ' + (e?.message || e));
    }
  };

  // Super-only: create blank record for a chosen date (then jump to edit)
  const addNewDay = async () => {
    if (!classId) return;
    const inp = prompt('เพิ่มประวัติของวันที่ (YYYY-MM-DD):', todayStr());
    if (!inp) return;
    if (!dateAllowed(inp)) return;
    if (history.some(h => h.date === inp)) {
      if (!confirm('วันนี้มีข้อมูลอยู่แล้ว — เปิดเพื่อแก้ไข?')) return;
      setDate(inp);
      setTab('check');
      return;
    }
    try {
      await setDoc(doc(db, 'attendance', `${classId}_${inp}`), {
        classId, date: inp, records: {}, updatedAt: Date.now(),
      });
      setHistory(h => [...h, { classId, date: inp, records: {}, updatedAt: Date.now() }]);
      setDate(inp);
      setTab('check');
    } catch (e: any) {
      alert('❌ เพิ่มไม่สำเร็จ: ' + (e?.message || e));
    }
  };

  const exportCsv = async () => {
    if (!currentClass) return;
    const month = date.slice(0, 7);
    const year = date.slice(0, 4);
    const targetClasses = csvScope === 'all' ? classes : [currentClass];
    const docs = csvScope === 'all'
      ? await loadAttendanceDocsForPeriod(csvPeriod, month, year)
      : history;

    const sections = targetClasses.map(classItem => {
      const classDocs = docs.filter(docItem => docItem.classId === classItem.classId);
      const rows = csvPeriod === 'month'
        ? classItem.students.map((s, i) => {
        const row = [String(i + 1), s.code || '', s.name];
        let present = 0;
        let absent = 0;
        let leave = 0;
        daysInMonth(month).forEach(day => {
          const dayText = `${month}-${String(day).padStart(2, '0')}`;
          const rec = classDocs.find(docItem => docItem.date === dayText)?.records?.[s.id];
          if (rec?.status === 'present') present++;
          if (rec?.status === 'absent') absent++;
          if (rec?.status === 'leave') leave++;
          row.push(rec ? STATUS_LABELS[rec.status] : '-');
        });
        row.push(String(present), String(absent), String(leave));
        return row;
      })
        : classItem.students.map((s, i) => {
        const row = [String(i + 1), s.code || '', s.name];
        let present = 0;
        let absent = 0;
        let leave = 0;
        Array.from({ length: 12 }, (_, idx) => idx + 1).forEach(monthNumber => {
          const prefix = `${year}-${String(monthNumber).padStart(2, '0')}`;
          const docsInMonth = classDocs.filter(docItem => docItem.date.startsWith(prefix));
          let monthPresent = 0;
          let monthTotal = 0;
          docsInMonth.forEach(docItem => {
            const rec = docItem.records?.[s.id];
            if (!rec) return;
            monthTotal++;
            if (rec.status === 'present') { monthPresent++; present++; }
            else if (rec.status === 'absent') absent++;
            else if (rec.status === 'leave') leave++;
          });
          row.push(monthTotal ? `${monthPresent}/${monthTotal}` : '-');
        });
        row.push(String(present), String(absent), String(leave));
        return row;
      });

      return {
        title: `ชั้น ${classItem.label}`,
        headers: csvPeriod === 'month'
          ? ['ที่', 'รหัส', 'ชื่อ-สกุล', ...daysInMonth(month).map(String), 'รวมมา', 'รวมขาด', 'รวมลา']
          : ['ที่', 'รหัส', 'ชื่อ-สกุล', ...THAI_MONTHS_FULL.map(m => `${m} (มา/รวม)`), 'รวมมา', 'รวมขาด', 'รวมลา'],
        rows: rows.length ? rows : [['-', '-', 'ยังไม่มีรายชื่อนักเรียน']],
      };
    });

    const reportRows = makeSectionedReportRows({
      title: `รายงานเช็คชื่อนักเรียน ${SCHOOL_NAME}`,
      subtitle: csvPeriod === 'month' ? `รายเดือน ${monthLabel(month)}` : `รายปี ${yearLabel(year)}`,
      meta: [['ขอบเขต', csvScope === 'all' ? 'ทุกชั้น' : `ชั้น ${currentClass.label}`], ['วันที่สร้างไฟล์', new Date().toLocaleString('th-TH')]],
      sections,
      footerRows: [['หมายเหตุ', csvPeriod === 'year' ? 'ช่องรายปีแสดงจำนวนมาเรียน/จำนวนวันที่มีข้อมูล' : 'มาเรียน/ขาด/ลา ตามข้อมูลที่บันทึก']],
    });
    downloadCsvReport(`เช็คชื่อ_${csvScope === 'all' ? 'ทุกชั้น' : currentClass.label}_${csvPeriod === 'month' ? `รายเดือน_${month}` : `รายปี_${year}`}`, reportRows);
  };

  return (
    <div style={{ minHeight: '100vh', background: '#FFF7ED' }}>
      {/* Header */}
      <header style={{
        background: 'linear-gradient(135deg,#FF6A01,#FB923C)', color: 'white',
        padding: '1.2rem 1.25rem', boxShadow: '0 4px 20px rgba(255,106,1,0.3)',
      }}>
        <div style={{ maxWidth: 1200, margin: '0 auto', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <Link to="/teacher-hub" style={{ color: 'white', display: 'inline-flex', alignItems: 'center', gap: 4, textDecoration: 'none', fontSize: '0.85rem', opacity: 0.9 }}>
            <ChevronLeft size={16} />🏫 Hub
          </Link>
          <div style={{ flex: 1, minWidth: 200 }}>
            <div style={{ fontSize: '1.3rem', fontWeight: 900 }}>📋 ระบบเช็คชื่อนักเรียนออนไลน์</div>
            <div style={{ fontSize: '0.78rem', opacity: 0.9 }}>{SCHOOL_NAME}</div>
          </div>
          {isSuper && (
            <span style={{
              background: 'rgba(255,255,255,0.25)', color: 'white', padding: '4px 10px',
              borderRadius: 999, fontSize: '0.72rem', fontWeight: 800,
              border: '1px solid rgba(255,255,255,0.4)',
            }}>👑 jameskmd</span>
          )}
          <Link to="/print-form/attendance" style={{
            background: 'rgba(255,255,255,0.2)', color: 'white', border: '1px solid rgba(255,255,255,0.4)',
            padding: '6px 12px', borderRadius: 8, fontWeight: 700, fontSize: '0.8rem',
            display: 'inline-flex', alignItems: 'center', gap: 4, textDecoration: 'none',
          }}>🖨️ พิมพ์ฟอร์ม</Link>
          <button onClick={onLogout} style={{
            background: 'rgba(255,255,255,0.2)', color: 'white', border: '1px solid rgba(255,255,255,0.4)',
            padding: '6px 12px', borderRadius: 8, fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer',
            display: 'inline-flex', alignItems: 'center', gap: 4,
          }}>
            <LogOut size={12} />ออกจากระบบ
          </button>
        </div>
      </header>

      <main style={{ maxWidth: 1200, margin: '0 auto', padding: '1.25rem' }}>
        {/* Check-in status banner (with past backlog warnings) */}
        {(() => {
          const todayOpen = isOpenDay(today);
          const pending = todayOpen ? classes.filter(c => !todayDocs.has(c.classId)) : [];
          const done = classes.length - classes.filter(c => !todayDocs.has(c.classId)).length;
          if (classes.length === 0) return null;
          const allDone = pending.length === 0;
          const hasBacklogs = pastPending.length > 0;
          const isSuccessful = allDone && !hasBacklogs;

          const badgeBtnStyle: React.CSSProperties = {
            background: 'white',
            border: '1px solid #FDE68A',
            color: '#92400E',
            padding: '4px 10px',
            borderRadius: 999,
            fontSize: '0.78rem',
            fontWeight: 800,
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
            transition: 'transform 0.1s, background-color 0.15s'
          };

          return (
            <div style={{
              background: isSuccessful ? '#DCFCE7' : '#FEF3C7',
              border: `1px solid ${isSuccessful ? '#86EFAC' : '#FDE68A'}`,
              borderRadius: 12, padding: '12px 14px', marginBottom: 14,
            }}>
              <div style={{
                display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap',
                marginBottom: (pending.length > 0 || hasBacklogs) ? 8 : 0,
              }}>
                <span style={{ fontSize: '1.4rem' }}>{isSuccessful ? '✅' : '⚠️'}</span>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 900, color: isSuccessful ? '#166534' : '#92400E', fontSize: '0.95rem' }}>
                    {!todayOpen
                      ? `วันนี้ไม่มีเรียน (${holidays[today] || (schoolDays[today]?.open === false ? 'ปิดเรียน' : 'เสาร์-อาทิตย์')}) — ไม่ต้องเช็คชื่อ`
                      : allDone
                      ? `เช็คชื่อครบทุกชั้นแล้ววันนี้ (${done}/${classes.length})`
                      : `ยังไม่ได้เช็คชื่อ ${pending.length} ชั้นวันนี้ — เช็คแล้ว ${done}/${classes.length}`}
                  </div>
                  <div style={{ fontSize: '0.72rem', color: '#64748B' }}>{fmtThai(today)}</div>
                </div>
              </div>
              
              {/* Today's pending badges */}
              {pending.length > 0 && (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: hasBacklogs ? 12 : 0 }}>
                  {pending.map(c => (
                    <button key={c.classId} onClick={() => { setClassId(c.classId); setDate(today); setTab('check'); }}
                      style={badgeBtnStyle}
                      onMouseOver={e => e.currentTarget.style.backgroundColor = '#FFFBEB'}
                      onMouseOut={e => e.currentTarget.style.backgroundColor = 'white'}>
                      📋 {c.label}
                    </button>
                  ))}
                </div>
              )}

              {/* Past backlog pending section */}
              {hasBacklogs && (
                <div style={{
                  borderTop: '1px dashed #FDBA74', paddingTop: 10, marginTop: 4,
                  display: 'flex', flexDirection: 'column', gap: 8
                }}>
                  <div style={{ fontWeight: 900, color: '#C2410C', fontSize: '0.85rem', display: 'flex', alignItems: 'center', gap: 4 }}>
                    ⏳ มีรายการเช็คชื่อค้างย้อนหลัง:
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {pastPending.map(p => (
                      <div key={p.date} style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '0.8rem', fontWeight: 800, color: '#7C2D12', minWidth: 110 }}>
                          📅 {fmtThai(p.date)}:
                        </span>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          {p.pendingClasses.map(c => (
                            <button key={c.classId} onClick={() => { setClassId(c.classId); setDate(p.date); setTab('check'); }}
                              style={{ ...badgeBtnStyle, background: '#FFF7ED', border: '1px solid #FFD8A8' }}
                              onMouseOver={e => e.currentTarget.style.backgroundColor = '#FFEDD5'}
                              onMouseOut={e => e.currentTarget.style.backgroundColor = '#FFF7ED'}>
                              📋 {c.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
        })()}

        {/* Filters */}
        <div style={{
          background: 'white', borderRadius: 14, padding: '1rem',
          marginBottom: 14, display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))', gap: 12,
        }}>
          <div>
            <label style={lbl}>เลือกชั้นเรียน</label>
            <select value={classId} onChange={e => setClassId(e.target.value)} style={inp}>
              {(isSuper ? classes : myClasses).map(c => <option key={c.classId} value={c.classId}>{c.label}</option>)}
              {!isSuper && !myClasses.some(c => c.classId === classId) && currentClass && (
                <option value={currentClass.classId}>{currentClass.label} (ดูอย่างเดียว)</option>
              )}
            </select>
          </div>
          <div>
            <label style={lbl}>
              วันที่เช็คชื่อ {locked && <span style={{ color: '#EF4444', fontSize: '0.7rem' }}>(อ่านอย่างเดียว)</span>}
            </label>
            <input type="date" value={date} max={today}
              onChange={e => setDate(e.target.value)} style={inp} />
            <div style={{ fontSize: '0.72rem', color: '#94A3B8', marginTop: 4 }}>
              {fmtThai(date)}
              {isSuper && <span style={{ color: '#7C2D12', fontWeight: 700, marginLeft: 8 }}>👑 ผู้ดูแลระบบ — แก้ไขย้อนหลังได้</span>}
            </div>
          </div>
        </div>

        {/* Tabs */}
        <div style={{ display: 'flex', gap: 6, marginBottom: 14, overflowX: 'auto' }}>
          {([
            ['check', <Users size={14} />, 'เช็คชื่อ'],
            ['summary', <Calendar size={14} />, 'สรุป'],
            ['stats', <BarChart3 size={14} />, 'สถิติ'],
            ['school', <BarChart3 size={14} />, '🏫 ทั้งโรงเรียน'],
            ...(isSuper ? [['history', <Calendar size={14} />, '🗓️ ประวัติย้อนหลัง']] : []),
          ] as any[]).map(([k, ic, l]: any) => (
            <button key={k} onClick={() => setTab(k)} style={{
              ...tabBtn, whiteSpace: 'nowrap',
              background: tab === k ? BRAND : 'white',
              color: tab === k ? 'white' : '#475569',
            }}>{ic}{l}</button>
          ))}
        </div>

        {/* CHECK TAB */}
        {tab === 'check' && (
          <>
            {/* Read-only banner for normal users on past dates */}
            {locked && (
              <div style={{
                background: '#FEF3C7', border: '1px solid #FDE68A', color: '#92400E',
                padding: '10px 14px', borderRadius: 10, marginBottom: 12,
                fontSize: '0.85rem', fontWeight: 700,
              }}>
                {canEditClass
                  ? `🔒 โหมดอ่านอย่างเดียว — แก้ไขย้อนหลังต้องเข้าโดยผู้ดูแลระบบ (${fmtThai(date)})`
                  : `🔒 อ่านอย่างเดียว — เช็คชื่อได้เฉพาะห้องที่ท่านเป็นครูประจำชั้น`}
              </div>
            )}

            {/* Load status / error banner before saving */}
            {loadError && (
              <div style={{
                background: '#FEE2E2', border: '1px solid #FECACA', color: '#991B1B',
                padding: '10px 14px', borderRadius: 10, marginBottom: 12,
                fontSize: '0.85rem', fontWeight: 700,
              }}>
                ⚠️ {loadError}
              </div>
            )}
            {!loadError && !docLoaded && !!classId && (
              <div style={{
                background: '#E0F2FE', border: '1px solid #BAE6FD', color: '#075985',
                padding: '10px 14px', borderRadius: 10, marginBottom: 12,
                fontSize: '0.85rem', fontWeight: 700,
              }}>
                ⏳ กำลังโหลดข้อมูลเช็คชื่อเดิมจากระบบ… กรุณารอสักครู่ก่อนบันทึก
              </div>
            )}

            {/* Quick actions */}
            <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap', alignItems: 'center' }}>
              <button onClick={() => markAll('present')} disabled={cannotEdit}
                style={{ ...quickBtn, background: BRAND, opacity: cannotEdit ? 0.4 : 1 }}>
                ✓ มาทั้งหมด
              </button>
              <button onClick={clearAll} disabled={cannotEdit}
                style={{ ...quickBtn, background: '#EF4444', opacity: cannotEdit ? 0.4 : 1 }}>
                ↺ ล้างทั้งหมด
              </button>
              <button onClick={save} disabled={saving || cannotEdit}
                style={{ ...quickBtn, background: '#0F172A', marginLeft: 'auto', opacity: cannotEdit ? 0.4 : 1 }}>
                <Save size={14} style={{ marginRight: 4 }} />{saving ? 'กำลังบันทึก…' : !docLoaded ? 'กำลังโหลด…' : 'บันทึกข้อมูล'}
              </button>
              {savedAt && <span style={{ fontSize: '0.72rem', color: BRAND, fontWeight: 700 }}>✓ {savedAt.toLocaleTimeString('th-TH')}</span>}
            </div>

            {/* Mini summary */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 8, marginBottom: 14 }}>
              <Stat label="มา" value={counts.present} color={STATUS_COLORS.present} />
              <Stat label="ขาด" value={counts.absent} color={STATUS_COLORS.absent} />
              <Stat label="ลา" value={counts.leave} color={STATUS_COLORS.leave} />
              <Stat label="ยังไม่เช็ค" value={counts.untracked} color="#94A3B8" />
            </div>

            {/* Student list */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {students.map((s, i) => {
                const r = activeRecords[s.id];
                const st = r?.status || 'present';
                return (
                  <div key={s.id} style={{
                    background: 'white', borderRadius: 12, padding: '12px 14px',
                    display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap',
                    borderLeft: `4px solid ${STATUS_COLORS[st]}`,
                  }}>
                    <span style={{ fontWeight: 800, color: '#94A3B8', minWidth: 24 }}>{i + 1}</span>
                    <span style={{ fontSize: '1.6rem' }}>{s.emoji || '🧒'}</span>
                    <div style={{ flex: 1, minWidth: 180 }}>
                      <div style={{ fontSize: '0.72rem', color: '#94A3B8' }}>{s.code}</div>
                      <div style={{ fontWeight: 700, color: '#0F172A' }}>{s.name}</div>
                    </div>
                    <div style={{ display: 'flex', gap: 4 }}>
                      {(['present', 'absent', 'leave'] as Status[]).map(status => (
                        <button key={status} onClick={() => setStatus(s.id, status)}
                          disabled={cannotEdit}
                          style={{
                          padding: '8px 12px', borderRadius: 10, border: 'none',
                          cursor: cannotEdit ? 'not-allowed' : 'pointer',
                          fontWeight: 800, fontSize: '0.78rem',
                          background: st === status ? STATUS_COLORS[status] : '#F1F5F9',
                          color: st === status ? 'white' : '#64748B',
                          opacity: cannotEdit ? 0.5 : 1,
                          display: 'inline-flex', alignItems: 'center', gap: 4,
                        }}>
                          {status === 'present' ? <Check size={12} /> : status === 'absent' ? <XIcon size={12} /> : <Clock size={12} />}
                          {STATUS_LABELS[status]}
                        </button>
                      ))}
                    </div>

                    {st === 'present' && (
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                        <button
                          onClick={() => setMilk(s.id, !!r?.noMilk)}
                          disabled={cannotEdit}
                          style={{
                            background: r?.noMilk ? '#F1F5F9' : '#DBEAFE',
                            color: r?.noMilk ? '#64748B' : '#1E40AF',
                            border: `1px solid ${r?.noMilk ? '#CBD5E1' : '#93C5FD'}`,
                            borderRadius: 10, padding: '8px 12px', fontSize: '0.78rem', fontWeight: 800,
                            cursor: cannotEdit ? 'not-allowed' : 'pointer',
                            opacity: cannotEdit ? 0.5 : 1,
                            display: 'inline-flex', alignItems: 'center', gap: 4,
                          }}
                        >
                          🥛 {r?.noMilk ? 'ไม่กินนม' : 'กินนม'}
                        </button>
                        <button
                          onClick={() => setBrush(s.id, !!r?.noBrush)}
                          disabled={cannotEdit}
                          style={{
                            background: r?.noBrush ? '#F1F5F9' : '#CFFAFE',
                            color: r?.noBrush ? '#64748B' : '#0891B2',
                            border: `1px solid ${r?.noBrush ? '#CBD5E1' : '#67E8F9'}`,
                            borderRadius: 10, padding: '8px 12px', fontSize: '0.78rem', fontWeight: 800,
                            cursor: cannotEdit ? 'not-allowed' : 'pointer',
                            opacity: cannotEdit ? 0.5 : 1,
                            display: 'inline-flex', alignItems: 'center', gap: 4,
                          }}
                        >
                          🦷 {r?.noBrush ? 'ไม่แปรงฟัน' : 'แปรงฟัน'}
                        </button>
                      </div>
                    )}
                    <input
                      placeholder="หมายเหตุ..."
                      value={r?.note || ''}
                      readOnly={cannotEdit}
                      onChange={e => setNote(s.id, e.target.value)}
                      style={{ ...inp, maxWidth: 180, fontSize: '0.78rem' }}
                    />
                  </div>
                );
              })}
            </div>
          </>
        )}

        {/* SUMMARY TAB */}
        {tab === 'summary' && (
          <div>
            <div style={{
              background: 'linear-gradient(135deg,#0F172A,#1E3A8A)', color: 'white',
              padding: '1.5rem', borderRadius: 18, marginBottom: 14, textAlign: 'center',
            }}>
              <div style={{ fontSize: '0.85rem', opacity: 0.9 }}>อัตราการเข้าเรียนวันนี้</div>
              <div style={{ fontSize: '3rem', fontWeight: 900, marginTop: 4 }}>{pct}%</div>
              <div style={{ fontSize: '0.85rem', opacity: 0.9 }}>{counts.present} จาก {total} คน</div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))', gap: 10, marginBottom: 14 }}>
              <BigStat label="มาเรียน" value={counts.present} color={STATUS_COLORS.present} />
              <BigStat label="ขาดเรียน" value={counts.absent} color={STATUS_COLORS.absent} />
              <BigStat label="ลา" value={counts.leave} color={STATUS_COLORS.leave} />
            </div>

            <div style={{ background: 'white', borderRadius: 14, padding: '1rem', marginBottom: 14 }}>
              <h6 style={{ fontWeight: 800, color: '#0F172A', marginBottom: 12 }}>นักเรียนที่ขาด/ลา วันนี้</h6>
              {students.filter(s => activeRecords[s.id] && activeRecords[s.id].status !== 'present').length === 0 ? (
                <div style={{ color: '#94A3B8', fontSize: '0.85rem' }}>ไม่มี ✓</div>
              ) : (
                <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
                  {students.filter(s => activeRecords[s.id] && activeRecords[s.id].status !== 'present').map(s => {
                    const r = activeRecords[s.id];
                    return (
                      <li key={s.id} style={{
                        padding: '8px 12px', borderLeft: `3px solid ${STATUS_COLORS[r.status]}`,
                        background: '#FFF7ED', marginBottom: 6, borderRadius: 6,
                      }}>
                        <span style={{ fontWeight: 700 }}>{s.name}</span> ·{' '}
                        <span style={{ color: STATUS_COLORS[r.status], fontWeight: 700 }}>{STATUS_LABELS[r.status]}</span>
                        {r.note && <span style={{ color: '#64748B', fontSize: '0.8rem' }}> — {r.note}</span>}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <div style={{
              background: 'white', borderRadius: 14, padding: '1rem', border: '1px solid #FFEDD5',
              display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap',
            }}>
              <div>
                <label style={lbl}>ฟอร์ม CSV</label>
                <select value={csvPeriod} onChange={e => setCsvPeriod(e.target.value as CsvPeriod)} style={inp}>
                  <option value="month">รายเดือน ({monthLabel(date.slice(0, 7))})</option>
                  <option value="year">รายปี ({yearLabel(date.slice(0, 4))})</option>
                </select>
              </div>
              <div>
                <label style={lbl}>ขอบเขต CSV</label>
                <select value={csvScope} onChange={e => setCsvScope(e.target.value as CsvScope)} style={inp}>
                  <option value="class">ห้องนี้ ({currentClass?.label || '-'})</option>
                  <option value="all">ทุกชั้น</option>
                </select>
              </div>
              <button onClick={exportCsv} style={{
                background: BRAND, color: 'white', padding: '10px 16px', borderRadius: 10,
                border: 'none', fontWeight: 800, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6,
              }}>
                <Download size={14} />โหลด CSV
              </button>
            </div>
          </div>
        )}

        {/* STATS TAB */}
        {tab === 'stats' && (
          <div>
            <div style={{ background: 'white', borderRadius: 14, padding: '1rem', marginBottom: 14 }}>
              <h6 style={{ fontWeight: 800, color: '#0F172A', marginBottom: 12 }}>สถิติการเข้าเรียน 14 วันล่าสุด</h6>
              {dailyStats.length === 0 ? (
                <div style={{ color: '#94A3B8', fontSize: '0.85rem' }}>ยังไม่มีข้อมูล</div>
              ) : (
                <div style={{ display: 'flex', gap: 4, alignItems: 'flex-end', minHeight: 180, overflowX: 'auto', paddingBottom: 30, position: 'relative' }}>
                  {dailyStats.map(d => {
                    const tot = d.p + d.a + d.l || 1;
                    const max = Math.max(...dailyStats.map(x => x.p + x.a + x.l), 1);
                    const h = ((d.p + d.a + d.l) / max) * 150;
                    return (
                      <div key={d.date} style={{ minWidth: 50, textAlign: 'center' }}>
                        <div style={{ height: h, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', borderRadius: '6px 6px 0 0', overflow: 'hidden' }}>
                          {d.l > 0 && <div style={{ background: STATUS_COLORS.leave, height: `${(d.l / tot) * 100}%` }} />}
                          {d.a > 0 && <div style={{ background: STATUS_COLORS.absent, height: `${(d.a / tot) * 100}%` }} />}
                          {d.p > 0 && <div style={{ background: STATUS_COLORS.present, height: `${(d.p / tot) * 100}%` }} />}
                        </div>
                        <div style={{ fontSize: '0.65rem', color: '#64748B', marginTop: 4, transform: 'rotate(-30deg)', transformOrigin: 'top left', whiteSpace: 'nowrap' }}>
                          {fmtThai(d.date).split(' ').slice(0, 2).join(' ')}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              <Legend />
            </div>

            <div style={{ background: 'white', borderRadius: 14, padding: '1rem' }}>
              <h6 style={{ fontWeight: 800, color: '#0F172A', marginBottom: 12 }}>อัตราการเข้าเรียนของนักเรียน</h6>
              {studentRates.filter(s => s.tot > 0).length === 0 ? (
                <div style={{ color: '#94A3B8', fontSize: '0.85rem' }}>ยังไม่มีประวัติ — เริ่มเช็คชื่อก่อน</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {studentRates.map(s => (
                    <div key={s.id} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <span style={{ minWidth: 160, fontSize: '0.8rem', fontWeight: 700, color: '#0F172A' }}>{s.name}</span>
                      <div style={{ flex: 1, height: 18, background: '#F1F5F9', borderRadius: 9, overflow: 'hidden' }}>
                        <div style={{
                          width: `${s.rate}%`, height: '100%',
                          background: s.rate >= 80 ? STATUS_COLORS.present : s.rate >= 60 ? STATUS_COLORS.leave : STATUS_COLORS.absent,
                        }} />
                      </div>
                      <span style={{ minWidth: 50, fontSize: '0.85rem', fontWeight: 800, color: '#0F172A', textAlign: 'right' }}>{s.rate}%</span>
                      <span style={{ minWidth: 90, fontSize: '0.7rem', color: '#94A3B8' }}>
                        {s.p}/{s.tot} วัน
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {studentRates.some(s => s.rate < 60 && s.tot > 0) && (
              <div style={{
                marginTop: 14, padding: '12px 14px', background: '#FEF3C7',
                borderRadius: 10, borderLeft: '4px solid #F59E0B', display: 'flex', gap: 10,
              }}>
                <AlertCircle size={20} color="#B45309" style={{ flexShrink: 0 }} />
                <div>
                  <div style={{ fontWeight: 800, color: '#B45309' }}>นักเรียนที่ควรติดตาม (เข้าเรียน &lt; 60%)</div>
                  <div style={{ fontSize: '0.85rem', color: '#7C2D12', marginTop: 4 }}>
                    {studentRates.filter(s => s.rate < 60 && s.tot > 0).map(s => s.name).join(', ')}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* SCHOOL-WIDE TAB */}
        {tab === 'school' && (
          <SchoolStats classes={classes} onJump={(cid) => { setClassId(cid); setTab('check'); }} />
        )}

        {/* HISTORY TAB — super only */}
        {tab === 'history' && isSuper && (
          <div style={{ background: 'white', borderRadius: 14, padding: '1rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 4 }}>
              <h6 style={{ fontWeight: 800, color: '#0F172A', margin: 0, flex: 1 }}>
                🗓️ ประวัติการเช็คชื่อย้อนหลัง — {currentClass?.label}
              </h6>
              <button onClick={addNewDay} style={{
                background: BRAND, color: 'white', border: 'none', borderRadius: 10,
                padding: '8px 14px', fontWeight: 800, fontSize: '0.85rem', cursor: 'pointer',
                display: 'inline-flex', alignItems: 'center', gap: 6,
              }}>
                <Plus size={14} /> เพิ่มวันใหม่
              </button>
            </div>
            <p style={{ color: '#64748B', fontSize: '0.8rem', marginBottom: 14 }}>
              {history.length} วัน — กด ✏️ เพื่อแก้ไข, 🗑️ เพื่อลบ
            </p>
            {history.length === 0 ? (
              <div style={{ color: '#94A3B8', fontSize: '0.85rem', padding: '2rem', textAlign: 'center' }}>
                ยังไม่มีประวัติของชั้นนี้
              </div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(220px,1fr))', gap: 10 }}>
                {[...history].sort((a, b) => b.date.localeCompare(a.date)).map(h => {
                  let p = 0, a = 0, l = 0;
                  Object.values(h.records || {}).forEach(r => {
                    if (r.status === 'present') p++;
                    else if (r.status === 'absent') a++;
                    else if (r.status === 'leave') l++;
                  });
                  const tot = p + a + l;
                  const isSel = h.date === date;
                  return (
                    <div key={h.date} style={{
                      padding: '12px 14px', borderRadius: 12,
                      border: isSel ? `2px solid ${BRAND}` : '1px solid #FFEDD5',
                      background: isSel ? '#FFF7ED' : 'white',
                    }}>
                      <div style={{ fontSize: '0.7rem', color: '#94A3B8', fontWeight: 700 }}>{h.date}</div>
                      <div style={{ fontWeight: 900, color: BRAND_DARK, marginBottom: 6 }}>{fmtThai(h.date)}</div>
                      <div style={{ display: 'flex', gap: 8, fontSize: '0.75rem', fontWeight: 700, marginBottom: 8 }}>
                        <span style={{ color: STATUS_COLORS.present }}>มา {p}</span>
                        <span style={{ color: STATUS_COLORS.absent }}>ขาด {a}</span>
                        <span style={{ color: STATUS_COLORS.leave }}>ลา {l}</span>
                        <span style={{ color: '#94A3B8', marginLeft: 'auto' }}>{tot} คน</span>
                      </div>
                      {h.updatedAt && (
                        <div style={{ fontSize: '0.65rem', color: '#94A3B8', marginBottom: 8 }}>
                          แก้ไขล่าสุด: {new Date(h.updatedAt).toLocaleString('th-TH')}
                        </div>
                      )}
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button onClick={() => { setDate(h.date); setTab('check'); }} style={{
                          flex: 1, background: BRAND, color: 'white', border: 'none', borderRadius: 8,
                          padding: '6px 10px', fontWeight: 800, fontSize: '0.78rem', cursor: 'pointer',
                          display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 4,
                        }}>
                          <Edit2 size={12} /> แก้ไข
                        </button>
                        <button onClick={() => deleteDay(h.date)} style={{
                          background: 'white', color: '#DC2626', border: '1px solid #FECACA',
                          borderRadius: 8, padding: '6px 10px', fontWeight: 800, fontSize: '0.78rem',
                          cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4,
                        }}>
                          <Trash2 size={12} /> ลบ
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}

const Stat = ({ label, value, color }: { label: string; value: number; color: string }) => (
  <div style={{ background: 'white', padding: 10, borderRadius: 10, textAlign: 'center', borderTop: `3px solid ${color}` }}>
    <div style={{ fontSize: '1.5rem', fontWeight: 900, color }}>{value}</div>
    <div style={{ fontSize: '0.72rem', color: '#64748B', fontWeight: 700 }}>{label}</div>
  </div>
);

const BigStat = ({ label, value, color }: { label: string; value: number; color: string }) => (
  <div style={{ background: 'white', padding: '1rem', borderRadius: 14, borderLeft: `4px solid ${color}` }}>
    <div style={{ fontSize: '0.78rem', color: '#64748B', fontWeight: 700 }}>{label}</div>
    <div style={{ fontSize: '2rem', fontWeight: 900, color, marginTop: 4 }}>{value}</div>
  </div>
);

const Legend = () => (
  <div style={{ display: 'flex', gap: 14, marginTop: 8, fontSize: '0.78rem' }}>
    {(['present', 'absent', 'leave'] as Status[]).map(s => (
      <span key={s} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
        <span style={{ width: 12, height: 12, background: STATUS_COLORS[s], borderRadius: 3 }} />
        {STATUS_LABELS[s]}
      </span>
    ))}
  </div>
);

// ════════════════════════════════════════════════════════════════
// SCHOOL-WIDE STATISTICS
// ════════════════════════════════════════════════════════════════
function SchoolStats({ classes, onJump }: { classes: ClassRoster[]; onJump: (cid: string) => void }) {
  const [allDocs, setAllDocs] = useState<AttDoc[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      setLoading(true);
      try {
        const snap = await getDocs(collection(db, 'attendance'));
        const arr: AttDoc[] = [];
        snap.forEach(d => arr.push(d.data() as AttDoc));
        setAllDocs(arr);
      } catch (e) { console.error(e); }
      setLoading(false);
    })();
  }, []);

  const today = todayStr();
  const totalStudents = classes.reduce((s, c) => s + c.students.length, 0);

  // ─── Per-class stats over all history ───
  const classRates = useMemo(() => {
    return classes.map(c => {
      const docs = allDocs.filter(d => d.classId === c.classId);
      let p = 0, a = 0, l = 0, days = 0;
      docs.forEach(d => {
        const recs = Object.values(d.records || {});
        if (recs.length === 0) return;
        days++;
        recs.forEach(r => {
          if (r.status === 'present') p++;
          else if (r.status === 'absent') a++;
          else if (r.status === 'leave') l++;
        });
      });
      const tot = p + a + l;
      const rate = tot ? Math.round((p / tot) * 100) : 0;
      return { c, p, a, l, tot, rate, days };
    }).sort((x, y) => y.rate - x.rate);
  }, [classes, allDocs]);

  // ─── Today's attendance per class ───
  const todayPerClass = useMemo(() => {
    const map = new Map<string, AttDoc>();
    allDocs.filter(d => d.date === today).forEach(d => map.set(d.classId, d));
    return classes.map(c => {
      const doc = map.get(c.classId);
      if (!doc) return { c, status: 'pending' as const, p: 0, a: 0, l: 0 };
      let p = 0, a = 0, l = 0;
      Object.values(doc.records || {}).forEach(r => {
        if (r.status === 'present') p++;
        else if (r.status === 'absent') a++;
        else if (r.status === 'leave') l++;
      });
      return { c, status: 'done' as const, p, a, l };
    });
  }, [classes, allDocs, today]);

  // ─── 30-day trend (whole school) ───
  const trend = useMemo(() => {
    const byDate: Record<string, { p: number; a: number; l: number }> = {};
    allDocs.forEach(d => {
      if (!byDate[d.date]) byDate[d.date] = { p: 0, a: 0, l: 0 };
      Object.values(d.records || {}).forEach(r => {
        if (r.status === 'present') byDate[d.date].p++;
        else if (r.status === 'absent') byDate[d.date].a++;
        else if (r.status === 'leave') byDate[d.date].l++;
      });
    });
    return Object.entries(byDate)
      .map(([date, v]) => ({ date, ...v }))
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-30);
  }, [allDocs]);

  // ─── Top absentees school-wide ───
  const absentees = useMemo(() => {
    const map: Record<string, { sid: string; name: string; classLabel: string; absent: number; total: number }> = {};
    classes.forEach(c => {
      c.students.forEach(s => {
        map[s.id] = { sid: s.id, name: s.name, classLabel: c.label, absent: 0, total: 0 };
      });
    });
    allDocs.forEach(d => {
      Object.entries(d.records || {}).forEach(([sid, r]) => {
        if (!map[sid]) return;
        map[sid].total++;
        if (r.status === 'absent') map[sid].absent++;
      });
    });
    return Object.values(map)
      .filter(s => s.absent > 0)
      .sort((a, b) => b.absent - a.absent)
      .slice(0, 15);
  }, [classes, allDocs]);

  // ─── Today's whole-school summary ───
  const todayDone = todayPerClass.filter(x => x.status === 'done');
  const todayP = todayDone.reduce((s, x) => s + x.p, 0);
  const todayA = todayDone.reduce((s, x) => s + x.a, 0);
  const todayL = todayDone.reduce((s, x) => s + x.l, 0);
  const todayTot = todayP + todayA + todayL;
  const todayPct = todayTot ? Math.round((todayP / todayTot) * 100) : 0;

  if (loading) return (
    <PageLoading title="กำลังโหลดข้อมูลทั้งโรงเรียน" message="กำลังสรุปประวัติการมาเรียนและภาพรวมทุกชั้น" />
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Today summary */}
      <div style={{
        background: 'linear-gradient(135deg,#0F172A,#1E3A8A)', color: 'white',
        borderRadius: 14, padding: '1.25rem',
      }}>
        <div style={{ fontSize: '0.85rem', opacity: 0.85, fontWeight: 700, letterSpacing: 1 }}>📊 ภาพรวมวันนี้ — {fmtThai(today)}</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5,1fr)', gap: 10, marginTop: 12 }}>
          <BigStat label="นักเรียนทั้งโรงเรียน" value={totalStudents} color="#60A5FA" />
          <BigStat label="มาเรียน" value={todayP} color="#FF6A01" />
          <BigStat label="ขาด" value={todayA} color="#EF4444" />
          <BigStat label="ลา" value={todayL} color="#F59E0B" />
          <BigStat label={`% มาเรียน`} value={todayPct} color="#10B981" />
        </div>
        <div style={{ marginTop: 10, fontSize: '0.85rem', opacity: 0.9 }}>
          เช็คชื่อแล้ว <b>{todayDone.length}/{classes.length}</b> ชั้น ·
          ยังไม่ได้เช็ค <b>{classes.length - todayDone.length}</b> ชั้น
        </div>
      </div>

      {/* Today per class */}
      <div style={{ background: 'white', borderRadius: 14, padding: '1rem' }}>
        <h6 style={{ fontWeight: 800, color: '#0F172A', marginBottom: 12 }}>
          📋 สถานะวันนี้แยกตามชั้น (คลิกเพื่อไปเช็ค)
        </h6>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(160px,1fr))', gap: 8 }}>
          {todayPerClass.map(x => {
            const tot = x.p + x.a + x.l;
            const pct = tot ? Math.round((x.p / tot) * 100) : 0;
            return (
              <button key={x.c.classId} onClick={() => onJump(x.c.classId)} style={{
                background: x.status === 'done' ? '#FFF7ED' : '#F1F5F9',
                border: x.status === 'done' ? `2px solid ${BRAND}` : '2px dashed #CBD5E1',
                borderRadius: 10, padding: '10px 12px', textAlign: 'left',
                cursor: 'pointer',
              }}>
                <div style={{ fontWeight: 900, color: '#0F172A', marginBottom: 4 }}>{x.c.label}</div>
                {x.status === 'done' ? (
                  <>
                    <div style={{ fontSize: '0.78rem', color: '#7C2D12' }}>
                      มา <b style={{ color: BRAND }}>{x.p}</b> · ขาด <b style={{ color: '#EF4444' }}>{x.a}</b> · ลา <b style={{ color: '#F59E0B' }}>{x.l}</b>
                    </div>
                    <div style={{ marginTop: 4, height: 6, background: '#FFEDD5', borderRadius: 3, overflow: 'hidden' }}>
                      <div style={{ width: `${pct}%`, height: '100%', background: BRAND }} />
                    </div>
                    <div style={{ fontSize: '0.7rem', color: '#94A3B8', marginTop: 2 }}>{pct}% มาเรียน</div>
                  </>
                ) : (
                  <div style={{ fontSize: '0.78rem', color: '#94A3B8' }}>⏳ ยังไม่เช็คชื่อวันนี้</div>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* 30-day trend chart */}
      <div style={{ background: 'white', borderRadius: 14, padding: '1rem' }}>
        <h6 style={{ fontWeight: 800, color: '#0F172A', marginBottom: 12 }}>📈 แนวโน้มการมาเรียน 30 วันล่าสุด (ทั้งโรงเรียน)</h6>
        {trend.length === 0 ? (
          <div style={{ color: '#94A3B8', fontSize: '0.85rem' }}>ยังไม่มีข้อมูล</div>
        ) : (
          <div style={{ display: 'flex', gap: 3, alignItems: 'flex-end', minHeight: 200, paddingBottom: 30, overflowX: 'auto' }}>
            {trend.map(d => {
              const tot = d.p + d.a + d.l || 1;
              const max = Math.max(...trend.map(x => x.p + x.a + x.l), 1);
              const h = ((d.p + d.a + d.l) / max) * 170;
              return (
                <div key={d.date} style={{ minWidth: 30, textAlign: 'center' }}>
                  <div style={{ height: h, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', borderRadius: '4px 4px 0 0', overflow: 'hidden' }}>
                    {d.l > 0 && <div title={`ลา ${d.l}`} style={{ background: STATUS_COLORS.leave, height: `${(d.l / tot) * 100}%` }} />}
                    {d.a > 0 && <div title={`ขาด ${d.a}`} style={{ background: STATUS_COLORS.absent, height: `${(d.a / tot) * 100}%` }} />}
                    {d.p > 0 && <div title={`มา ${d.p}`} style={{ background: STATUS_COLORS.present, height: `${(d.p / tot) * 100}%` }} />}
                  </div>
                  <div style={{ fontSize: '0.6rem', color: '#64748B', marginTop: 4, transform: 'rotate(-45deg)', transformOrigin: 'top left', whiteSpace: 'nowrap' }}>
                    {d.date.slice(5)}
                  </div>
                </div>
              );
            })}
          </div>
        )}
        <Legend />
      </div>

      {/* Class ranking */}
      <div style={{ background: 'white', borderRadius: 14, padding: '1rem' }}>
        <h6 style={{ fontWeight: 800, color: '#0F172A', marginBottom: 12 }}>🏆 อัตราการมาเรียนแยกตามชั้น (จากประวัติทั้งหมด)</h6>
        {classRates.filter(r => r.tot > 0).length === 0 ? (
          <div style={{ color: '#94A3B8', fontSize: '0.85rem' }}>ยังไม่มีประวัติ — เริ่มเช็คชื่อก่อน</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {classRates.filter(r => r.tot > 0).map((r, i) => (
              <div key={r.c.classId} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ minWidth: 30, fontWeight: 900, color: i < 3 ? '#FF6A01' : '#94A3B8' }}>{i + 1}</span>
                <span style={{ minWidth: 80, fontWeight: 700, color: '#0F172A' }}>{r.c.label}</span>
                <div style={{ flex: 1, height: 18, background: '#F1F5F9', borderRadius: 9, overflow: 'hidden' }}>
                  <div style={{
                    width: `${r.rate}%`, height: '100%',
                    background: r.rate >= 90 ? STATUS_COLORS.present : r.rate >= 70 ? STATUS_COLORS.leave : STATUS_COLORS.absent,
                  }} />
                </div>
                <span style={{ minWidth: 45, fontWeight: 800, color: '#0F172A', textAlign: 'right' }}>{r.rate}%</span>
                <span style={{ minWidth: 90, fontSize: '0.75rem', color: '#94A3B8' }}>{r.days} วันบันทึก</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Top absentees */}
      {absentees.length > 0 && (
        <div style={{ background: 'white', borderRadius: 14, padding: '1rem' }}>
          <h6 style={{ fontWeight: 800, color: '#0F172A', marginBottom: 4 }}>⚠️ นักเรียนที่ขาดเรียนสูงสุด (ทั้งโรงเรียน)</h6>
          <p style={{ fontSize: '0.78rem', color: '#94A3B8', marginBottom: 12 }}>นับจากประวัติทั้งหมด · แสดง 15 อันดับ</p>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
              <thead>
                <tr style={{ background: '#FFF7ED' }}>
                  <th style={{ padding: 8, textAlign: 'center' }}>#</th>
                  <th style={{ padding: 8, textAlign: 'left' }}>ชื่อ-สกุล</th>
                  <th style={{ padding: 8 }}>ชั้น</th>
                  <th style={{ padding: 8 }}>ขาด (วัน)</th>
                  <th style={{ padding: 8 }}>จากทั้งหมด</th>
                  <th style={{ padding: 8 }}>%</th>
                </tr>
              </thead>
              <tbody>
                {absentees.map((s, i) => {
                  const pct = s.total ? Math.round((s.absent / s.total) * 100) : 0;
                  return (
                    <tr key={s.sid} style={{ borderBottom: '1px solid #FFF7ED' }}>
                      <td style={{ padding: 8, textAlign: 'center', fontWeight: 800, color: i < 3 ? '#EF4444' : '#94A3B8' }}>{i + 1}</td>
                      <td style={{ padding: 8, fontWeight: 700 }}>{s.name}</td>
                      <td style={{ padding: 8, textAlign: 'center' }}>{s.classLabel}</td>
                      <td style={{ padding: 8, textAlign: 'center', fontWeight: 800, color: '#EF4444' }}>{s.absent}</td>
                      <td style={{ padding: 8, textAlign: 'center', color: '#64748B' }}>{s.total}</td>
                      <td style={{ padding: 8, textAlign: 'center', fontWeight: 800, color: pct >= 30 ? '#EF4444' : '#F59E0B' }}>{pct}%</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

const lbl: React.CSSProperties = { fontSize: '0.78rem', fontWeight: 700, color: '#64748B', display: 'block', marginBottom: 4 };
const inp: React.CSSProperties = { width: '100%', padding: '8px 12px', borderRadius: 10, border: '1px solid #E2E8F0', fontSize: '0.9rem' };
const tabBtn: React.CSSProperties = { padding: '8px 14px', borderRadius: 10, border: 'none', cursor: 'pointer', fontWeight: 800, fontSize: '0.85rem', display: 'inline-flex', alignItems: 'center', gap: 6 };
const quickBtn: React.CSSProperties = { padding: '8px 14px', borderRadius: 10, border: 'none', cursor: 'pointer', fontWeight: 800, fontSize: '0.8rem', color: 'white', display: 'inline-flex', alignItems: 'center' };
