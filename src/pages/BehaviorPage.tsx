import { useState, useMemo, useEffect, useRef } from 'react';
import { arrayUnion, doc, onSnapshot, runTransaction, setDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { sameStudent } from '../utils/studentKey';
import { useSchoolRoster, type UnifiedClassRoster } from '../utils/useSchoolRoster';
import {
  ShieldAlert, Award, PlusCircle, MinusCircle, Printer, Download,
  Search, History, FileWarning, ArrowLeft, Trash2, CheckCircle2,
  Edit3, X, Copy, Users,
} from 'lucide-react';
import SmartSchoolLayout from '../components/SmartSchoolLayout';
import TeacherLoginGate from '../components/TeacherLoginGate';
import { useTeacherAuth, type Role } from '../utils/teacherAuth';
import { useFirestoreAuthed } from '../utils/useSignedIn';
import { downloadCsvReport } from '../utils/csvReport';
import { SCHOOL_NAME, SCHOOL_AFFILIATION, DIRECTOR_NAME } from '../config/siteLinks';
import { OfficialHeader, SignatureBlock, WordExportButton } from '../components/print/Official';
import { DIRECTOR_SIGNER, OFFICIAL_DATE_LINE, OFFICIAL_DOTS } from '../components/print/officialStyles';
import { useStaffScope } from '../utils/staffScope';
import { todayIso } from '../utils/dates';

const STORAGE_KEY = 'kmd_behavior_logs_v2_dmc';

export interface BehaviorLogEntry {
  id: string;
  studentCode: string;
  studentId?: string;      // student_xxxx (older entries have only studentCode)
  studentName: string;
  classId: string;
  classLabel: string;
  date: string;
  type: 'add' | 'deduct';
  points: number; // positive number, e.g. 5 or 10
  reason: string;
  teacher: string;
  createdAt: number;
}

const DEDUCT_PRESETS = [
  { label: '⏰ มาเรียนสายเกินเวลาเข้าแถวเคารพธงชาติ', points: 3 },
  { label: '👕 แต่งกาย / ทรงผม / เล็บ ผิดระเบียบโรงเรียน', points: 5 },
  { label: '🧹 ไม่ปฏิบัติเวรทำความสะอาดเขตพื้นที่รับผิดชอบ', points: 5 },
  { label: '📚 ไม่ส่งงานตามกำหนด / ไม่นำอุปกรณ์การเรียนมา', points: 3 },
  { label: '📵 หนีเรียน / ออกนอกห้องเรียนโดยไม่ขออนุญาต', points: 10 },
  { label: '🗣️ พูดจาไม่สุภาพ / ล้อเลียนหรือแกล้งเพื่อน', points: 10 },
  { label: '⚠️ ทะเลาะวิวาท / ทำลายทรัพย์สินของโรงเรียน', points: 20 },
];

const ADD_PRESETS = [
  { label: '🌟 ช่วยเหลืองานครูอาจารย์ด้วยความเต็มใจ (จิตอาสา)', points: 5 },
  { label: '🧹 บำเพ็ญประโยชน์ / ดูแลความสะอาดเขตพื้นที่ดีเด่น', points: 5 },
  { label: '🙏 มีสัมมาคารวะ แต่งกายถูกระเบียบเป็นแบบอย่างที่ดี', points: 3 },
  { label: '💎 เก็บสิ่งของหรือเงินได้แล้วนำส่งคืนเจ้าของ (ซื่อสัตย์สุจริต)', points: 10 },
  { label: '🏆 สร้างชื่อเสียงให้โรงเรียน / เป็นผู้นำกิจกรรมนักเรียน', points: 10 },
];

type PrintDocMode = 'none' | 'warning' | 'award' | 'class_summary';

function currentAcademicYearThai(): number {
  const now = new Date();
  const ceYear = now.getMonth() + 1 >= 5 ? now.getFullYear() : now.getFullYear() - 1;
  return ceYear + 543;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* fallback below */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export default function BehaviorPage() {
  const auth = useTeacherAuth();
  if (!auth.authed) {
    return (
      <TeacherLoginGate
        title="🛡️ ระบบคะแนนความประพฤติ (กิจการนักเรียน)"
        subtitle="บันทึกตัด-เพิ่มคะแนนพฤติกรรม สรุปแต้มอัตโนมัติ และพิมพ์ใบเตือน/เกียรติบัตรความดี"
      />
    );
  }
  return <BehaviorContent userName={auth.name} role={auth.role} />;
}

function BehaviorContent({ userName, role }: { userName: string; role: Role }) {
  const { classes: allRosterClasses, loaded: rosterLoaded } = useSchoolRoster();
  // a teacher sees and changes only the classes they are homeroom teacher of; admins see every class
  const staffScope = useStaffScope({ role, name: userName, authed: true }, allRosterClasses);
  const unifiedRosters = useMemo(() => allRosterClasses.filter(c => staffScope.canManageClass(c)), [allRosterClasses, staffScope]);
  const [selectedClassId, setSelectedClassId] = useState<string>('');
  const [search, setSearch] = useState<string>('');
  const [logs, setLogs] = useState<BehaviorLogEntry[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw !== null) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed as BehaviorLogEntry[];
      }
    } catch { /* ignore */ }
    return []; // nothing cached yet: wait for Firestore, never show made-up entries
  });

  // Single Action Modal state
  const [modalStudent, setModalStudent] = useState<{
    id: string;
    code: string;
    name: string;
    no: number;
    mode: 'add' | 'deduct';
  } | null>(null);

  // Bulk Select + Bulk Modal state
  const [selectedStudentIds, setSelectedStudentIds] = useState<Set<string>>(() => new Set());
  const [bulkMode, setBulkMode] = useState<'add' | 'deduct' | null>(null);

  const [customReason, setCustomReason] = useState<string>('');
  const [customPoints, setCustomPoints] = useState<number>(5);
  const [logDate, setLogDate] = useState<string>(todayIso);
  const [toast, setToast] = useState<{ text: string; error?: boolean } | null>(null);
  const [saving, setSaving] = useState<boolean>(false);
  const savingRef = useRef<boolean>(false);
  const logsRef = useRef<BehaviorLogEntry[]>(logs);
  const toastTimerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    logsRef.current = logs;
  }, [logs]);

  const showToast = (text: string, error = false) => {
    setToast({ text, error });
    if (toastTimerRef.current !== undefined) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), error ? 3500 : 2800);
  };

  useEffect(() => () => {
    if (toastTimerRef.current !== undefined) window.clearTimeout(toastTimerRef.current);
  }, []);

  // Edit and Delete Confirmation state
  const [editingLog, setEditingLog] = useState<BehaviorLogEntry | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  // Print Document state
  const [printMode, setPrintMode] = useState<PrintDocMode>('none');
  const [printStudentCode, setPrintStudentCode] = useState<string | null>(null);

  const firestoreAuthed = useFirestoreAuthed();
  // Subscribe to Firestore config/behavior_logs if available
  useEffect(() => {
    if (!firestoreAuthed) return;
    return onSnapshot(doc(db, 'config', 'behavior_logs'), snap => {
      if (snap.exists()) {
        const data = snap.data() as { logs?: BehaviorLogEntry[] };
        if (Array.isArray(data.logs)) {
          setLogs(data.logs);
          try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(data.logs));
          } catch { /* ignore */ }
        }
      }
    }, err => {
      console.error('BehaviorPage: failed to load behavior_logs', err);
      showToast('⚠️ โหลดข้อมูลพฤติกรรมไม่สำเร็จ (ใช้ข้อมูลล่าสุดในเครื่อง)', true);
    });
  }, [firestoreAuthed]);

  const BEHAVIOR_DOC = doc(db, 'config', 'behavior_logs');

  // Add/remove entries using arrayUnion / arrayRemove so concurrent teachers never lose each other's records
  const saveAddOrRemove = async (
    remove: BehaviorLogEntry | null,
    adds: BehaviorLogEntry[],
  ): Promise<boolean> => {
    if (savingRef.current) return false;
    savingRef.current = true;
    setSaving(true);
    const prevLogs = logsRef.current;
    const addIds = new Set(adds.map(a => a.id));
    const without = remove ? prevLogs.filter(l => l.id !== remove.id) : prevLogs;
    const nextLogs = adds.length > 0 ? [...adds, ...without.filter(l => !addIds.has(l.id))] : without;

    logsRef.current = nextLogs;
    setLogs(nextLogs);
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(nextLogs)); } catch { /* ignore */ }

    try {
      if (adds.length > 0) {
        await setDoc(BEHAVIOR_DOC, { logs: arrayUnion(...adds), updatedAt: Date.now() }, { merge: true });
      } else if (remove) {
        // Use atomic transaction filtering by id so legacy/mutated fields never break arrayRemove matching
        await runTransaction(db, async tx => {
          const snap = await tx.get(BEHAVIOR_DOC);
          if (!snap.exists()) return;
          const remoteLogs = Array.isArray(snap.data()?.logs) ? (snap.data().logs as BehaviorLogEntry[]) : [];
          const filtered = remoteLogs.filter(l => l.id !== remove.id);
          tx.set(BEHAVIOR_DOC, { logs: filtered, updatedAt: Date.now() }, { merge: true });
        });
      }
      return true;
    } catch (err) {
      console.error('Failed to save behavior log to Firestore:', err);
      logsRef.current = prevLogs;
      setLogs(prevLogs);
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(prevLogs)); } catch { /* ignore */ }
      showToast('บันทึกไม่สำเร็จ — ตรวจสอบอินเทอร์เน็ตแล้วลองใหม่', true);
      return false;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const currentClass = useMemo<UnifiedClassRoster | undefined>(
    () =>
      unifiedRosters.find(c => c.classId === selectedClassId || c.acadId === selectedClassId) ||
      unifiedRosters[8] ||
      unifiedRosters[0],
    [unifiedRosters, selectedClassId]
  );

  // Compute behavior summary per student (base 100 points) — All students in class (unfiltered)
  const allClassBehaviorList = useMemo(() => {
    if (!currentClass) return [];
    return currentClass.students.map(st => {
      const stLogs = logs.filter(l => sameStudent(l, st));
      const added = stLogs.filter(l => l.type === 'add').reduce((s, l) => s + l.points, 0);
      const deducted = stLogs.filter(l => l.type === 'deduct').reduce((s, l) => s + l.points, 0);
      const netScore = 100 + added - deducted;
      let statusLabel = 'ปกติ (ความประพฤติดี)';
      let statusColor = '#0284C7';
      let statusBg = '#E0F2FE';

      if (netScore > 100) {
        statusLabel = `ดีเยี่ยม (คนดีศรี${SCHOOL_NAME.replace('โรงเรียนบ้าน', '').replace('โรงเรียน', '')})`;
        statusColor = '#15803D';
        statusBg = '#DCFCE7';
      } else if (netScore < 70) {
        statusLabel = 'ต้องเชิญผู้ปกครอง / ทัณฑ์บน';
        statusColor = '#B91C1C';
        statusBg = '#FEE2E2';
      } else if (netScore < 85) {
        statusLabel = 'เฝ้าระวัง (ตักเตือนครั้งที่ 1)';
        statusColor = '#B45309';
        statusBg = '#FEF3C7';
      }

      return {
        ...st,
        added,
        deducted,
        netScore,
        statusLabel,
        statusColor,
        statusBg,
        logs: stLogs.sort((a, b) => b.createdAt - a.createdAt),
      };
    });
  }, [currentClass, logs]);

  const studentBehaviorList = useMemo(() => {
    const q = search.trim();
    if (!q) return allClassBehaviorList;
    return allClassBehaviorList.filter(st => st.name.includes(q) || st.code.includes(q));
  }, [allClassBehaviorList, search]);

  // Keep only selections belonging to the currently active class
  const activeSelectedIds = useMemo(() => {
    const valid = new Set(allClassBehaviorList.map(s => s.id));
    const filtered = new Set<string>();
    selectedStudentIds.forEach(id => { if (valid.has(id)) filtered.add(id); });
    return filtered;
  }, [selectedStudentIds, allClassBehaviorList]);

  const allVisibleSelected = studentBehaviorList.length > 0 && studentBehaviorList.every(s => activeSelectedIds.has(s.id));

  const toggleSelectStudent = (id: string) => {
    setSelectedStudentIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAllVisible = () => {
    setSelectedStudentIds(prev => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        studentBehaviorList.forEach(s => next.delete(s.id));
      } else {
        studentBehaviorList.forEach(s => next.add(s.id));
      }
      return next;
    });
  };

  // Only show/edit/delete recent logs of classes this user is allowed to manage
  const visibleLogs = useMemo(
    () =>
      logs
        .filter(l => staffScope.canManageClass(l.classId) || staffScope.canManageClass(l.classLabel))
        .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)),
    [logs, staffScope]
  );

  const handleRecordPoint = async (reason: string, points: number, type: 'add' | 'deduct') => {
    if (savingRef.current || !modalStudent || !currentClass || !reason.trim()) return;
    const entry: BehaviorLogEntry = {
      id: `beh_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      studentCode: modalStudent.code,
      studentId: modalStudent.id,
      studentName: modalStudent.name,
      classId: currentClass.classId,
      classLabel: currentClass.label,
      date: logDate || todayIso(),
      type,
      points: Math.max(1, Math.abs(Number(points) || 5)),
      reason: reason.trim(),
      teacher: userName || currentClass.homeroomTeacher || 'ครูเวรประจำวัน',
      createdAt: Date.now(),
    };
    const ok = await saveAddOrRemove(null, [entry]);
    if (!ok) return;
    setModalStudent(null);
    setCustomReason('');
    showToast(
      type === 'add'
        ? `เพิ่มคะแนนความดี +${entry.points} ให้ ${modalStudent.name} แล้ว`
        : `บันทึกตัดคะแนน -${entry.points} (${modalStudent.name}) แล้ว`
    );
  };

  const handleBulkRecordPoint = async (reason: string, points: number, type: 'add' | 'deduct') => {
    if (savingRef.current || !bulkMode || !currentClass || !reason.trim()) return;
    const targets = allClassBehaviorList.filter(s => activeSelectedIds.has(s.id));
    if (targets.length === 0) return;
    const now = Date.now();
    const pts = Math.max(1, Math.abs(Number(points) || 5));
    const entries: BehaviorLogEntry[] = targets.map((st, idx) => ({
      id: `beh_${now}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
      studentCode: st.code,
      studentId: st.id,
      studentName: st.name,
      classId: currentClass.classId,
      classLabel: currentClass.label,
      date: logDate || todayIso(),
      type,
      points: pts,
      reason: reason.trim(),
      teacher: userName || currentClass.homeroomTeacher || 'ครูเวรประจำวัน',
      createdAt: now + idx,
    }));
    const ok = await saveAddOrRemove(null, entries);
    if (!ok) return;
    setBulkMode(null);
    setCustomReason('');
    setSelectedStudentIds(new Set());
    showToast(
      type === 'add'
        ? `เพิ่มความดี +${pts} ให้ ${entries.length} คนพร้อมกันแล้ว`
        : `บันทึกตัดคะแนน -${pts} ให้ ${entries.length} คนพร้อมกันแล้ว`
    );
  };

  const handleDeleteLog = async (id: string) => {
    if (savingRef.current) return;
    const old = logsRef.current.find(l => l.id === id);
    if (!old) return;
    if (!staffScope.canManageClass(old.classId) && !staffScope.canManageClass(old.classLabel)) {
      showToast('ไม่มีสิทธิ์ลบรายการของห้องเรียนอื่น', true);
      setDeleteConfirmId(null);
      return;
    }
    const ok = await saveAddOrRemove(old, []);
    if (!ok) return;
    setDeleteConfirmId(null);
    showToast('ลบรายการประวัติความประพฤติเรียบร้อย');
  };

  // Use Firestore runTransaction for atomic update (eliminates arrayRemove/arrayUnion duplicate risk)
  const handleUpdateLog = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingRef.current || !editingLog) return;
    const trimmedReason = editingLog.reason.trim();
    if (!trimmedReason) {
      showToast('กรุณาระบุเหตุผล / รายละเอียดพฤติกรรมก่อนบันทึก', true);
      return;
    }
    const old = logsRef.current.find(l => l.id === editingLog.id);
    if (old && !staffScope.canManageClass(old.classId) && !staffScope.canManageClass(old.classLabel)) {
      showToast('ไม่มีสิทธิ์แก้ไขรายการของห้องเรียนอื่น', true);
      setEditingLog(null);
      return;
    }

    const updated: BehaviorLogEntry = {
      ...editingLog,
      reason: trimmedReason,
      points: Math.max(1, Math.min(100, Math.abs(Number(editingLog.points) || 1))),
      date: editingLog.date || todayIso(),
    };

    savingRef.current = true;
    setSaving(true);
    const prevLogs = logsRef.current;
    const optimistic = prevLogs.some(l => l.id === updated.id)
      ? prevLogs.map(l => (l.id === updated.id ? updated : l))
      : [updated, ...prevLogs];
    logsRef.current = optimistic;
    setLogs(optimistic);
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(optimistic)); } catch { /* ignore */ }

    try {
      await runTransaction(db, async tx => {
        const snap = await tx.get(BEHAVIOR_DOC);
        const existingLogs = snap.exists() && Array.isArray(snap.data().logs)
          ? (snap.data().logs as BehaviorLogEntry[])
          : [];
        const exists = existingLogs.some(l => l.id === updated.id);
        const nextServerLogs = exists
          ? existingLogs.map(l => (l.id === updated.id ? updated : l))
          : [updated, ...existingLogs];
        tx.set(BEHAVIOR_DOC, { logs: nextServerLogs, updatedAt: Date.now() }, { merge: true });
      });
      const studentName = updated.studentName;
      setEditingLog(null);
      showToast(`อัปเดตประวัติความประพฤติของ ${studentName} แล้ว`);
    } catch (err) {
      console.error('Failed to update behavior log via transaction:', err);
      logsRef.current = prevLogs;
      setLogs(prevLogs);
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(prevLogs)); } catch { /* ignore */ }
      showToast('แก้ไขไม่สำเร็จ — ตรวจสอบอินเทอร์เน็ตแล้วลองใหม่', true);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  // Open print preview cleanly without auto-calling window.print()
  const openPrintPreview = (mode: PrintDocMode, studentCode?: string) => {
    setPrintMode(mode);
    setPrintStudentCode(studentCode || null);
  };

  const handleCopyParentLine = async (st: BehaviorPrintStudent) => {
    if (!currentClass) return;
    const greeting = st.guardianName && st.guardianName !== '-'
      ? `เรียน ท่านผู้ปกครอง ${st.guardianName} (${st.guardianRelation || 'ผู้ปกครอง'})`
      : 'เรียน ท่านผู้ปกครอง';
    const recentLines = st.logs.slice(0, 3).map(l =>
      `- ${fmtThai(l.date)}: ${l.reason} (${l.type === 'add' ? `+${l.points}` : `-${l.points}`} คะแนน)`
    );
    const body = [
      `📋 แจ้งข้อมูลคะแนนความประพฤติ — ${SCHOOL_NAME}`,
      greeting,
      `นักเรียน: ${st.name} ชั้น ${currentClass.label} (เลขที่ ${st.no ?? '-'})`,
      `คะแนนความประพฤติปัจจุบัน: ${st.netScore} คะแนน (ความดี +${st.added} / ถูกหัก -${st.deducted})`,
      `สถานะ: ${st.statusLabel}`,
      ...(recentLines.length > 0 ? ['ประวัติล่าสุด:', ...recentLines] : ['ยังไม่มีประวัติการถูกหักคะแนน']),
      `จึงเรียนมาเพื่อโปรดทราบและร่วมดูแลช่วยเหลือนักเรียนต่อไป`,
      `ครูประจำชั้น: ${currentClass.homeroomTeacher || userName}`,
    ].join('\n');

    const ok = await copyTextToClipboard(body);
    if (ok) {
      showToast(`📋 คัดลอกข้อความแจ้งผู้ปกครองของ ${st.name} แล้ว (วางส่ง LINE ได้เลย)`);
    } else {
      showToast('❌ คัดลอกข้อความไม่สำเร็จ กรุณาลองใหม่', true);
    }
  };

  const exportBehaviorCsv = () => {
    if (!currentClass) return;
    const rows: Array<Array<string | number>> = [
      [`รายงานสรุปคะแนนความประพฤตินักเรียน ${SCHOOL_NAME}`],
      [`ระดับชั้น: ${currentClass.fullClassName} (${currentClass.label})`, `ครูประจำชั้น: ${currentClass.homeroomTeacher}`],
      [],
      ['เลขที่', 'รหัสนักเรียน', 'ชื่อ-นามสกุล', 'ชื่อผู้ปกครอง (DMC)', 'คะแนนตั้งต้น', 'คะแนนความดีสะสม (+)', 'คะแนนที่ถูกตัด (-)', 'คะแนนสุทธิคงเหลือ', 'สถานะการประเมิน', 'ประวัติล่าสุด'],
      ...allClassBehaviorList.map(st => [
        st.no,
        st.code,
        st.name,
        st.guardianName || '-',
        100,
        st.added,
        st.deducted,
        st.netScore,
        st.statusLabel,
        st.logs[0] ? `${st.logs[0].reason} (${st.logs[0].type === 'add' ? '+' : '-'}${st.logs[0].points})` : '-',
      ]),
    ];
    downloadCsvReport(`คะแนนความประพฤติ_${currentClass.shortClass}`, rows);
  };

  const printTargetStudent = useMemo(
    () => allClassBehaviorList.find(s => s.code === printStudentCode) || allClassBehaviorList[0],
    [allClassBehaviorList, printStudentCode]
  );

  // ================= EMPTY / LOADING GUARD (ครูที่ไม่มีห้องประจำชั้น) =================
  if (!currentClass) {
    return (
      <SmartSchoolLayout pageTitle="คะแนนความประพฤติ (กิจการนักเรียน)">
        <div style={{
          background: '#FFFFFF',
          borderRadius: 16,
          border: '1px solid #E2E8F0',
          padding: '36px 24px',
          textAlign: 'center',
          maxWidth: 560,
          margin: '32px auto',
          boxShadow: '0 4px 16px rgba(15,23,42,0.04)',
        }}>
          <ShieldAlert size={40} color="#94A3B8" style={{ marginBottom: 12 }} />
          <h2 style={{ margin: '0 0 8px', fontSize: '1.1rem', fontWeight: 900, color: '#0F172A' }}>
            {!rosterLoaded ? 'กำลังโหลดรายชื่อชั้นเรียน…' : 'ยังไม่มีห้องเรียนที่ท่านรับผิดชอบ'}
          </h2>
          <p style={{ margin: 0, fontSize: '0.88rem', color: '#64748B', lineHeight: 1.65 }}>
            {!rosterLoaded
              ? 'กรุณารอสักครู่ ระบบกำลังดึงข้อมูลห้องเรียนจากฐานข้อมูล'
              : 'ระบบคะแนนความประพฤติแสดงเฉพาะห้องเรียนที่ท่านเป็นครูประจำชั้น หากท่านเป็นครูประจำชั้นแต่ยังไม่พบห้อง กรุณาแจ้งผู้ดูแลระบบเพื่อตรวจสอบรายชื่อครูประจำชั้น'}
          </p>
        </div>
      </SmartSchoolLayout>
    );
  }

  // ================= PRINT VIEW MODE (ใบเตือน / เกียรติบัตรความดี / ตารางสรุปประจำชั้น) =================
  if (printMode !== 'none') {
    return (
      <div className="beh-print-wrapper" style={{ background: '#475569', minHeight: '100vh', padding: '24px 16px' }}>
        <div
          className="no-print"
          style={{
            maxWidth: '210mm',
            margin: '0 auto 20px',
            background: '#FFFFFF',
            borderRadius: 14,
            padding: '14px 20px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 12,
            boxShadow: '0 10px 30px rgba(0,0,0,0.25)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <button
              type="button"
              onClick={() => setPrintMode('none')}
              style={{
                background: '#F1F5F9',
                border: '1px solid #CBD5E1',
                borderRadius: 8,
                padding: '8px 14px',
                fontWeight: 800,
                cursor: 'pointer',
                color: '#1E293B',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <ArrowLeft size={16} /> กลับหน้าระบบความประพฤติ
            </button>
            <div>
              <div style={{ fontWeight: 900, color: '#0F172A', fontSize: '0.95rem' }}>
                {printMode === 'warning' && `📄 หนังสือแจ้งเตือนความประพฤติ — ${printTargetStudent?.name}`}
                {printMode === 'award' && `🏆 เกียรติบัตรคนดีศรี${SCHOOL_NAME.replace('โรงเรียนบ้าน', '').replace('โรงเรียน', '')} — ${printTargetStudent?.name}`}
                {printMode === 'class_summary' && `📋 บัญชีสรุปคะแนนความประพฤติประจำชั้น ${currentClass.fullClassName}`}
              </div>
              <div style={{ fontSize: '0.78rem', color: '#64748B' }}>
                แบบฟอร์มราชการ {SCHOOL_NAME} (ขนาด A4)
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            {toast && (
              <span style={{
                background: toast.error ? '#FEE2E2' : '#DCFCE7',
                color: toast.error ? '#B91C1C' : '#15803D',
                padding: '6px 12px', borderRadius: 999, fontSize: '0.76rem', fontWeight: 800,
              }}>
                {toast.text}
              </span>
            )}
            {printMode === 'warning' && printTargetStudent && (
              <button
                type="button"
                onClick={() => void handleCopyParentLine(printTargetStudent)}
                style={{
                  background: '#06C755', color: 'white', border: 'none', borderRadius: 10,
                  padding: '10px 14px', fontWeight: 800, fontSize: '0.84rem', cursor: 'pointer',
                  display: 'inline-flex', alignItems: 'center', gap: 6,
                }}
              >
                <Copy size={15} /> คัดลอกแจ้งผู้ปกครองส่ง LINE
              </button>
            )}
            <WordExportButton
              fileName={
                printMode === 'warning'
                  ? `หนังสือแจ้งเตือนความประพฤติ_${printTargetStudent?.name || ''}`
                  : printMode === 'award'
                  ? `เกียรติบัตรคนดี_${printTargetStudent?.name || ''}`
                  : `สรุปคะแนนความประพฤติ_${currentClass.label}`
              }
              selector=".beh-a4-sheet"
              label="ดาวน์โหลด Word (.docx)"
              style={{ borderRadius: 10, padding: '10px 18px', fontSize: '0.88rem', background: '#0369A1' }}
            />
            <button
              type="button"
              onClick={() => window.print()}
              style={{
                background: '#1D4ED8',
                color: 'white',
                border: 'none',
                borderRadius: 10,
                padding: '10px 20px',
                fontWeight: 900,
                fontSize: '0.9rem',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
              }}
            >
              <Printer size={18} /> สั่งพิมพ์เอกสาร (A4)
            </button>
          </div>
        </div>

        {printMode === 'warning' && printTargetStudent && (
          <BehaviorWarningPrintSheet student={printTargetStudent} currentClass={currentClass} />
        )}
        {printMode === 'award' && printTargetStudent && (
          <BehaviorAwardPrintSheet student={printTargetStudent} currentClass={currentClass} />
        )}
        {printMode === 'class_summary' && (
          <BehaviorClassSummaryPrintSheet students={allClassBehaviorList} currentClass={currentClass} />
        )}
      </div>
    );
  }

  return (
    <SmartSchoolLayout pageTitle="คะแนนความประพฤติ (กิจการนักเรียน)">
      <div className="no-print">
        {/* Page Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, marginBottom: 16 }}>
          <div>
            <h1 style={{ margin: 0, fontSize: '1.35rem', fontWeight: 900, color: '#0F172A', display: 'flex', alignItems: 'center', gap: 8 }}>
              <ShieldAlert size={24} color="#DC2626" /> ระบบคะแนนความประพฤติ & ส่งเสริมความดี (กิจการนักเรียน)
            </h1>
            <div style={{ fontSize: '0.82rem', color: '#64748B', marginTop: 2 }}>
              คะแนนตั้งต้น 100 คะแนน · บันทึกทีละคนหรือเลือกหลายคนพร้อมกัน · คัดลอกแจ้งผู้ปกครองส่ง LINE ได้ทันที
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {toast && (
              <span style={{
                background: toast.error ? '#FEE2E2' : '#DCFCE7',
                color: toast.error ? '#B91C1C' : '#15803D',
                padding: '8px 14px',
                borderRadius: 999, fontSize: '0.8rem', fontWeight: 800,
                display: 'inline-flex', alignItems: 'center', gap: 6,
              }}>
                <CheckCircle2 size={15} /> {toast.text}
              </span>
            )}
            <button
              type="button"
              onClick={() => openPrintPreview('class_summary')}
              style={{
                background: '#1E293B', color: 'white', border: 'none',
                borderRadius: 999, padding: '9px 18px', fontWeight: 800, fontSize: '0.84rem',
                cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6,
              }}
            >
              <Printer size={15} /> พิมพ์สรุปคะแนนทั้งห้อง (A4)
            </button>
            <button
              type="button"
              onClick={exportBehaviorCsv}
              style={{
                background: '#15803D', color: 'white', border: 'none',
                borderRadius: 999, padding: '9px 18px', fontWeight: 800, fontSize: '0.84rem',
                cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6,
              }}
            >
              <Download size={15} /> ส่งออก Excel (CSV)
            </button>
          </div>
        </div>

        {/* Summary KPI Strip — ALWAYS uses allClassBehaviorList (unfiltered by search) */}
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
          gap: 14,
          marginBottom: 16,
        }}>
          <div style={{ background: '#FFFFFF', borderRadius: 14, padding: '14px 18px', border: '1px solid #E2E8F0', borderLeft: '5px solid #0284C7' }}>
            <div style={{ fontSize: '0.76rem', fontWeight: 800, color: '#64748B' }}>นักเรียนในชั้น {currentClass.label}</div>
            <div style={{ fontSize: '1.5rem', fontWeight: 900, color: '#0F172A', marginTop: 4 }}>{currentClass.students.length} คน</div>
            <div style={{ fontSize: '0.74rem', color: '#0284C7', fontWeight: 700 }}>ชาย {currentClass.maleCount} · หญิง {currentClass.femaleCount} คน</div>
          </div>

          <div style={{ background: '#FFFFFF', borderRadius: 14, padding: '14px 18px', border: '1px solid #E2E8F0', borderLeft: '5px solid #16A34A' }}>
            <div style={{ fontSize: '0.76rem', fontWeight: 800, color: '#64748B' }}>🌟 คะแนนเกิน 100 (ทำความดีเด่น)</div>
            <div style={{ fontSize: '1.5rem', fontWeight: 900, color: '#15803D', marginTop: 4 }}>
              {allClassBehaviorList.filter(s => s.netScore > 100).length} คน
            </div>
            <div style={{ fontSize: '0.74rem', color: '#16A34A', fontWeight: 700 }}>ออกเกียรติบัตรคนดีศรีคลองมดแดงได้</div>
          </div>

          <div style={{ background: '#FFFFFF', borderRadius: 14, padding: '14px 18px', border: '1px solid #E2E8F0', borderLeft: '5px solid #F59E0B' }}>
            <div style={{ fontSize: '0.76rem', fontWeight: 800, color: '#64748B' }}>⚠️ ถูกหักคะแนนสะสมในห้องนี้</div>
            <div style={{ fontSize: '1.5rem', fontWeight: 900, color: '#D97706', marginTop: 4 }}>
              {allClassBehaviorList.filter(s => s.deducted > 0).length} คน
            </div>
            <div style={{ fontSize: '0.74rem', color: '#B45309', fontWeight: 700 }}>ติดตามตักเตือนและปรับพฤติกรรม</div>
          </div>

          <div style={{ background: '#FFFFFF', borderRadius: 14, padding: '14px 18px', border: '1px solid #E2E8F0', borderLeft: '5px solid #DC2626' }}>
            <div style={{ fontSize: '0.76rem', fontWeight: 800, color: '#64748B' }}>🚨 ต่ำกว่าเกณฑ์ (&lt; 85 คะแนน)</div>
            <div style={{ fontSize: '1.5rem', fontWeight: 900, color: '#DC2626', marginTop: 4 }}>
              {allClassBehaviorList.filter(s => s.netScore < 85).length} คน
            </div>
            <div style={{ fontSize: '0.74rem', color: '#DC2626', fontWeight: 700 }}>กดปุ่ม "ออกใบเตือน" เพื่อพิมพ์ทันที</div>
          </div>
        </div>

        {/* Filter Bar */}
        <div style={{
          background: '#FFFFFF', borderRadius: 14, padding: '16px 20px',
          marginBottom: 14, border: '1px solid #E2E8F0',
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12,
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <label style={{ fontWeight: 800, fontSize: '0.85rem', color: '#334155' }}>🏫 เลือกชั้นเรียน:</label>
            <select
              value={currentClass.classId}
              onChange={e => {
                setSelectedClassId(e.target.value);
                setSelectedStudentIds(new Set());
              }}
              style={{
                padding: '9px 14px', borderRadius: 10, border: '1.5px solid #CBD5E1',
                fontWeight: 800, fontSize: '0.88rem', color: '#0F172A',
              }}
            >
              {unifiedRosters.map(c => (
                <option key={c.classId} value={c.classId}>
                  ชั้น{c.fullClassName} ({c.label}) — {c.totalCount} คน
                </option>
              ))}
            </select>
            <span style={{ fontSize: '0.8rem', color: '#64748B' }}>
              ครูที่ปรึกษา: <b>{currentClass.homeroomTeacher}</b>
            </span>
          </div>

          <div style={{ position: 'relative', minWidth: 230 }}>
            <Search size={16} color="#94A3B8" style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)' }} />
            <input
              type="text"
              placeholder="ค้นหาชื่อ หรือ รหัสนักเรียน..."
              value={search}
              onChange={e => setSearch(e.target.value)}
              style={{
                width: '100%', padding: '8px 12px 8px 34px',
                borderRadius: 10, border: '1px solid #CBD5E1', fontSize: '0.85rem',
              }}
            />
          </div>
        </div>

        {/* Bulk Selection Action Bar */}
        {activeSelectedIds.size > 0 && (
          <div style={{
            background: 'linear-gradient(135deg,#0F172A,#1E3A8A)', color: 'white',
            borderRadius: 12, padding: '12px 16px', marginBottom: 14,
            display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10,
            boxShadow: '0 6px 20px rgba(15,23,42,0.18)',
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800, fontSize: '0.9rem' }}>
              <Users size={18} />
              <span>เลือกแล้ว <b>{activeSelectedIds.size}</b> คน — บันทึกหลายคนพร้อมกัน:</span>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                disabled={saving}
                onClick={() => { setBulkMode('add'); setCustomPoints(5); setCustomReason(''); }}
                style={{
                  background: '#16A34A', color: 'white', border: 'none', borderRadius: 8,
                  padding: '8px 14px', fontWeight: 800, fontSize: '0.82rem', cursor: 'pointer',
                  display: 'inline-flex', alignItems: 'center', gap: 5,
                }}
              >
                <PlusCircle size={14} /> เพิ่มความดี ({activeSelectedIds.size} คน)
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => { setBulkMode('deduct'); setCustomPoints(5); setCustomReason(''); }}
                style={{
                  background: '#DC2626', color: 'white', border: 'none', borderRadius: 8,
                  padding: '8px 14px', fontWeight: 800, fontSize: '0.82rem', cursor: 'pointer',
                  display: 'inline-flex', alignItems: 'center', gap: 5,
                }}
              >
                <MinusCircle size={14} /> ตัดแต้ม ({activeSelectedIds.size} คน)
              </button>
              <button
                type="button"
                onClick={() => setSelectedStudentIds(new Set())}
                style={{
                  background: 'rgba(255,255,255,0.18)', color: 'white', border: '1px solid rgba(255,255,255,0.35)',
                  borderRadius: 8, padding: '8px 12px', fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer',
                }}
              >
                ยกเลิกการเลือก
              </button>
            </div>
          </div>
        )}

        {/* Student Behavior Table */}
        <div style={{
          background: '#FFFFFF', borderRadius: 16, border: '1px solid #E2E8F0',
          boxShadow: '0 4px 16px rgba(15,23,42,0.04)', overflow: 'hidden', marginBottom: 20,
        }}>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.86rem' }}>
              <thead>
                <tr style={{ background: '#0F172A', color: 'white' }}>
                  <th style={{ ...thStyle, width: 38 }}>
                    <input
                      type="checkbox"
                      aria-label="เลือกนักเรียนทั้งหมด"
                      checked={allVisibleSelected}
                      onChange={toggleSelectAllVisible}
                      style={{ cursor: 'pointer', width: 15, height: 15 }}
                    />
                  </th>
                  <th style={{ ...thStyle, width: 50 }}>เลขที่</th>
                  <th style={{ ...thStyle, width: 85 }}>รหัส</th>
                  <th className="beh-sticky-col" style={{ ...thStyle, textAlign: 'left', position: 'sticky', left: 0, background: '#0F172A', zIndex: 2, minWidth: 185 }}>ชื่อ - นามสกุล</th>
                  <th style={{ ...thStyle, width: 85 }}>ความดี (+)</th>
                  <th style={{ ...thStyle, width: 85 }}>ถูกตัด (-)</th>
                  <th style={{ ...thStyle, width: 95, background: '#1E293B' }}>คะแนนสุทธิ</th>
                  <th style={{ ...thStyle, width: 175 }}>สถานะความประพฤติ</th>
                  <th style={{ ...thStyle, width: 195 }}>บันทึกคะแนนด่วน</th>
                  <th style={{ ...thStyle, width: 255 }}>พิมพ์ใบเตือน / เกียรติบัตร / LINE</th>
                </tr>
              </thead>
              <tbody>
                {studentBehaviorList.map(st => {
                  const checked = activeSelectedIds.has(st.id);
                  return (
                    <tr key={st.id} style={{ borderBottom: '1px solid #F1F5F9', background: checked ? '#EFF6FF' : '#FFFFFF' }}>
                      <td style={tdStyle}>
                        <input
                          type="checkbox"
                          aria-label={`เลือก ${st.name}`}
                          checked={checked}
                          onChange={() => toggleSelectStudent(st.id)}
                          style={{ cursor: 'pointer', width: 15, height: 15 }}
                        />
                      </td>
                      <td style={{ ...tdStyle, fontWeight: 800 }}>{st.no}</td>
                      <td style={{ ...tdStyle, color: '#64748B', fontWeight: 700 }}>{st.code}</td>
                      <td className="beh-sticky-col" style={{ ...tdStyle, textAlign: 'left', position: 'sticky', left: 0, background: checked ? '#EFF6FF' : '#FFFFFF', zIndex: 1, minWidth: 185, boxShadow: '2px 0 4px rgba(15,23,42,0.06)' }}>
                        <div style={{ fontWeight: 800, color: '#0F172A' }}>{st.name}</div>
                        {st.guardianName && st.guardianName !== '-' && (
                          <div style={{ fontSize: '0.72rem', color: '#64748B', marginTop: 1 }}>
                            👨‍👩‍👧 ผู้ปกครอง: {st.guardianName} ({st.guardianRelation || 'ผู้ปกครอง'})
                          </div>
                        )}
                        {st.logs.length > 0 && (
                          <div style={{ fontSize: '0.72rem', color: '#0284C7', marginTop: 2, fontWeight: 700 }}>
                            ล่าสุด: {st.logs[0].reason} ({st.logs[0].type === 'add' ? `+${st.logs[0].points}` : `-${st.logs[0].points}`})
                          </div>
                        )}
                      </td>
                      <td style={{ ...tdStyle, color: '#16A34A', fontWeight: 900 }}>
                        {st.added > 0 ? `+${st.added}` : '-'}
                      </td>
                      <td style={{ ...tdStyle, color: '#DC2626', fontWeight: 900 }}>
                        {st.deducted > 0 ? `-${st.deducted}` : '-'}
                      </td>
                      <td style={{ ...tdStyle, background: '#F8FAFC' }}>
                        <span style={{
                          fontSize: '1.05rem',
                          fontWeight: 900,
                          color: st.netScore >= 100 ? '#15803D' : st.netScore < 85 ? '#DC2626' : '#0284C7',
                        }}>
                          {st.netScore}
                        </span>
                      </td>
                      <td style={tdStyle}>
                        <span style={{
                          background: st.statusBg,
                          color: st.statusColor,
                          padding: '4px 10px',
                          borderRadius: 999,
                          fontSize: '0.74rem',
                          fontWeight: 800,
                          display: 'inline-block',
                        }}>
                          {st.statusLabel}
                        </span>
                      </td>
                      <td style={tdStyle}>
                        <div style={{ display: 'inline-flex', gap: 6 }}>
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => {
                              setModalStudent({ id: st.id, code: st.code, name: st.name, no: st.no, mode: 'add' });
                              setCustomPoints(5);
                              setCustomReason('');
                            }}
                            style={{
                              background: '#DCFCE7', color: '#15803D', border: '1px solid #86EFAC',
                              borderRadius: 8, padding: '6px 10px', fontSize: '0.76rem', fontWeight: 800,
                              cursor: saving ? 'not-allowed' : 'pointer', opacity: saving ? 0.6 : 1,
                              display: 'inline-flex', alignItems: 'center', gap: 4,
                            }}
                          >
                            <PlusCircle size={13} /> เพิ่มความดี
                          </button>
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => {
                              setModalStudent({ id: st.id, code: st.code, name: st.name, no: st.no, mode: 'deduct' });
                              setCustomPoints(5);
                              setCustomReason('');
                            }}
                            style={{
                              background: '#FEE2E2', color: '#B91C1C', border: '1px solid #FCA5A5',
                              borderRadius: 8, padding: '6px 10px', fontSize: '0.76rem', fontWeight: 800,
                              cursor: saving ? 'not-allowed' : 'pointer', opacity: saving ? 0.6 : 1,
                              display: 'inline-flex', alignItems: 'center', gap: 4,
                            }}
                          >
                            <MinusCircle size={13} /> ตัดแต้ม
                          </button>
                        </div>
                      </td>
                      <td style={tdStyle}>
                        <div style={{ display: 'inline-flex', gap: 5, flexWrap: 'wrap', justifyContent: 'center' }}>
                          <button
                            type="button"
                            onClick={() => openPrintPreview('warning', st.code)}
                            title="พิมพ์หนังสือแจ้งเตือนความประพฤติส่งผู้ปกครอง"
                            style={{
                              background: '#FFF7ED', color: '#C2410C', border: '1px solid #FDBA74',
                              borderRadius: 8, padding: '5px 8px', fontSize: '0.73rem', fontWeight: 800,
                              cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4,
                            }}
                          >
                            <FileWarning size={12} /> ใบเตือน
                          </button>
                          <button
                            type="button"
                            onClick={() => openPrintPreview('award', st.code)}
                            title="พิมพ์เกียรติบัตรคนดีศรีคลองมดแดง"
                            style={{
                              background: '#FEF9C3', color: '#854D0E', border: '1px solid #FDE047',
                              borderRadius: 8, padding: '5px 8px', fontSize: '0.73rem', fontWeight: 800,
                              cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4,
                            }}
                          >
                            <Award size={12} /> เกียรติบัตร
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleCopyParentLine(st)}
                            title="คัดลอกข้อความแจ้งผู้ปกครองส่ง LINE"
                            style={{
                              background: '#DCFCE7', color: '#166534', border: '1px solid #86EFAC',
                              borderRadius: 8, padding: '5px 8px', fontSize: '0.73rem', fontWeight: 800,
                              cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4,
                            }}
                          >
                            <Copy size={12} /> แจ้ง LINE
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Recent Behavior Logs History */}
        <div style={{ background: '#FFFFFF', borderRadius: 16, padding: 20, border: '1px solid #E2E8F0' }}>
          <h3 style={{ margin: '0 0 12px', fontSize: '1rem', fontWeight: 900, color: '#0F172A', display: 'flex', alignItems: 'center', gap: 8 }}>
            <History size={18} color="#4F46E5" /> ประวัติการบันทึกตัด-เพิ่มคะแนนความประพฤติล่าสุด
          </h3>
          {visibleLogs.length === 0 ? (
            <div style={{ padding: 24, textAlign: 'center', color: '#94A3B8' }}>ยังไม่มีประวัติการบันทึก</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {visibleLogs.slice(0, 15).map(item => (
                <div
                  key={item.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: 10,
                    padding: '10px 14px',
                    borderRadius: 10,
                    background: item.type === 'add' ? '#F0FDF4' : '#FEF2F2',
                    border: `1px solid ${item.type === 'add' ? '#BBF7D0' : '#FECACA'}`,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span style={{
                      padding: '4px 10px', borderRadius: 999, fontWeight: 900, fontSize: '0.78rem',
                      background: item.type === 'add' ? '#16A34A' : '#DC2626', color: 'white',
                    }}>
                      {item.type === 'add' ? `+${item.points}` : `-${item.points}`} คะแนน
                    </span>
                    <div>
                      <div style={{ fontWeight: 800, color: '#0F172A', fontSize: '0.88rem' }}>
                        {item.studentName} ({item.classLabel}) — {item.reason}
                      </div>
                      <div style={{ fontSize: '0.74rem', color: '#64748B' }}>
                        วันที่ {fmtThai(item.date)} · ผู้บันทึก: {item.teacher}
                      </div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    {deleteConfirmId === item.id ? (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                        <span style={{ fontSize: '0.74rem', color: '#DC2626', fontWeight: 800 }}>ยืนยันลบ?</span>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleDeleteLog(item.id)}
                          style={{
                            background: '#DC2626', color: 'white', border: 'none', borderRadius: 6,
                            padding: '4px 8px', cursor: saving ? 'not-allowed' : 'pointer',
                            opacity: saving ? 0.6 : 1, fontSize: '0.74rem', fontWeight: 800,
                          }}
                        >
                          {saving ? 'กำลังลบ...' : 'ลบ'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteConfirmId(null)}
                          style={{
                            background: '#E2E8F0', color: '#334155', border: 'none', borderRadius: 6,
                            padding: '4px 8px', cursor: 'pointer', fontSize: '0.74rem', fontWeight: 700,
                          }}
                        >
                          ยกเลิก
                        </button>
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => setEditingLog(item)}
                          style={{
                            background: 'white', border: '1px solid #CBD5E1', borderRadius: 6,
                            padding: '4px 8px', cursor: 'pointer', color: '#0284C7', fontSize: '0.74rem',
                            display: 'inline-flex', alignItems: 'center', gap: 4, fontWeight: 700,
                          }}
                        >
                          <Edit3 size={12} /> แก้ไข
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteConfirmId(item.id)}
                          style={{
                            background: 'white', border: '1px solid #CBD5E1', borderRadius: 6,
                            padding: '4px 8px', cursor: 'pointer', color: '#DC2626', fontSize: '0.74rem',
                            display: 'inline-flex', alignItems: 'center', gap: 4, fontWeight: 700,
                          }}
                        >
                          <Trash2 size={12} /> ลบ
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Edit Log Modal */}
        {editingLog && (
          <div
            onClick={() => !saving && setEditingLog(null)}
            style={{
              position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.6)',
              zIndex: 2000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
            }}
          >
            <div
              onClick={e => e.stopPropagation()}
              style={{
                background: '#FFFFFF', borderRadius: 18, maxWidth: 520, width: '100%',
                maxHeight: '90vh', overflowY: 'auto',
                padding: 24, boxShadow: '0 25px 60px rgba(0,0,0,0.3)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
                <h3 style={{ margin: 0, fontSize: '1.15rem', fontWeight: 900, color: '#0F172A', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Edit3 size={18} color="#0284C7" /> แก้ไขประวัติความประพฤติ
                </h3>
                <button
                  type="button"
                  disabled={saving}
                  aria-label="ปิดหน้าต่าง"
                  onClick={() => setEditingLog(null)}
                  style={{ background: 'none', border: 'none', cursor: saving ? 'not-allowed' : 'pointer', color: '#64748B' }}
                >
                  <X size={20} />
                </button>
              </div>

              <form onSubmit={e => void handleUpdateLog(e)} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 800, color: '#475569', marginBottom: 4 }}>
                    นักเรียน
                  </label>
                  <input
                    type="text"
                    disabled
                    value={`${editingLog.studentName} (${editingLog.classLabel})`}
                    style={{ width: '100%', padding: '9px 12px', borderRadius: 8, border: '1px solid #CBD5E1', background: '#F1F5F9', fontWeight: 700 }}
                  />
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 800, color: '#475569', marginBottom: 4 }}>
                      ประเภทรายการ
                    </label>
                    <select
                      value={editingLog.type}
                      onChange={e => setEditingLog({ ...editingLog, type: e.target.value as 'add' | 'deduct' })}
                      style={{ width: '100%', padding: '9px 12px', borderRadius: 8, border: '1px solid #CBD5E1', fontWeight: 800 }}
                    >
                      <option value="add">🌟 เพิ่มคะแนนความดี (+)</option>
                      <option value="deduct">⚠️ ตัดคะแนนความประพฤติ (-)</option>
                    </select>
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 800, color: '#475569', marginBottom: 4 }}>
                      คะแนน
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={editingLog.points}
                      onChange={e => setEditingLog({ ...editingLog, points: Number(e.target.value) || 1 })}
                      style={{ width: '100%', padding: '9px 12px', borderRadius: 8, border: '1px solid #CBD5E1', fontWeight: 800 }}
                    />
                  </div>
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 800, color: '#475569', marginBottom: 4 }}>
                    วันที่บันทึก
                  </label>
                  <input
                    type="date"
                    value={editingLog.date}
                    onChange={e => { if (e.target.value) setEditingLog({ ...editingLog, date: e.target.value }); }}
                    style={{ width: '100%', padding: '9px 12px', borderRadius: 8, border: '1px solid #CBD5E1' }}
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 800, color: '#475569', marginBottom: 4 }}>
                    เหตุผล / รายละเอียดพฤติกรรม *
                  </label>
                  <textarea
                    rows={3}
                    required
                    value={editingLog.reason}
                    onChange={e => setEditingLog({ ...editingLog, reason: e.target.value })}
                    style={{
                      width: '100%', padding: '9px 12px', borderRadius: 8,
                      border: `1px solid ${!editingLog.reason.trim() ? '#EF4444' : '#CBD5E1'}`, fontSize: '0.88rem',
                    }}
                  />
                  {!editingLog.reason.trim() && (
                    <div style={{ fontSize: '0.74rem', color: '#DC2626', marginTop: 4, fontWeight: 700 }}>
                      กรุณาระบุเหตุผล (ห้ามเว้นว่าง)
                    </div>
                  )}
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 8 }}>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => setEditingLog(null)}
                    style={{
                      padding: '9px 16px', borderRadius: 8, border: '1px solid #CBD5E1',
                      background: 'white', color: '#475569', fontWeight: 700,
                      cursor: saving ? 'not-allowed' : 'pointer', opacity: saving ? 0.6 : 1,
                    }}
                  >
                    ยกเลิก
                  </button>
                  <button
                    type="submit"
                    disabled={saving || !editingLog.reason.trim()}
                    style={{
                      padding: '9px 20px', borderRadius: 8, border: 'none',
                      background: '#0284C7', color: 'white', fontWeight: 800,
                      cursor: saving || !editingLog.reason.trim() ? 'not-allowed' : 'pointer',
                      opacity: saving || !editingLog.reason.trim() ? 0.55 : 1,
                    }}
                  >
                    {saving ? 'กำลังบันทึก...' : '💾 บันทึกการแก้ไข'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* Single Student Record Modal */}
        {modalStudent && (
          <div
            onClick={() => !saving && setModalStudent(null)}
            style={{
              position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.6)',
              zIndex: 2000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
            }}
          >
            <div
              onClick={e => e.stopPropagation()}
              style={{
                background: '#FFFFFF', borderRadius: 18, maxWidth: 560, width: '100%',
                maxHeight: '90vh', overflowY: 'auto',
                padding: 24, boxShadow: '0 25px 60px rgba(0,0,0,0.3)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
                <div style={{ flex: 1, minWidth: 180 }}>
                  <span style={{
                    fontSize: '0.74rem', fontWeight: 800, padding: '3px 10px', borderRadius: 999,
                    background: modalStudent.mode === 'add' ? '#DCFCE7' : '#FEE2E2',
                    color: modalStudent.mode === 'add' ? '#15803D' : '#B91C1C',
                  }}>
                    {modalStudent.mode === 'add' ? '🌟 เพิ่มคะแนนความดี' : '⚠️ ตัดคะแนนความประพฤติ'}
                  </span>
                  <h3 style={{ margin: '6px 0 0', fontSize: '1.15rem', fontWeight: 900, color: '#0F172A' }}>
                    {modalStudent.name} (เลขที่ {modalStudent.no} · ชั้น {currentClass.label})
                  </h3>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input
                    type="date"
                    value={logDate}
                    disabled={saving}
                    onChange={e => { if (e.target.value) setLogDate(e.target.value); }}
                    style={{ padding: '6px 10px', borderRadius: 8, border: '1px solid #CBD5E1', fontSize: '0.82rem' }}
                  />
                  <button
                    type="button"
                    disabled={saving}
                    aria-label="ปิดหน้าต่าง"
                    title="ปิด"
                    onClick={() => setModalStudent(null)}
                    style={{
                      width: 34, height: 34, borderRadius: 8,
                      border: '1px solid #CBD5E1', background: '#F8FAFC', color: '#475569',
                      fontSize: '1rem', fontWeight: 800, lineHeight: 1,
                      cursor: saving ? 'not-allowed' : 'pointer',
                      display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    ✕
                  </button>
                </div>
              </div>

              <div style={{ fontSize: '0.8rem', fontWeight: 800, color: '#475569', marginBottom: 8 }}>
                ⚡ คลิกเลือกรายการมาตรฐาน (บันทึกทันที):
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 16 }}>
                {(modalStudent.mode === 'add' ? ADD_PRESETS : DEDUCT_PRESETS).map((preset, idx) => (
                  <button
                    key={idx}
                    type="button"
                    disabled={saving}
                    onClick={() => void handleRecordPoint(preset.label, preset.points, modalStudent.mode)}
                    style={{
                      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                      padding: '10px 14px', borderRadius: 10,
                      border: `1px solid ${modalStudent.mode === 'add' ? '#BBF7D0' : '#FECACA'}`,
                      background: modalStudent.mode === 'add' ? '#F0FDF4' : '#FEF2F2',
                      cursor: saving ? 'not-allowed' : 'pointer', opacity: saving ? 0.6 : 1,
                      textAlign: 'left', fontWeight: 700, fontSize: '0.85rem', color: '#0F172A',
                    }}
                  >
                    <span>{preset.label}</span>
                    <span style={{
                      fontWeight: 900,
                      color: modalStudent.mode === 'add' ? '#15803D' : '#DC2626',
                    }}>
                      {modalStudent.mode === 'add' ? `+${preset.points}` : `-${preset.points}`} คะแนน
                    </span>
                  </button>
                ))}
              </div>

              <div style={{ borderTop: '1px solid #E2E8F0', paddingTop: 14 }}>
                <div style={{ fontSize: '0.8rem', fontWeight: 800, color: '#475569', marginBottom: 8 }}>
                  ✍️ หรือระบุสาเหตุและคะแนนด้วยตนเอง:
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <input
                    type="text"
                    disabled={saving}
                    placeholder="ระบุรายละเอียดพฤติกรรม..."
                    value={customReason}
                    onChange={e => setCustomReason(e.target.value)}
                    style={{
                      flex: 1, minWidth: 160, padding: '9px 12px', borderRadius: 8,
                      border: '1px solid #CBD5E1', fontSize: '0.85rem',
                    }}
                  />
                  <input
                    type="number"
                    disabled={saving}
                    min={1}
                    max={50}
                    value={customPoints}
                    onChange={e => setCustomPoints(Number(e.target.value))}
                    style={{
                      width: 75, padding: '9px 10px', borderRadius: 8,
                      border: '1px solid #CBD5E1', fontSize: '0.85rem', textAlign: 'center', fontWeight: 800,
                    }}
                  />
                  <button
                    type="button"
                    disabled={saving || !customReason.trim()}
                    onClick={() => void handleRecordPoint(customReason, customPoints, modalStudent.mode)}
                    style={{
                      background: modalStudent.mode === 'add' ? '#16A34A' : '#DC2626',
                      color: 'white', border: 'none', borderRadius: 8,
                      padding: '9px 16px', fontWeight: 800,
                      cursor: saving || !customReason.trim() ? 'not-allowed' : 'pointer',
                      opacity: saving || !customReason.trim() ? 0.6 : 1,
                    }}
                  >
                    {saving ? 'กำลังบันทึก...' : 'บันทึก'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Bulk Multi-Student Record Modal */}
        {bulkMode && (
          <div
            onClick={() => !saving && setBulkMode(null)}
            style={{
              position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.6)',
              zIndex: 2000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
            }}
          >
            <div
              onClick={e => e.stopPropagation()}
              style={{
                background: '#FFFFFF', borderRadius: 18, maxWidth: 560, width: '100%',
                maxHeight: '90vh', overflowY: 'auto',
                padding: 24, boxShadow: '0 25px 60px rgba(0,0,0,0.3)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
                <div style={{ flex: 1, minWidth: 180 }}>
                  <span style={{
                    fontSize: '0.74rem', fontWeight: 800, padding: '3px 10px', borderRadius: 999,
                    background: bulkMode === 'add' ? '#DCFCE7' : '#FEE2E2',
                    color: bulkMode === 'add' ? '#15803D' : '#B91C1C',
                  }}>
                    {bulkMode === 'add' ? '🌟 เพิ่มความดีหลายคนพร้อมกัน' : '⚠️ ตัดแต้มหลายคนพร้อมกัน'}
                  </span>
                  <h3 style={{ margin: '6px 0 0', fontSize: '1.1rem', fontWeight: 900, color: '#0F172A' }}>
                    เลือกแล้ว {activeSelectedIds.size} คน (ชั้น {currentClass.label})
                  </h3>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input
                    type="date"
                    value={logDate}
                    disabled={saving}
                    onChange={e => { if (e.target.value) setLogDate(e.target.value); }}
                    style={{ padding: '6px 10px', borderRadius: 8, border: '1px solid #CBD5E1', fontSize: '0.82rem' }}
                  />
                  <button
                    type="button"
                    disabled={saving}
                    aria-label="ปิดหน้าต่าง"
                    onClick={() => setBulkMode(null)}
                    style={{
                      width: 34, height: 34, borderRadius: 8,
                      border: '1px solid #CBD5E1', background: '#F8FAFC', color: '#475569',
                      fontSize: '1rem', fontWeight: 800, cursor: saving ? 'not-allowed' : 'pointer',
                    }}
                  >
                    ✕
                  </button>
                </div>
              </div>

              <div style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: 10, padding: '8px 10px', marginBottom: 14, maxHeight: 88, overflowY: 'auto', fontSize: '0.76rem', color: '#334155' }}>
                {allClassBehaviorList.filter(s => activeSelectedIds.has(s.id)).map(s => s.name).join(' · ')}
              </div>

              <div style={{ fontSize: '0.8rem', fontWeight: 800, color: '#475569', marginBottom: 8 }}>
                ⚡ คลิกเลือกรายการมาตรฐาน (บันทึกทุกคนพร้อมกัน):
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 16 }}>
                {(bulkMode === 'add' ? ADD_PRESETS : DEDUCT_PRESETS).map((preset, idx) => (
                  <button
                    key={idx}
                    type="button"
                    disabled={saving}
                    onClick={() => void handleBulkRecordPoint(preset.label, preset.points, bulkMode)}
                    style={{
                      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                      padding: '10px 14px', borderRadius: 10,
                      border: `1px solid ${bulkMode === 'add' ? '#BBF7D0' : '#FECACA'}`,
                      background: bulkMode === 'add' ? '#F0FDF4' : '#FEF2F2',
                      cursor: saving ? 'not-allowed' : 'pointer', opacity: saving ? 0.6 : 1,
                      textAlign: 'left', fontWeight: 700, fontSize: '0.85rem', color: '#0F172A',
                    }}
                  >
                    <span>{preset.label}</span>
                    <span style={{ fontWeight: 900, color: bulkMode === 'add' ? '#15803D' : '#DC2626' }}>
                      {bulkMode === 'add' ? `+${preset.points}` : `-${preset.points}`} คะแนน
                    </span>
                  </button>
                ))}
              </div>

              <div style={{ borderTop: '1px solid #E2E8F0', paddingTop: 14 }}>
                <div style={{ fontSize: '0.8rem', fontWeight: 800, color: '#475569', marginBottom: 8 }}>
                  ✍️ หรือระบุสาเหตุและคะแนนด้วยตนเอง:
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <input
                    type="text"
                    disabled={saving}
                    placeholder="ระบุรายละเอียดพฤติกรรม..."
                    value={customReason}
                    onChange={e => setCustomReason(e.target.value)}
                    style={{ flex: 1, minWidth: 160, padding: '9px 12px', borderRadius: 8, border: '1px solid #CBD5E1', fontSize: '0.85rem' }}
                  />
                  <input
                    type="number"
                    disabled={saving}
                    min={1}
                    max={50}
                    value={customPoints}
                    onChange={e => setCustomPoints(Number(e.target.value))}
                    style={{ width: 75, padding: '9px 10px', borderRadius: 8, border: '1px solid #CBD5E1', fontSize: '0.85rem', textAlign: 'center', fontWeight: 800 }}
                  />
                  <button
                    type="button"
                    disabled={saving || !customReason.trim()}
                    onClick={() => void handleBulkRecordPoint(customReason, customPoints, bulkMode)}
                    style={{
                      background: bulkMode === 'add' ? '#16A34A' : '#DC2626',
                      color: 'white', border: 'none', borderRadius: 8,
                      padding: '9px 16px', fontWeight: 800,
                      cursor: saving || !customReason.trim() ? 'not-allowed' : 'pointer',
                      opacity: saving || !customReason.trim() ? 0.6 : 1,
                    }}
                  >
                    {saving ? 'กำลังบันทึก...' : `บันทึก (${activeSelectedIds.size} คน)`}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Fallback when pressing Ctrl+P directly on /behavior — ALWAYS full unfiltered class */}
      <div className="only-print-behavior print-area">
        <BehaviorClassSummaryPrintSheet students={allClassBehaviorList} currentClass={currentClass} />
      </div>

      <style>{`
        .only-print-behavior { display: none; }
        @media (max-width: 640px) {
          .beh-sticky-col {
            min-width: 126px !important;
            max-width: 142px !important;
            width: 132px !important;
            font-size: 0.76rem !important;
          }
        }
        @media print {
          .only-print-behavior { display: block !important; }
        }
      `}</style>
    </SmartSchoolLayout>
  );
}

