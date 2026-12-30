import { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { collection, doc, getDocs, onSnapshot, query, where, writeBatch } from 'firebase/firestore';
import { db } from '../firebase';
import {
  Download, Printer, BookOpen, CheckCircle2, ArrowLeft,
  ClipboardPaste, Sparkles, RefreshCw, ShieldCheck, Megaphone,
} from 'lucide-react';
import SmartSchoolLayout from '../components/SmartSchoolLayout';
import TeacherLoginGate from '../components/TeacherLoginGate';
import { canManageStaffUsers, useTeacherAuth } from '../utils/teacherAuth';
import { useFirestoreAuthed } from '../utils/useSignedIn';
import { useAssessmentPlans, useGradingStatus } from '../utils/assessmentStorage';
import { useSchoolRoster } from '../utils/useSchoolRoster';
import { useSchoolDays } from '../utils/useSchoolDays';
import { resolveSchoolDay } from '../data/schoolCalendar';
import { useStaffScope } from '../utils/staffScope';
import { findStudentDetails, useStudentDetails } from '../data/studentDetails';
import { sameStudent } from '../utils/studentKey';
import {
  attendanceCount,
  attendanceRangesFor,
  autoHoursPatch,
  filterSchoolAttendanceDays,
  isUnderAttendance,
  MIN_CHECKED_DAYS_FOR_MS,
  type AttendanceDay,
} from '../utils/attendanceHours';
import { READ_ITEMS, TRAIT_ITEMS, type SubjectPlan } from '../utils/assessment';
import PlanEditor, { type CopyPlanOption } from '../components/sgs/PlanEditor';
import IndicatorGrid from '../components/sgs/IndicatorGrid';
import ItemsGrid from '../components/sgs/ItemsGrid';
import { useAcademicData, type ScorePatch } from '../utils/academicStorage';
import {
  calculateClassRanks,
  defaultSemesterLabel,
  effectiveGrade,
  scoreScheme,
  subjectsForSemester,
  type AcademicStudentRecord,
  type ScoreScheme,
} from '../data/academicData';
import { downloadCsvReport } from '../utils/csvReport';
import ExcelPasteModal from '../components/ExcelPasteModal';
import { parseClipboardTable, cleanNumeric, isTabularPaste } from '../utils/excelPaste';
import { toast } from '../components/GlobalToast';
import { normalizeResultCode, resultLookupDocId } from '../data/results';
import type { BehaviorLogEntry } from './BehaviorPage';
import SgsPorPor5PrintBook from '../components/SgsPorPor5PrintBook';
import { WordExportButton } from '../components/print/Official';
import { DIRECTOR_NAME } from '../config/siteLinks';

const DEPUTY_DIRECTOR_NAME = 'นางสาวเจนจีรา บุญเกตุ';
const GRID_DEBOUNCE_MS = 500;

// แปลงรหัสชั้นวิชาการ (เช่น m1, p1) เป็นรหัสห้องเช็คชื่อ (เช่น m1_1, p1_1)

export default function PorPor5Page() {
  const auth = useTeacherAuth();
  if (!auth.authed) {
    return <TeacherLoginGate title="📝 วิชาที่ฉันสอน (บันทึกคะแนน & พิมพ์เล่ม ปพ.5)" />;
  }
  return <PorPor5Content />;
}

// Spreadsheet-style score grid (see handleGridPaste / gridInput)
// ประถม enters both terms on one sheet (grade from the year), มัธยม one semester.
type GridCol = 'attendedHours' | 'coursework' | 'finalExam' | 'term2Coursework' | 'term2FinalExam' | 'traitScore' | 'readThinkScore';
const gridColsFor = (scheme: ScoreScheme): GridCol[] => scheme.yearly
  ? ['attendedHours', 'coursework', 'finalExam', 'term2Coursework', 'term2FinalExam', 'traitScore', 'readThinkScore']
  : ['attendedHours', 'coursework', 'finalExam', 'traitScore', 'readThinkScore'];
const gridMaxFor = (scheme: ScoreScheme, col: GridCol, hours: number) => ({
  attendedHours: hours,
  coursework: scheme.courseworkMax, term2Coursework: scheme.courseworkMax,
  finalExam: scheme.finalMax, term2FinalExam: scheme.finalMax,
  traitScore: 3, readThinkScore: 3,
})[col];

/** A subject the student has no score for yet: zero marks and no grade, never a made-up pass */
function blankScore(hours: number) {
  return { coursework: 0, finalExam: 0, total: 0, grade: '', attendedHours: hours, traitScore: 3, readThinkScore: 3 };
}

function PorPor5Content() {
  const {
    classesData,
    loaded: scoresLoaded,
    loadError,
    updateStudentScore: writeStudentScore,
    updateStudentScores: writeStudentScores,
    resetToDefault,
  } = useAcademicData();
  const { classes: rosterClasses } = useSchoolRoster();
  const { activities: schoolActivities, holidays, schoolDays } = useSchoolDays();
  const studentDetails = useStudentDetails(); // birth dates for the public results lookup (staff-only)
  const auth = useTeacherAuth();
  const firestoreAuthed = useFirestoreAuthed();
  const { plans, savePlan, deletePlan } = useAssessmentPlans();
  const { status: gradingStatus } = useGradingStatus();
  // SGS: once งานทะเบียน closes score entry only registrars can change scores
  const closedByRegistrar = !gradingStatus.entryOpen && !canManageStaffUsers(auth.role);
  // A teacher changes only the subjects they teach (by the subject's teacher name); admins change
  // every subject. Every score write on this page goes through the two guards below.
  const staffScope = useStaffScope(auth, classesData);
  const canEditSubjectIn = useCallback((classId: string, subjectCode: string) => {
    if (staffScope.isAdmin) return true;
    const subj = classesData.find(c => c.classId === classId)?.subjects.find(s => s.code === subjectCode);
    return staffScope.canEditSubject(subj?.teacher);
  }, [classesData, staffScope]);
  const updateStudentScore = useCallback<typeof writeStudentScore>((classId, studentCode, subjectCode, patch) => {
    if (canEditSubjectIn(classId, subjectCode)) return writeStudentScore(classId, studentCode, subjectCode, patch);
  }, [canEditSubjectIn, writeStudentScore]);
  const updateStudentScores = useCallback<typeof writeStudentScores>(cells => {
    const allowed = cells.filter(c => canEditSubjectIn(c.classId, c.subjectCode));
    if (allowed.length) writeStudentScores(allowed);
  }, [canEditSubjectIn, writeStudentScores]);
  const [semesterLabel, setSemesterLabel] = useState<string>(() => defaultSemesterLabel('2569'));
  const selectedTerm: '1' | '2' = semesterLabel.includes('ภาคเรียนที่ 2') ? '2' : '1';
  // classes a teacher works with in the selected semester: homeroom classes or classes with a subject taught this term
  const myClasses = useMemo(() => {
    if (staffScope.isAdmin) return classesData;
    return classesData.filter(c =>
      staffScope.canManageClass(c)
      || subjectsForSemester(c, selectedTerm).some(s => staffScope.canEditSubject(s.teacher))
    );
  }, [classesData, staffScope, selectedTerm]);
  const hasClassesInOtherTerm = useMemo(() => {
    if (staffScope.isAdmin || myClasses.length > 0) return false;
    const otherTerm: '1' | '2' = selectedTerm === '1' ? '2' : '1';
    return classesData.some(c =>
      staffScope.canManageClass(c)
      || subjectsForSemester(c, otherTerm).some(s => staffScope.canEditSubject(s.teacher))
    );
  }, [classesData, staffScope, myClasses.length, selectedTerm]);
  // nothing is editable until the score document has loaded, or a save would be built from blanks
  const baseLocked = closedByRegistrar || !scoresLoaded;
  const [entryTab, setEntryTab] = useState<'scores' | 'items'>('scores');
  const [planTerm, setPlanTerm] = useState(0);
  const [showPlanEditor, setShowPlanEditor] = useState(false);
  const [selectedClassId, setSelectedClassId] = useState<string>('m1');
  const [selectedSubjectCode, setSelectedSubjectCode] = useState<string>('ง21201');
  const [savedToast, setSavedToast] = useState(false);
  const [printMode, setPrintMode] = useState(false);
  const [showPasteModal, setShowPasteModal] = useState(false);
  const [syncingAtt, setSyncingAtt] = useState(false);
  const [publishingOnline, setPublishingOnline] = useState(false);
  const [academicHeadName, setAcademicHeadName] = useState<string>('หัวหน้างานวิชาการ/วัดผล');
  const [behaviorLogs, setBehaviorLogs] = useState<BehaviorLogEntry[]>([]);
  const [pendingAutoHours, setPendingAutoHours] = useState<{
    checkedDays: number;
    term: 1 | 2;
    cells: Array<{ classId: string; studentCode: string; subjectCode: string; patch: ScorePatch }>;
  } | null>(null);

  // ดึงรายชื่อหัวหน้างานวิชาการจากคอลเลกชัน personnel อัตโนมัติ
  useEffect(() => {
    return onSnapshot(collection(db, 'personnel'), snap => {
      snap.forEach(d => {
        const data = d.data() as { workGroup?: string; isHead?: boolean; name?: string };
        if (data.workGroup === 'academic' && data.isHead && data.name) {
          setAcademicHeadName(data.name);
        }
      });
    }, err => {
      console.error('Failed to load personnel for PorPor5:', err);
    });
  }, []);

  // ดึงข้อมูลคะแนนความประพฤติเพื่อใช้คำนวณคุณลักษณะ 8 ข้อ
  useEffect(() => {
    if (!firestoreAuthed) return;
    return onSnapshot(doc(db, 'config', 'behavior_logs'), snap => {
      if (snap.exists() && Array.isArray(snap.data()?.logs)) {
        setBehaviorLogs(snap.data().logs as BehaviorLogEntry[]);
      }
    }, err => {
      console.error('Failed to load behavior_logs for PorPor5:', err);
    });
  }, [firestoreAuthed]);

  const currentClass = useMemo(
    () => myClasses.find(c => c.classId === selectedClassId) || myClasses[0] || classesData[0],
    [myClasses, classesData, selectedClassId]
  );

  const semesterSubjects = useMemo(
    () => subjectsForSemester(currentClass, selectedTerm),
    [currentClass, selectedTerm]
  );

  // a homeroom teacher may look at every subject of their class; other teachers see only their own subjects in this semester
  const visibleSubjects = useMemo(() => {
    return staffScope.isAdmin || staffScope.canManageClass(currentClass)
      ? semesterSubjects
      : semesterSubjects.filter(s => staffScope.canEditSubject(s.teacher));
  }, [semesterSubjects, currentClass, staffScope]);

  const currentSubject = useMemo(
    () => visibleSubjects.find(s => s.code === selectedSubjectCode)
      || visibleSubjects[0]
      || semesterSubjects[0]
      || currentClass.subjects[0],
    [visibleSubjects, semesterSubjects, currentClass.subjects, selectedSubjectCode]
  );

  const subjectEditable = canEditSubjectIn(currentClass.classId, currentSubject.code);
  const entryLocked = baseLocked || !subjectEditable;

  // open on a class and subject this teacher may edit, and keep subject valid when semester changes
  useEffect(() => {
    if (!classesData.length) return;
    if (!staffScope.isAdmin && !myClasses.some(c => c.classId === selectedClassId)) {
      const first = myClasses[0];
      if (!first) return;
      setSelectedClassId(first.classId);
      const firstSemSubjs = subjectsForSemester(first, selectedTerm);
      const own = firstSemSubjs.find(s => staffScope.canEditSubject(s.teacher)) || firstSemSubjs[0] || first.subjects[0];
      if (own) setSelectedSubjectCode(own.code);
    } else if (visibleSubjects.length && !visibleSubjects.some(s => s.code === selectedSubjectCode)) {
      const own = visibleSubjects.find(s => staffScope.canEditSubject(s.teacher)) || visibleSubjects[0];
      if (own) setSelectedSubjectCode(own.code);
    }
  }, [staffScope, classesData, myClasses, selectedClassId, selectedSubjectCode, visibleSubjects, selectedTerm]);

  const scheme = scoreScheme(currentClass.level);
  const GRID_COLS = gridColsFor(scheme);
  const subjectPlan = plans[currentClass.classId]?.[currentSubject.code];
  const saveCell = useCallback((studentCode: string, patch: ScorePatch) => {
    updateStudentScore(currentClass.classId, studentCode, currentSubject.code, patch);
    setSavedToast(true);
    setTimeout(() => setSavedToast(false), 1500);
  }, [currentClass.classId, currentSubject.code, updateStudentScore]);

  const handleClassChange = (cid: string) => {
    setSelectedClassId(cid);
    const nextCls = myClasses.find(c => c.classId === cid) || classesData.find(c => c.classId === cid);
    if (nextCls && nextCls.subjects.length > 0) {
      const nextSubjs = subjectsForSemester(nextCls, selectedTerm);
      const scoped = staffScope.isAdmin || staffScope.canManageClass(nextCls)
        ? nextSubjs
        : nextSubjs.filter(s => staffScope.canEditSubject(s.teacher));
      const list = scoped.length ? scoped : nextSubjs.length ? nextSubjs : nextCls.subjects;
      const own = list.find(s => staffScope.canEditSubject(s.teacher)) || list[0];
      if (own) setSelectedSubjectCode(own.code);
    }
  };

  const copyPlanOptions = useMemo<CopyPlanOption[]>(() => {
    const opts: CopyPlanOption[] = [];
    for (const cls of classesData) {
      if (cls.level !== currentClass.level) continue;
      const clsPlans = plans[cls.classId];
      if (!clsPlans) continue;
      for (const [subCode, pl] of Object.entries(clsPlans)) {
        if (cls.classId === currentClass.classId && subCode === currentSubject.code) continue;
        const sub = cls.subjects.find(s => s.code === subCode);
        opts.push({
          key: `${cls.classId}|${subCode}`,
          label: `${cls.shortName} · ${subCode} ${sub?.name || ''}`.trim(),
          plan: pl as SubjectPlan,
        });
      }
    }
    return opts;
  }, [classesData, plans, currentClass.level, currentClass.classId, currentSubject.code]);

  const gradeDistribution = useMemo(() => {
    const dist: Record<string, number> = {
      '4': 0, '3.5': 0, '3': 0, '2.5': 0, '2': 0, '1.5': 0, '1': 0, '0': 0, 'ร': 0, 'มส': 0,
    };
    let undecided = 0;
    for (const st of currentClass.students) {
      const sc = st.scores[currentSubject.code];
      const g = sc ? effectiveGrade(sc) : '';
      if (g && g in dist) dist[g] += 1;
      else undecided += 1;
    }
    return { dist, undecided };
  }, [currentClass.students, currentSubject.code]);

  const handleOpenPrint = () => {
    flushGridDrafts();
    setPrintMode(true);
    setTimeout(() => {
      window.print();
    }, 180);
  };

  // ================= 0. ตรวจเทียบเวลาเรียนจากระบบเช็คชื่อ (อ่านอย่างเดียว — ไม่เขียน Firestore ตอนเปิดหน้า!) =================
  useEffect(() => {
    let cancelled = false;
    if (!firestoreAuthed || !scoresLoaded || baseLocked || (!staffScope.isAdmin && myClasses.length === 0)) {
      return;
    }
    const rosterClass = rosterClasses.find(r => r.acadId === currentClass.classId || r.shortClass === currentClass.shortName);
    if (!rosterClass?.students.length) {
      setPendingAutoHours(null);
      return;
    }
    const term: 1 | 2 = selectedTerm === '2' ? 2 : 1;
    const cellCount = currentClass.students.reduce((n, st) => n + Object.keys(st.scores).length, 0);
    if (!cellCount) {
      setPendingAutoHours(null);
      return;
    }
    let ranges: Array<{ from: string; to: string }>;
    try {
      ranges = attendanceRangesFor(schoolActivities, scheme.yearly, term);
    } catch {
      setPendingAutoHours(null);
      return;
    }
    const isOpenDay = (d: string) => resolveSchoolDay(d, schoolDays, holidays).open;
    void getDocs(query(collection(db, 'attendance'), where('classId', '==', rosterClass.id))).then(snap => {
      if (cancelled) return;
      const rawDays = snap.docs.map(d => d.data() as AttendanceDay);
      const validDays = filterSchoolAttendanceDays(rawDays, ranges, { isOpenDay });
      if (!validDays.length) {
        setPendingAutoHours(null);
        return;
      }
      const cells: Array<{ classId: string; studentCode: string; subjectCode: string; patch: ScorePatch }> = [];
      for (const st of currentClass.students) {
        const rs = rosterClass.students.find(r => r.code === st.code) || rosterClass.students.find(r => r.name.trim() === st.name.trim());
        if (!rs) continue;
        const count = attendanceCount(validDays, rs.id, ranges, { isOpenDay });
        for (const subj of semesterSubjects) {
          if (!canEditSubjectIn(currentClass.classId, subj.code)) continue;
          const current = st.scores[subj.code];
          if (!current) continue;
          const patch = autoHoursPatch(current, count, subj.hours);
          if (patch) cells.push({ classId: currentClass.classId, studentCode: st.code, subjectCode: subj.code, patch });
        }
      }
      setPendingAutoHours(cells.length ? { checkedDays: validDays.length, term, cells } : null);
    }).catch(err => {
      console.error('compute study time diff failed', err);
      if (!cancelled) setPendingAutoHours(null);
    });
    return () => { cancelled = true; };
  }, [firestoreAuthed, scoresLoaded, baseLocked, staffScope.isAdmin, myClasses.length, rosterClasses, currentClass, selectedTerm, scheme.yearly, schoolActivities, holidays, schoolDays, semesterSubjects, canEditSubjectIn]);

  const applyPendingAutoHours = () => {
    if (!pendingAutoHours?.cells.length || baseLocked) return;
    updateStudentScores(pendingAutoHours.cells);
    toast.success(`อัปเดตเวลาเรียนจากการเช็คชื่อ ${pendingAutoHours.checkedDays} วันเปิดเรียนแล้ว (${pendingAutoHours.cells.length} รายการ)`);
    setPendingAutoHours(null);
  };

  // ================= 1. ซิงค์เวลาเรียนจริงจากระบบเช็คชื่อรายวัน =================
  const syncAttendanceFromCloud = async () => {
    if (!canRunShortcut()) return;
    const rosterClass = rosterClasses.find(r => r.acadId === currentClass.classId || r.shortClass === currentClass.shortName);
    if (!rosterClass) {
      toast.error(`ไม่พบชั้น ${currentClass.shortName} ในรายชื่อที่ใช้เช็คชื่อ — ยังไม่ได้เปลี่ยนเวลาเรียน`);
      return;
    }
    setSyncingAtt(true);
    try {
      const term: 1 | 2 = selectedTerm === '2' ? 2 : 1;
      const ranges = attendanceRangesFor(schoolActivities, scheme.yearly, term);
      const isOpenDay = (d: string) => resolveSchoolDay(d, schoolDays, holidays).open;
      const snap = await getDocs(query(collection(db, 'attendance'), where('classId', '==', rosterClass.id)));
      const rawDays: AttendanceDay[] = snap.docs.map(d => d.data() as AttendanceDay);
      const days = filterSchoolAttendanceDays(rawDays, ranges, { isOpenDay });

      if (days.length === 0) {
        toast.info(`ยังไม่มีการเช็คชื่อในวันเปิดเรียนชั้น ${currentClass.shortName} (${scheme.yearly ? 'ตลอดปีการศึกษา' : `ภาคเรียนที่ ${term}`}) — ยังไม่ได้เปลี่ยนเวลาเรียน`);
        return;
      }

      const cells: Array<{ classId: string; studentCode: string; subjectCode: string; patch: ScorePatch }> = [];
      let lowAttendanceMs = 0;
      let underBelowThreshold = 0;
      const unmatched: string[] = [];
      currentClass.students.forEach(st => {
        const rosterStudent = rosterClass.students.find(r => r.code === st.code) || rosterClass.students.find(r => r.name.trim() === st.name.trim());
        if (!rosterStudent) { unmatched.push(st.name); return; }
        const count = attendanceCount(days, rosterStudent.id, ranges, { isOpenDay });
        const sc = st.scores[currentSubject.code];
        // Enforces MIN_CHECKED_DAYS_FOR_MS (20 days) and NEVER overwrites existing 'ร' with 'มส'
        const patch = autoHoursPatch(sc, count, currentSubject.hours, { force: true });
        if (!patch) { unmatched.push(st.name); return; }
        if (patch.specialGrade === 'มส') lowAttendanceMs++;
        else if (isUnderAttendance(patch.attendedHours, currentSubject.hours) && count.checked < MIN_CHECKED_DAYS_FOR_MS) {
          underBelowThreshold++;
        }
        cells.push({ classId: currentClass.classId, studentCode: st.code, subjectCode: currentSubject.code, patch });
      });

      if (cells.length) updateStudentScores(cells);

      setEntryTab('scores');
      setSavedToast(true);
      setTimeout(() => setSavedToast(false), 2200);
      toast.success(
        `ดึงเวลาเรียนจากการเช็คชื่อ ${days.length} วันเปิดเรียน (${scheme.yearly ? 'ทั้งปี ไม่รวมปิดเทอม' : `ภาคเรียนที่ ${term}`}) ให้ ${cells.length} คน` +
        (lowAttendanceMs > 0 ? ` · ติด มส ${lowAttendanceMs} คน` : '') +
        (underBelowThreshold > 0 ? ` · ต่ำกว่า 80% ${underBelowThreshold} คน (ยังไม่ติด มส เนื่องจากเช็คชื่อยังไม่ครบ ${MIN_CHECKED_DAYS_FOR_MS} วัน)` : '') +
        (unmatched.length > 0 ? ` · ไม่พบข้อมูลเช็คชื่อของ ${unmatched.length} คน: ${unmatched.slice(0, 3).join(', ')}${unmatched.length > 3 ? '…' : ''}` : '')
      );
    } catch (err: unknown) {
      toast.error('ดึงเวลาเรียนไม่สำเร็จ: ' + (err instanceof Error ? err.message : String(err)));
    } finally {
      setSyncingAtt(false);
    }
  };

  // ================= 2. ดึงแต้มความประพฤติมาแปลงเป็นคะแนนคุณลักษณะ (0-3) =================
  const syncTraitFromBehavior = () => {
    if (!canRunShortcut()) return;
    if (!window.confirm(`ตั้งคุณลักษณะทั้ง ${TRAIT_ITEMS.length} ข้อของทั้งห้องตามแต้มความประพฤติ (95+ = 3, 80+ = 2, 60+ = 1, ต่ำกว่า = 0)? ค่าที่กรอกไว้จะถูกแทนที่`)) return;
    const rosterClass = rosterClasses.find(r => r.acadId === currentClass.classId || r.shortClass === currentClass.shortName);
    const cells = currentClass.students.map(st => {
      const rs = rosterClass?.students.find(r => r.code === st.code) || rosterClass?.students.find(r => r.name.trim() === st.name.trim());
      const stRef = { id: rs?.id || st.code, code: st.code, name: st.name };
      const stLogs = behaviorLogs.filter(l => sameStudent(l, stRef));
      const added = stLogs.filter(l => l.type === 'add').reduce((s, l) => s + l.points, 0);
      const deducted = stLogs.filter(l => l.type === 'deduct').reduce((s, l) => s + l.points, 0);
      const net = 100 + added - deducted;
      const autoTrait: 0 | 1 | 2 | 3 = net >= 95 ? 3 : net >= 80 ? 2 : net >= 60 ? 1 : 0;
      return {
        classId: currentClass.classId,
        studentCode: st.code,
        subjectCode: currentSubject.code,
        patch: { traitItems: TRAIT_ITEMS.map(() => autoTrait) } as ScorePatch,
      };
    });
    updateStudentScores(cells);

    setEntryTab('items');
    setSavedToast(true);
    setTimeout(() => setSavedToast(false), 2000);
    toast.success('ตั้งคุณลักษณะจากแต้มความประพฤติแล้ว — ดูผลในแท็บคุณลักษณะ');
  };

  // ================= 3. ส่งคะแนน ปพ.5/ปพ.6 ขึ้นระบบประกาศผลสอบออนไลน์ (/results) ทันที =================
  const publishClassResultsOnline = async () => {
    if (!staffScope.isAdmin) { toast.warn('การเผยแพร่ผลสอบทำได้เฉพาะผู้ดูแลระบบ'); return; }
    if (!window.confirm(`ยืนยันการส่งคะแนนทุกวิชาของชั้น ${currentClass.shortName}/1 (${semesterLabel}) ขึ้นหน้า "ประกาศผลสอบออนไลน์ (/results)" เพื่อให้ผู้ปกครองและนักเรียนค้นหาด้วยเลขประจำตัวได้ทันที?`)) {
      return;
    }
    flushGridDrafts();
    setPublishingOnline(true);
    try {
      const announcementId = `acad_${currentClass.classId}_${currentClass.year}_${selectedTerm}`;
      const publishSubjects = semesterSubjects.length ? semesterSubjects : currentClass.subjects;
      const ranksMap = calculateClassRanks(currentClass.students, publishSubjects);
      const batch = writeBatch(db);
      const publishedAt = Date.now();
      const noBirthDate: string[] = [];

      const subjectsMeta = publishSubjects.map(s => {
        const hasAnyTerm2 = currentClass.students.some(
          st => st.scores[s.code]?.term2Coursework !== undefined || st.scores[s.code]?.term2FinalExam !== undefined,
        );
        return {
          name: `${s.code} ${s.name}`,
          // ประถม Term 1 publication is always out of 50; Term 2/full-year is 100 once Term 2 marks exist
          maxScore: scheme.yearly && (selectedTerm === '1' || !hasAnyTerm2) ? 50 : 100,
          teacher: s.teacher,
        };
      });

      batch.set(doc(db, 'result_announcements', announcementId), {
        id: announcementId,
        title: `ประกาศผลการเรียน (${semesterLabel}) — ชั้น ${currentClass.className}`,
        className: `${currentClass.shortName}/${currentClass.room}`,
        publishedAt,
        visible: true,
        recordCount: currentClass.students.length,
        subjects: subjectsMeta,
      });

      for (const st of currentClass.students) {
        const normalizedCode = normalizeResultCode(st.code);
        const scoresObj: Record<string, number> = {};
        let hasIncompleteTerm2 = false;
        for (const s of publishSubjects) {
          const sc = st.scores[s.code];
          const hasPublishedScore = sc && (sc.grade !== '' || (scheme.yearly && (sc.coursework > 0 || sc.finalExam > 0)));
          if (!hasPublishedScore || sc.total === undefined) continue;
          if (scheme.yearly && selectedTerm === '1') {
            scoresObj[`${s.code} ${s.name}`] = (sc.coursework || 0) + (sc.finalExam || 0);
          } else {
            scoresObj[`${s.code} ${s.name}`] = sc.total;
            const meta = subjectsMeta.find(m => m.name === `${s.code} ${s.name}`);
            if (scheme.yearly && meta?.maxScore === 100 && sc.term2Coursework === undefined && sc.term2FinalExam === undefined) {
              hasIncompleteTerm2 = true;
            }
          }
        }
        const rInfo = ranksMap[st.code];
        // found with code + birth date; a student without a birth date on file cannot be looked up
        const birthDate = findStudentDetails(studentDetails, st.code, st.name)?.birthDate;
        const lookupId = birthDate ? await resultLookupDocId(announcementId, normalizedCode, birthDate) : null;
        if (!lookupId) { noBirthDate.push(st.name); continue; }
        batch.set(doc(db, 'result_lookup', lookupId), {
          announcementId,
          code: normalizedCode,
          name: st.name,
          scores: scoresObj,
          note: `เกรดเฉลี่ย (GPA): ${rInfo?.hasGrades ? rInfo.gpa.toFixed(2) : '-'} · คุณลักษณะฯ: ${st.traitResult}${hasIncompleteTerm2 ? ' · หมายเหตุ: บางวิชามีเฉพาะคะแนนภาค 1 (เต็ม 50)' : ''}`,
          className: `${currentClass.shortName}/${currentClass.room}`,
          publishedAt,
          visible: true, // firestore.rules lets visitors read only visible results
          recordCount: currentClass.students.length,
        });
      }

      await batch.commit();
      toast.success(`เผยแพร่ผลสอบชั้น ${currentClass.shortName}/1 (${semesterLabel}) ขึ้นหน้าเว็บ /results แล้ว (ค้นด้วยเลขประจำตัว + วันเกิด)` +
        (noBirthDate.length ? ` · ไม่มีวันเกิดในระบบ ${noBirthDate.length} คน จึงยังค้นไม่ได้: ${noBirthDate.slice(0, 3).join(', ')}` : ''));
    } catch (err: unknown) {
      toast.error('เผยแพร่ผลสอบออนไลน์ไม่สำเร็จ: ' + (err instanceof Error ? err.message : String(err)));
    } finally {
      setPublishingOnline(false);
    }
  };

  /** Whole-class shortcuts write nothing while scores are loading or entry is closed */
  const canRunShortcut = () => {
    if (!scoresLoaded) { toast.warn('กำลังโหลดคะแนนจากระบบ — รอสักครู่แล้วลองใหม่'); return false; }
    if (closedByRegistrar) { toast.warn('งานทะเบียนปิดการบันทึกผลแล้ว — แก้ไขไม่ได้'); return false; }
    if (!subjectEditable) { toast.warn('แก้ไขได้เฉพาะวิชาที่ท่านสอน'); return false; }
    return true;
  };

  // Each shortcut fills what its tab shows: the 8 trait items, the 5 reading items, or study time
  const bulkSetSubjectField = (mode: 'full_hours' | 'trait_3' | 'read_3') => {
    if (!canRunShortcut()) return;
    const label = mode === 'full_hours' ? `เวลาเรียนเต็ม ${currentSubject.hours} ชม.`
      : mode === 'trait_3' ? `คุณลักษณะทั้ง ${TRAIT_ITEMS.length} ข้อ = 3` : `อ่าน คิด เขียนทั้ง ${READ_ITEMS.length} ข้อ = 3`;
    if (!window.confirm(`ตั้ง${label} ให้ทั้งห้อง (${currentClass.students.length} คน)? ค่าที่กรอกไว้จะถูกแทนที่`)) return;
    const patch: ScorePatch = mode === 'full_hours' ? { attendedHours: currentSubject.hours, attendedHoursManual: true }
      : mode === 'trait_3' ? { traitItems: TRAIT_ITEMS.map(() => 3) } : { readItems: READ_ITEMS.map(() => 3) };
    const cells = currentClass.students.map(st => ({
      classId: currentClass.classId,
      studentCode: st.code,
      subjectCode: currentSubject.code,
      patch,
    }));
    updateStudentScores(cells);
    setEntryTab(mode === 'full_hours' ? 'scores' : 'items');
    setSavedToast(true);
    setTimeout(() => setSavedToast(false), 2000);
    toast.success(`ตั้ง${label} ทั้งห้องแล้ว`);
  };

  // ── Spreadsheet-style entry (debounced keystrokes + batched paste/fill) ──────────────
  const scoreOf = useCallback((st: AcademicStudentRecord) =>
    st.scores[currentSubject.code] || blankScore(currentSubject.hours),
    [currentSubject.code, currentSubject.hours],
  );

  const applyCells = useCallback((changes: Array<{ row: number; col: GridCol; value: number | null }>) => {
    const byRow = new Map<number, ScorePatch>();
    changes.forEach(c => {
      const cur = byRow.get(c.row) || {};
      if (c.col === 'term2Coursework' || c.col === 'term2FinalExam') {
        cur[c.col] = c.value; // null explicitly deletes the term-2 field in Firestore
      } else if (c.value !== null) {
        cur[c.col] = c.value;
      }
      if (c.col === 'attendedHours') cur.attendedHoursManual = true;
      byRow.set(c.row, cur);
    });
    const batchCells: Array<{ classId: string; studentCode: string; subjectCode: string; patch: ScorePatch }> = [];
    byRow.forEach((patch, row) => {
      const st = currentClass.students[row];
      if (!st) return;
      batchCells.push({ classId: currentClass.classId, studentCode: st.code, subjectCode: currentSubject.code, patch });
    });
    if (batchCells.length) updateStudentScores(batchCells);
    setSavedToast(true);
    setTimeout(() => setSavedToast(false), 1800);
    return batchCells.length;
  }, [currentClass.classId, currentClass.students, currentSubject.code, updateStudentScores]);

  const clampFor = useCallback((col: GridCol, v: number) => {
    return Math.min(gridMaxFor(scheme, col, currentSubject.hours), Math.max(0, v));
  }, [scheme, currentSubject.hours]);

  // Debounced typing buffer so each keystroke doesn't fire a Firestore write
  const [gridDrafts, setGridDrafts] = useState<Record<string, string>>({});
  const pendingGridRef = useRef<Map<string, { row: number; col: GridCol; value: number | null }>>(new Map());
  const gridTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flushGridDrafts = useCallback(() => {
    if (gridTimerRef.current) {
      clearTimeout(gridTimerRef.current);
      gridTimerRef.current = null;
    }
    const items = [...pendingGridRef.current.values()];
    if (!items.length) return;
    pendingGridRef.current.clear();
    applyCells(items);
    setGridDrafts(prev => (Object.keys(prev).length ? {} : prev));
  }, [applyCells]);

  const flushGridDraftsRef = useRef(flushGridDrafts);
  useEffect(() => {
    flushGridDraftsRef.current = flushGridDrafts;
  }, [flushGridDrafts]);

  useEffect(() => {
    return () => {
      flushGridDraftsRef.current();
      setGridDrafts(prev => (Object.keys(prev).length ? {} : prev));
    };
  }, [currentClass.classId, currentSubject.code]);

  const handleGridInputChange = (stCode: string, row: number, col: GridCol, raw: string) => {
    const key = `${currentSubject.code}|${stCode}|${col}`;
    setGridDrafts(prev => ({ ...prev, [key]: raw }));
    const isTerm2Col = col === 'term2Coursework' || col === 'term2FinalExam';
    let parsed: number | null;
    if (raw.trim() === '') {
      // Clearing a primary Term 2 cell deletes the field (undefined/null) instead of writing 0!
      parsed = isTerm2Col ? null : 0;
    } else {
      const n = Number(raw);
      if (Number.isNaN(n)) return;
      parsed = clampFor(col, n);
    }
    pendingGridRef.current.set(key, { row, col, value: parsed });
    if (gridTimerRef.current) clearTimeout(gridTimerRef.current);
    gridTimerRef.current = setTimeout(() => { flushGridDrafts(); }, GRID_DEBOUNCE_MS);
  };

  const handleGridPaste = (e: React.ClipboardEvent<HTMLInputElement>, startRow: number, startCol: GridCol) => {
    const text = e.clipboardData.getData('text');
    if (!isTabularPaste(text)) return;
    e.preventDefault();
    flushGridDrafts();
    const rows = parseClipboardTable(text);
    const c0 = GRID_COLS.indexOf(startCol);
    const changes: Array<{ row: number; col: GridCol; value: number | null }> = [];
    rows.forEach((cells, r) => {
      if (startRow + r >= currentClass.students.length) return;
      cells.forEach((cell, c) => {
        const col = GRID_COLS[c0 + c];
        const v = cleanNumeric(cell);
        if (col && v !== null) changes.push({ row: startRow + r, col, value: clampFor(col, v) });
      });
    });
    if (!changes.length) return;
    const n = applyCells(changes);
    toast.success(`วางจาก Excel แล้ว ${n} คน`);
  };

  const focusCell = (row: number, col: GridCol) => {
    const el = document.querySelector<HTMLInputElement>(`input[data-grid-row="${row}"][data-grid-col="${col}"]`);
    if (el) { el.focus(); el.select(); }
  };

  const handleGridKey = (e: React.KeyboardEvent<HTMLInputElement>, row: number, col: GridCol) => {
    const c = GRID_COLS.indexOf(col);
    if (e.key === 'Enter' || e.key === 'ArrowDown') { e.preventDefault(); focusCell(row + 1, col); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); focusCell(row - 1, col); }
    else if (e.key === 'ArrowRight' && e.currentTarget.selectionStart === e.currentTarget.value.length && GRID_COLS[c + 1]) { e.preventDefault(); focusCell(row, GRID_COLS[c + 1]); }
    else if (e.key === 'ArrowLeft' && e.currentTarget.selectionStart === 0 && c > 0) { e.preventDefault(); focusCell(row, GRID_COLS[c - 1]); }
  };

  // drag-fill: mouse down on the handle, move over rows, release to copy the value down/up
  const [fill, setFill] = useState<{ col: GridCol; from: number; to: number } | null>(null);
  useEffect(() => {
    if (!fill) return;
    const finish = () => {
      setFill(null);
      if (fill.to === fill.from) return;
      const src = currentClass.students[fill.from];
      if (!src) return;
      const rawSrcVal = scoreOf(src)[fill.col];
      const isTerm2Col = fill.col === 'term2Coursework' || fill.col === 'term2FinalExam';
      const value = rawSrcVal === undefined && isTerm2Col ? null : Number(rawSrcVal ?? 0);
      const [a, b] = fill.to > fill.from ? [fill.from + 1, fill.to] : [fill.to, fill.from - 1];
      const changes: Array<{ row: number; col: GridCol; value: number | null }> = [];
      for (let r = a; r <= b; r++) changes.push({ row: r, col: fill.col, value });
      const n = applyCells(changes);
      toast.success(value === null ? `ล้างค่าให้อีก ${n} คน` : `คัดลอกค่า ${value} ให้อีก ${n} คน`);
    };
    window.addEventListener('mouseup', finish);
    return () => window.removeEventListener('mouseup', finish);
  }, [fill, currentClass.students, scoreOf, applyCells]);

  const handleGridBatchSave = useCallback((items: Array<{ studentCode: string; patch: ScorePatch }>) => {
    updateStudentScores(items.map(it => ({
      classId: currentClass.classId,
      studentCode: it.studentCode,
      subjectCode: currentSubject.code,
      patch: it.patch,
    })));
    setSavedToast(true);
    setTimeout(() => setSavedToast(false), 1800);
  }, [currentClass.classId, currentSubject.code, updateStudentScores]);

  const gridInput = (st: (typeof currentClass.students)[number], row: number, col: GridCol, style: React.CSSProperties) => {
    const sc = scoreOf(st);
    const key = `${currentSubject.code}|${st.code}|${col}`;
    const displayValue = key in gridDrafts ? gridDrafts[key] : (sc[col] ?? '');
    const inFill = fill && fill.col === col && row >= Math.min(fill.from, fill.to) && row <= Math.max(fill.from, fill.to);
    return (
      <div
        className="grid-cell"
        style={{ position: 'relative', outline: inFill ? '2px dashed #0284C7' : undefined, outlineOffset: -2 }}
        onMouseOver={() => setFill(f => (f && f.col === col && f.to !== row ? { ...f, to: row } : f))}
      >
        <input
          type="number"
          min={0}
          max={gridMaxFor(scheme, col, currentSubject.hours)}
          step="any"
          value={displayValue}
          disabled={entryLocked}
          data-grid-row={row}
          data-grid-col={col}
          onPaste={ev => handleGridPaste(ev, row, col)}
          onKeyDown={ev => handleGridKey(ev, row, col)}
          onFocus={ev => ev.target.select()}
          onChange={e => handleGridInputChange(st.code, row, col, e.target.value)}
          onBlur={() => flushGridDrafts()}
          title="วางหลายช่องจาก Excel ได้ (Ctrl+V) · ลากจุดมุมขวาล่างเพื่อคัดลอกลง · Enter ไปแถวถัดไป"
          style={style}
        />
        <span
          className="fill-handle no-print"
          onMouseDown={e => { e.preventDefault(); setFill({ col, from: row, to: row }); }}
          title="ลากลงเพื่อคัดลอกค่านี้ให้คนถัดไป"
        />
      </div>
    );
  };

  const handlePasteModalApply = (records: Array<{ studentId: string; values: Record<string, number | null> }>) => {
    flushGridDrafts();
    const cells: Array<{ classId: string; studentCode: string; subjectCode: string; patch: ScorePatch }> = [];
    for (const rec of records) {
      const st = currentClass.students.find(s => s.code === rec.studentId);
      if (!st) continue;
      const patch: ScorePatch = {};
      for (const col of ['coursework', 'finalExam', 'term2Coursework', 'term2FinalExam'] as const) {
        const v = rec.values[col];
        if (v !== null && v !== undefined) patch[col] = clampFor(col, v);
      }
      if (Object.keys(patch).length > 0) {
        cells.push({ classId: currentClass.classId, studentCode: st.code, subjectCode: currentSubject.code, patch });
      }
    }
    if (cells.length) updateStudentScores(cells);
    setSavedToast(true);
    setTimeout(() => setSavedToast(false), 2000);
    toast.success(`บันทึกคะแนนจาก Excel สำเร็จ ${cells.length} คน`);
  };

  const pasteStudentRows = useMemo(() => {
    return currentClass.students.map(st => {
      const sc = st.scores[currentSubject.code];
      return {
        id: st.code,
        code: st.code,
        name: st.name,
        currentValues: {
          coursework: sc?.coursework ?? 0,
          finalExam: sc?.finalExam ?? 0,
          ...(scheme.yearly ? { term2Coursework: sc?.term2Coursework ?? '', term2FinalExam: sc?.term2FinalExam ?? '' } : {}),
        },
      };
    });
  }, [currentClass.students, currentSubject.code, scheme.yearly]);

  const exportSubjectCsv = () => {
    flushGridDrafts();
    const rows: Array<Array<string | number>> = [
      [`ผลการประเมินกลุ่มสาระการเรียนรู้ ${currentSubject.group} รายวิชา ${currentSubject.name} รหัสวิชา ${currentSubject.code}`],
      [`ชั้น ${currentClass.className} (${currentClass.shortName}/${currentClass.room})`, semesterLabel, `ครูผู้สอน: ${currentSubject.teacher}`, `ผู้อำนวยการ: ${DIRECTOR_NAME}`],
      [],
      [
        'เลขที่', 'เลขประจำตัว', 'ชื่อ-สกุล',
        'เวลาเรียนเต็ม', 'เวลามาเรียน', 'ร้อยละเวลาเรียน',
        ...(scheme.yearly
          ? [`ภาค 1 เก็บ (${scheme.courseworkMax})`, `ภาค 1 ปลายภาค (${scheme.finalMax})`, 'รวมภาค 1 (50)',
             `ภาค 2 เก็บ (${scheme.courseworkMax})`, `ภาค 2 ปลายภาค (${scheme.finalMax})`, 'รวมภาค 2 (50)', 'รวมทั้งปี (100)']
          : [`ระหว่างภาค (${scheme.courseworkMax})`, `ปลายภาค (${scheme.finalMax})`, 'รวมคะแนน (100)']),
        'ระดับผลการเรียน', 'ผลการแก้ไข',
        'คุณลักษณะอันพึงประสงค์ (0-3)', 'การอ่านคิดวิเคราะห์และเขียน (0-3)',
      ],
      ...currentClass.students.map(st => {
        const sc = st.scores[currentSubject.code] || blankScore(currentSubject.hours);
        const attPct = currentSubject.hours > 0 ? ((sc.attendedHours / currentSubject.hours) * 100).toFixed(1) : '100.0';
        const hasTerm2 = sc.term2Coursework !== undefined || sc.term2FinalExam !== undefined;
        const scoreCells = scheme.yearly
          ? [sc.coursework, sc.finalExam, sc.coursework + sc.finalExam,
             sc.term2Coursework ?? '', sc.term2FinalExam ?? '',
             hasTerm2 ? (sc.term2Coursework ?? 0) + (sc.term2FinalExam ?? 0) : '', hasTerm2 ? sc.total : '']
          : [sc.coursework, sc.finalExam, sc.total];
        return [
          st.no, st.code, st.name,
          currentSubject.hours, sc.attendedHours, `${attPct}%`,
          ...scoreCells, sc.grade, sc.remedial?.grade ?? '',
          sc.traitScore, sc.readThinkScore,
        ];
      }),
    ];
    downloadCsvReport(`ปพ5_${currentClass.shortName}_${currentSubject.code}_${currentSubject.name}`, rows);
  };

  if (!staffScope.isAdmin && myClasses.length === 0) {
    return (
      <SmartSchoolLayout pageTitle="บันทึกคะแนน & พิมพ์เล่ม ปพ.5">
        <div style={{
          background: '#FFFFFF', borderRadius: 16, border: '1px solid #E2E8F0',
          maxWidth: 580, margin: '28px auto', padding: '28px 24px', textAlign: 'center',
          boxShadow: '0 4px 16px rgba(15,23,42,0.04)',
        }}>
          <div style={{ fontSize: '2.2rem', marginBottom: 8 }}>📘</div>
          <h2 style={{ margin: '0 0 8px', fontSize: '1.12rem', fontWeight: 900, color: '#0F172A' }}>
            {hasClassesInOtherTerm
              ? `ไม่มีรายวิชาที่ท่านสอนใน${semesterLabel}`
              : 'ยังไม่มีชั้นเรียนหรือรายวิชา ป.1–ม.3 ที่ท่านรับผิดชอบ'}
          </h2>
          <p style={{ margin: '0 0 18px', fontSize: '0.88rem', color: '#475569', lineHeight: 1.65 }}>
            {hasClassesInOtherTerm
              ? 'รายวิชาที่ท่านรับผิดชอบอยู่ในอีกภาคเรียนหนึ่ง สามารถสลับภาคเรียนด้านล่างเพื่อเข้าบันทึกคะแนนได้ทันที'
              : 'ระบบ ปพ.5 ใช้สำหรับชั้นประถมศึกษาปีที่ 1 ถึง มัธยมศึกษาปีที่ 3 หากท่านเป็นครูผู้สอนหรือครูประจำชั้นแต่ยังไม่เห็นรายชื่อวิชา กรุณาแจ้งผู้ดูแลระบบตรวจสอบชื่อครูผู้สอนให้ตรงกับทะเบียนบุคลากร'}
          </p>
          <div style={{ maxWidth: 320, margin: '0 auto', textAlign: 'left' }}>
            <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 800, color: '#334155', marginBottom: 6 }}>
              📅 เปลี่ยนภาคเรียน / ปีการศึกษา
            </label>
            <select
              value={semesterLabel}
              onChange={e => setSemesterLabel(e.target.value)}
              style={selStyle}
            >
              <option value="ภาคเรียนที่ 1 ปีการศึกษา 2569">ภาคเรียนที่ 1 ปีการศึกษา 2569</option>
              <option value="ภาคเรียนที่ 2 ปีการศึกษา 2569">ภาคเรียนที่ 2 ปีการศึกษา 2569</option>
            </select>
          </div>
        </div>
      </SmartSchoolLayout>
    );
  }

  if (printMode) {
    return (
      <div className="pp5-print-wrapper" style={{ background: '#475569', minHeight: '100vh', padding: '24px 16px' }}>
        <style>{`@media print { .pp5-print-wrapper { background: #FFFFFF !important; padding: 0 !important; min-height: auto !important; } }`}</style>
        <div
          className="no-print"
          style={{
            maxWidth: '210mm',
            margin: '0 auto 14px',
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
              onClick={() => setPrintMode(false)}
              style={{
                background: '#F1F5F9', border: '1px solid #CBD5E1', borderRadius: 8,
                padding: '8px 14px', fontWeight: 800, cursor: 'pointer', color: '#1E293B',
                display: 'inline-flex', alignItems: 'center', gap: 6,
              }}
            >
              <ArrowLeft size={16} /> กลับหน้ากรอกคะแนน
            </button>
            <div>
              <div style={{ fontWeight: 900, color: '#0F172A', fontSize: '0.95rem' }}>
                โหมดพิมพ์ ปพ.5 แบบ SGS (รูปแบบเอกสารราชการ)
              </div>
              <div style={{ fontSize: '0.78rem', color: '#64748B' }}>
                วิชา {currentSubject.code} {currentSubject.name} · ชั้น {currentClass.className} ({currentClass.students.length} คน)
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <WordExportButton
              fileName={`ปพ5_${currentSubject.code}_${currentClass.shortName}`}
              selector=".sgs-book"
              label="ดาวน์โหลด Word (.docx)"
              style={{ borderRadius: 10, padding: '10px 18px', fontSize: '0.88rem', background: '#0369A1' }}
            />
            <button
              type="button"
              onClick={() => window.print()}
              style={{
                background: '#1D4ED8', color: 'white', border: 'none', borderRadius: 10,
                padding: '10px 20px', fontWeight: 900, fontSize: '0.9rem', cursor: 'pointer',
                display: 'inline-flex', alignItems: 'center', gap: 8,
                boxShadow: '0 4px 14px rgba(29,78,216,0.35)',
              }}
            >
              <Printer size={18} /> สั่งพิมพ์ทันที
            </button>
          </div>
        </div>

        <SgsPorPor5PrintBook
          currentClass={currentClass}
          currentSubject={currentSubject}
          semesterLabel={semesterLabel}
          plan={subjectPlan}
          measurementHeadName={academicHeadName}
          deputyDirectorName={DEPUTY_DIRECTOR_NAME}
        />
      </div>
    );
  }

  return (
    <SmartSchoolLayout pageTitle="บันทึกคะแนน & พิมพ์เล่ม ปพ.5">
      <div className="no-print">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, marginBottom: 16 }}>
          <div>
            <h1 style={{ margin: 0, fontSize: '1.35rem', fontWeight: 900, color: '#0F172A', display: 'flex', alignItems: 'center', gap: 8 }}>
              <BookOpen size={24} color="#0284C7" /> วิชาที่ฉันสอน / บันทึกคะแนน & พิมพ์เล่ม ปพ.5 ครบวงจร
            </h1>
            <div style={{ fontSize: '0.82rem', color: '#64748B', marginTop: 2 }}>
              กรอกครั้งเดียว ซิงค์เข้าสมุดพก ปพ.6, แดชบอร์ด ผอ., และหน้าประกาศผลสอบออนไลน์ พร้อมพิมพ์เล่ม SSS ปพ.5 ครบทุกหน้าตามไฟล์ปพ5.xlsx
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {savedToast && (
              <span style={{
                background: '#DCFCE7', color: '#15803D', padding: '8px 12px',
                borderRadius: 8, fontSize: '0.8rem', fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: 5,
              }}>
                <CheckCircle2 size={15} /> ซิงค์เข้า ปพ.6 & แดชบอร์ด ผอ. แล้ว
              </span>
            )}

            <button
              type="button"
              onClick={() => setShowPasteModal(true)}
              disabled={entryLocked}
              style={{
                background: '#0F172A', color: 'white', border: 'none', borderRadius: 999,
                padding: '9px 16px', fontWeight: 800, fontSize: '0.82rem', cursor: 'pointer',
                display: 'inline-flex', alignItems: 'center', gap: 6,
              }}
            >
              <ClipboardPaste size={15} /> วางคะแนนจาก Excel
            </button>

            {staffScope.isAdmin && <button
              type="button"
              onClick={publishClassResultsOnline}
              disabled={publishingOnline}
              style={{
                background: '#EA580C', color: 'white', border: 'none', borderRadius: 999,
                padding: '9px 16px', fontWeight: 800, fontSize: '0.82rem', cursor: 'pointer',
                display: 'inline-flex', alignItems: 'center', gap: 6,
              }}
            >
              <Megaphone size={15} /> {publishingOnline ? 'กำลังส่ง...' : 'เผยแพร่ผลสอบออนไลน์ (/results)'}
            </button>}

            <button
              type="button"
              onClick={handleOpenPrint}
              style={{
                background: '#1D4ED8', color: 'white', border: 'none', borderRadius: 999,
                padding: '9px 18px', fontWeight: 900, fontSize: '0.84rem', cursor: 'pointer',
                display: 'inline-flex', alignItems: 'center', gap: 6,
                boxShadow: '0 4px 12px rgba(29,78,216,0.25)',
              }}
            >
              <Printer size={15} /> พิมพ์ ปพ.5 (แบบ SGS)
            </button>

            <button
              type="button"
              onClick={exportSubjectCsv}
              style={{
                background: '#15803D', color: 'white', border: 'none', borderRadius: 999,
                padding: '9px 18px', fontWeight: 800, fontSize: '0.84rem', cursor: 'pointer',
                display: 'inline-flex', alignItems: 'center', gap: 6,
              }}
            >
              <Download size={15} /> ส่งออก CSV
            </button>
          </div>
        </div>

        {/* Select Class, Subject & Semester */}
        <div style={{
          background: '#FFFFFF', borderRadius: 14, padding: '18px 20px',
          marginBottom: 16, border: '1px solid #E2E8F0',
          display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 16,
        }}>
          <div>
            <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 800, color: '#334155', marginBottom: 6 }}>
              🏫 เลือกระดับชั้นเรียน
            </label>
            <select
              value={selectedClassId}
              onChange={e => handleClassChange(e.target.value)}
              style={selStyle}
            >
              {myClasses.map(c => (
                <option key={c.classId} value={c.classId}>
                  ชั้น {c.className} ({c.shortName}/1) — {c.students.length} คน
                </option>
              ))}
            </select>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 800, color: '#334155', marginBottom: 6 }}>
              📘 เลือกรายวิชาที่สอน
            </label>
            <select
              value={currentSubject.code}
              onChange={e => setSelectedSubjectCode(e.target.value)}
              style={selStyle}
            >
              {visibleSubjects.map(s => (
                <option key={s.code} value={s.code}>
                  {staffScope.canEditSubject(s.teacher) ? '' : '🔒 '}{s.code} — {s.name} ({s.type} · {s.credits} นก. · {s.teacher})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 800, color: '#334155', marginBottom: 6 }}>
              📅 ภาคเรียน / ปีการศึกษา
            </label>
            <select
              value={semesterLabel}
              onChange={e => setSemesterLabel(e.target.value)}
              style={selStyle}
            >
              <option value="ภาคเรียนที่ 1 ปีการศึกษา 2569">ภาคเรียนที่ 1 ปีการศึกษา 2569</option>
              <option value="ภาคเรียนที่ 2 ปีการศึกษา 2569">ภาคเรียนที่ 2 ปีการศึกษา 2569</option>
            </select>
          </div>
        </div>

        {/* Grade Summary Strip */}
        <div style={{
          background: '#FFFFFF', borderRadius: 14, padding: '14px 20px',
          marginBottom: 16, border: '1px solid #E2E8F0',
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12,
        }}>
          <div>
            <div style={{ fontWeight: 900, fontSize: '1rem', color: '#0F172A' }}>
              {currentSubject.code} {currentSubject.name} ({currentSubject.type})
            </div>
            <div style={{ fontSize: '0.8rem', color: '#64748B', marginTop: 2 }}>
              ครูผู้สอน: <b>{currentSubject.teacher}</b> · {scheme.weightLabel}: <b>{currentSubject.credits}</b> · เวลาเรียน: <b>{currentSubject.hours} {scheme.yearly ? 'ชั่วโมง/ปี' : 'ชั่วโมง/ภาค'}</b>{scheme.yearly ? ' · ตัดเกรดจากผลรวม 2 ภาคเรียน' : ''}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {(['4', '3.5', '3', '2.5', '2', '1.5', '1', '0', 'ร', 'มส'] as const).map(g => (
              <div key={g} style={{
                padding: '6px 10px', borderRadius: 10, background: '#F8FAFC',
                border: '1px solid #E2E8F0', textAlign: 'center', minWidth: 46,
              }}>
                <div style={{ fontSize: '0.68rem', fontWeight: 800, color: '#64748B' }}>เกรด {g}</div>
                <div style={{ fontSize: '0.95rem', fontWeight: 900, color: g === '0' || g === 'ร' || g === 'มส' ? '#DC2626' : '#0284C7' }}>
                  {gradeDistribution.dist[g]}
                </div>
              </div>
            ))}
            {gradeDistribution.undecided > 0 && (
              <div style={{
                padding: '6px 10px', borderRadius: 10, background: '#FFFBEB',
                border: '1px solid #FDE68A', textAlign: 'center', minWidth: 58,
              }}>
                <div style={{ fontSize: '0.68rem', fontWeight: 800, color: '#92400E' }}>รอตัดสิน</div>
                <div style={{ fontSize: '0.95rem', fontWeight: 900, color: '#B45309' }}>
                  {gradeDistribution.undecided}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Explicit Study-Time Diff Banner (No Writes on Load!) */}
        {pendingAutoHours && !baseLocked && (
          <div role="status" className="no-print" style={{
            background: '#FEF3C7', border: '1px solid #F59E0B', borderRadius: 12,
            padding: '10px 14px', marginBottom: 12, display: 'flex', alignItems: 'center',
            justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, color: '#78350F',
          }}>
            <div style={{ fontSize: '0.84rem', fontWeight: 800 }}>
              🕒 พบเวลาเรียนจากระบบเช็คชื่อ ({pendingAutoHours.checkedDays} วันเปิดเรียน) ที่ต่างจากที่บันทึกไว้ {pendingAutoHours.cells.length} รายการ (ยังไม่ได้เขียนทับจนกว่าจะกดยืนยัน)
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                onClick={applyPendingAutoHours}
                style={{
                  background: '#D97706', color: 'white', border: 'none', borderRadius: 8,
                  padding: '6px 14px', fontWeight: 800, fontSize: '0.8rem', cursor: 'pointer',
                }}
              >
                อัปเดตเวลาเรียนที่เปลี่ยน ({pendingAutoHours.cells.length})
              </button>
              <button
                type="button"
                onClick={() => setPendingAutoHours(null)}
                style={{
                  background: 'white', color: '#78350F', border: '1px solid #F59E0B', borderRadius: 8,
                  padding: '6px 10px', fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer',
                }}
              >
                ปิดไว้ก่อน
              </button>
            </div>
          </div>
        )}

        {loadError && (
          <div role="alert" className="no-print" style={{
            background: '#FEF2F2', border: '1px solid #FCA5A5', color: '#991B1B',
            borderRadius: 10, padding: '10px 14px', marginBottom: 12, display: 'flex',
            alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, fontWeight: 700,
          }}>
            <span>⚠️ โหลดคะแนนจากเซิร์ฟเวอร์ไม่สำเร็จ ({loadError})</span>
            <button
              type="button"
              onClick={() => void resetToDefault()}
              style={{ background: '#DC2626', color: 'white', border: 'none', borderRadius: 8, padding: '5px 12px', fontWeight: 800, cursor: 'pointer' }}
            >
              ลองโหลดใหม่
            </button>
          </div>
        )}

        {/* Smart Auto-Sync & 1-Click Bulk Action Strip */}
        <div style={{
          background: '#F0F9FF', border: '1px solid #BAE6FD', borderRadius: 12,
          padding: '12px 16px', marginBottom: 14, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10,
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800, color: '#0369A1', fontSize: '0.84rem' }}>
            <Sparkles size={16} /> ⚡ เชื่อมข้อมูลอัตโนมัติ & ทางลัดทั้งห้อง (ไม่ต้องกรอกซ้ำ):
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={syncAttendanceFromCloud}
              disabled={syncingAtt}
              style={{
                background: '#0284C7', color: 'white', border: 'none', borderRadius: 8,
                padding: '6px 12px', fontWeight: 800, fontSize: '0.78rem', cursor: 'pointer',
                display: 'inline-flex', alignItems: 'center', gap: 5,
              }}
            >
              <RefreshCw size={13} /> {syncingAtt ? 'กำลังดึงเช็คชื่อ...' : 'ดึงเวลาเรียนจริงจากระบบเช็คชื่อ'}
            </button>
            <button
              type="button"
              onClick={syncTraitFromBehavior}
              style={{
                background: '#059669', color: 'white', border: 'none', borderRadius: 8,
                padding: '6px 12px', fontWeight: 800, fontSize: '0.78rem', cursor: 'pointer',
                display: 'inline-flex', alignItems: 'center', gap: 5,
              }}
            >
              <ShieldCheck size={13} /> คำนวณคุณลักษณะฯ จากแต้มความประพฤติ
            </button>
            <button
              type="button"
              onClick={() => bulkSetSubjectField('full_hours')}
              style={{
                background: 'white', color: '#0369A1', border: '1px solid #7DD3FC',
                borderRadius: 8, padding: '6px 12px', fontWeight: 800, fontSize: '0.78rem', cursor: 'pointer',
              }}
            >
              ✓ เวลาเรียนเต็ม {currentSubject.hours} ชม.
            </button>
            <button
              type="button"
              onClick={() => bulkSetSubjectField('trait_3')}
              style={{
                background: 'white', color: '#047857', border: '1px solid #6EE7B7',
                borderRadius: 8, padding: '6px 12px', fontWeight: 800, fontSize: '0.78rem', cursor: 'pointer',
              }}
            >
              ✓ คุณลักษณะฯ = 3 ทั้งห้อง
            </button>
            <button
              type="button"
              onClick={() => bulkSetSubjectField('read_3')}
              style={{
                background: 'white', color: '#6D28D9', border: '1px solid #C4B5FD',
                borderRadius: 8, padding: '6px 12px', fontWeight: 800, fontSize: '0.78rem', cursor: 'pointer',
              }}
            >
              ✓ อ่านคิดวิเคราะห์ฯ = 3 ทั้งห้อง
            </button>
          </div>
        </div>

        {/* SGS-style entry: full marks per indicator, traits / reading per item, entry lock */}
        <div className="no-print" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
          {([['scores', 'บันทึกคะแนน'], ['items', 'คุณลักษณะ / อ่าน คิด เขียน']] as const).map(([key, label]) => (
            <button key={key} type="button" onClick={() => setEntryTab(key)} aria-pressed={entryTab === key}
              style={{ border: 'none', borderRadius: 10, padding: '8px 16px', fontWeight: 800, cursor: 'pointer', background: entryTab === key ? '#0F172A' : '#E2E8F0', color: entryTab === key ? 'white' : '#0F172A' }}>
              {label}
            </button>
          ))}
          {entryTab === 'scores' && (
            <button type="button" onClick={() => setShowPlanEditor(true)} disabled={entryLocked}
              style={{ border: '1px solid #0369A1', borderRadius: 10, padding: '7px 14px', fontWeight: 800, cursor: 'pointer', background: 'white', color: '#0369A1' }}>
              {subjectPlan ? 'แก้คะแนนเต็มรายตัวชี้วัด' : 'ตั้งคะแนนเต็มรายตัวชี้วัด (แบบ SGS)'}
            </button>
          )}
          {entryTab === 'scores' && subjectPlan && scheme.yearly && [0, 1].map(t => (
            <button key={t} type="button" onClick={() => setPlanTerm(t)} aria-pressed={planTerm === t}
              style={{ border: 'none', borderRadius: 999, padding: '6px 14px', fontWeight: 800, cursor: 'pointer', background: planTerm === t ? '#0369A1' : '#F1F5F9', color: planTerm === t ? 'white' : '#0F172A' }}>
              ภาคเรียนที่ {t + 1}
            </button>
          ))}
        </div>
        {!scoresLoaded && (
          <div role="status" className="no-print" style={{ background: '#E0F2FE', border: '1px solid #7DD3FC', color: '#075985', borderRadius: 10, padding: '10px 14px', marginBottom: 10, fontWeight: 700 }}>
            กำลังโหลดคะแนนจากระบบ… กรอกได้เมื่อโหลดเสร็จ
          </div>
        )}
        {!baseLocked && !subjectEditable && (
          <div role="status" className="no-print" style={{ background: '#FEF3C7', border: '1px solid #FCD34D', color: '#78350F', borderRadius: 10, padding: '10px 14px', marginBottom: 10, fontWeight: 700 }}>
            🔒 วิชานี้ {currentSubject.teacher} เป็นผู้สอน — ดูได้อย่างเดียว แก้ไขได้เฉพาะวิชาที่ท่านสอน
          </div>
        )}
        {closedByRegistrar && (
          <div role="status" className="no-print" style={{ background: '#FEF3C7', border: '1px solid #FCD34D', color: '#78350F', borderRadius: 10, padding: '10px 14px', marginBottom: 10, fontWeight: 700 }}>
            งานทะเบียนปิดการบันทึกผลการเรียนแล้ว — ดูคะแนนได้ แก้ไขไม่ได้ (ติดต่องานทะเบียน/วัดผล)
          </div>
        )}
        {showPlanEditor && (
          <PlanEditor
            title={`คะแนนเต็มรายตัวชี้วัด ${currentSubject.code} ${currentSubject.name} (${currentClass.shortName})`}
            scheme={scheme}
            plan={subjectPlan}
            copyOptions={copyPlanOptions}
            onSave={async plan => {
              if (!subjectEditable) return;
              await savePlan(currentClass.classId, currentSubject.code, plan);
              toast.success('บันทึกคะแนนเต็มรายตัวชี้วัดแล้ว');
            }}
            onDelete={subjectPlan && subjectEditable ? async () => {
              await deletePlan(currentClass.classId, currentSubject.code);
            } : undefined}
            onClose={() => setShowPlanEditor(false)}
          />
        )}

        {entryTab === 'items' ? (
          <div style={{ background: '#FFFFFF', borderRadius: 16, border: '1px solid #E2E8F0', overflow: 'hidden' }}>
            <ItemsGrid
              students={currentClass.students}
              subjectCode={currentSubject.code}
              locked={entryLocked}
              onSave={saveCell}
              onBatchSave={handleGridBatchSave}
            />
          </div>
        ) : subjectPlan ? (
          <div style={{ background: '#FFFFFF', borderRadius: 16, border: '1px solid #E2E8F0', overflow: 'hidden' }}>
            <IndicatorGrid
              students={currentClass.students}
              subjectCode={currentSubject.code}
              subjectHours={currentSubject.hours}
              scheme={scheme}
              plan={subjectPlan}
              term={scheme.yearly ? planTerm : 0}
              locked={entryLocked}
              onSave={saveCell}
              onBatchSave={handleGridBatchSave}
            />
          </div>
        ) : (
        <div style={{
          background: '#FFFFFF', borderRadius: 16, border: '1px solid #E2E8F0',
          boxShadow: '0 4px 16px rgba(15,23,42,0.04)', overflow: 'hidden',
        }}>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
              <thead>
                <tr style={{ background: '#1E293B', color: 'white' }}>
                  <th style={{ ...thP5, width: 52 }}>เลขที่</th>
                  <th style={{ ...thP5, width: 88 }}>รหัส</th>
                  <th style={{ ...thP5, textAlign: 'left', minWidth: 165, position: 'sticky', left: 0, zIndex: 3, background: '#1E293B', boxShadow: '2px 0 4px rgba(0,0,0,0.18)' }}>ชื่อ-นามสกุล</th>
                  <th style={{ ...thP5, width: 88 }}>เวลาเรียน<br />({currentSubject.hours} ชม.)</th>
                  {scheme.yearly ? (
                    <>
                      <th style={{ ...thP5, width: 100, background: '#0369A1' }}>ภาค 1 เก็บ<br />(เต็ม {scheme.courseworkMax})</th>
                      <th style={{ ...thP5, width: 100, background: '#0369A1' }}>ภาค 1 ปลายภาค<br />(เต็ม {scheme.finalMax})</th>
                      <th style={{ ...thP5, width: 100, background: '#075985' }}>ภาค 2 เก็บ<br />(เต็ม {scheme.courseworkMax})</th>
                      <th style={{ ...thP5, width: 100, background: '#075985' }}>ภาค 2 ปลายภาค<br />(เต็ม {scheme.finalMax})</th>
                      <th style={{ ...thP5, width: 85, background: '#0F172A' }}>รวมทั้งปี<br />(100)</th>
                    </>
                  ) : (
                    <>
                      <th style={{ ...thP5, width: 115, background: '#0369A1' }}>ระหว่างภาค<br />(เต็ม {scheme.courseworkMax})</th>
                      <th style={{ ...thP5, width: 115, background: '#0369A1' }}>สอบปลายภาค<br />(เต็ม {scheme.finalMax})</th>
                      <th style={{ ...thP5, width: 85, background: '#0F172A' }}>รวม<br />(100)</th>
                    </>
                  )}
                  <th style={{ ...thP5, width: 80, background: '#15803D' }}>เกรด</th>
                  <th style={{ ...thP5, width: 88 }}>สถานะพิเศษ<br />(ปกติ/ร/มส)</th>
                  <th style={{ ...thP5, width: 95 }}>คุณลักษณะฯ<br />(0-3: ไม่ผ่าน-ดีเยี่ยม)</th>
                  <th style={{ ...thP5, width: 95 }}>อ่านคิดฯ<br />(0-3)</th>
                </tr>
              </thead>
              <tbody>
                {currentClass.students.map((st, idx) => {
                  const sc = st.scores[currentSubject.code] || blankScore(currentSubject.hours);
                  const specialVal = sc.grade === 'ร' || sc.grade === 'มส' ? sc.grade : '';

                  const setSpecial = (spec: string) => {
                    updateStudentScore(currentClass.classId, st.code, currentSubject.code, { specialGrade: spec || null });
                    setSavedToast(true);
                    setTimeout(() => setSavedToast(false), 1800);
                  };

                  return (
                    <tr key={st.code} style={{ borderBottom: '1px solid #E2E8F0', background: '#FFFFFF' }}>
                      <td style={{ ...tdP5, fontWeight: 800 }}>{st.no}</td>
                      <td style={{ ...tdP5, color: '#475569', fontWeight: 700 }}>{st.code}</td>
                      <td style={{ ...tdP5, textAlign: 'left', fontWeight: 800, color: '#0F172A', position: 'sticky', left: 0, zIndex: 2, background: '#FFFFFF', boxShadow: '2px 0 4px rgba(15,23,42,0.06)' }}>{st.name}</td>
                      <td style={tdP5}>
                        {gridInput(st, idx, 'attendedHours', inpStyle)}
                      </td>
                      <td style={{ ...tdP5, background: '#F0F9FF' }}>
                        {gridInput(st, idx, 'coursework', { ...inpStyle, borderColor: '#38BDF8', fontWeight: 900 })}
                      </td>
                      <td style={{ ...tdP5, background: '#F0F9FF' }}>
                        {gridInput(st, idx, 'finalExam', { ...inpStyle, borderColor: '#38BDF8', fontWeight: 900 })}
                      </td>
                      {scheme.yearly && (
                        <>
                          <td style={{ ...tdP5, background: '#E0F2FE' }}>
                            {gridInput(st, idx, 'term2Coursework', { ...inpStyle, borderColor: '#0EA5E9', fontWeight: 900 })}
                          </td>
                          <td style={{ ...tdP5, background: '#E0F2FE' }}>
                            {gridInput(st, idx, 'term2FinalExam', { ...inpStyle, borderColor: '#0EA5E9', fontWeight: 900 })}
                          </td>
                        </>
                      )}
                      <td style={{ ...tdP5, fontWeight: 900, fontSize: '0.95rem', color: '#0F172A', background: '#F8FAFC' }}>
                        {sc.total}
                        {scheme.yearly && sc.term2Coursework === undefined && sc.term2FinalExam === undefined && (
                          <div style={{ fontSize: '0.7rem', fontWeight: 700, color: '#64748B' }}>ภาค 1 /50</div>
                        )}
                      </td>
                      <td style={{
                        ...tdP5,
                        fontWeight: 900,
                        fontSize: '1rem',
                        color: !effectiveGrade(sc) ? '#64748B' : effectiveGrade(sc) === '0' || effectiveGrade(sc) === 'ร' || effectiveGrade(sc) === 'มส' ? '#DC2626' : '#15803D',
                        background: !effectiveGrade(sc) ? '#F8FAFC' : effectiveGrade(sc) === '0' || effectiveGrade(sc) === 'ร' || effectiveGrade(sc) === 'มส' ? '#FEF2F2' : '#F0FDF4',
                      }} title={sc.remedial?.grade ? `เกรดเดิม ${sc.grade} → แก้ตัวเป็น ${sc.remedial.grade}` : undefined}>
                        {effectiveGrade(sc) || (scheme.yearly ? <span style={{ fontSize: '0.72rem', fontWeight: 700 }}>รอภาค 2</span> : '-')}
                        {sc.remedial?.grade && (
                          <div style={{ fontSize: '0.65rem', fontWeight: 700, color: '#0369A1' }}>แก้ตัว</div>
                        )}
                      </td>
                      <td style={tdP5}>
                        <select
                          value={specialVal}
                          onChange={e => setSpecial(e.target.value)}
                          disabled={entryLocked}
                          style={{ ...inpStyle, width: 76, color: specialVal ? '#DC2626' : '#475569' }}
                        >
                          <option value="">ปกติ</option>
                          <option value="ร">ติด ร</option>
                          <option value="มส">ติด มส</option>
                        </select>
                      </td>
                      <td style={tdP5}>
                        {gridInput(st, idx, 'traitScore', inpStyle)}
                      </td>
                      <td style={tdP5}>
                        {gridInput(st, idx, 'readThinkScore', inpStyle)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
        )}

        <ExcelPasteModal
          isOpen={showPasteModal}
          onClose={() => setShowPasteModal(false)}
          title={`📋 วางคะแนน ปพ.5 จาก Excel (${currentSubject.code} ${currentSubject.name})`}
          subtitle={scheme.yearly
            ? `คัดลอกคอลัมน์คะแนนภาค 1 / ภาค 2 (เก็บ ${scheme.courseworkMax}, ปลายภาค ${scheme.finalMax}) จาก Excel แล้ววางลงด้านล่าง`
            : `คัดลอกคอลัมน์คะแนนระหว่างภาค (${scheme.courseworkMax}) และ/หรือ สอบปลายภาค (${scheme.finalMax}) จาก Excel แล้ววางลงด้านล่าง`}
          themeColor="#0284C7"
          students={pasteStudentRows}
          columns={[
            { key: 'coursework', label: scheme.yearly ? 'ภาค 1 เก็บ' : 'คะแนนระหว่างภาค', unit: String(scheme.courseworkMax), min: 0, max: scheme.courseworkMax, placeholder: '' },
            { key: 'finalExam', label: scheme.yearly ? 'ภาค 1 ปลายภาค' : 'สอบปลายภาค', unit: String(scheme.finalMax), min: 0, max: scheme.finalMax, placeholder: '' },
            ...(scheme.yearly ? [
              { key: 'term2Coursework', label: 'ภาค 2 เก็บ', unit: String(scheme.courseworkMax), min: 0, max: scheme.courseworkMax, placeholder: '' },
              { key: 'term2FinalExam', label: 'ภาค 2 ปลายภาค', unit: String(scheme.finalMax), min: 0, max: scheme.finalMax, placeholder: '' },
            ] : []),
          ]}
          onApply={handlePasteModalApply}
        />
      </div>

      {/* Fallback when pressing Ctrl+P directly on the PorPor5 page */}
      <div className="only-print-pp5 print-area">
        <SgsPorPor5PrintBook
          currentClass={currentClass}
          currentSubject={currentSubject}
          semesterLabel={semesterLabel}
          plan={subjectPlan}
          measurementHeadName={academicHeadName}
          deputyDirectorName={DEPUTY_DIRECTOR_NAME}
        />
      </div>

      <style>{`
        .only-print-pp5 { display: none; }
        @media print {
          .only-print-pp5 { display: block !important; }
        }
      `}</style>
    </SmartSchoolLayout>
  );
}

const selStyle: React.CSSProperties = {
  width: '100%',
  padding: '10px 14px',
  borderRadius: 10,
  border: '1.5px solid #CBD5E1',
  fontWeight: 700,
  fontSize: '0.88rem',
  color: '#0F172A',
};

const thP5: React.CSSProperties = {
  padding: '10px 6px',
  fontWeight: 800,
  fontSize: '0.76rem',
  textAlign: 'center',
  borderRight: '1px solid rgba(255,255,255,0.12)',
};

const tdP5: React.CSSProperties = {
  padding: '7px 6px',
  textAlign: 'center',
  borderRight: '1px solid #F1F5F9',
};

const inpStyle: React.CSSProperties = {
  width: 64,
  padding: '5px 6px',
  borderRadius: 6,
  border: '1px solid #CBD5E1',
  textAlign: 'center',
  fontWeight: 700,
  fontSize: '0.83rem',
};
