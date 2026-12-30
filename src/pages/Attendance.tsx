import { useState, useEffect, useMemo, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { doc, onSnapshot, setDoc, deleteDoc, collection, query, where, getDocs } from 'firebase/firestore';
import { db } from '../firebase';
import { buildSeedRosters, mergeWithFirestoreClasses } from '../utils/useSchoolRoster';
import {
  Check, X as XIcon, Clock, Save, Download, Copy, SlidersHorizontal,
  Users, BarChart3, Calendar, ChevronLeft, AlertCircle, LogOut, Plus, Trash2, Edit2, Ban, Lock, Unlock, RefreshCw,
} from 'lucide-react';
import { useTeacherAuth, roleLabel, type Role } from '../utils/teacherAuth';
import { useFirestoreAuthed } from '../utils/useSignedIn';
import { useStaffScope } from '../utils/staffScope';
import TeacherLoginGate from '../components/TeacherLoginGate';
import { PageLoading } from '../components/PageState';
import { toast } from '../components/GlobalToast';
import { THAI_MONTHS_FULL, daysInMonth, downloadCsvReport, makeSectionedReportRows, monthLabel, yearLabel } from '../utils/csvReport';
import { SCHOOL_NAME } from '../config/siteLinks';
import { attendanceDateIssue, todayIso } from '../utils/dates';
import { useSchoolDays } from '../utils/useSchoolDays';
import { resolveSchoolDay } from '../data/schoolCalendar';

type Status = 'present' | 'absent' | 'leave';
interface Student { id: string; code?: string; name: string; emoji?: string; }
interface AttRecord { status?: Status; note?: string; noMilk?: boolean; noBrush?: boolean; noLunch?: boolean; noDuty?: boolean; }
interface AttDoc {
  classId: string;
  date: string; // YYYY-MM-DD
  records: Record<string, AttRecord>;
  updatedAt?: number;
}
interface ClassRoster { classId: string; label: string; homeroomTeacher?: string; students: Student[]; }

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const hasAttendanceMarks = (recs?: AttDoc['records']) =>
  Object.values(recs || {}).some(r => !!r?.status);

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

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

const todayStr = () => todayIso();
const fmtThai = (iso: string) => {
  if (!ISO_DATE_RE.test(iso)) return iso || '';
  const [y, m, d] = iso.split('-').map(Number);
  const months = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  if (!y || !m || !d || m < 1 || m > 12) return iso;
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
  const [searchParams] = useSearchParams();
  const paramClassId = searchParams.get('classId') || '';
  const paramDate = searchParams.get('date') || '';

  const isSuper = role === 'owner' || role === 'super' || role === 'admin';
  const [today, setToday] = useState<string>(() => todayStr());
  const firestoreAuthed = useFirestoreAuthed();
  const [classes, setClasses] = useState<ClassRoster[]>(seedClasses);
  const [cloudRosterLoaded, setCloudRosterLoaded] = useState(false);
  const rosterLoaded = !firestoreAuthed || cloudRosterLoaded;
  const [classId, setClassId] = useState<string>('');
  const [date, setDate] = useState<string>(() => (ISO_DATE_RE.test(paramDate) && paramDate <= todayStr() ? paramDate : todayStr()));
  const [csvPeriod, setCsvPeriod] = useState<CsvPeriod>('month');
  const [csvScope, setCsvScope] = useState<CsvScope>('class');
  const [records, setRecords] = useState<AttDoc['records']>({});
  const [loadedDocKey, setLoadedDocKey] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('check');
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [dirty, setDirty] = useState(false);
  const [remoteUpdatedWhileDirty, setRemoteUpdatedWhileDirty] = useState(false);
  const [unlockedDocKey, setUnlockedDocKey] = useState<string | null>(null);
  // Show exception chips (นม/แปรง/ข้าว/เวร) open by default on desktop, collapsible on mobile so main buttons stay fast
  const [showExtras, setShowExtras] = useState<boolean>(() => (typeof window !== 'undefined' ? window.innerWidth >= 640 : true));

  const dirtyRef = useRef(false);
  const clearedRef = useRef(false);
  const loadedDocKeyRef = useRef<string | null>(null);
  const latestRemoteRecordsRef = useRef<AttDoc['records']>({});

  const setDirtyFlag = (v: boolean) => {
    dirtyRef.current = v;
    setDirty(v);
    if (!v) setRemoteUpdatedWhileDirty(false);
  };

  // Refresh today's date automatically if the tab stays open past midnight
  useEffect(() => {
    const syncToday = () => {
      const cur = todayStr();
      setToday(prev => (prev !== cur ? cur : prev));
    };
    const id = window.setInterval(syncToday, 60000);
    window.addEventListener('visibilitychange', syncToday);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('visibilitychange', syncToday);
    };
  }, []);

  const [history, setHistory] = useState<AttDoc[]>([]); // for stats
  // date -> holiday name & school_calendar overrides (unified across all pages)
  const { holidays, schoolDays } = useSchoolDays();
  const [recentDocs, setRecentDocs] = useState<AttDoc[]>([]);

  // Load class roster from Firestore (subscribe) and merge with DMC master fallback
  // Block saving until rosterLoaded === true so we never write under a seed classId
  useEffect(() => {
    if (!firestoreAuthed) return;
    return onSnapshot(
      doc(db, 'config', 'attendance_classes'),
      snap => {
        if (snap.exists()) {
          const d = snap.data() as { classes: ClassRoster[] };
          if (d.classes?.length) {
            const merged = mergeWithFirestoreClasses(d.classes);
            setClasses(merged.map(r => ({
              classId: r.classId,
              label: r.label,
              homeroomTeacher: r.homeroomTeacher,
              students: r.students
                .filter(s => (s as { status?: string }).status !== 'transferred')
                .map(s => ({ id: s.id, code: s.code, name: s.name, emoji: s.emoji })),
            })));
          }
        }
        setCloudRosterLoaded(true);
      },
      err => {
        console.error('Attendance: failed to load class roster', err);
        setLoadError('โหลดรายชื่อห้องเรียนไม่สำเร็จ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่');
      },
    );
  }, [firestoreAuthed]);

  // a teacher checks only the classes they are homeroom teacher of; admins check every class
  const scope = useStaffScope({ role, name, authed: true }, classes);
  const myClasses = useMemo(() => classes.filter(c => scope.canManageClass(c)), [classes, scope]);
  useEffect(() => {
    if (!rosterLoaded) return;
    const pool = isSuper ? classes : (myClasses.length > 0 ? myClasses : classes);
    if (pool.length === 0) return;
    if (classId && classes.some(c => c.classId === classId)) return;
    if (paramClassId && pool.some(c => c.classId === paramClassId)) {
      setClassId(paramClassId);
    } else {
      setClassId(pool[0].classId);
    }
  }, [rosterLoaded, classes, myClasses, classId, isSuper, paramClassId]);
  const canEditClass = scope.canManageClass(classId);

  const docKey = rosterLoaded && classId && ISO_DATE_RE.test(date) ? `${classId}_${date}` : '';
  const unlockClosedDay = !!docKey && unlockedDocKey === docKey;
  const selectedDay = useMemo(() => resolveSchoolDay(date, schoolDays, holidays), [date, schoolDays, holidays]);
  const isFutureDate = date > today;
  const isClosedBlocked = !selectedDay.open && !(isSuper && unlockClosedDay);

  // Homeroom teachers CAN backfill missed past OPEN school days on their own class (per AGENTS.md);
  // future dates and closed holidays remain blocked unless an admin explicitly unlocks a closed day.
  const locked = !canEditClass || isFutureDate || isClosedBlocked;

  const docLoaded = !!docKey && loadedDocKey === docKey;
  const activeRecords = useMemo(() => (docLoaded ? records : {}), [docLoaded, records]);
  const cannotEdit = locked || !rosterLoaded || !docLoaded;

  // Reset dirty & clear flags whenever classId or date changes (preserve unlockedDocKey if already set for this docKey)
  useEffect(() => {
    setDirtyFlag(false);
    clearedRef.current = false;
    setSavedAt(null);
    loadedDocKeyRef.current = null;
    latestRemoteRecordsRef.current = {};
  }, [docKey]);

  // Warn before closing tab with unsaved local ticks
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  // Load attendance for current date — docLoaded resets to false immediately when classId/date changes
  useEffect(() => {
    if (!firestoreAuthed || !docKey) return;
    let active = true;
    const unsub = onSnapshot(
      doc(db, 'attendance', docKey),
      snap => {
        if (!active) return;
        const incoming = snap.exists() ? (snap.data() as AttDoc).records || {} : {};
        latestRemoteRecordsRef.current = incoming;
        if (dirtyRef.current && loadedDocKeyRef.current === docKey) {
          // Don't wipe unsaved local ticks if another page writes to this doc
          setRemoteUpdatedWhileDirty(true);
          return;
        }
        setRecords(incoming);
        loadedDocKeyRef.current = docKey;
        setLoadedDocKey(docKey);
        setLoadError(null);
      },
      err => {
        if (!active) return;
        console.error('Failed to load attendance doc:', err);
        loadedDocKeyRef.current = null;
        setLoadedDocKey(null);
        setLoadError('โหลดข้อมูลเช็คชื่อไม่สำเร็จ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่');
      },
    );
    return () => {
      active = false;
      unsub();
    };
  }, [firestoreAuthed, docKey]);

  // One check before every attendance write: never for a day that has not happened, and only after
  // a confirm for a weekend or closed day (a Sunday record for ป.6/1 was typed in three weeks early).
  const dateAllowed = (d: string) => {
    const issue = attendanceDateIssue(d, todayStr(), schoolDays[d], holidays[d]);
    if (issue === 'invalid') { alert('รูปแบบวันที่ไม่ถูกต้อง — ต้องเป็น YYYY-MM-DD'); return false; }
    if (issue === 'future') { alert(`ยังไม่ถึงวันที่ ${d} — บันทึกเช็คชื่อล่วงหน้าไม่ได้`); return false; }
    if (issue === 'weekend' || issue === 'closed') {
      if (!isSuper) {
        alert(`${fmtThai(d)} เป็นวันหยุด/ปิดเรียน — ไม่ต้องเช็คชื่อ`);
        return false;
      }
      return confirm(`${fmtThai(d)} เป็น${issue === 'weekend' ? 'วันเสาร์-อาทิตย์' : 'วันหยุด/วันปิดเรียน'} — ยืนยันบันทึกเช็คชื่อวันนี้?`);
    }
    return true;
  };

  // A day needs a check only when the school is open per resolveSchoolDay(), and not in the future
  const isOpenDay = (d: string) => d <= today && resolveSchoolDay(d, schoolDays, holidays).open;

  // Calculate recent dates (last 5 OPEN school days per resolveSchoolDay: skips closed holidays/weekends, includes make-up Saturdays)
  const recentDates = useMemo(() => {
    const dates: string[] = [];
    const [ty, tm, td] = today.split('-').map(Number);
    const base = new Date(ty, tm - 1, td);
    for (let i = 0; i < 30 && dates.length < 5; i++) {
      const temp = new Date(base);
      temp.setDate(base.getDate() - i);
      const dateStr = `${temp.getFullYear()}-${String(temp.getMonth() + 1).padStart(2, '0')}-${String(temp.getDate()).padStart(2, '0')}`;
      if (resolveSchoolDay(dateStr, schoolDays, holidays).open) {
        dates.push(dateStr);
      }
    }
    return dates;
  }, [today, schoolDays, holidays]);

  // Subscribe to attendance records of recent open school days
  useEffect(() => {
    if (!firestoreAuthed || recentDates.length === 0) {
      return;
    }
    const q = query(collection(db, 'attendance'), where('date', 'in', recentDates));
    return onSnapshot(
      q,
      snap => {
        const arr: AttDoc[] = [];
        snap.forEach(d => arr.push(d.data() as AttDoc));
        setRecentDocs(arr);
      },
      err => {
        console.error('Attendance: failed to load recent attendance docs', err);
      },
    );
  }, [firestoreAuthed, recentDates]);

  const todayDocs = useMemo(() => {
    const ids = new Set<string>();
    recentDocs
      .filter(d => d.date === today)
      .forEach(d => {
        if (hasAttendanceMarks(d.records)) ids.add(d.classId);
      });
    return ids;
  }, [recentDocs, today]);

  const bannerClasses = useMemo(
    () => (isSuper || myClasses.length === 0 ? classes : myClasses),
    [isSuper, myClasses, classes],
  );

  const pastPending = useMemo(() => {
    const result: Array<{ date: string; pendingClasses: ClassRoster[] }> = [];
    
    // Only past OPEN school days can be overdue
    const pastDates = recentDates.filter(d => d !== today && isOpenDay(d));

    pastDates.forEach(d => {
      // Find docs for this date
      const dateDocs = recentDocs.filter(doc => doc.date === d);
      const checkedClassIds = new Set(
        dateDocs
          .filter(doc => hasAttendanceMarks(doc.records))
          .map(doc => doc.classId)
      );

      const pending = bannerClasses.filter(c => !checkedClassIds.has(c.classId));
      if (pending.length > 0) {
        result.push({
          date: d,
          pendingClasses: pending
        });
      }
    });

    return result;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- isOpenDay reads holidays / schoolDays / today
  }, [recentDates, recentDocs, holidays, schoolDays, bannerClasses, today]);

  // Load all history for this class (for stats)
  useEffect(() => {
    if (!firestoreAuthed || !rosterLoaded || !classId) return;
    (async () => {
      try {
        const q = query(collection(db, 'attendance'), where('classId', '==', classId));
        const snap = await getDocs(q);
        const docs: AttDoc[] = [];
        snap.forEach(d => docs.push(d.data() as AttDoc));
        setHistory(docs);
      } catch (e) { console.error(e); }
    })();
  }, [firestoreAuthed, rosterLoaded, classId, savedAt]);

  const currentClass = classes.find(c => c.classId === classId);
  const students = useMemo(() => currentClass?.students || [], [currentClass]);

  const setStatus = (sid: string, status: Status) => {
    if (cannotEdit) return;
    setDirtyFlag(true);
    setRecords(r => ({ ...r, [sid]: { ...r[sid], status } }));
  };
  const setNote = (sid: string, note: string) => {
    if (cannotEdit) return;
    setDirtyFlag(true);
    setRecords(r => ({ ...r, [sid]: { ...(r[sid] || { status: 'present' }), note } }));
  };
  const setMilk = (sid: string, drank: boolean) => {
    if (cannotEdit) return;
    setDirtyFlag(true);
    setRecords(r => ({ ...r, [sid]: { ...(r[sid] || { status: 'present' }), noMilk: !drank } }));
  };
  const setBrush = (sid: string, brushed: boolean) => {
    if (cannotEdit) return;
    setDirtyFlag(true);
    setRecords(r => ({ ...r, [sid]: { ...(r[sid] || { status: 'present' }), noBrush: !brushed } }));
  };
  const setLunch = (sid: string, ateLunch: boolean) => {
    if (cannotEdit) return;
    setDirtyFlag(true);
    setRecords(r => ({ ...r, [sid]: { ...(r[sid] || { status: 'present' }), noLunch: !ateLunch } }));
  };
  const setDuty = (sid: string, didDuty: boolean) => {
    if (cannotEdit) return;
    setDirtyFlag(true);
    setRecords(r => ({ ...r, [sid]: { ...(r[sid] || { status: 'present' }), noDuty: !didDuty } }));
  };
  const markAll = (status: Status) => {
    if (cannotEdit) return;
    setDirtyFlag(true);
    setRecords(prev => {
      const next: AttDoc['records'] = { ...prev };
      students.forEach(s => {
        // Preserve all shared fields (noLunch, noDuty, noMilk, noBrush, note)
        next[s.id] = { ...prev[s.id], status };
      });
      return next;
    });
  };

  // Build final records map for Firestore (replaced atomically via mergeFields: ['classId','date','records','updatedAt']):
  // - Empty notes are omitted so Firestore actually deletes records.{sid}.note
  // - When saving after clearAll(), reset attendance fields (status/note/noMilk/noBrush) without resurrecting
  //   old remote attendance, while keeping remote noLunch/noDuty flags intact
  // - In normal mode, merge concurrent external noLunch/noDuty fields from latestRemoteRecordsRef when untouched locally
  const cleanRecords = (recs: AttDoc['records'], afterClear: boolean): AttDoc['records'] => {
    const out: AttDoc['records'] = {};
    const remote = latestRemoteRecordsRef.current || {};
    const stripItem = (raw: AttRecord): AttRecord => {
      const item: AttRecord = { ...raw };
      (Object.keys(item) as Array<keyof AttRecord>).forEach(k => {
        if (item[k] === undefined) delete item[k];
      });
      if (!item.note || !item.note.trim()) delete item.note;
      else item.note = item.note.trim();
      return item;
    };

    if (afterClear) {
      const allSids = new Set<string>([
        ...Object.keys(remote),
        ...Object.keys(recs),
        ...students.map(s => s.id),
      ]);
      allSids.forEach(sid => {
        const rv = remote[sid];
        const lv = recs[sid];
        if (lv && lv.status) {
          const item = stripItem({
            ...(rv?.noLunch !== undefined ? { noLunch: rv.noLunch } : {}),
            ...(rv?.noDuty !== undefined ? { noDuty: rv.noDuty } : {}),
            ...lv,
          });
          out[sid] = item;
        } else {
          // Cleared student: drop status/note/noMilk/noBrush, preserve only cross-page noLunch/noDuty if set
          const kept: AttRecord = {};
          const keepLunch = lv?.noLunch ?? rv?.noLunch;
          const keepDuty = lv?.noDuty ?? rv?.noDuty;
          if (keepLunch) kept.noLunch = true;
          if (keepDuty) kept.noDuty = true;
          if (Object.keys(kept).length > 0) out[sid] = kept;
        }
      });
      return out;
    }

    // Normal save: keep historical/transferred entries from remote first
    const rosterIds = new Set(students.map(s => s.id));
    Object.entries(remote).forEach(([sid, rv]) => {
      if (!rv || rosterIds.has(sid)) return;
      const lv = recs[sid];
      const item = stripItem({ ...rv, ...(lv || {}) });
      if (Object.keys(item).length > 0) out[sid] = item;
    });

    // Current class students: default unticked to present; honor cleared note ('') and preserve cross-page noLunch/noDuty
    students.forEach(s => {
      const rv = remote[s.id];
      const lv = recs[s.id];
      const base: AttRecord = {
        ...(rv || {}),
        ...(lv || {}),
        status: lv?.status || rv?.status || 'present',
      };
      if (rv?.noLunch !== undefined && lv?.noLunch === undefined) base.noLunch = rv.noLunch;
      if (rv?.noDuty !== undefined && lv?.noDuty === undefined) base.noDuty = rv.noDuty;
      out[s.id] = stripItem(base);
    });
    return out;
  };

  const clearAll = () => {
    if (cannotEdit) return;
    if (!confirm('ล้างข้อมูลเช็คชื่อที่ติ๊กไว้ของวันนี้ทั้งหมด?\n(กด "บันทึกข้อมูล" เพื่อยืนยันการล้างลงระบบ)')) return;
    clearedRef.current = true;
    setDirtyFlag(true);
    setRecords({});
  };

  const persistRecords = async (sourceRecords: AttDoc['records'], afterClear: boolean, successMsg?: string) => {
    if (!rosterLoaded || !classId || locked || !docLoaded || !ISO_DATE_RE.test(date) || !dateAllowed(date)) return false;
    setSaving(true);
    try {
      const id = `${classId}_${date}`;
      const cleaned = cleanRecords(sourceRecords, afterClear);
      // Use mergeFields so `records` is replaced atomically (deleting cleared notes & cleared ticks)
      // while still preserving any other top-level fields on the attendance doc
      await setDoc(doc(db, 'attendance', id), {
        classId, date, records: cleaned, updatedAt: Date.now(),
      }, { mergeFields: ['classId', 'date', 'records', 'updatedAt'] });
      latestRemoteRecordsRef.current = cleaned;
      clearedRef.current = false;
      setRecords(cleaned);
      setDirtyFlag(false);
      setSavedAt(new Date());
      if (successMsg) toast.success(successMsg);
      return true;
    } catch (e: unknown) {
      toast.error('บันทึกไม่สำเร็จ: ' + errMsg(e));
      return false;
    } finally {
      setSaving(false);
    }
  };

  const save = async () => {
    await persistRecords(records, clearedRef.current, clearedRef.current ? 'ล้างและบันทึกข้อมูลเช็คชื่อเรียบร้อย' : 'บันทึกเช็คชื่อเรียบร้อย');
  };

  // 1-click "มาครบ & บันทึกทันที"
  const markAllPresentAndSave = async () => {
    if (cannotEdit || saving) return;
    const allPresent: AttDoc['records'] = {};
    students.forEach(s => {
      allPresent[s.id] = { ...(records[s.id] || {}), status: 'present' };
    });
    clearedRef.current = false;
    setRecords(allPresent);
    await persistRecords(allPresent, false, `บันทึก "มาครบทุกคน" (${students.length} คน) เรียบร้อย`);
  };

  const counts = useMemo(() => {
    const c = { present: 0, absent: 0, leave: 0, untracked: 0 };
    students.forEach(s => {
      const st = activeRecords[s.id]?.status;
      if (!st) c.untracked++;
      else c[st]++;
    });
    return c;
  }, [activeRecords, students]);

  const total = students.length;
  const checkedTotal = counts.present + counts.absent + counts.leave;
  const pct = checkedTotal ? Math.round((counts.present / total) * 100) : 0;

  // Stats: per-student attendance rate over open school days only
  const studentRates = useMemo(() => {
    return students.map(s => {
      let p = 0, a = 0, l = 0;
      history.forEach(h => {
        if (!resolveSchoolDay(h.date, schoolDays, holidays).open) return;
        const r = h.records?.[s.id];
        if (!r?.status) return;
        if (r.status === 'present') p++;
        else if (r.status === 'absent') a++;
        else if (r.status === 'leave') l++;
      });
      const tot = p + a + l;
      return { ...s, p, a, l, tot, rate: tot ? Math.round((p / tot) * 100) : 0 };
    });
  }, [students, history, schoolDays, holidays]);

  const dailyStats = useMemo(() => {
    return [...history]
      .filter(h => hasAttendanceMarks(h.records) && resolveSchoolDay(h.date, schoolDays, holidays).open)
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
  }, [history, schoolDays, holidays]);

  const exceptionCount = useMemo(() => {
    let n = 0;
    students.forEach(s => {
      const r = activeRecords[s.id];
      if (r?.status === 'present' && (r.noMilk || r.noBrush || r.noLunch || r.noDuty)) n++;
    });
    return n;
  }, [students, activeRecords]);

  // 1-click "คัดลอกรายงานส่ง LINE"
  const copyLineReport = async () => {
    if (!currentClass) return;
    const absentOrLeave = students
      .map(s => ({ s, r: activeRecords[s.id] }))
      .filter(({ r }) => r?.status === 'absent' || r?.status === 'leave');
    const lines = [
      `📋 รายงานการเข้าเรียน ชั้น ${currentClass.label}`,
      `${SCHOOL_NAME}`,
      `📅 วันที่ ${fmtThai(date)}`,
      `👥 ทั้งหมด ${total} คน | มา ${counts.present} | ขาด ${counts.absent} | ลา ${counts.leave} (${checkedTotal > 0 ? `${pct}%` : 'ยังไม่เช็ค'})`,
    ];
    if (absentOrLeave.length > 0) {
      lines.push('', '📌 รายชื่อขาด/ลา:');
      absentOrLeave.forEach(({ s, r }) => {
        const stLabel = r?.status ? STATUS_LABELS[r.status] : '';
        lines.push(`• ${s.name} (${stLabel}${r?.note ? `: ${r.note}` : ''})`);
      });
    } else if (checkedTotal > 0) {
      lines.push('✅ มาเรียนครบทุกคน');
    }
    const ok = await copyTextToClipboard(lines.join('\n'));
    if (ok) toast.success('คัดลอกรายงานส่ง LINE แล้ว');
    else toast.error('คัดลอกไม่สำเร็จ กรุณาลองใหม่');
  };

  // Super-only: delete an entire day's record
  const deleteDay = async (targetDate: string) => {
    if (!classId) return;
    if (!confirm(`ลบประวัติเช็คชื่อของ ${fmtThai(targetDate)} ทั้งหมด?\n\nการลบนี้ไม่สามารถย้อนกลับได้!`)) return;
    try {
      await deleteDoc(doc(db, 'attendance', `${classId}_${targetDate}`));
      setHistory(h => h.filter(x => x.date !== targetDate));
      if (date === targetDate) {
        setRecords({});
        setDirtyFlag(false);
      }
      alert('✅ ลบเรียบร้อย');
    } catch (e: unknown) {
      alert('❌ ลบไม่สำเร็จ: ' + errMsg(e));
    }
  };

  // Super-only: open a chosen date for entry (never pre-writes an empty records: {} doc)
  const addNewDay = async () => {
    if (!classId) return;
    const inp = prompt('เพิ่มประวัติของวันที่ (YYYY-MM-DD):', todayStr());
    if (!inp) return;
    if (!dateAllowed(inp)) return;
    if (history.some(h => h.date === inp && hasAttendanceMarks(h.records))) {
      if (!confirm('วันนี้มีข้อมูลอยู่แล้ว — เปิดเพื่อแก้ไข?')) return;
    }
    const targetResolved = resolveSchoolDay(inp, schoolDays, holidays);
    if (!targetResolved.open && isSuper) setUnlockedDocKey(`${classId}_${inp}`);
    setDate(inp);
    setTab('check');
  };

  const exportCsv = async () => {
    if (!currentClass) return;
    try {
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
            // Skip closed holidays & weekends in CSV export (M7)
            if (!resolveSchoolDay(dayText, schoolDays, holidays).open) {
              row.push('/');
              return;
            }
            const rec = classDocs.find(docItem => docItem.date === dayText)?.records?.[s.id];
            if (rec?.status === 'present') present++;
            if (rec?.status === 'absent') absent++;
            if (rec?.status === 'leave') leave++;
            row.push(rec?.status ? STATUS_LABELS[rec.status] : '-');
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
            const docsInMonth = classDocs.filter(docItem =>
              docItem.date.startsWith(prefix) && resolveSchoolDay(docItem.date, schoolDays, holidays).open,
            );
            let monthPresent = 0;
            let monthTotal = 0;
            docsInMonth.forEach(docItem => {
              const rec = docItem.records?.[s.id];
              if (!rec?.status) return;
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
        footerRows: [['หมายเหตุ', csvPeriod === 'year' ? 'ช่องรายปีแสดงจำนวนมาเรียน/จำนวนวันเปิดเรียนที่มีข้อมูล (ไม่รวมวันหยุด)' : 'มาเรียน/ขาด/ลา ตามข้อมูลที่บันทึก (/ = วันหยุด)']],
      });
      downloadCsvReport(`เช็คชื่อ_${csvScope === 'all' ? 'ทุกชั้น' : currentClass.label}_${csvPeriod === 'month' ? `รายเดือน_${month}` : `รายปี_${year}`}`, reportRows);
    } catch (e: unknown) {
      console.error('[Attendance] exportCsv failed:', e);
      toast.error('ส่งออก CSV ไม่สำเร็จ: ' + errMsg(e));
    }
  };

  const printFormQuery = useMemo(() => {
    const params = new URLSearchParams({ month: date.slice(0, 7) });
    if (classId) params.set('classId', classId);
    return params.toString();
  }, [classId, date]);

  const followUpQuery = useMemo(() => {
    const params = new URLSearchParams({ date });
    if (classId) params.set('classId', classId);
    return params.toString();
  }, [classId, date]);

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
          <span
            title={roleLabel(role)}
            style={{
              background: 'rgba(255,255,255,0.25)', color: 'white', padding: '4px 10px',
              borderRadius: 999, fontSize: '0.72rem', fontWeight: 800,
              border: '1px solid rgba(255,255,255,0.4)',
            }}
          >
            {isSuper ? '👑' : '👤'} {name || roleLabel(role)}
          </span>
          <Link to={`/print-form/attendance?${printFormQuery}`} style={{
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
          const todayResolved = resolveSchoolDay(today, schoolDays, holidays);
          const todayOpen = todayResolved.open;
          const pending = todayOpen ? bannerClasses.filter(c => !todayDocs.has(c.classId)) : [];
          const done = bannerClasses.filter(c => todayDocs.has(c.classId)).length;
          if (bannerClasses.length === 0) return null;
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
                <span style={{ fontSize: '1.4rem' }}>{!todayOpen ? '🚫' : isSuccessful ? '✅' : '⚠️'}</span>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 900, color: isSuccessful ? '#166534' : '#92400E', fontSize: '0.95rem' }}>
                    {!todayOpen
                      ? `วันนี้วันหยุด / ปิดเรียน (${todayResolved.label}) — ไม่ต้องเช็คชื่อ`
                      : allDone
                      ? `เช็คชื่อครบ${isSuper ? 'ทุกชั้น' : ''}แล้ววันนี้ (${done}/${bannerClasses.length})`
                      : `ยังไม่ได้เช็คชื่อ ${pending.length} ชั้นวันนี้ — เช็คแล้ว ${done}/${bannerClasses.length}`}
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
                    ⏳ มีรายการเช็คชื่อค้างย้อนหลัง (เฉพาะวันเปิดเรียน):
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
          marginBottom: 14, display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', gap: 12,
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
              วันที่เช็คชื่อ{' '}
              {!selectedDay.open && <span style={{ color: '#DC2626', fontSize: '0.72rem' }}>(วันหยุด / ปิดเรียน)</span>}
              {selectedDay.open && locked && <span style={{ color: '#EF4444', fontSize: '0.7rem' }}>(อ่านอย่างเดียว)</span>}
            </label>
            <input
              type="date"
              value={date}
              max={today}
              onChange={e => {
                if (e.target.value && ISO_DATE_RE.test(e.target.value)) setDate(e.target.value);
              }}
              style={inp}
            />
            <div style={{ fontSize: '0.72rem', color: '#94A3B8', marginTop: 4 }}>
              {fmtThai(date)}
              {selectedDay.reason === 'override' && selectedDay.open && (
                <span style={{ color: '#1D4ED8', fontWeight: 700, marginLeft: 8 }}>🏫 เปิดเรียนชดเชย ({selectedDay.label})</span>
              )}
              {canEditClass && selectedDay.open && !isFutureDate && (
                <span style={{ color: '#7C2D12', fontWeight: 700, marginLeft: 8 }}>
                  {isSuper ? '👑 ผู้ดูแลระบบ' : '✓ ครูประจำชั้น — เช็คชื่อย้อนหลังได้'}
                </span>
              )}
            </div>
            {/* Quick pills for recent OPEN school days only (excludes closed holidays & weekends) */}
            {recentDates.length > 0 && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
                {recentDates.map(d => {
                  const isSel = d === date;
                  const checked = recentDocs.some(docItem => docItem.classId === classId && docItem.date === d && hasAttendanceMarks(docItem.records));
                  return (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setDate(d)}
                      style={{
                        padding: '4px 10px', borderRadius: 999, fontSize: '0.72rem', fontWeight: 800,
                        cursor: 'pointer',
                        background: isSel ? BRAND : checked ? '#DCFCE7' : '#FFF7ED',
                        color: isSel ? 'white' : checked ? '#166534' : '#9A3412',
                        border: isSel ? `1px solid ${BRAND}` : `1px solid ${checked ? '#86EFAC' : '#FED7AA'}`,
                      }}
                    >
                      {checked ? '✓ ' : '• '}{d === today ? 'วันนี้' : fmtThai(d).split(' ').slice(0, 2).join(' ')}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Tabs */}
        <div style={{ display: 'flex', gap: 6, marginBottom: 14, overflowX: 'auto' }}>
          {([
            ['check', <Users size={14} key="check" />, 'เช็คชื่อ'],
            ['summary', <Calendar size={14} key="summary" />, 'สรุป'],
            ['stats', <BarChart3 size={14} key="stats" />, 'สถิติ'],
            ['school', <BarChart3 size={14} key="school" />, '🏫 ทั้งโรงเรียน'],
            ...(isSuper ? ([['history', <Calendar size={14} key="history" />, '🗓️ ประวัติย้อนหลัง']] as Array<[Tab, React.ReactNode, string]>) : []),
          ] as Array<[Tab, React.ReactNode, string]>).map(([k, ic, l]) => (
            <button key={k} type="button" onClick={() => setTab(k)} style={{
              ...tabBtn, whiteSpace: 'nowrap',
              background: tab === k ? BRAND : 'white',
              color: tab === k ? 'white' : '#475569',
            }}>{ic}{l}</button>
          ))}
        </div>

        {/* CHECK TAB */}
        {tab === 'check' && (
          <>
            {/* Closed holiday / non-school day banner — hides tick grid & Save by default */}
            {!selectedDay.open && (
              <div style={{
                background: '#FEF2F2', border: '2px solid #FCA5A5', color: '#991B1B',
                padding: '16px 18px', borderRadius: 14, marginBottom: 14,
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <Ban size={22} color="#DC2626" style={{ flexShrink: 0 }} />
                  <div style={{ flex: 1, minWidth: 200 }}>
                    <div style={{ fontWeight: 900, fontSize: '1rem' }}>
                      🚫 วันหยุด / ปิดเรียน: {selectedDay.label} — ไม่ต้องเช็คชื่อ
                    </div>
                    <div style={{ fontSize: '0.8rem', color: '#7F1D1D', marginTop: 2 }}>
                      {fmtThai(date)} · ระบบปิดตารางเช็คชื่อในวันหยุดอัตโนมัติตามปฏิทินเปิด-ปิดโรงเรียน
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {recentDates[0] && recentDates[0] !== date && (
                      <button
                        type="button"
                        onClick={() => setDate(recentDates[0])}
                        style={{
                          background: '#0F172A', color: 'white', border: 'none', borderRadius: 9,
                          padding: '8px 13px', fontWeight: 800, fontSize: '0.8rem', cursor: 'pointer',
                        }}
                      >
                        ไปวันเปิดเรียนล่าสุด ({fmtThai(recentDates[0]).split(' ').slice(0, 2).join(' ')})
                      </button>
                    )}
                    {isSuper && (
                      <button
                        type="button"
                        onClick={() => {
                          if (unlockClosedDay) {
                            setUnlockedDocKey(null);
                          } else if (docKey && confirm(`วันที่ ${fmtThai(date)} เป็นวันหยุด (${selectedDay.label})\nต้องการปลดล็อกเพื่อดูหรือแก้ไขข้อมูลเก่า?`)) {
                            setUnlockedDocKey(docKey);
                          }
                        }}
                        style={{
                          background: unlockClosedDay ? '#DC2626' : 'white',
                          color: unlockClosedDay ? 'white' : '#991B1B',
                          border: '1px solid #FCA5A5', borderRadius: 9,
                          padding: '8px 13px', fontWeight: 800, fontSize: '0.8rem', cursor: 'pointer',
                          display: 'inline-flex', alignItems: 'center', gap: 5,
                        }}
                      >
                        {unlockClosedDay
                          ? <><Lock size={14} /> ล็อกกลับเป็นวันหยุด</>
                          : <><Unlock size={14} /> ปลดล็อกเพื่อดู/แก้ไขข้อมูลเก่า</>}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Future date banner */}
            {isFutureDate && (
              <div style={{
                background: '#FEF3C7', border: '1px solid #FDE68A', color: '#92400E',
                padding: '14px 16px', borderRadius: 12, marginBottom: 14, fontWeight: 800, fontSize: '0.9rem',
              }}>
                🚫 ยังไม่ถึงวันที่ {fmtThai(date)} — ไม่สามารถเช็คชื่อล่วงหน้าได้
              </div>
            )}

            {/* Read-only banner for teachers viewing another class */}
            {!canEditClass && !isClosedBlocked && !isFutureDate && (
              <div style={{
                background: '#FEF3C7', border: '1px solid #FDE68A', color: '#92400E',
                padding: '10px 14px', borderRadius: 10, marginBottom: 12,
                fontSize: '0.85rem', fontWeight: 700,
              }}>
                🔒 อ่านอย่างเดียว — เช็คชื่อได้เฉพาะห้องที่ท่านเป็นครูประจำชั้น
              </div>
            )}

            {/* Remote update notification while user has unsaved local edits */}
            {remoteUpdatedWhileDirty && !isClosedBlocked && !isFutureDate && (
              <div style={{
                background: '#EFF6FF', border: '1px solid #BFDBFE', color: '#1E40AF',
                padding: '10px 14px', borderRadius: 10, marginBottom: 12,
                fontSize: '0.82rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
              }}>
                <span>ℹ️ มีการอัปเดตข้อมูลวันนี้จากหน้าอื่น (เช่น อาหาร/เวร) ระบบคงค่าที่คุณติ๊กไว้ให้ — กดบันทึกเพื่อผสานข้อมูล</span>
                  <button
                    type="button"
                    onClick={() => {
                      clearedRef.current = false;
                      setRecords(latestRemoteRecordsRef.current);
                      setDirtyFlag(false);
                    }}
                    style={{
                      marginLeft: 'auto', background: 'white', border: '1px solid #93C5FD', color: '#1D4ED8',
                      borderRadius: 8, padding: '4px 10px', fontWeight: 800, fontSize: '0.76rem', cursor: 'pointer',
                      display: 'inline-flex', alignItems: 'center', gap: 4,
                    }}
                  >
                    <RefreshCw size={12} /> โหลดค่าจากระบบแทน
                  </button>
              </div>
            )}

            {/* Load status / error banner before saving */}
            {loadError && !isClosedBlocked && !isFutureDate && (
              <div style={{
                background: '#FEE2E2', border: '1px solid #FECACA', color: '#991B1B',
                padding: '10px 14px', borderRadius: 10, marginBottom: 12,
                fontSize: '0.85rem', fontWeight: 700,
              }}>
                ⚠️ {loadError}
              </div>
            )}
            {!loadError && (!rosterLoaded || (!docLoaded && !!classId)) && !isClosedBlocked && !isFutureDate && (
              <div style={{
                background: '#E0F2FE', border: '1px solid #BAE6FD', color: '#075985',
                padding: '10px 14px', borderRadius: 10, marginBottom: 12,
                fontSize: '0.85rem', fontWeight: 700,
              }}>
                ⏳ {!rosterLoaded ? 'กำลังโหลดรายชื่อห้องเรียนจากระบบ…' : 'กำลังโหลดข้อมูลเช็คชื่อเดิมจากระบบ…'} กรุณารอสักครู่ก่อนบันทึก
              </div>
            )}

            {/* Student check-in controls & list — hidden on closed holidays & future dates */}
            {!isClosedBlocked && !isFutureDate && (
              <>
                {/* Quick actions */}
                <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap', alignItems: 'center' }}>
                  <button type="button" onClick={markAllPresentAndSave} disabled={saving || cannotEdit}
                    style={{ ...quickBtn, background: '#059669', opacity: saving || cannotEdit ? 0.4 : 1 }}>
                    ✓ มาครบ &amp; บันทึกทันที
                  </button>
                  <button type="button" onClick={() => markAll('present')} disabled={cannotEdit}
                    style={{ ...quickBtn, background: BRAND, opacity: cannotEdit ? 0.4 : 1 }}>
                    ✓ มาทั้งหมด
                  </button>
                  <button type="button" onClick={clearAll} disabled={cannotEdit}
                    style={{ ...quickBtn, background: '#EF4444', opacity: cannotEdit ? 0.4 : 1 }}>
                    ↺ ล้างทั้งหมด
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowExtras(v => !v)}
                    style={{
                      ...quickBtn,
                      background: showExtras ? '#1E293B' : 'white',
                      color: showExtras ? 'white' : '#334155',
                      border: '1px solid #CBD5E1',
                      gap: 5,
                    }}
                  >
                    <SlidersHorizontal size={13} />
                    ข้อยกเว้น นม/แปรง/ข้าว/เวร{exceptionCount > 0 ? ` (${exceptionCount})` : ''}
                  </button>
                  <button type="button" onClick={copyLineReport}
                    style={{ ...quickBtn, background: '#06C755', gap: 5 }}>
                    <Copy size={13} /> คัดลอกรายงานส่ง LINE
                  </button>
                  <button type="button" onClick={save} disabled={saving || cannotEdit}
                    style={{ ...quickBtn, background: '#0F172A', marginLeft: 'auto', opacity: cannotEdit ? 0.4 : 1 }}>
                    <Save size={14} style={{ marginRight: 4 }} />{saving ? 'กำลังบันทึก…' : (!rosterLoaded || !docLoaded) ? 'กำลังโหลด…' : 'บันทึกข้อมูล'}
                  </button>
                  {savedAt && !dirty && <span style={{ fontSize: '0.72rem', color: BRAND, fontWeight: 700 }}>✓ {savedAt.toLocaleTimeString('th-TH')}</span>}
                  {dirty && <span style={{ fontSize: '0.72rem', color: '#B45309', fontWeight: 800 }}>● ยังไม่ได้บันทึก</span>}
                </div>

                {/* Post-Save Shortcut Bar: jump straight to Homeroom / Saving for the same room & date */}
                {!dirty && (savedAt || (docLoaded && checkedTotal > 0)) && classId && (
                  <div style={{
                    background: '#ECFDF5', border: '1px solid #86EFAC', borderRadius: 12,
                    padding: '10px 14px', marginBottom: 12,
                    display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
                  }}>
                    <span style={{ fontWeight: 900, color: '#166534', fontSize: '0.86rem' }}>
                      ✅ เช็คชื่อเสร็จแล้ว →
                    </span>
                    <Link
                      to={`/homeroom?${followUpQuery}`}
                      style={{
                        background: '#7C3AED', color: 'white', textDecoration: 'none',
                        padding: '7px 13px', borderRadius: 9, fontWeight: 800, fontSize: '0.8rem',
                        display: 'inline-flex', alignItems: 'center', gap: 5,
                      }}
                    >
                      🏫 บันทึกโฮมรูมวันนี้
                    </Link>
                    <Link
                      to={`/saving?${followUpQuery}`}
                      style={{
                        background: '#10B981', color: 'white', textDecoration: 'none',
                        padding: '7px 13px', borderRadius: 9, fontWeight: 800, fontSize: '0.8rem',
                        display: 'inline-flex', alignItems: 'center', gap: 5,
                      }}
                    >
                      💰 บันทึกออมเงินวันนี้
                    </Link>
                    <button
                      type="button"
                      onClick={copyLineReport}
                      style={{
                        background: 'white', color: '#15803D', border: '1px solid #86EFAC',
                        padding: '7px 12px', borderRadius: 9, fontWeight: 800, fontSize: '0.8rem',
                        cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 5,
                      }}
                    >
                      <Copy size={13} /> คัดลอกส่ง LINE
                    </button>
                  </div>
                )}

                {/* Mini summary */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 8, marginBottom: 14 }}>
                  <Stat label="มา" value={counts.present} color={STATUS_COLORS.present} />
                  <Stat label="ขาด" value={counts.absent} color={STATUS_COLORS.absent} />
                  <Stat label="ลา" value={counts.leave} color={STATUS_COLORS.leave} />
                  <Stat label="ยังไม่เช็ค" value={counts.untracked} color="#94A3B8" />
                </div>

                {/* Student list */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {students.map((s, i) => {
                    const r = activeRecords[s.id];
                    const st = r?.status;
                    const borderColor = st ? STATUS_COLORS[st] : '#CBD5E1';
                    const hasAnyException = st === 'present' && !!(r?.noMilk || r?.noBrush || r?.noLunch || r?.noDuty);
                    return (
                      <div key={s.id} style={{
                        background: 'white', borderRadius: 12, padding: '12px 14px',
                        display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap',
                        borderLeft: `4px solid ${borderColor}`,
                      }}>
                        <span style={{ fontWeight: 800, color: '#94A3B8', minWidth: 24 }}>{i + 1}</span>
                        <span style={{ fontSize: '1.5rem' }}>{s.emoji || '🧒'}</span>
                        <div style={{ flex: 1, minWidth: 150 }}>
                          <div style={{ fontSize: '0.72rem', color: '#94A3B8', display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                            <span>{s.code}</span>
                            {!st && <span style={{ color: '#94A3B8', fontWeight: 700 }}>· ยังไม่เช็ค</span>}
                            {!showExtras && hasAnyException && (
                              <span style={{ display: 'inline-flex', gap: 3, flexWrap: 'wrap' }}>
                                {r?.noMilk && <span style={miniExBadge}>🥛งดนม</span>}
                                {r?.noBrush && <span style={miniExBadge}>🦷งดแปรง</span>}
                                {r?.noLunch && <span style={miniExBadge}>🍱งดข้าว</span>}
                                {r?.noDuty && <span style={miniExBadge}>🧹งดเวร</span>}
                              </span>
                            )}
                          </div>
                          <div style={{ fontWeight: 700, color: '#0F172A' }}>{s.name}</div>
                        </div>
                        <div style={{ display: 'flex', gap: 4 }}>
                          {(['present', 'absent', 'leave'] as Status[]).map(status => (
                            <button key={status} type="button" onClick={() => setStatus(s.id, status)}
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

                        {showExtras && st === 'present' && (
                          <div style={{
                            display: 'flex', gap: 5, alignItems: 'center', flexWrap: 'wrap',
                            flexBasis: '100%', paddingTop: 6, borderTop: '1px dashed #F1F5F9',
                          }}>
                            <button
                              type="button"
                              onClick={() => setMilk(s.id, !!r?.noMilk)}
                              disabled={cannotEdit}
                              style={{
                                background: r?.noMilk ? '#FEE2E2' : '#DBEAFE',
                                color: r?.noMilk ? '#991B1B' : '#1E40AF',
                                border: `1px solid ${r?.noMilk ? '#FCA5A5' : '#93C5FD'}`,
                                borderRadius: 8, padding: '5px 10px', fontSize: '0.75rem', fontWeight: 800,
                                cursor: cannotEdit ? 'not-allowed' : 'pointer',
                                opacity: cannotEdit ? 0.5 : 1,
                                display: 'inline-flex', alignItems: 'center', gap: 4,
                              }}
                            >
                              🥛 {r?.noMilk ? 'ไม่กินนม' : 'กินนม'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setBrush(s.id, !!r?.noBrush)}
                              disabled={cannotEdit}
                              style={{
                                background: r?.noBrush ? '#FEE2E2' : '#CFFAFE',
                                color: r?.noBrush ? '#991B1B' : '#0891B2',
                                border: `1px solid ${r?.noBrush ? '#FCA5A5' : '#67E8F9'}`,
                                borderRadius: 8, padding: '5px 10px', fontSize: '0.75rem', fontWeight: 800,
                                cursor: cannotEdit ? 'not-allowed' : 'pointer',
                                opacity: cannotEdit ? 0.5 : 1,
                                display: 'inline-flex', alignItems: 'center', gap: 4,
                              }}
                            >
                              🦷 {r?.noBrush ? 'ไม่แปรงฟัน' : 'แปรงฟัน'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setLunch(s.id, !!r?.noLunch)}
                              disabled={cannotEdit}
                              style={{
                                background: r?.noLunch ? '#FEE2E2' : '#FFEDD5',
                                color: r?.noLunch ? '#991B1B' : '#9A3412',
                                border: `1px solid ${r?.noLunch ? '#FCA5A5' : '#FDBA74'}`,
                                borderRadius: 8, padding: '5px 10px', fontSize: '0.75rem', fontWeight: 800,
                                cursor: cannotEdit ? 'not-allowed' : 'pointer',
                                opacity: cannotEdit ? 0.5 : 1,
                                display: 'inline-flex', alignItems: 'center', gap: 4,
                              }}
                            >
                              🍱 {r?.noLunch ? 'งดข้าว' : 'กินข้าว'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setDuty(s.id, !!r?.noDuty)}
                              disabled={cannotEdit}
                              style={{
                                background: r?.noDuty ? '#FEE2E2' : '#D1FAE5',
                                color: r?.noDuty ? '#991B1B' : '#065F46',
                                border: `1px solid ${r?.noDuty ? '#FCA5A5' : '#6EE7B7'}`,
                                borderRadius: 8, padding: '5px 10px', fontSize: '0.75rem', fontWeight: 800,
                                cursor: cannotEdit ? 'not-allowed' : 'pointer',
                                opacity: cannotEdit ? 0.5 : 1,
                                display: 'inline-flex', alignItems: 'center', gap: 4,
                              }}
                            >
                              🧹 {r?.noDuty ? 'งดเวร' : 'ทำเวร'}
                            </button>
                            <input
                              placeholder="หมายเหตุ..."
                              value={r?.note || ''}
                              readOnly={cannotEdit}
                              onChange={e => setNote(s.id, e.target.value)}
                              style={{ ...inp, maxWidth: 200, minWidth: 130, flex: '1 1 140px', padding: '5px 10px', fontSize: '0.76rem' }}
                            />
                          </div>
                        )}
                        {(!showExtras || st !== 'present') && (
                          <input
                            placeholder="หมายเหตุ..."
                            value={r?.note || ''}
                            readOnly={cannotEdit}
                            onChange={e => setNote(s.id, e.target.value)}
                            style={{ ...inp, maxWidth: 180, fontSize: '0.78rem' }}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Sticky Bottom Save Bar (easy thumb reach on mobile & long classes) */}
                {canEditClass && (
                  <div style={{
                    position: 'sticky', bottom: 0, zIndex: 40,
                    marginTop: 16, padding: '10px 14px',
                    background: 'rgba(255,255,255,0.96)', backdropFilter: 'blur(8px)',
                    borderTop: '1px solid #FED7AA', borderRadius: '14px 14px 0 0',
                    boxShadow: '0 -6px 20px rgba(15,23,42,0.1)',
                    display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap',
                  }}>
                    <div style={{ fontSize: '0.8rem', fontWeight: 800, color: '#334155', flex: 1, minWidth: 150 }}>
                      <span style={{ color: STATUS_COLORS.present }}>มา {counts.present}</span> ·{' '}
                      <span style={{ color: STATUS_COLORS.absent }}>ขาด {counts.absent}</span> ·{' '}
                      <span style={{ color: STATUS_COLORS.leave }}>ลา {counts.leave}</span>
                      {counts.untracked > 0 && <span style={{ color: '#64748B' }}> · ยังไม่เช็ค {counts.untracked}</span>}
                      {dirty && <div style={{ fontSize: '0.7rem', color: '#B45309' }}>มีการเปลี่ยนแปลงที่ยังไม่ได้บันทึก</div>}
                    </div>
                    <button
                      onClick={save}
                      disabled={saving || cannotEdit}
                      style={{
                        background: dirty ? BRAND : '#0F172A', color: 'white', border: 'none',
                        borderRadius: 10, padding: '10px 20px', fontWeight: 900, fontSize: '0.9rem',
                        cursor: saving || cannotEdit ? 'not-allowed' : 'pointer',
                        opacity: cannotEdit ? 0.5 : 1,
                        display: 'inline-flex', alignItems: 'center', gap: 6,
                      }}
                    >
                      <Save size={16} />
                      {saving ? 'กำลังบันทึก…' : !docLoaded ? 'กำลังโหลด…' : 'บันทึกข้อมูล'}
                    </button>
                  </div>
                )}
              </>
            )}
          </>
        )}

        {/* SUMMARY TAB */}
        {tab === 'summary' && (
          <div>
            <div style={{
              background: 'linear-gradient(135deg,#0F172A,#1E3A8A)', color: 'white',
              padding: '1.5rem', borderRadius: 18, marginBottom: 14, textAlign: 'center',
            }}>
              <div style={{ fontSize: '0.85rem', opacity: 0.9 }}>อัตราการเข้าเรียนวันที่ {fmtThai(date)}</div>
              <div style={{ fontSize: '3rem', fontWeight: 900, marginTop: 4 }}>
                {checkedTotal === 0 ? '—' : `${pct}%`}
              </div>
              <div style={{ fontSize: '0.85rem', opacity: 0.9 }}>
                {checkedTotal === 0
                  ? 'ยังไม่ได้เช็คชื่อวันนี้'
                  : `${counts.present} จาก ${total} คน${counts.untracked > 0 ? ` (ยังไม่เช็ค ${counts.untracked} คน)` : ''}`}
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))', gap: 10, marginBottom: 14 }}>
              <BigStat label="มาเรียน" value={counts.present} color={STATUS_COLORS.present} />
              <BigStat label="ขาดเรียน" value={counts.absent} color={STATUS_COLORS.absent} />
              <BigStat label="ลา" value={counts.leave} color={STATUS_COLORS.leave} />
            </div>

            <div style={{ background: 'white', borderRadius: 14, padding: '1rem', marginBottom: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
                <h6 style={{ fontWeight: 800, color: '#0F172A', margin: 0, flex: 1 }}>นักเรียนที่ขาด/ลา วันนี้</h6>
                <button type="button" onClick={copyLineReport} style={{
                  background: '#06C755', color: 'white', border: 'none', borderRadius: 9,
                  padding: '7px 13px', fontWeight: 800, fontSize: '0.8rem', cursor: 'pointer',
                  display: 'inline-flex', alignItems: 'center', gap: 5,
                }}>
                  <Copy size={13} /> คัดลอกรายงานส่ง LINE
                </button>
              </div>
              {students.filter(s => activeRecords[s.id]?.status && activeRecords[s.id].status !== 'present').length === 0 ? (
                <div style={{ color: '#94A3B8', fontSize: '0.85rem' }}>ไม่มี ✓</div>
              ) : (
                <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
                  {students.filter(s => activeRecords[s.id]?.status && activeRecords[s.id].status !== 'present').map(s => {
                    const r = activeRecords[s.id];
                    const st = r.status!;
                    return (
                      <li key={s.id} style={{
                        padding: '8px 12px', borderLeft: `3px solid ${STATUS_COLORS[st]}`,
                        background: '#FFF7ED', marginBottom: 6, borderRadius: 6,
                      }}>
                        <span style={{ fontWeight: 700 }}>{s.name}</span> ·{' '}
                        <span style={{ color: STATUS_COLORS[st], fontWeight: 700 }}>{STATUS_LABELS[st]}</span>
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
          <SchoolStats classes={classes} onJump={(cid) => { setClassId(cid); setDate(todayIso()); setTab('check'); }} />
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
  const { holidays, schoolDays } = useSchoolDays();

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
  const openDocs = useMemo(
    () => allDocs.filter(d => resolveSchoolDay(d.date, schoolDays, holidays).open),
    [allDocs, schoolDays, holidays],
  );

  // ─── Per-class stats over all open school days ───
  const classRates = useMemo(() => {
    return classes.map(c => {
      const docs = openDocs.filter(d => d.classId === c.classId);
      let p = 0, a = 0, l = 0, days = 0;
      docs.forEach(d => {
        if (!hasAttendanceMarks(d.records)) return;
        const recs = Object.values(d.records || {});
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
  }, [classes, openDocs]);

  // ─── Today's attendance per class ───
  const todayPerClass = useMemo(() => {
    const map = new Map<string, AttDoc>();
    allDocs.filter(d => d.date === today && hasAttendanceMarks(d.records)).forEach(d => map.set(d.classId, d));
    return classes.map(c => {
      const doc = map.get(c.classId);
      if (!doc || !hasAttendanceMarks(doc.records)) return { c, status: 'pending' as const, p: 0, a: 0, l: 0 };
      let p = 0, a = 0, l = 0;
      Object.values(doc.records || {}).forEach(r => {
        if (r.status === 'present') p++;
        else if (r.status === 'absent') a++;
        else if (r.status === 'leave') l++;
      });
      if (p + a + l === 0) return { c, status: 'pending' as const, p: 0, a: 0, l: 0 };
      return { c, status: 'done' as const, p, a, l };
    });
  }, [classes, allDocs, today]);

  // ─── 30-day trend (whole school, open school days only) ───
  const trend = useMemo(() => {
    const byDate: Record<string, { p: number; a: number; l: number }> = {};
    openDocs.forEach(d => {
      if (!hasAttendanceMarks(d.records)) return;
      const recs = Object.values(d.records || {});
      if (!byDate[d.date]) byDate[d.date] = { p: 0, a: 0, l: 0 };
      recs.forEach(r => {
        if (r.status === 'present') byDate[d.date].p++;
        else if (r.status === 'absent') byDate[d.date].a++;
        else if (r.status === 'leave') byDate[d.date].l++;
      });
    });
    return Object.entries(byDate)
      .filter(([, v]) => v.p + v.a + v.l > 0)
      .map(([date, v]) => ({ date, ...v }))
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-30);
  }, [openDocs]);

  // ─── Top absentees school-wide (open school days & marked statuses only) ───
  const absentees = useMemo(() => {
    const map: Record<string, { sid: string; name: string; classLabel: string; absent: number; total: number }> = {};
    classes.forEach(c => {
      c.students.forEach(s => {
        map[s.id] = { sid: s.id, name: s.name, classLabel: c.label, absent: 0, total: 0 };
      });
    });
    openDocs.forEach(d => {
      Object.entries(d.records || {}).forEach(([sid, r]) => {
        if (!map[sid] || !r?.status) return;
        map[sid].total++;
        if (r.status === 'absent') map[sid].absent++;
      });
    });
    return Object.values(map)
      .filter(s => s.absent > 0)
      .sort((a, b) => b.absent - a.absent)
      .slice(0, 15);
  }, [classes, openDocs]);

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
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(125px, 1fr))', gap: 10, marginTop: 12 }}>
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
const miniExBadge: React.CSSProperties = { background: '#FEE2E2', color: '#991B1B', padding: '1px 6px', borderRadius: 999, fontSize: '0.68rem', fontWeight: 800 };