interface BehaviorPrintStudent {
  no?: number | string;
  code: string;
  name: string;
  guardianName?: string;
  guardianRelation?: string;
  address?: string;
  added: number;
  deducted: number;
  netScore: number;
  statusLabel: string;
  logs: BehaviorLogEntry[];
}

/* =========================================================================
   1. หนังสือแจ้งเตือนความประพฤติ / เชิญผู้ปกครองรับทราบ (Official A4 Form)
   ========================================================================= */
function BehaviorWarningPrintSheet({
  student,
  currentClass,
}: {
  student: BehaviorPrintStudent;
  currentClass: UnifiedClassRoster;
}) {
  const deductLogs = student.logs.filter(l => l.type === 'deduct');
  const academicYear = currentAcademicYearThai();

  return (
    <div className="beh-a4-sheet official-doc official-portrait">
      <OfficialHeader
        title="หนังสือแจ้งผลการประเมินความประพฤติและขอความร่วมมือผู้ปกครองดูแลนักเรียน"
        lines={[`ฝ่ายกิจการนักเรียน ${SCHOOL_NAME}`]}
      />

      <div className="beh-avoid-break">
        <div style={{ textAlign: 'right', fontSize: '15pt', marginBottom: 8 }}>
          วันที่.........เดือน.........................พ.ศ.............
        </div>

        <div style={{ fontSize: '16pt', lineHeight: 1.45, marginBottom: 10 }}>
          <div><b>เรื่อง</b> แจ้งคะแนนความประพฤติและขอความร่วมมือในการส่งเสริมระเบียบวินัยนักเรียน</div>
          <div>
            <b>เรียน</b> ท่านผู้ปกครอง {student.guardianName && student.guardianName !== '-' ? `${student.guardianName} (${student.guardianRelation || 'ผู้ปกครอง'})` : ''} ของ {student.name} (นักเรียนชั้น{currentClass.fullClassName} เลขประจำตัว {student.code})
          </div>
          {student.address && (
            <div><b>ที่อยู่ตามทะเบียน DMC</b> {student.address}</div>
          )}
          <div style={{ textIndent: '2.5em', marginTop: 6 }}>
            ด้วยฝ่ายกิจการนักเรียนและครูประจำชั้น{currentClass.fullClassName} {SCHOOL_NAME} ได้ดำเนินการส่งเสริมระเบียบวินัยและบันทึกคะแนนความประพฤตินักเรียนประจำปีการศึกษา {academicYear} (คะแนนตั้งต้น 100 คะแนน) โดยปัจจุบัน {student.name} มีสรุปผลคะแนนความประพฤติดังต่อไปนี้
          </div>
        </div>

        <table className="beh-print-table" style={{ marginBottom: 12 }}>
          <thead>
            <tr>
              <th>คะแนนตั้งต้น</th>
              <th>คะแนนความดีสะสม (+)</th>
              <th>คะแนนที่ถูกหักสะสม (-)</th>
              <th>คะแนนความประพฤติคงเหลือ</th>
              <th>ผลการประเมิน</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td style={{ textAlign: 'center', fontWeight: 700 }}>100 คะแนน</td>
              <td style={{ textAlign: 'center', fontWeight: 700 }}>+{student.added} คะแนน</td>
              <td style={{ textAlign: 'center', fontWeight: 700 }}>-{student.deducted} คะแนน</td>
              <td style={{ textAlign: 'center', fontWeight: 700 }}>{student.netScore} คะแนน</td>
              <td style={{ textAlign: 'center', fontWeight: 700 }}>{student.statusLabel}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div style={{ fontWeight: 700, fontSize: '16pt', marginBottom: 4 }}>
        รายละเอียดประวัติการบันทึกพฤติกรรม
      </div>
      <table className="beh-print-table" style={{ marginBottom: 14 }}>
        <thead>
          <tr>
            <th style={{ width: '18%' }}>วัน/เดือน/ปี</th>
            <th style={{ width: '48%' }}>รายการพฤติกรรม</th>
            <th style={{ width: '14%' }}>คะแนน</th>
            <th style={{ width: '20%' }}>ครูผู้บันทึก</th>
          </tr>
        </thead>
        <tbody>
          {deductLogs.length > 0 ? (
            deductLogs.map(l => (
              <tr key={l.id}>
                <td style={{ textAlign: 'center' }}>{fmtThai(l.date)}</td>
                <td>{l.reason}</td>
                <td style={{ textAlign: 'center', fontWeight: 700 }}>-{l.points}</td>
                <td style={{ textAlign: 'center' }}>{l.teacher}</td>
              </tr>
            ))
          ) : (
            <tr>
              <td colSpan={4} style={{ textAlign: 'center', padding: 8 }}>
                ไม่มีประวัติการกระทำผิดระเบียบ (แบบแจ้งข้อมูลคะแนนความประพฤติประจำภาคเรียน)
              </td>
            </tr>
          )}
        </tbody>
      </table>

      <div className="beh-avoid-break">
        <div style={{ fontSize: '16pt', lineHeight: 1.45, marginBottom: 8, textIndent: '2.5em' }}>
          ทางโรงเรียนจึงขอแจ้งข้อมูลมายังท่านผู้ปกครองเพื่อโปรดทราบ และขอความอนุเคราะห์ท่านได้ร่วมกวดขัน ดูแล และให้คำแนะนำแก่นักเรียนในปกครองของท่าน เพื่อให้มีระเบียบวินัยและพัฒนาตนเองให้ดียิ่งขึ้นต่อไป
        </div>

        <SignatureBlock signers={[
          { role: 'ครูประจำชั้น', name: currentClass.homeroomTeacher, position: `ครูประจำชั้น ${currentClass.label}` },
          DIRECTOR_SIGNER,
        ]} />
      </div>

      {/* Tear-off Parent Reply Slip wrapped in .official-signatures for print & Word export */}
      <div className="beh-avoid-break" style={{ marginTop: 20, borderTop: '1.5px dashed #000', paddingTop: 10, fontSize: '15pt', lineHeight: 1.45 }}>
        <div style={{ textAlign: 'center', fontWeight: 700, fontSize: '16pt', marginBottom: 4 }}>
          ส่วนตอบรับจากผู้ปกครอง (กรุณาส่งคืนครูประจำชั้น)
        </div>
        <div style={{ textIndent: '2.5em' }}>
          ข้าพเจ้า {student.guardianName && student.guardianName !== '-' ? student.guardianName : OFFICIAL_DOTS} ผู้ปกครองของ {student.name} ชั้น{currentClass.fullClassName}
          {' '}ได้รับทราบผลการประเมินคะแนนความประพฤติ (คงเหลือ {student.netScore} คะแนน) เรียบร้อยแล้ว และยินดีร่วมมือกับทางโรงเรียนในการดูแลนักเรียน
        </div>
        <div className="official-signatures" style={{ gridTemplateColumns: '1fr', marginTop: 12 }}>
          <div className="official-signer" style={{ justifyContent: 'flex-end' }}>
            <div className="official-signer-inner" style={{ fontSize: '15pt' }}>
              <div className="official-signer-head" style={{ marginTop: 0, gridTemplateColumns: 'auto max-content auto' }}>
                <span className="official-signer-prefix">ลงชื่อ</span>
                <span className="official-signer-dots">{OFFICIAL_DOTS}</span>
                <span style={{ whiteSpace: 'nowrap' }}>ผู้ปกครอง &nbsp; โทร...........................</span>
                <span aria-hidden="true" />
                <span className="official-signer-name">({student.guardianName && student.guardianName !== '-' ? student.guardianName : OFFICIAL_DOTS.slice(3)})</span>
                <span aria-hidden="true" />
              </div>
              <div className="official-signer-date">{OFFICIAL_DATE_LINE}</div>
            </div>
          </div>
        </div>
      </div>

      <BehaviorPrintStyles />
    </div>
  );
}

