import { useState, useEffect, useMemo, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { collection, doc, onSnapshot, setDoc, deleteDoc, writeBatch } from 'firebase/firestore';
import { db } from '../firebase';
import { sameStudent } from '../utils/studentKey';
import { useSchoolRoster } from '../utils/useSchoolRoster';
import { ChevronLeft, LogOut, Download, ClipboardPaste, Printer, Sparkles } from 'lucide-react';
import { useTeacherAuth } from '../utils/teacherAuth';
import { useFirestoreAuthed } from '../utils/useSignedIn';
import TeacherLoginGate from '../components/TeacherLoginGate';
import QuickDate from '../components/QuickDate';
import { THAI_MONTHS_FULL, daysInMonth, downloadCsvReport, makeSectionedReportRows, monthLabel, yearLabel } from '../utils/csvReport';
import { SCHOOL_NAME } from '../config/siteLinks';
import { OfficialDocument, OfficialHeader, SignatureBlock, WordExportButton } from '../components/print/Official';
import { DIRECTOR_SIGNER, officialTh, officialTd, officialTdLeft, SHADE } from '../components/print/officialStyles';
import { todayIso } from '../utils/dates';
import { toast } from '../components/GlobalToast';
import ExcelPasteModal from '../components/ExcelPasteModal';
import { parseClipboardTable, cleanNumeric, isTabularPaste } from '../utils/excelPaste';
import { useStaffScope } from '../utils/staffScope';
import { depositAmount, isWithdrawal, signedAmount, withdrawalAmount } from '../utils/saving';
import type { Role } from '../utils/teacherAuth';

const COLOR = '#10B981';
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

interface Student { id: string; code?: string; name: string; emoji?: string; }
interface LogEntry { id: string; classLabel?: string; studentName?: string; studentId?: string; studentCode?: string; amount?: number; date?: string; type?: 'deposit' | 'withdraw'; createdAt?: number; }
type CsvPeriod = 'month' | 'year';
type CsvScope = 'class' | 'all';

export default function SavingGridPage() {
  const auth = useTeacherAuth();
  if (!auth.authed) return <TeacherLoginGate title="💰 บันทึกออมเงินนักเรียน" subtitle="กรอกในตาราง · บันทึกอัตโนมัติ · พิมพ์ฟอร์มราชการ A4" />;
  return <App userName={auth.name} role={auth.role} onLogout={auth.logout} />;
}

function App({ userName, role, onLogout }: { userName: string; role: Role; onLogout: () => void }) {
  const [searchParams] = useSearchParams();
  const paramClassId = searchParams.get('classId') || '';
  const paramDate = searchParams.get('date') || '';

  const { classes: allRosterClasses, loaded: rosterLoaded } = useSchoolRoster();
  // a teacher sees and changes only the classes they are homeroom teacher of; admins see every class
  const staffScope = useStaffScope({ role, name: userName, authed: true }, allRosterClasses);
  const availableClasses = useMemo(() => allRosterClasses.filter(c => staffScope.canManageClass(c)), [allRosterClasses, staffScope]);
  const [classId, setClassId] = useState('');
  const [date, setDate] = useState(() => (ISO_DATE_RE.test(paramDate) ? paramDate : todayIso()));
  const [csvPeriod, setCsvPeriod] = useState<CsvPeriod>('month');
  const [csvScope, setCsvScope] = useState<CsvScope>('class');
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [logsLoaded, setLogsLoaded] = useState(false);
  const [attRecords, setAttRecords] = useState<Record<string, { status?: string }>>({});
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [showPasteModal, setShowPasteModal] = useState(false);
  const busyRef = useRef<Set<string>>(new Set());
  const [busyIds, setBusyIds] = useState<Record<string, boolean>>({});

  const handleDateChange = (nextDate: string) => {
    if (!ISO_DATE_RE.test(nextDate)) return;
    setDate(nextDate);
  };

  const setStudentBusy = (sid: string, busy: boolean) => {
    if (busy) busyRef.current.add(sid);
    else busyRef.current.delete(sid);
    setBusyIds(prev => {
      if (busy) return { ...prev, [sid]: true };
      const next = { ...prev };
      delete next[sid];
      return next;
    });
  };

  const firestoreAuthed = useFirestoreAuthed();
  useEffect(() => {
    if (!firestoreAuthed) return;
    return onSnapshot(
      collection(db, 'log_saving'),
      snap => {
        const arr: LogEntry[] = [];
        snap.forEach(d => arr.push({ ...(d.data() as Omit<LogEntry, 'id'>), id: d.id }));
        setLogs(arr);
        setLogsLoaded(true);
      },
      err => {
        console.error('[SavingGrid] onSnapshot error:', err);
        toast.error('โหลดข้อมูลออมเงินไม่สำเร็จ: ' + (err?.message || err));
      }
    );
  }, [firestoreAuthed]);

  // Fix C4: wait for cloud roster before defaulting classId so ?classId=<cloudId> never snaps to อ.2/1
  useEffect(() => {
    if (!rosterLoaded || availableClasses.length === 0) return;
    if (classId && availableClasses.some(c => c.id === classId)) return;
    if (paramClassId && availableClasses.some(c => c.id === paramClassId)) {
      setClassId(paramClassId);
    } else {
      setClassId(availableClasses[0].id);
    }
  }, [rosterLoaded, availableClasses, classId, paramClassId]);

  // Read-only subscribe to selected class & date's attendance doc to flag absent/leave students
  useEffect(() => {
    if (!firestoreAuthed || !rosterLoaded || !classId || !ISO_DATE_RE.test(date)) {
      return;
    }
    return onSnapshot(
      doc(db, 'attendance', `${classId}_${date}`),
      snap => {
        setAttRecords(snap.exists() ? ((snap.data() as { records?: Record<string, { status?: string }> }).records || {}) : {});
      },
      err => {
        console.error('[SavingGrid] failed to load attendance:', err);
        setAttRecords({});
      },
    );
  }, [firestoreAuthed, rosterLoaded, classId, date]);

  const current = availableClasses.find(c => c.id === classId);
  const students = useMemo(() => current?.students || [], [current]);
  const currentMonth = date.slice(0, 7);
  const canWrite = rosterLoaded && logsLoaded && !!current && ISO_DATE_RE.test(date);

  // Match by id/code across grade promotions (never require classLabel when studentId or studentCode exists);
  // only fall back to classLabel filter for legacy name-only entries
  const matchesInClass = (l: LogEntry, s: Student, classLabel?: string) => {
    if (l.studentId || l.studentCode) return sameStudent(l, s);
    return (l.classLabel === classLabel || !l.classLabel) && sameStudent(l, s);
  };
  const matches = (l: LogEntry, s: Student) => matchesInClass(l, s, current?.label);

  // Sum ALL same-day deposits instead of logs.find() so duplicate same-day records are never lost
  const todayDepositsOf = (s: Student) => logs.filter(l => matches(l, s) && l.date === date && !isWithdrawal(l));
  const todayDepositAmountOf = (s: Student) => todayDepositsOf(s).reduce((sum, l) => sum + depositAmount(l), 0);

  const withdrawalsOf = (s: Student) => logs.filter(l => matches(l, s) && isWithdrawal(l))
    .sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.createdAt || 0) - (b.createdAt || 0));
  const todayWithdrawalsOf = (s: Student) => withdrawalsOf(s).filter(l => l.date === date);
  const monthWithdrawnOf = (s: Student) => withdrawalsOf(s)
    .filter(l => l.date?.startsWith(currentMonth) && (!l.date || l.date <= date))
    .reduce((sum, l) => sum + withdrawalAmount(l), 0);

  // deposits this month up to selected date
  const monthBalanceOf = (s: Student) => logs
    .filter(l => matches(l, s) && l.date?.startsWith(currentMonth) && (!l.date || l.date <= date))
    .reduce((sum, l) => sum + depositAmount(l), 0);

  // Date-scoped balance (as of selected `date`) so viewing/printing/CSV for a past date is accurate
  const balanceOf = (s: Student, asOfDate: string | null = date) => logs
    .filter(l => matches(l, s) && (!asOfDate || !l.date || l.date <= asOfDate))
    .reduce((sum, l) => sum + signedAmount(l), 0);

  const balanceOfInClass = (s: Student, classLabel?: string, asOfDate: string | null = date) => logs
    .filter(l => matchesInClass(l, s, classLabel) && (!asOfDate || !l.date || l.date <= asOfDate))
    .reduce((sum, l) => sum + signedAmount(l), 0);

  const attStatusOf = (sid: string) => attRecords[sid]?.status;

  // A withdrawal is its own record, so the deposit history stays as it was
  const withdraw = async (s: Student) => {
    if (!canWrite || !current) {
      toast.info('กำลังโหลดข้อมูลออมเงิน กรุณารอสักครู่');
      return;
    }
    if (busyRef.current.has(s.id)) return;
    // Cap withdrawal at actual current balance (across all dates) to prevent overdrawing
    const bal = Math.min(balanceOf(s, null), balanceOf(s, date));
    if (bal <= 0) { toast.warn(`${s.name} ไม่มียอดเงินคงเหลือให้ถอน`); return; }
    const input = prompt(`ถอนเงินของ ${s.name}\nยอดคงเหลือ ${bal.toLocaleString('th-TH')} บาท\n\nจำนวนเงินที่ถอน (บาท):`, String(bal));
    if (input === null) return;
    const amount = Number(input.replace(/[,\s]/g, ''));
    if (!Number.isFinite(amount) || amount <= 0) { toast.warn('จำนวนเงินไม่ถูกต้อง'); return; }
    if (amount > bal) { toast.warn(`ถอนได้ไม่เกินยอดคงเหลือ ${bal.toLocaleString('th-TH')} บาท`); return; }
    const id = `wd_${classId}_${date}_${s.id}_${Date.now()}`;
    setStudentBusy(s.id, true);
    try {
      await setDoc(doc(db, 'log_saving', id), {
        id, type: 'withdraw', classLabel: current.label, studentId: s.id, studentCode: s.code || s.id,
        studentName: s.name, amount, date, teacherName: userName, createdAt: Date.now(),
      });
      setSavedAt(new Date());
      toast.success(`บันทึกการถอน ${s.name} ${amount.toLocaleString('th-TH')} บาท · คงเหลือ ${(bal - amount).toLocaleString('th-TH')} บาท`);
    } catch (e: unknown) {
      toast.error('บันทึกการถอนไม่สำเร็จ: ' + errMsg(e));
    } finally {
      setStudentBusy(s.id, false);
    }
  };

  const cancelWithdrawal = async (l: LogEntry, s: Student) => {
    if (!canWrite) return;
    if (busyRef.current.has(s.id)) return;
    if (!confirm(`ยกเลิกการถอน ${Number(l.amount).toLocaleString('th-TH')} บาท ของ ${s.name}?`)) return;
    setStudentBusy(s.id, true);
    try {
      await deleteDoc(doc(db, 'log_saving', l.id));
      setSavedAt(new Date());
    } catch (e: unknown) {
      toast.error('ยกเลิกไม่สำเร็จ: ' + errMsg(e));
    } finally {
      setStudentBusy(s.id, false);
    }
  };

  // Check if changing today's deposit by `delta` (negative) would make current or any later withdrawal balance go negative
  const wouldOverdrawAfterChange = (s: Student, delta: number): boolean => {
    if (delta >= 0) return false;
    if (balanceOf(s, null) + delta < 0) return true;
    return withdrawalsOf(s).some(w => !!w.date && w.date >= date && balanceOf(s, w.date) + delta < 0);
  };

  const updateAmount = async (s: Student, amount: number | undefined): Promise<boolean> => {
    if (!canWrite || !current) {
      toast.info('กำลังโหลดข้อมูลออมเงิน กรุณารอสักครู่');
      return false;
    }
    if (busyRef.current.has(s.id)) return false;
    if (amount !== undefined && (!Number.isFinite(amount) || Number.isNaN(amount) || amount < 0)) {
      toast.warn('จำนวนเงินต้องมากกว่า 0');
      return false;
    }
    const existingList = todayDepositsOf(s);
    const prevTodayAmt = existingList.reduce((sum, l) => sum + depositAmount(l), 0);
    const nextAmt = amount ?? 0;
    const delta = nextAmt - prevTodayAmt;
    if (wouldOverdrawAfterChange(s, delta)) {
      toast.warn(`ลด/ลบยอดฝากของ ${s.name} ไม่ได้ เพราะมีการถอนเงินไปแล้ว (จะทำให้ยอดคงเหลือติดลบ)`);
      return false;
    }
    const primary = existingList[0];
    const extras = existingList.slice(1);
    const id = primary?.id || `sv_${classId}_${date}_${s.id}`;
    setStudentBusy(s.id, true);
    try {
      if (amount === undefined || amount === 0) {
        if (existingList.length > 0) {
          if (existingList.length === 1) {
            await deleteDoc(doc(db, 'log_saving', existingList[0].id));
          } else {
            const batch = writeBatch(db);
            existingList.forEach(entry => batch.delete(doc(db, 'log_saving', entry.id)));
            await batch.commit();
          }
          setSavedAt(new Date());
        }
        return true;
      }
      const payload = {
        id, classLabel: current.label, studentId: s.id, studentCode: s.code || s.id,
        studentName: s.name, amount, date, teacherName: userName,
        createdAt: primary?.createdAt || Date.now(),
      };
      if (extras.length > 0) {
        const batch = writeBatch(db);
        batch.set(doc(db, 'log_saving', id), payload);
        extras.forEach(entry => batch.delete(doc(db, 'log_saving', entry.id)));
        await batch.commit();
      } else {
        await setDoc(doc(db, 'log_saving', id), payload);
      }
      setSavedAt(new Date());
      return true;
    } catch (e: unknown) {
      toast.error('บันทึกไม่สำเร็จ: ' + errMsg(e));
      return false;
    } finally {
      setStudentBusy(s.id, false);
    }
  };

  // Bulk fill ONLY unfilled & non-absent students (never overwrite existing deposits or absent/leave students)
  const bulkSetAmountForClass = async (amount: number) => {
    if (!canWrite || !current || students.length === 0) {
      toast.info('กำลังโหลดข้อมูลออมเงิน กรุณารอสักครู่');
      return;
    }
    if (amount === 0) {
      const blockedNames: string[] = [];
      const toDelete: LogEntry[] = [];
      students.forEach(s => {
        const entries = todayDepositsOf(s);
        if (entries.length === 0) return;
        const sumAmt = entries.reduce((acc, e) => acc + depositAmount(e), 0);
        if (wouldOverdrawAfterChange(s, -sumAmt)) {
          blockedNames.push(s.name);
        } else {
          toDelete.push(...entries);
        }
      });
      if (toDelete.length === 0) {
        toast.warn(
          blockedNames.length > 0
            ? `ล้างยอดวันนี้ไม่ได้ เพราะมีนักเรียนที่ถอนเงินไปแล้ว (${blockedNames.length} คน)`
            : 'ยังไม่มีรายการออมของวันนี้ให้ล้าง',
        );
        return;
      }
      const skipMsg = blockedNames.length > 0
        ? `\n\n⚠️ จะข้าม ${blockedNames.length} คนที่มีการถอนเงินไปแล้วเพื่อไม่ให้ยอดคงเหลือติดลบ`
        : '';
      if (!confirm(`ล้างยอดออมวันนี้ของชั้น ${current.label} (${toDelete.length} รายการ)?${skipMsg}`)) return;
      const batch = writeBatch(db);
      toDelete.forEach(entry => batch.delete(doc(db, 'log_saving', entry.id)));
      try {
        await batch.commit();
        setSavedAt(new Date());
        toast.success(
          blockedNames.length > 0
            ? `ล้างยอดออมวันนี้เรียบร้อย (ข้าม ${blockedNames.length} คนที่มีการถอนแล้ว)`
            : 'ล้างยอดออมวันนี้เรียบร้อย',
        );
      } catch (err: unknown) {
        toast.error('ล้างยอดไม่สำเร็จ: ' + errMsg(err));
      }
      return;
    }

    const alreadyFilled: Student[] = [];
    const absentOrLeave: Student[] = [];
    const targets: Student[] = [];
    students.forEach(s => {
      if (todayDepositAmountOf(s) > 0) {
        alreadyFilled.push(s);
        return;
      }
      const st = attStatusOf(s.id);
      if (st === 'absent' || st === 'leave') {
        absentOrLeave.push(s);
        return;
      }
      targets.push(s);
    });

    if (targets.length === 0) {
      const parts: string[] = [];
      if (alreadyFilled.length > 0) parts.push(`มียอดแล้ว ${alreadyFilled.length} คน`);
      if (absentOrLeave.length > 0) parts.push(`ขาด/ลา ${absentOrLeave.length} คน`);
      toast.info(`ไม่มีนักเรียนที่ต้องเติมยอด (${parts.join(', ') || 'ครบแล้ว'})`);
      return;
    }

    const skipNote: string[] = [];
    if (alreadyFilled.length > 0) skipNote.push(`ข้ามคนที่มียอดแล้ว ${alreadyFilled.length} คน (ไม่ทับยอดเดิม)`);
    if (absentOrLeave.length > 0) skipNote.push(`ข้ามนักเรียนที่ขาด/ลา ${absentOrLeave.length} คน`);

    const msg = `บันทึกยอดออมวันนี้ คนละ ${amount} บาท ให้กับนักเรียนที่ยังไม่กรอก ${targets.length} คน ในชั้น ${current.label}?`
      + (skipNote.length ? `\n\n• ${skipNote.join('\n• ')}` : '');
    if (!confirm(msg)) return;

    const batch = writeBatch(db);
    targets.forEach(s => {
      const id = `sv_${classId}_${date}_${s.id}`;
      batch.set(doc(db, 'log_saving', id), {
        id, classLabel: current.label, studentId: s.id, studentCode: s.code || s.id,
        studentName: s.name, amount, date, teacherName: userName,
        createdAt: Date.now(),
      });
    });

    try {
      await batch.commit();
      setSavedAt(new Date());
      const skippedSummary: string[] = [];
      if (alreadyFilled.length > 0) skippedSummary.push(`มียอดเดิม ${alreadyFilled.length} คน`);
      if (absentOrLeave.length > 0) skippedSummary.push(`ขาด/ลา ${absentOrLeave.length} คน`);
      toast.success(
        `บันทึกออมเงิน ${targets.length} คน (คนละ ${amount} ฿)`
        + (skippedSummary.length ? ` · ข้าม ${skippedSummary.join(', ')}` : ''),
      );
    } catch (err: unknown) {
      toast.error('บันทึกไม่สำเร็จ: ' + errMsg(err));
    }
  };

  const handleDirectPaste = async (e: React.ClipboardEvent<HTMLInputElement>, startIdx: number) => {
    const text = e.clipboardData.getData('text');
    if (!isTabularPaste(text)) return;
    e.preventDefault();
    if (!canWrite || !current) return;

    const rows = parseClipboardTable(text);
    if (rows.length === 0) return;

    const batch = writeBatch(db);
    let updatedCount = 0;
    let rejectedCount = 0;

    for (let r = 0; r < rows.length; r++) {
      const sIdx = startIdx + r;
      if (sIdx >= students.length) break;
      const s = students[sIdx];
      const existingList = todayDepositsOf(s);
      const primary = existingList[0];
      const id = primary?.id || `sv_${classId}_${date}_${s.id}`;

      const rawCell = String(rows[r][0] ?? '').trim();
      const amount = cleanNumeric(rawCell);

      if (amount === null || !Number.isFinite(amount) || Number.isNaN(amount) || amount <= 0) {
        if (rawCell !== '') rejectedCount++;
        continue;
      }

      batch.set(doc(db, 'log_saving', id), {
        id, classLabel: current.label, studentId: s.id, studentCode: s.code || s.id,
        studentName: s.name, amount, date, teacherName: userName,
        createdAt: primary?.createdAt || Date.now(),
      });
      existingList.slice(1).forEach(extra => batch.delete(doc(db, 'log_saving', extra.id)));
      updatedCount++;
    }

    if (updatedCount === 0) {
      toast.warn('ไม่พบยอดเงินที่ถูกต้อง (จำนวนเงินต้องมากกว่า 0)');
      return;
    }

    try {
      await batch.commit();
      setSavedAt(new Date());
      if (rejectedCount > 0) {
        toast.warn(`วางข้อมูลเงินออมสำเร็จ ${updatedCount} คน (ข้าม ${rejectedCount} รายการที่ยอด ≤ 0 หรือไม่ใช่ตัวเลข)`);
      } else {
        toast.success(`วางข้อมูลเงินออมจาก Excel สำเร็จ ${updatedCount} คน`);
      }
    } catch (err: unknown) {
      toast.error('วางข้อมูลไม่สำเร็จ: ' + errMsg(err));
    }
  };

  const handleModalApply = async (records: Array<{ studentId: string; values: Record<string, number | null> }>) => {
    if (!canWrite || !current) return;
    const batch = writeBatch(db);
    let count = 0;
    let rejectedCount = 0;

    for (const rec of records) {
      const s = students.find(st => st.id === rec.studentId);
      if (!s) continue;
      const existingList = todayDepositsOf(s);
      const primary = existingList[0];
      const id = primary?.id || `sv_${classId}_${date}_${s.id}`;
      const amount = rec.values.amount;

      if (amount === null || amount === undefined || !Number.isFinite(amount) || Number.isNaN(amount) || amount <= 0) {
        rejectedCount++;
        continue;
      }

      batch.set(doc(db, 'log_saving', id), {
        id, classLabel: current.label, studentId: s.id, studentCode: s.code || s.id,
        studentName: s.name, amount, date, teacherName: userName,
        createdAt: primary?.createdAt || Date.now(),
      });
      existingList.slice(1).forEach(extra => batch.delete(doc(db, 'log_saving', extra.id)));
      count++;
    }

    if (count === 0) {
      toast.warn('ไม่พบยอดเงินที่ถูกต้อง (จำนวนเงินต้องมากกว่า 0)');
      return;
    }

    try {
      await batch.commit();
      setSavedAt(new Date());
      if (rejectedCount > 0) {
        toast.warn(`บันทึกยอดเงินออม ${count} คน (ข้าม ${rejectedCount} รายการที่ยอด ≤ 0 หรือไม่ใช่ตัวเลข)`);
      } else {
        toast.success(`บันทึกยอดเงินออม ${count} คน เรียบร้อย`);
      }
    } catch (err: unknown) {
      toast.error('บันทึกไม่สำเร็จ: ' + errMsg(err));
    }
  };

  const pasteStudentRows = useMemo(() => {
    return students.map(s => {
      const amt = logs
        .filter(l => {
          const match = (l.studentId || l.studentCode)
            ? sameStudent(l, s)
            : (l.classLabel === current?.label || !l.classLabel) && sameStudent(l, s);
          return match && l.date === date && !isWithdrawal(l);
        })
        .reduce((sum, l) => sum + depositAmount(l), 0);
      return {
        id: s.id,
        code: s.code,
        name: s.name,
        currentValues: {
          amount: amt > 0 ? amt : null,
        },
      };
    });
  }, [students, logs, date, current]);

  const todayTotal = students.reduce((s, st) => s + todayDepositAmountOf(st), 0);
  const monthTotal = students.reduce((s, st) => s + monthBalanceOf(st), 0);
  const allTimeTotal = students.reduce((s, st) => s + balanceOf(st, date), 0);
  const todayWithdrawnTotal = students.reduce((s, st) => s + todayWithdrawalsOf(st).reduce((n, l) => n + withdrawalAmount(l), 0), 0);
  const monthWithdrawnTotal = students.reduce((s, st) => s + monthWithdrawnOf(st), 0);
  const filledCount = students.filter(s => todayDepositAmountOf(s) > 0).length;

  const exportCsv = () => {
    if (!current) return;
    const month = date.slice(0, 7);
    const year = date.slice(0, 4);
    const days = daysInMonth(month);
    const targetClasses = csvScope === 'all' ? availableClasses : [current];

    const sections = targetClasses.map(classItem => {
      const rows = csvPeriod === 'month'
        ? classItem.students.map((s, i) => {
          const row = [String(i + 1), s.code || '', s.name];
          let monthSum = 0;
          days.forEach(d => {
            const dateStr = `${month}-${String(d).padStart(2, '0')}`;
            if (dateStr > date) {
              row.push('-');
              return;
            }
            const amt = logs
              .filter(l => matchesInClass(l, s, classItem.label) && l.date === dateStr && !isWithdrawal(l))
              .reduce((sum, l) => sum + depositAmount(l), 0);
            row.push(amt > 0 ? String(amt) : '-');
            monthSum += amt;
          });
          const monthOut = logs.filter(l => matchesInClass(l, s, classItem.label) && l.date?.startsWith(month) && (!l.date || l.date <= date))
            .reduce((n, l) => n + withdrawalAmount(l), 0);
          row.push(String(monthSum), String(monthOut), String(balanceOfInClass(s, classItem.label, date)));
          return row;
        })
        : classItem.students.map((s, i) => {
          const row = [String(i + 1), s.code || '', s.name];
          let yearSum = 0;
          Array.from({ length: 12 }, (_, idx) => idx + 1).forEach(m => {
            const monthPrefix = `${year}-${String(m).padStart(2, '0')}`;
            const sum = logs
              .filter(l => matchesInClass(l, s, classItem.label) && l.date?.startsWith(monthPrefix) && (!l.date || l.date <= date))
              .reduce((total, log) => total + depositAmount(log), 0);
            row.push(sum > 0 ? String(sum) : '-');
            yearSum += sum;
          });
          const yearOut = logs.filter(l => matchesInClass(l, s, classItem.label) && l.date?.startsWith(year) && (!l.date || l.date <= date))
            .reduce((n, l) => n + withdrawalAmount(l), 0);
          row.push(String(yearSum), String(yearOut), String(balanceOfInClass(s, classItem.label, date)));
          return row;
        });
      return {
        title: `ชั้น ${classItem.label}`,
        headers: csvPeriod === 'month'
          ? ['ที่', 'รหัส', 'ชื่อ-สกุล', ...days.map(String), 'ฝากเดือนนี้', 'ถอนเดือนนี้', `คงเหลือ ณ ${date}`]
          : ['ที่', 'รหัส', 'ชื่อ-สกุล', ...THAI_MONTHS_FULL, 'ฝากปีนี้', 'ถอนปีนี้', `คงเหลือ ณ ${date}`],
        rows: rows.length ? rows : [['-', '-', 'ยังไม่มีรายชื่อนักเรียน']],
      };
    });
    const reportRows = makeSectionedReportRows({
      title: `รายงานออมเงินนักเรียน ${SCHOOL_NAME}`,
      subtitle: csvPeriod === 'month' ? `รายเดือน ${monthLabel(month)}` : `รายปี ${yearLabel(year)}`,
      meta: [['ขอบเขต', csvScope === 'all' ? 'ทุกชั้น' : `ชั้น ${current.label}`], ['ผู้ส่งออก', userName], ['วันที่สร้างไฟล์', new Date().toLocaleString('th-TH')]],
      sections,
      footerRows: [['หมายเหตุ', (csvPeriod === 'month' ? 'ช่องวันที่เป็นจำนวนเงินที่ฝากในวันนั้น' : 'ช่องเดือนเป็นยอดเงินฝากของเดือนนั้น') + ` · คงเหลือคำนวณถึงวันที่ ${date}`]],
    });
    downloadCsvReport(`ออมเงิน_${csvScope === 'all' ? 'ทุกชั้น' : current.label}_${csvPeriod === 'month' ? `รายเดือน_${month}` : `รายปี_${year}`}`, reportRows);
  };

  const [yStr, mStr, dStr] = ISO_DATE_RE.test(date) ? date.split('-') : todayIso().split('-');
  const thaiDateLabel = `${Number(dStr)} ${THAI_MONTHS_FULL[Number(mStr) - 1] || ''} พ.ศ. ${Number(yStr) + 543}`;

  return (
    <div style={{ minHeight: '100vh', background: '#FFF7ED' }}>
      <header className="no-print" style={{ background: `linear-gradient(135deg,${COLOR},#059669)`, color: 'white', padding: '1.2rem 1.25rem' }}>
        <div style={{ maxWidth: 1200, margin: '0 auto', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <Link to="/teacher-hub" style={lnk}><ChevronLeft size={16} />Hub</Link>
          <div style={{ flex: 1, minWidth: 200 }}>
            <div style={{ fontSize: '1.3rem', fontWeight: 900 }}>💰 ระบบออมทรัพย์นักเรียน</div>
            <div style={{ fontSize: '0.78rem', opacity: 0.9 }}>กรอกไว 1 คลิก · วางจาก Excel · พิมพ์แบบฟอร์มราชการ A4 · {userName}</div>
          </div>
          <WordExportButton
            fileName={`รายงานออมทรัพย์_${current?.label || ''}_${date}`}
            selector=".saving-print-doc"
            style={{ background: 'white', color: '#1D4ED8', padding: '6px 12px', fontSize: '0.8rem' }}
          />
          <button type="button" onClick={() => window.print()} style={{ ...btnLogout, background: 'white', color: '#065F46', border: 'none' }}>
            <Printer size={14} /> พิมพ์ฟอร์มราชการ (A4)
          </button>
          <button type="button" onClick={onLogout} style={btnLogout}><LogOut size={12} />ออก</button>
        </div>
      </header>

      <main className="no-print" style={{ maxWidth: 1200, margin: '0 auto', padding: '1.25rem' }}>
        <div style={{ background: 'white', borderRadius: 12, padding: '1rem', marginBottom: 12, display: 'flex', gap: 14, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <div>
            <label style={lbl}>ชั้นเรียน</label>
            <select value={classId} onChange={e => setClassId(e.target.value)} style={inp}>
              {availableClasses.map(c => <option key={c.id} value={c.id}>{c.label} ({c.students.length} คน)</option>)}
            </select>
          </div>
          <QuickDate value={date} onChange={handleDateChange} color={COLOR} />
          <div>
            <label style={lbl}>ช่วง CSV</label>
            <select value={csvPeriod} onChange={e => setCsvPeriod(e.target.value as CsvPeriod)} style={inp}>
              <option value="month">รายเดือน ({monthLabel(date.slice(0, 7))})</option>
              <option value="year">รายปี ({yearLabel(date.slice(0, 4))})</option>
            </select>
          </div>
          <div>
            <label style={lbl}>ขอบเขต CSV</label>
            <select value={csvScope} onChange={e => setCsvScope(e.target.value as CsvScope)} style={inp}>
              <option value="class">ห้องนี้ ({current?.label || '-'})</option>
              <option value="all">ทุกชั้น</option>
            </select>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              disabled={!canWrite}
              onClick={() => setShowPasteModal(true)}
              style={{
                ...btnSecondary,
                background: '#0F172A',
                color: 'white',
                border: 'none',
                opacity: canWrite ? 1 : 0.5,
              }}
            >
              <ClipboardPaste size={14} /> วางจาก Excel
            </button>
            <WordExportButton
              fileName={`รายงานออมทรัพย์_${current?.label || ''}_${date}`}
              selector=".saving-print-doc"
              label="โหลด Word (.docx)"
            />
            <button type="button" onClick={() => window.print()} style={{ ...btnSecondary, background: '#1D4ED8', color: 'white', border: 'none' }}>
              <Printer size={14} /> พิมพ์ใบสรุปออมทรัพย์ (A4)
            </button>
            <button type="button" onClick={exportCsv} style={{ ...btnSecondary, background: COLOR, color: 'white', border: 'none' }}>
              <Download size={14} /> โหลด CSV
            </button>
          </div>
        </div>

        {(!rosterLoaded || !logsLoaded) && (
          <div style={{
            background: '#E0F2FE', border: '1px solid #BAE6FD', color: '#075985',
            borderRadius: 10, padding: '10px 14px', marginBottom: 12, fontSize: '0.84rem', fontWeight: 700,
          }}>
            ⏳ กำลังโหลดข้อมูลรายชื่อและประวัติออมเงินจากระบบ… กรุณารอสักครู่ก่อนแก้ไข
          </div>
        )}

        {/* 1-Click Bulk Fill Bar (only unfilled & non-absent students) */}
        <div style={{
          background: '#ECFDF5', border: '1px solid #A7F3D0', borderRadius: 12,
          padding: '10px 14px', marginBottom: 14, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10,
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800, color: '#065F46', fontSize: '0.84rem' }}>
            <Sparkles size={16} /> ⚡ ทางลัดกรอกเร็ว ({current?.label} · ไม่ทับยอดเดิม · ข้ามคนขาด/ลา):
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {[5, 10, 20].map(amt => (
              <button
                key={amt}
                type="button"
                disabled={!canWrite}
                onClick={() => bulkSetAmountForClass(amt)}
                style={{
                  background: 'white', color: '#047857', border: '1px solid #6EE7B7',
                  borderRadius: 8, padding: '5px 12px', fontWeight: 800, fontSize: '0.78rem',
                  cursor: canWrite ? 'pointer' : 'not-allowed', opacity: canWrite ? 1 : 0.5,
                }}
              >
                ออมทุกคนที่ยังไม่กรอก {amt} ฿
              </button>
            ))}
            <button
              type="button"
              disabled={!canWrite}
              onClick={() => bulkSetAmountForClass(0)}
              style={{
                background: '#FEF2F2', color: '#DC2626', border: '1px solid #FECACA',
                borderRadius: 8, padding: '5px 12px', fontWeight: 700, fontSize: '0.78rem',
                cursor: canWrite ? 'pointer' : 'not-allowed', opacity: canWrite ? 1 : 0.5,
              }}
            >
              ล้างยอดวันนี้
            </button>
          </div>
        </div>

        {/* Stats */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10, marginBottom: 14 }}>
          <Stat label="ออมวันนี้" value={`${todayTotal.toLocaleString('th-TH')} ฿`} color={COLOR} sub={`${filledCount}/${students.length} คน`} />
          <Stat label="ฝากเดือนนี้" value={`${monthTotal.toLocaleString('th-TH')} ฿`} color="#0284C7" />
          <Stat label="ถอนเดือนนี้" value={`${monthWithdrawnTotal.toLocaleString('th-TH')} ฿`} color="#DC2626" sub={todayWithdrawnTotal ? `วันนี้ ${todayWithdrawnTotal.toLocaleString('th-TH')} ฿` : undefined} />
          <Stat label="ยอดคงเหลือห้องนี้" value={`${allTimeTotal.toLocaleString('th-TH')} ฿`} color="#3B82F6" />
          <Stat label="เฉลี่ยสะสมต่อคน" value={`${students.length ? Math.round(allTimeTotal / students.length).toLocaleString('th-TH') : 0} ฿`} color="#A855F7" />
        </div>

        {savedAt && <div style={{ fontSize: '0.78rem', color: '#10B981', fontWeight: 700, marginBottom: 8 }}>✓ บันทึกอัตโนมัติล่าสุด: {savedAt.toLocaleTimeString('th-TH')}</div>}

        {students.length === 0 ? (
          <div style={{ background: 'white', padding: '3rem', textAlign: 'center', color: '#94A3B8', borderRadius: 12 }}>
            {!rosterLoaded ? 'กำลังโหลดรายชื่อนักเรียน…' : 'ยังไม่มีรายชื่อในชั้นนี้'}
          </div>
        ) : (
          <div style={{ background: 'white', borderRadius: 12, overflow: 'hidden', border: '1px solid #E2E8F0' }}>
            <div style={{ overflowX: 'auto' }}>
              <table className="saving-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.88rem' }}>
                <thead>
                  <tr style={{ background: 'linear-gradient(135deg,#0F172A,#1E3A8A)', color: 'white' }}>
                    <th style={th}>เลขที่</th>
                    <th style={th}>รหัส</th>
                    <th className="saving-sticky-name" style={{ ...th, textAlign: 'left', position: 'sticky', left: 0, background: '#0F172A', zIndex: 3, boxShadow: '2px 0 4px rgba(0,0,0,0.12)' }}>ชื่อ-สกุล</th>
                    <th style={th}>💰 ออมวันนี้ (฿)</th>
                    <th style={th}>⚡ กดเพิ่มด่วน (1 คลิก)</th>
                    <th style={th}>📅 ฝากเดือนนี้ (฿)</th>
                    <th style={th}>💸 ถอน (฿)</th>
                    <th style={th}>📊 คงเหลือ (฿)</th>
                  </tr>
                </thead>
                <tbody>
                  {students.map((s, i) => {
                    const curAmt = todayDepositAmountOf(s);
                    const hasTodayDeposit = curAmt > 0;
                    const mBal = monthBalanceOf(s);
                    const bal = balanceOf(s, date);
                    const attSt = attStatusOf(s.id);
                    const isBusy = !!busyIds[s.id] || !canWrite;
                    const rowBg = i % 2 ? '#FFFFFF' : '#F8FAFC';
                    return (
                      <tr key={s.id} style={{ borderBottom: '1px solid #F1F5F9', background: rowBg }}>
                        <td style={td}>{i + 1}</td>
                        <td style={{ ...td, fontSize: '0.78rem', color: '#64748B', fontWeight: 700 }}>{s.code}</td>
                        <td className="saving-sticky-name" style={{ ...td, textAlign: 'left', fontWeight: 700, position: 'sticky', left: 0, background: rowBg, zIndex: 1, boxShadow: '2px 0 4px rgba(15,23,42,0.06)' }}>
                          <span>{s.emoji} {s.name}</span>
                          {(attSt === 'absent' || attSt === 'leave') && (
                            <span style={{
                              marginLeft: 6,
                              display: 'inline-block',
                              padding: '1px 6px',
                              borderRadius: 999,
                              fontSize: '0.68rem',
                              fontWeight: 800,
                              background: attSt === 'absent' ? '#FEE2E2' : '#FEF3C7',
                              color: attSt === 'absent' ? '#B91C1C' : '#B45309',
                              verticalAlign: 'middle',
                            }}>
                              {attSt === 'absent' ? 'ขาด' : 'ลา'}
                            </span>
                          )}
                        </td>
                        <td style={td}>
                          <input
                            type="number"
                            min={0}
                            step={1}
                            key={`amt_${classId}_${date}_${s.id}_${hasTodayDeposit ? curAmt : ''}`}
                            defaultValue={hasTodayDeposit ? curAmt : ''}
                            disabled={isBusy}
                            onPaste={ev => handleDirectPaste(ev, i)}
                            onBlur={ev => {
                              const target = ev.currentTarget;
                              const prevDisplay = hasTodayDeposit ? String(curAmt) : '';
                              const raw = target.value.trim();
                              const nextVal = raw === '' ? undefined : Number(raw);
                              if (nextVal !== undefined && (!Number.isFinite(nextVal) || Number.isNaN(nextVal) || nextVal < 0)) {
                                toast.warn('จำนวนเงินต้องมากกว่า 0');
                                target.value = prevDisplay;
                                return;
                              }
                              if ((nextVal ?? 0) === curAmt) return;
                              void updateAmount(s, nextVal).then(ok => {
                                if (!ok && target) target.value = prevDisplay;
                              });
                            }}
                            placeholder="0"
                            title="สามารถกด Ctrl+V เพื่อวางยอดเงินจาก Excel ได้"
                            style={{ ...inpNum, width: 84, fontWeight: 800, color: hasTodayDeposit ? COLOR : '#94A3B8', borderColor: hasTodayDeposit ? '#10B981' : '#CBD5E1', opacity: isBusy ? 0.6 : 1 }}
                          />
                        </td>
                        <td style={td}>
                          <div style={{ display: 'inline-flex', gap: 4 }}>
                            {[5, 10, 20, 50].map(add => (
                              <button
                                key={add}
                                type="button"
                                disabled={isBusy}
                                onClick={() => updateAmount(s, curAmt + add)}
                                style={{
                                  padding: '3px 8px', borderRadius: 6, border: '1px solid #A7F3D0',
                                  background: '#ECFDF5', color: '#047857', fontWeight: 800, fontSize: '0.74rem',
                                  cursor: isBusy ? 'wait' : 'pointer', opacity: isBusy ? 0.5 : 1,
                                }}
                              >
                                +{add}
                              </button>
                            ))}
                            {curAmt > 0 && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => updateAmount(s, undefined)}
                                style={{
                                  padding: '3px 7px', borderRadius: 6, border: '1px solid #FECACA',
                                  background: '#FEF2F2', color: '#DC2626', fontWeight: 700, fontSize: '0.72rem',
                                  cursor: isBusy ? 'wait' : 'pointer', opacity: isBusy ? 0.5 : 1,
                                }}
                              >
                                ล้าง
                              </button>
                            )}
                          </div>
                        </td>
                        <td style={{ ...td, fontWeight: 700, color: mBal > 0 ? '#0284C7' : '#94A3B8' }}>
                          {mBal.toLocaleString('th-TH')}
                        </td>
                        <td style={td}>
                          <div style={{ display: 'inline-flex', gap: 4, flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center' }}>
                            {todayWithdrawalsOf(s).map(l => (
                              <button key={l.id} type="button" disabled={isBusy} onClick={() => cancelWithdrawal(l, s)} title="กดเพื่อยกเลิกการถอนนี้"
                                style={{ padding: '2px 7px', borderRadius: 6, border: '1px solid #FECACA', background: '#FEF2F2', color: '#B91C1C', fontWeight: 800, fontSize: '0.74rem', cursor: isBusy ? 'wait' : 'pointer', opacity: isBusy ? 0.5 : 1 }}>
                                −{Number(l.amount).toLocaleString('th-TH')} ✕
                              </button>
                            ))}
                            <button type="button" onClick={() => withdraw(s)} disabled={bal <= 0 || isBusy}
                              style={{ padding: '3px 9px', borderRadius: 6, border: '1px solid #FCA5A5', background: 'white', color: bal > 0 && !isBusy ? '#DC2626' : '#CBD5E1', fontWeight: 800, fontSize: '0.74rem', cursor: bal > 0 && !isBusy ? 'pointer' : 'not-allowed' }}>
                              ถอน
                            </button>
                          </div>
                        </td>
                        <td style={{ ...td, fontWeight: 800, color: bal > 0 ? '#3B82F6' : '#94A3B8' }}>
                          {bal.toLocaleString('th-TH')}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr style={{ background: '#F0FDF4', fontWeight: 900, borderTop: '2px solid #A7F3D0' }}>
                    <td colSpan={3} style={{ ...td, textAlign: 'right' }}>รวมทั้งสิ้น ({students.length} คน)</td>
                    <td style={{ ...td, color: COLOR, fontSize: '1rem' }}>{todayTotal.toLocaleString('th-TH')} ฿</td>
                    <td style={td}>—</td>
                    <td style={{ ...td, color: '#0284C7', fontSize: '1rem' }}>{monthTotal.toLocaleString('th-TH')} ฿</td>
                    <td style={{ ...td, color: '#DC2626', fontSize: '0.9rem' }}>{todayWithdrawnTotal ? `−${todayWithdrawnTotal.toLocaleString('th-TH')} ฿ วันนี้` : '—'}</td>
                    <td style={{ ...td, color: '#3B82F6', fontSize: '1rem' }}>{allTimeTotal.toLocaleString('th-TH')} ฿</td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <div style={{ padding: '10px 14px', background: '#FFF7ED', fontSize: '0.78rem', color: '#7C2D12' }}>
              💡 คลิกปุ่ม <b>+5 / +10 / +20</b> เพื่อบวกยอดออมได้ทันที หรือพิมพ์ตัวเลขแล้วกด Tab = <b>บันทึกอัตโนมัติ</b>
            </div>
          </div>
        )}

        <ExcelPasteModal
          isOpen={showPasteModal}
          onClose={() => setShowPasteModal(false)}
          title={`📋 วางยอดเงินออมจาก Excel (ห้อง ${current?.label || ''})`}
          subtitle="คัดลอกเซลล์ยอดเงินจาก Excel แล้วนำมาวางเพื่อบันทึกทั้งห้องพร้อมกัน"
          themeColor={COLOR}
          students={pasteStudentRows}
          columns={[
            { key: 'amount', label: 'ยอดออมวันนี้', unit: '฿', min: 1, placeholder: '0' },
          ]}
          onApply={handleModalApply}
        />
      </main>

      {/* ─── OFFICIAL GOVERNMENT PRINT FORM (A4 PORTRAIT, left 3cm right 2cm, TH Sarabun 16pt) ─── */}
      <OfficialDocument className="saving-print-doc" style={{ display: 'none' }}>
        <OfficialHeader
          title="แบบรายงานการออมทรัพย์นักเรียนตามโครงการส่งเสริมการออมตามหลักปรัชญาของเศรษฐกิจพอเพียง"
          lines={[`ระดับชั้น ${current?.fullClassName || current?.label || '-'}   ข้อมูล ณ วันที่ ${thaiDateLabel}`]}
        />

        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '14pt' }}>
          <thead>
            <tr>
              <th style={{ ...officialTh, width: '7%' }}>เลขที่</th>
              <th style={{ ...officialTh, width: '14%' }}>รหัสประจำตัว</th>
              <th style={{ ...officialTh, width: '33%', textAlign: 'left', paddingLeft: 8 }}>ชื่อ - นามสกุล</th>
              <th style={{ ...officialTh, width: '11%' }}>ฝากวันนี้<br />(บาท)</th>
              <th style={{ ...officialTh, width: '12%' }}>ฝากเดือนนี้<br />(บาท)</th>
              <th style={{ ...officialTh, width: '11%' }}>ถอนเดือนนี้<br />(บาท)</th>
              <th style={{ ...officialTh, width: '12%' }}>คงเหลือ<br />(บาท)</th>
            </tr>
          </thead>
          <tbody>
            {students.map((s, i) => {
              const curAmt = todayDepositAmountOf(s);
              const mBal = monthBalanceOf(s);
              const bal = balanceOf(s, date);
              return (
                <tr key={s.id}>
                  <td style={officialTd}>{i + 1}</td>
                  <td style={officialTd}>{s.code || '-'}</td>
                  <td style={{ ...officialTdLeft, paddingLeft: 8 }}>{s.name}</td>
                  <td style={officialTd}>{curAmt > 0 ? curAmt.toLocaleString('th-TH') : '-'}</td>
                  <td style={officialTd}>{mBal > 0 ? mBal.toLocaleString('th-TH') : '-'}</td>
                  <td style={officialTd}>{monthWithdrawnOf(s) > 0 ? monthWithdrawnOf(s).toLocaleString('th-TH') : '-'}</td>
                  <td style={{ ...officialTd, fontWeight: 700 }}>{bal !== 0 ? bal.toLocaleString('th-TH') : '-'}</td>
                </tr>
              );
            })}
            <tr className="shade" style={{ fontWeight: 700, background: SHADE }}>
              <td colSpan={3} style={{ ...officialTd, textAlign: 'right', paddingRight: 10 }}>
                รวมทั้งสิ้น ({students.length} คน)
              </td>
              <td style={officialTd}>{todayTotal.toLocaleString('th-TH')}</td>
              <td style={officialTd}>{monthTotal.toLocaleString('th-TH')}</td>
              <td style={officialTd}>{monthWithdrawnTotal.toLocaleString('th-TH')}</td>
              <td style={officialTd}>{allTimeTotal.toLocaleString('th-TH')}</td>
            </tr>
          </tbody>
        </table>

        <SignatureBlock signers={[
          { role: 'ครูประจำชั้น', name: current?.homeroomTeacher || userName || '', position: `ครูประจำชั้น${current?.label ? ` ${current.label}` : ''}` },
          DIRECTOR_SIGNER,
        ]} />
      </OfficialDocument>

      <style>{`
        .saving-sticky-name {
          min-width: 170px;
          max-width: 240px;
        }
        @media (max-width: 640px) {
          .saving-sticky-name {
            min-width: 115px !important;
            max-width: 150px !important;
            width: 132px;
            font-size: 0.78rem !important;
            padding: 6px 6px !important;
            white-space: normal;
            word-break: break-word;
            line-height: 1.25;
          }
          .saving-table td, .saving-table th {
            padding: 6px 6px !important;
          }
        }
        @media print {
          @page { size: A4 portrait; margin: 20mm 20mm 20mm 30mm; }
          body { background: white !important; }
          .no-print { display: none !important; }
          .saving-print-doc { display: block !important; }
        }
      `}</style>
    </div>
  );
}

function Stat({ label, value, color, sub }: { label: string; value: string; color: string; sub?: string }) {
  return <div style={{ background: 'white', padding: 12, borderRadius: 10, textAlign: 'center', borderTop: `3px solid ${color}` }}>
    <div style={{ fontSize: '1.4rem', fontWeight: 900, color }}>{value}</div>
    <div style={{ fontSize: '0.78rem', color: '#64748B', fontWeight: 700 }}>{label}</div>
    {sub && <div style={{ fontSize: '0.7rem', color: '#94A3B8' }}>{sub}</div>}
  </div>;
}

const lnk: React.CSSProperties = { color: 'white', display: 'inline-flex', alignItems: 'center', gap: 4, textDecoration: 'none', fontSize: '0.85rem', opacity: 0.9 };
const inp: React.CSSProperties = { padding: '8px 12px', borderRadius: 8, border: '1px solid #E2E8F0', fontSize: '0.9rem' };
const inpNum: React.CSSProperties = { padding: '6px 10px', borderRadius: 6, border: '1px solid #E2E8F0', fontSize: '0.9rem', textAlign: 'center' };
const lbl: React.CSSProperties = { display: 'block', fontSize: '0.78rem', color: '#64748B', marginBottom: 4, fontWeight: 700 };
const btnLogout: React.CSSProperties = { background: 'rgba(255,255,255,0.2)', color: 'white', border: '1px solid rgba(255,255,255,0.4)', padding: '6px 12px', borderRadius: 8, fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4 };
const btnSecondary: React.CSSProperties = { background: 'white', color: '#475569', border: '1px solid #E2E8F0', borderRadius: 8, padding: '8px 14px', fontWeight: 700, fontSize: '0.85rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 };
const th: React.CSSProperties = { padding: '10px 12px', fontWeight: 800, fontSize: '0.8rem', textAlign: 'center' };
const td: React.CSSProperties = { padding: '8px 10px', textAlign: 'center' };