/* =========================================================================
   2. เกียรติบัตรคนดีศรีคลองมดแดง (Official Award Certificate A4)
   ========================================================================= */
function BehaviorAwardPrintSheet({
  student,
  currentClass,
}: {
  student: BehaviorPrintStudent;
  currentClass: UnifiedClassRoster;
}) {
  return (
    <div className="beh-a4-sheet" style={{ border: '6px double #B45309', padding: '18mm 16mm', textAlign: 'center' }}>
      <img
        src={`${import.meta.env.BASE_URL}images/school-logo.png`}
        alt="ตราโรงเรียน"
        style={{ width: 82, height: 82, objectFit: 'contain', margin: '0 auto 10px' }}
      />
      <div style={{ fontSize: '20pt', fontWeight: 900, color: '#7C2D12' }}>
        {SCHOOL_NAME}
      </div>
      <div style={{ fontSize: '13pt', fontWeight: 700, color: '#334155', marginBottom: 18 }}>
        {SCHOOL_AFFILIATION}
      </div>

      <div style={{ fontSize: '14pt', fontWeight: 700, marginBottom: 14 }}>
        ขอมอบเกียรติบัตรฉบับนี้ไว้เพื่อแสดงว่า
      </div>

      <div style={{ fontSize: '22pt', fontWeight: 900, color: '#1D4ED8', margin: '10px 0' }}>
        {student.name}
      </div>
      <div style={{ fontSize: '13pt', fontWeight: 700, marginBottom: 18 }}>
        นักเรียนชั้น{currentClass.fullClassName} &nbsp; เลขประจำตัว {student.code}
      </div>

      <div style={{ fontSize: '15pt', fontWeight: 800, color: '#15803D', lineHeight: 1.6, marginBottom: 24 }}>
        เป็นนักเรียนผู้ประพฤติตนดีเยี่ยม มีจิตอาสา บำเพ็ญประโยชน์ต่อส่วนรวม<br />
        สมควรได้รับการยกย่องเชิดชูเกียรติเป็น “คนดีศรีคลองมดแดง”<br />
        (คะแนนความประพฤติและคุณธรรมสะสม {student.netScore} คะแนน)
      </div>

      <div style={{ fontSize: '12.5pt', marginBottom: 32 }}>
        ขอให้รักษาคุณงามความดีนี้ไว้ และเจริญก้าวหน้าในการศึกษาสืบไป<br />
        ให้ไว้ ณ วันที่ {fmtThai(todayIso())}
      </div>

      <div className="official-signatures" style={{ gridTemplateColumns: '1fr', marginTop: 12 }}>
        <div className="official-signer">
          <div className="official-signer-inner" style={{ fontSize: '13pt', lineHeight: 1.7, textAlign: 'center' }}>
            <div className="official-signer-head" style={{ marginTop: 0 }}>
              <span className="official-signer-prefix">ลงชื่อ</span>
              <span className="official-signer-dots">..........................................................</span>
              <span aria-hidden="true" />
              <span className="official-signer-name" style={{ fontWeight: 900, marginTop: 0 }}>({DIRECTOR_NAME})</span>
            </div>
            <div className="official-signer-pos" style={{ textAlign: 'center' }}>ผู้อำนวยการ{SCHOOL_NAME}</div>
          </div>
        </div>
      </div>

      <BehaviorPrintStyles />
    </div>
  );
}

/* =========================================================================
   3. บัญชีสรุปคะแนนความประพฤติประจำชั้น (Official Class Summary A4)
   ========================================================================= */
function BehaviorClassSummaryPrintSheet({
  students,
  currentClass,
}: {
  students: BehaviorPrintStudent[];
  currentClass: UnifiedClassRoster;
}) {
  const academicYear = currentAcademicYearThai();
  return (
    <div className="beh-a4-sheet official-doc official-portrait">
      <OfficialHeader
        title="แบบสรุปผลการประเมินคะแนนความประพฤตินักเรียนประจำชั้น (ฝ่ายกิจการนักเรียน)"
        lines={[`ระดับชั้น${currentClass.fullClassName} (${currentClass.label})   ปีการศึกษา ${academicYear}`]}
      />

      <table className="beh-print-table">
        <thead>
          <tr>
            <th style={{ width: '6%' }}>เลขที่</th>
            <th style={{ width: '11%' }}>รหัสนักเรียน</th>
            <th style={{ width: '28%' }}>ชื่อ - นามสกุล</th>
            <th style={{ width: '10%' }}>ตั้งต้น</th>
            <th style={{ width: '10%' }}>ความดี (+)</th>
            <th style={{ width: '10%' }}>ถูกหัก (-)</th>
            <th style={{ width: '10%' }}>คงเหลือ</th>
            <th style={{ width: '15%' }}>ผลการประเมิน</th>
          </tr>
        </thead>
        <tbody>
          {students.map(st => (
            <tr key={st.code}>
              <td style={{ textAlign: 'center' }}>{st.no}</td>
              <td style={{ textAlign: 'center' }}>{st.code}</td>
              <td>{st.name}</td>
              <td style={{ textAlign: 'center' }}>100</td>
              <td style={{ textAlign: 'center' }}>{st.added > 0 ? `+${st.added}` : '-'}</td>
              <td style={{ textAlign: 'center' }}>{st.deducted > 0 ? `-${st.deducted}` : '-'}</td>
              <td style={{ textAlign: 'center', fontWeight: 700 }}>{st.netScore}</td>
              <td style={{ textAlign: 'center' }}>{st.statusLabel.split(' ')[0]}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <SignatureBlock signers={[
        { role: 'ครูประจำชั้น', name: currentClass.homeroomTeacher, position: `ครูประจำชั้น ${currentClass.label}` },
        DIRECTOR_SIGNER,
      ]} />

      <BehaviorPrintStyles />
    </div>
  );
}

function BehaviorPrintStyles() {
  return (
    <style>{`
      .beh-a4-sheet {
        width: 210mm;
        min-height: 296mm;
        margin: 0 auto 20px;
        background: #FFFFFF;
        color: #000000;
        padding: 20mm 20mm 20mm 30mm;
        box-sizing: border-box;
        font-family: 'TH Sarabun New', 'TH SarabunPSK', 'Sarabun', sans-serif;
        font-size: 16pt;
        box-shadow: 0 10px 30px rgba(0,0,0,0.3);
      }
      .beh-print-table {
        width: 100%;
        border-collapse: collapse;
        font-size: 14pt;
      }
      .beh-print-table th, .beh-print-table td {
        border: 1px solid #000;
        padding: 3px 6px;
      }
      .beh-print-table th {
        background: #EFEFEF;
        font-weight: 700;
        text-align: center;
      }
      .beh-avoid-break {
        break-inside: avoid;
        page-break-inside: avoid;
      }
      @media print {
        @page {
          size: A4 portrait;
          margin: 20mm 20mm 20mm 30mm;
        }
        .no-print { display: none !important; }
        .beh-print-wrapper {
          background: #FFFFFF !important;
          padding: 0 !important;
          min-height: auto !important;
        }
        .beh-a4-sheet {
          width: 100% !important;
          min-height: auto !important;
          margin: 0 !important;
          padding: 0 !important;
          box-shadow: none !important;
        }
        .beh-avoid-break {
          break-inside: avoid !important;
          page-break-inside: avoid !important;
        }
      }
    `}</style>
  );
}

const fmtThai = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  const months = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  return `${d} ${months[(m || 1) - 1]} ${(y || 2026) + 543}`;
};

const thStyle: React.CSSProperties = {
  padding: '10px 8px',
  fontWeight: 800,
  fontSize: '0.78rem',
  textAlign: 'center',
  borderRight: '1px solid rgba(255,255,255,0.1)',
};

const tdStyle: React.CSSProperties = {
  padding: '9px 8px',
  textAlign: 'center',
  borderRight: '1px solid #F1F5F9',
};
