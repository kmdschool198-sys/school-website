import { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { flushSync } from 'react-dom';
import { collection, doc, getDocs, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import { toast } from '../components/GlobalToast';
import { SCHOOL_NAME, DIRECTOR_NAME } from '../config/siteLinks';
import { Printer, Search, Eye, FileText, ArrowLeft, Edit3, Check, RotateCcw, Sparkles, ClipboardCheck, AlertTriangle, CheckCircle2 } from 'lucide-react';
import SmartSchoolLayout from '../components/SmartSchoolLayout';
import TeacherLoginGate from '../components/TeacherLoginGate';
import { canManageStaffUsers, useTeacherAuth } from '../utils/teacherAuth';
import { useFirestoreAuthed } from '../utils/useSignedIn';
import { useStaffScope } from '../utils/staffScope';
import { useSchoolRoster } from '../utils/useSchoolRoster';
import { useAssessmentPlans, useGradingStatus } from '../utils/assessmentStorage';
import ActivityGrid from '../components/sgs/ActivityGrid';
import { useAcademicData, type EvaluationPatch, type ScorePatch } from '../utils/academicStorage';
import {
  COMPETENCY_ITEMS,
  PORPOR6_EXCLUDED_TECH_CODES,
  calculateStudentGPA,
  calculateClassRanks,
  defaultSemesterForDate,
  effectiveCompetencyResult,
  scoreScheme,
  subjectsForSemester,
  effectiveGrade,
  type ClassAcademicData,
  type AcademicStudentRecord,
} from '../data/academicData';
import { activityOverall, itemsLevel, type ActivityMark } from '../utils/assessment';
import { findStudentDetails, useStudentDetails } from '../data/studentDetails';
import { sameStudent, studentCodeOf } from '../utils/studentKey';
import type { BehaviorLogEntry } from './BehaviorPage';
import SssPorPor6PrintBook, { type SssPp6SheetKey } from '../components/SssPorPor6PrintBook';
import { WordExportButton } from '../components/print/Official';

type PrintMode = 'none' | 'single' | 'batch';
type FormTemplate = 'sss_excel' | 'smartschool' | 'kmd_excel' | 'elective';
const MODAL_DEBOUNCE_MS = 500;
const COMPETENCY_SHORT = ['สื่อสาร', 'คิด', 'แก้ปัญหา', 'ทักษะชีวิต', 'เทคโนโลยี'] as const;

function summarizeLevelsMode(values: number[]): 'ดีเยี่ยม' | 'ดี' | 'ผ่าน' | 'ไม่ผ่าน' | null {
  if (!values.length) return null;
  const freq = [0, 0, 0, 0];
  for (const v of values) freq[Math.max(0, Math.min(3, Math.round(v)))] += 1;
  let bestLevel = 0;
  let bestCount = -1;
  for (let lvl = 0; lvl <= 3; lvl++) {
    if (freq[lvl] > bestCount || (freq[lvl] === bestCount && lvl > bestLevel)) {
      bestCount = freq[lvl];
      bestLevel = lvl;
    }
  }
  if (bestCount === 1 && values.length > 1) {
    const sorted = [...values].sort((a, b) => a - b);
    bestLevel = Math.max(0, Math.min(3, Math.round(sorted[Math.floor(sorted.length / 2)])));
  }
  return (['ไม่ผ่าน', 'ผ่าน', 'ดี', 'ดีเยี่ยม'] as const)[bestLevel];
}

function generateHomeroomComment(
  st: AcademicStudentRecord,
  classData: ClassAcademicData,
  gpaInfo: ReturnType<typeof calculateStudentGPA>,
  behaviorNet: number,
): string {
  const scheme = scoreScheme(classData.level);
  const enteredSubjs = classData.subjects.filter(s => st.scores[s.code] !== undefined);
  const attRatios = enteredSubjs
    .filter(s => s.hours > 0 && typeof st.scores[s.code]?.attendedHours === 'number')
    .map(s => (st.scores[s.code]!.attendedHours / s.hours) * 100);
  const avgAttPct = attRatios.length ? attRatios.reduce((a, b) => a + b, 0) / attRatios.length : 100;

  // Estimate performance score for primary Term 1 (when GPA isn't decided yet)
  const term1PctList = enteredSubjs.map(s => {
    const sc = st.scores[s.code]!;
    const maxTot = scheme.yearly && sc.term2Coursework === undefined && sc.term2FinalExam === undefined ? 50 : 100;
    return maxTot > 0 ? (sc.total / maxTot) * 100 : 0;
  });
  const avgScorePct = term1PctList.length ? term1PctList.reduce((a, b) => a + b, 0) / term1PctList.length : null;

  const hasFailOrInc = classData.subjects.some(s => {
    const g = effectiveGrade(st.scores[s.code]);
    return g === '0' || g === 'ร' || g === 'มส';
  });

  const variant = st.no % 3;
  let academicPart = '';
  if (hasFailOrInc) {
    academicPart = variant === 0
      ? 'ยังมีบางรายวิชาที่ต้องติดตามส่งงานและสอบแก้ตัวให้ครบถ้วน ขอความร่วมมือผู้ปกครองช่วยกำกับดูแลการทบทวนบทเรียนเพิ่มเติม'
      : variant === 1
        ? 'ควรเร่งปรับปรุงการส่งงานและทบทวนเนื้อหาในรายวิชาที่ยังไม่ผ่านเกณฑ์ หากตั้งใจฝึกฝนอย่างสม่ำเสมอจะสามารถพัฒนาได้ดีขึ้น'
        : 'ต้องได้รับการดูแลและเสริมทักษะในบางรายวิชาอย่างใกล้ชิด ครูพร้อมช่วยเหลือนักเรียนควบคู่กับการสนับสนุนจากผู้ปกครอง';
  } else if (gpaInfo.totalCredits > 0) {
    if (gpaInfo.gpa >= 3.5) {
      academicPart = variant === 0
        ? 'มีผลการเรียนอยู่ในระดับดีเยี่ยม มีความรับผิดชอบและตั้งใจเรียนสม่ำเสมอ ขอให้รักษามาตรฐานที่ดีนี้ต่อไป'
        : variant === 1
          ? 'ตั้งใจเรียนและส่งงานครบถ้วน ผลการเรียนยอดเยี่ยมมาก เป็นแบบอย่างที่ดีแก่เพื่อนร่วมชั้น'
          : 'มีพัฒนาการด้านการเรียนโดดเด่น ใฝ่เรียนรู้และมุ่งมั่นในการทำงาน ขอชื่นชมและเป็นกำลังใจให้ก้าวหน้ายิ่งขึ้น';
    } else if (gpaInfo.gpa >= 2.5) {
      academicPart = variant === 0
        ? 'มีผลการเรียนอยู่ในระดับดี มีความตั้งใจในการเรียนรู้ หากเพิ่มการทบทวนบทเรียนอย่างสม่ำเสมอจะพัฒนาได้ดียิ่งขึ้น'
        : variant === 1
          ? 'มีความรับผิดชอบและร่วมกิจกรรมในชั้นเรียนได้ดี สามารถพัฒนาศักยภาพในรายวิชาหลักให้สูงขึ้นได้อีก'
          : 'ผลการเรียนอยู่ในเกณฑ์ดี มีความพยายามในการทำงาน ควรฝึกทบทวนเนื้อหาก่อนสอบเพิ่มเติมเพื่อต่อยอดความสำเร็จ';
    } else {
      academicPart = variant === 0
        ? 'มีความตั้งใจแต่ควรเพิ่มความสม่ำเสมอในการอ่านทบทวนและทำการบ้าน ครูและผู้ปกครองร่วมกันส่งเสริมจะช่วยให้ผลการเรียนดีขึ้น'
        : variant === 1
          ? 'ควรเพิ่มสมาธิในการเรียนและฝึกทบทวนบทเรียนพื้นฐานอย่างต่อเนื่อง ขอเป็นกำลังใจให้พัฒนาตนเองในภาคเรียนถัดไป'
          : 'สามารถเรียนรู้ได้ตามลำดับ ควรฝึกฝนการทำแบบฝึกหัดและส่งงานให้ตรงเวลาอย่างสม่ำเสมอ';
    }
  } else if (avgScorePct !== null) {
    if (avgScorePct >= 80) {
      academicPart = 'มีผลการเรียนรู้ภาคเรียนที่ 1 อยู่ในระดับดีมาก ตั้งใจเรียนและส่งงานสม่ำเสมอ ขอให้รักษาความขยันหมั่นเพียรต่อไป';
    } else if (avgScorePct >= 65) {
      academicPart = 'มีพัฒนาการเรียนรู้ภาคเรียนที่ 1 อยู่ในเกณฑ์ดี มีความรับผิดชอบ ควรทบทวนบทเรียนอย่างต่อเนื่องเพื่อเตรียมพร้อมภาคเรียนที่ 2';
    } else {
      academicPart = 'ควรเพิ่มการทบทวนบทเรียนและฝึกอ่านเขียน-คำนวณอย่างสม่ำเสมอ เพื่อพัฒนาผลการเรียนรู้ให้ดียิ่งขึ้นในภาคเรียนที่ 2';
    }
  } else {
    academicPart = 'เข้าร่วมกิจกรรมการเรียนรู้ในชั้นเรียนได้ตามเกณฑ์ ขอให้ตั้งใจฝึกฝนและทบทวนบทเรียนอย่างสม่ำเสมอ';
  }

  const conductPart = avgAttPct < 85
    ? 'ควรมาเรียนให้สม่ำเสมอมากขึ้นเพื่อไม่ให้พลาดเนื้อหาสำคัญ'
    : behaviorNet >= 95
      ? 'มีความประพฤติเรียบร้อย มีวินัย และอยู่ร่วมกับเพื่อนได้ดี'
      : behaviorNet >= 85
        ? 'มีความประพฤติอยู่ในเกณฑ์ดี ปฏิบัติตามข้อตกลงของห้องเรียนได้'
        : 'ควรปรับปรุงด้านระเบียบวินัยและการปฏิบัติตามข้อตกลงของห้องเรียน';

  return `${academicPart} ${conductPart}`;
}

export default function PorPor6Page() {
  const auth = useTeacherAuth();
  if (!auth.authed) {
    return <TeacherLoginGate title="📄 ระบบพิมพ์ ปพ.6 (ครูประจำชั้น)" subtitle="สมุดรายงานผลการพัฒนาคุณภาพผู้เรียนรายบุคคล" />;
  }
  return <PorPor6Content />;
}

function PorPor6Content() {
  const {
    classesData,
    loaded: scoresLoaded,
    updateStudentScore: writeStudentScore,
    updateStudentScores: writeStudentScores,
    updateStudentEvaluation: writeStudentEvaluation,
    updateStudentEvaluationsBatch: writeStudentEvaluationsBatch,
    updateStudentActivities: writeStudentActivities,
    updateStudentActivitiesBatch: writeStudentActivitiesBatch,
    resetToDefault,
  } = useAcademicData();
  const { classes: rosterClasses } = useSchoolRoster();
  const studentDetails = useStudentDetails();
  const auth = useTeacherAuth();
  // A teacher changes only the subjects they teach, and the class record (traits, reading,
  // activities) only of the classes they are homeroom teacher of. Admins change everything.
  const staffScope = useStaffScope(auth, classesData);
  const canEditSubjectIn = (classId: string, subjectCode: string) => {
    if (staffScope.isAdmin) return true;
    const subj = classesData.find(c => c.classId === classId)?.subjects.find(s => s.code === subjectCode);
    return staffScope.canEditSubject(subj?.teacher);
  };
  const canEditClassRecord = (classId: string) => staffScope.canManageClass(classesData.find(c => c.classId === classId));
  const myClasses = useMemo(() => staffScope.isAdmin ? classesData : classesData.filter(c =>
    staffScope.canManageClass(c) || c.subjects.some(s => staffScope.canEditSubject(s.teacher))), [classesData, staffScope]);
  const { status: gradingStatus } = useGradingStatus();
  const { plans } = useAssessmentPlans();
  const closedByRegistrar = !gradingStatus.entryOpen && !canManageStaffUsers(auth.role);
  // nothing is editable until the score document has loaded, or a save would be built from blanks
  const entryLocked = closedByRegistrar || !scoresLoaded;
  const updateStudentScore: typeof writeStudentScore = (classId, code, subjectCode, patch) => {
    if (entryLocked) {
      toast.warn(closedByRegistrar ? 'งานทะเบียนปิดการบันทึกผลการเรียนแล้ว' : 'กำลังโหลดคะแนนจากระบบ — รอสักครู่');
      return;
    }
    if (canEditSubjectIn(classId, subjectCode)) return writeStudentScore(classId, code, subjectCode, patch);
    toast.warn('แก้ไขคะแนนได้เฉพาะวิชาที่ท่านสอน');
  };
  const updateStudentScores: typeof writeStudentScores = cells => {
    if (entryLocked) {
      toast.warn(closedByRegistrar ? 'งานทะเบียนปิดการบันทึกผลการเรียนแล้ว' : 'กำลังโหลดคะแนนจากระบบ — รอสักครู่');
      return;
    }
    const allowed = cells.filter(c => canEditSubjectIn(c.classId, c.subjectCode));
    if (allowed.length) writeStudentScores(allowed);
  };
  const updateStudentEvaluation: typeof writeStudentEvaluation = (classId, ...rest) => {
    if (entryLocked) {
      toast.warn(closedByRegistrar ? 'งานทะเบียนปิดการบันทึกผลการเรียนแล้ว' : 'กำลังโหลดคะแนนจากระบบ — รอสักครู่');
      return;
    }
    if (canEditClassRecord(classId)) return writeStudentEvaluation(classId, ...rest);
    toast.warn('แก้ไขผลประเมินได้เฉพาะห้องที่ท่านเป็นครูประจำชั้น');
  };
  const updateStudentEvaluationsBatch: typeof writeStudentEvaluationsBatch = items => {
    if (entryLocked) {
      toast.warn(closedByRegistrar ? 'งานทะเบียนปิดการบันทึกผลการเรียนแล้ว' : 'กำลังโหลดคะแนนจากระบบ — รอสักครู่');
      return;
    }
    const allowed = items.filter(it => canEditClassRecord(it.classId));
    if (allowed.length) writeStudentEvaluationsBatch(allowed);
    else toast.warn('แก้ไขผลประเมินได้เฉพาะห้องที่ท่านเป็นครูประจำชั้น');
  };
  const updateStudentActivities: typeof writeStudentActivities = (classId, ...rest) => {
    if (entryLocked) {
      toast.warn(closedByRegistrar ? 'งานทะเบียนปิดการบันทึกผลการเรียนแล้ว' : 'กำลังโหลดคะแนนจากระบบ — รอสักครู่');
      return;
    }
    if (canEditClassRecord(classId)) return writeStudentActivities(classId, ...rest);
  };
  const updateStudentActivitiesBatch: typeof writeStudentActivitiesBatch = items => {
    if (entryLocked) {
      toast.warn(closedByRegistrar ? 'งานทะเบียนปิดการบันทึกผลการเรียนแล้ว' : 'กำลังโหลดคะแนนจากระบบ — รอสักครู่');
      return;
    }
    const allowed = items.filter(it => canEditClassRecord(it.classId));
    if (allowed.length) writeStudentActivitiesBatch(allowed);
    else toast.warn('แก้ไขกิจกรรมได้เฉพาะห้องที่ท่านเป็นครูประจำชั้น');
  };
  const [showActivities, setShowActivities] = useState(false);
  const [showPrePrintCheck, setShowPrePrintCheck] = useState(false);
  const [showCommentsPanel, setShowCommentsPanel] = useState(false);
  const [bulkCompLevel, setBulkCompLevel] = useState<'ดีเยี่ยม' | 'ดี' | 'ผ่าน'>('ดีเยี่ยม');
  const [behaviorLogs, setBehaviorLogs] = useState<BehaviorLogEntry[]>([]);
  const [selectedClassId, setSelectedClassId] = useState<string>('m1');
  const [semesterLabel, setSemesterLabel] = useState<string>(() =>
    defaultSemesterForDate() === '2' ? 'เทอม 2/2569' : 'เทอม 1/2569 (ปัจจุบัน)'
  );
  const [search, setSearch] = useState<string>('');
  const [rowsLimit, setRowsLimit] = useState<number>(50);

  // Read behavior_logs for Smart Homeroom Comments (read-only)
  const firestoreAuthed = useFirestoreAuthed();
  useEffect(() => {
    if (!firestoreAuthed) return;
    return onSnapshot(doc(db, 'config', 'behavior_logs'), snap => {
      if (snap.exists() && Array.isArray(snap.data()?.logs)) {
        setBehaviorLogs(snap.data().logs as BehaviorLogEntry[]);
      }
    }, err => {
      console.error('Failed to load behavior_logs for PorPor6:', err);
    });
  }, [firestoreAuthed]);

  // Modal / Print states
  const [inspectStudentCode, setInspectStudentCode] = useState<string | null>(null);
  const [printMode, setPrintMode] = useState<PrintMode>('none');
  const [printStudentCode, setPrintStudentCode] = useState<string | null>(null);
  const [formTemplate, setFormTemplate] = useState<FormTemplate>('sss_excel');
  const [defaultSssSheet, setDefaultSssSheet] = useState<SssPp6SheetKey>('all_workbook');
  // Lightweight Ctrl+P hook: only mount heavy <SssPorPor6PrintBook> when user actually prints
  const [printingCtrlP, setPrintingCtrlP] = useState(false);

  useEffect(() => {
    const onBeforePrint = () => {
      if (printMode === 'none') {
        // Synchronously mount <SssPorPor6PrintBook> before browser freezes layout for Ctrl+P
        flushSync(() => setPrintingCtrlP(true));
      }
    };
    const onAfterPrint = () => setPrintingCtrlP(false);
    window.addEventListener('beforeprint', onBeforePrint);
    window.addEventListener('afterprint', onAfterPrint);
    return () => {
      window.removeEventListener('beforeprint', onBeforePrint);
      window.removeEventListener('afterprint', onAfterPrint);
    };
  }, [printMode]);

  const rawCurrentClass = useMemo(
    () => myClasses.find(c => c.classId === selectedClassId) || myClasses[0] || classesData[0],
    [myClasses, classesData, selectedClassId]
  );

  const selectedTerm: '1' | '2' | 'all' = semesterLabel.includes('ตลอดปี')
    ? 'all'
    : semesterLabel.includes('2/')
      ? '2'
      : '1';

  // Wire semesterLabel into classData so views, GPA, ranks, and print sheets reflect the chosen term
  const currentClass = useMemo<ClassAcademicData>(() => {
    const activeSubjects = subjectsForSemester(rawCurrentClass, selectedTerm);
    const termDisplay = rawCurrentClass.level === 'ประถม'
      ? (selectedTerm === '2' ? '2' : selectedTerm === 'all' ? '1–2' : '1')
      : (selectedTerm === 'all' ? '1–2' : selectedTerm);
    return {
      ...rawCurrentClass,
      semester: termDisplay,
      director: DIRECTOR_NAME,
      subjects: activeSubjects.length ? activeSubjects : rawCurrentClass.subjects,
    };
  }, [rawCurrentClass, selectedTerm]);

  const ranksMap = useMemo(
    () => calculateClassRanks(currentClass.students, currentClass.subjects),
    [currentClass]
  );

  const filteredStudents = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = currentClass.students.filter(
      st => !q || st.name.toLowerCase().includes(q) || st.code.toLowerCase().includes(q)
    );
    return list.slice(0, rowsLimit);
  }, [currentClass.students, search, rowsLimit]);

  const inspectStudent = useMemo(
    () => currentClass.students.find(s => s.code === inspectStudentCode) || null,
    [currentClass.students, inspectStudentCode]
  );

  // Pre-Print Completeness Checker summary
  const completeness = useMemo(() => {
    const scheme = scoreScheme(currentClass.level);
    const actCodes = currentClass.activities.map(a => a.code);
    const missingScoreSubjects: Array<{ code: string; name: string; teacher: string; missingCount: number }> = [];
    const missingTraitSubjects: Array<{ code: string; name: string; missingCount: number }> = [];

    for (const subj of currentClass.subjects) {
      let missScore = 0;
      let missTrait = 0;
      for (const st of currentClass.students) {
        const sc = st.scores[subj.code];
        const hasScore = scheme.yearly
          ? !!sc && (sc.coursework > 0 || sc.finalExam > 0 || sc.term2Coursework !== undefined || sc.term2FinalExam !== undefined || sc.grade !== '')
          : !!sc && sc.grade !== '';
        if (!hasScore) missScore += 1;
        if (!sc || sc.traitScore === undefined || sc.readThinkScore === undefined) missTrait += 1;
      }
      if (missScore > 0) missingScoreSubjects.push({ code: subj.code, name: subj.name, teacher: subj.teacher, missingCount: missScore });
      if (missTrait > 0) missingTraitSubjects.push({ code: subj.code, name: subj.name, missingCount: missTrait });
    }

    const missingActivityStudents: string[] = [];
    const failedActivityStudents: string[] = [];
    const missingBirthDateStudents: string[] = [];
    const missingCommentStudents: string[] = [];
    const missingCompetencyStudents: string[] = [];
    const commentField = selectedTerm === '2' ? 'homeroomComment2' : 'homeroomComment1';

    for (const st of currentClass.students) {
      const ov = activityOverall(st.activities, actCodes);
      if (ov === null) missingActivityStudents.push(st.name);
      else if (ov === 'ไม่ผ่าน') failedActivityStudents.push(st.name);

      const bio = findStudentDetails(studentDetails, st.code, st.name);
      if (!bio?.birthDate) missingBirthDateStudents.push(st.name);
      if (!st[commentField]?.trim()) missingCommentStudents.push(st.name);
      if (!effectiveCompetencyResult(st)) missingCompetencyStudents.push(st.name);
    }

    const issueCount =
      missingScoreSubjects.length +
      (missingActivityStudents.length > 0 ? 1 : 0) +
      (missingBirthDateStudents.length > 0 ? 1 : 0) +
      (missingCompetencyStudents.length > 0 ? 1 : 0);

    return {
      missingScoreSubjects,
      missingTraitSubjects,
      missingActivityStudents,
      failedActivityStudents,
      missingBirthDateStudents,
      missingCommentStudents,
      missingCompetencyStudents,
      issueCount,
    };
  }, [currentClass, studentDetails, selectedTerm]);

  // 1-Click: Summarize Trait & ReadThink from PorPor5 subjects (mode/median across subjects)
  const summarizeTraitsFromPorPor5 = () => {
    if (entryLocked || !canEditClassRecord(currentClass.classId)) return;
    if (!window.confirm(`สรุปผล "คุณลักษณะอันพึงประสงค์" และ "การอ่าน คิด วิเคราะห์ เขียน" จากคะแนนรายวิชาใน ปพ.5 ด้วยค่าฐานนิยม/มัธยฐานให้ทั้งห้อง (${currentClass.students.length} คน)?`)) return;
    const batch: Array<{ classId: string; studentCode: string; patch: EvaluationPatch }> = [];
    for (const st of currentClass.students) {
      const traitNums: number[] = [];
      const readNums: number[] = [];
      for (const subj of currentClass.subjects) {
        const sc = st.scores[subj.code];
        if (!sc) continue;
        const t = itemsLevel(sc.traitItems) ?? sc.traitScore;
        const r = itemsLevel(sc.readItems) ?? sc.readThinkScore;
        if (typeof t === 'number') traitNums.push(t);
        if (typeof r === 'number') readNums.push(r);
      }
      const nextTrait = summarizeLevelsMode(traitNums);
      const nextRead = summarizeLevelsMode(readNums);
      if (nextTrait || nextRead) {
        batch.push({
          classId: currentClass.classId,
          studentCode: st.code,
          patch: {
            ...(nextTrait ? { traitResult: nextTrait } : {}),
            ...(nextRead ? { readThinkResult: nextRead } : {}),
          },
        });
      }
    }
    if (!batch.length) {
      toast.info('ยังไม่พบคะแนนคุณลักษณะฯ / อ่านคิดฯ รายวิชาใน ปพ.5 ของห้องนี้');
      return;
    }
    updateStudentEvaluationsBatch(batch);
    toast.success(`สรุปคุณลักษณะฯ & อ่านคิดฯ จาก ปพ.5 เข้า ปพ.6 แล้ว ${batch.length} คน`);
  };

  // 1-Click: Auto-fill Homeroom Teacher Comments for the whole class
  const autoFillHomeroomComments = (overwriteAll: boolean) => {
    if (entryLocked || !canEditClassRecord(currentClass.classId)) return;
    const termKey: 'homeroomComment1' | 'homeroomComment2' = selectedTerm === '2' ? 'homeroomComment2' : 'homeroomComment1';
    const termTxt = selectedTerm === '2' ? 'ระหว่างเรียน 2' : 'ระหว่างเรียน 1';
    const targets = overwriteAll
      ? currentClass.students
      : currentClass.students.filter(st => !st[termKey]?.trim());
    if (!targets.length) {
      toast.info(`นักเรียนทุกคนมีความคิดเห็นครูประจำชั้น (${termTxt}) ครบแล้ว`);
      return;
    }
    if (!window.confirm(`${overwriteAll ? 'สร้างใหม่ทับทั้งห้อง' : 'เติมเฉพาะคนที่ยังว่าง'} ความคิดเห็นครูประจำชั้น (${termTxt}) จาก GPA + เวลาเรียน + ความประพฤติ จำนวน ${targets.length} คน?`)) return;

    const rosterClass = rosterClasses.find(r => r.acadId === currentClass.classId || r.shortClass === currentClass.shortName);
    const batch: Array<{ classId: string; studentCode: string; patch: EvaluationPatch }> = targets.map(st => {
      const gpaInfo = calculateStudentGPA(st, currentClass.subjects, true);
      const rs = rosterClass?.students.find(r => r.code === st.code) || rosterClass?.students.find(r => r.name.trim() === st.name.trim());
      const stRef = { id: rs?.id || st.code, code: st.code, name: st.name };
      const stLogs = behaviorLogs.filter(l => sameStudent(l, stRef));
      const net = 100
        + stLogs.filter(l => l.type === 'add').reduce((s, l) => s + l.points, 0)
        - stLogs.filter(l => l.type === 'deduct').reduce((s, l) => s + l.points, 0);
      const comment = generateHomeroomComment(st, currentClass, gpaInfo, net);
      return {
        classId: currentClass.classId,
        studentCode: st.code,
        patch: { [termKey]: comment },
      };
    });
    updateStudentEvaluationsBatch(batch);
    setShowCommentsPanel(true);
    toast.success(`เติมความคิดเห็นครูประจำชั้น (${termTxt}) อัตโนมัติแล้ว ${batch.length} คน — แก้ไขรายคนได้ด้านล่าง`);
  };

  // 1-Click: Bulk fill 5 Competencies for the whole class
  const bulkFillCompetencies = () => {
    if (entryLocked || !canEditClassRecord(currentClass.classId)) return;
    if (!window.confirm(`ติ๊กผ่านครบทั้ง 5 สมรรถนะสำคัญ (ระดับ "${bulkCompLevel}") ให้นักเรียนทั้งห้อง (${currentClass.students.length} คน)?`)) return;
    const batch = currentClass.students.map(st => ({
      classId: currentClass.classId,
      studentCode: st.code,
      patch: {
        competencies: COMPETENCY_ITEMS.map(() => true),
        competencyResult: bulkCompLevel,
      } as EvaluationPatch,
    }));
    updateStudentEvaluationsBatch(batch);
    toast.success(`บันทึกสมรรถนะสำคัญ 5 ด้าน (${bulkCompLevel}) ทั้งห้องแล้ว`);
  };

  if (!staffScope.isAdmin && myClasses.length === 0) {
    return (
      <SmartSchoolLayout pageTitle="ระบบบริหารจัดการโรงเรียน">
        <div style={{
          background: '#FFFFFF', borderRadius: 16, border: '1px solid #E2E8F0',
          maxWidth: 560, margin: '28px auto', padding: '32px 24px', textAlign: 'center',
          boxShadow: '0 4px 16px rgba(15,23,42,0.04)',
        }}>
          <div style={{ fontSize: '2.2rem', marginBottom: 8 }}>📄</div>
          <h2 style={{ margin: '0 0 8px', fontSize: '1.12rem', fontWeight: 900, color: '#0F172A' }}>
            ยังไม่มีห้องเรียน ป.1–ม.3 ที่ท่านรับผิดชอบ
          </h2>
          <p style={{ margin: 0, fontSize: '0.88rem', color: '#475569', lineHeight: 1.65 }}>
            หน้านี้แสดงเฉพาะชั้นเรียน ป.1–ม.3 ที่ท่านเป็นครูประจำชั้นหรือมีรายวิชาที่สอน
            สำหรับครูปฐมวัย (อ.2–อ.3) ไม่ได้ใช้แบบรายงาน ปพ.6 หากท่านเป็นครูประจำชั้น ป.1–ม.3 แต่ยังไม่เห็นห้องเรียน กรุณาแจ้งผู้ดูแลระบบตรวจสอบรายชื่อครูประจำชั้น
          </p>
        </div>
      </SmartSchoolLayout>
    );
  }

  const triggerSinglePrint = (code: string) => {
    setPrintStudentCode(code);
    setDefaultSssSheet('student_reports');
    setPrintMode('single');
    setTimeout(() => window.print(), 250);
  };

  const triggerBatchPrint = (sheetKey: SssPp6SheetKey = 'all_workbook') => {
    setPrintStudentCode(null);
    setDefaultSssSheet(sheetKey);
    setPrintMode('batch');
    setTimeout(() => window.print(), 300);
  };

  // Dedicated Print View (Single or Batch)
  if (printMode !== 'none') {
    const targetStudents = printMode === 'batch'
      ? currentClass.students
      : currentClass.students.filter(s => s.code === printStudentCode);

    return (
      <div style={{ minHeight: '100vh', background: '#CBD5E1', paddingBottom: 40 }}>
        {/* Top Action Bar (hidden when printing) */}
        <div
          className="no-print"
          style={{
            position: 'sticky', top: 0, zIndex: 50,
            background: '#0F172A', color: 'white',
            padding: '12px 20px',
            display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap',
            boxShadow: '0 4px 16px rgba(0,0,0,0.25)',
          }}
        >
          <button
            type="button"
            onClick={() => setPrintMode('none')}
            style={{
              background: 'rgba(255,255,255,0.12)', color: 'white',
              border: '1px solid rgba(255,255,255,0.25)', borderRadius: 8,
              padding: '8px 14px', fontWeight: 800, cursor: 'pointer',
              display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.84rem',
            }}
          >
            <ArrowLeft size={16} /> กลับหน้ารายชื่อห้อง
          </button>

          {/* Form Template Switcher */}
          <div style={{ display: 'flex', gap: 4, background: 'rgba(255,255,255,0.08)', padding: 4, borderRadius: 10, flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => setFormTemplate('sss_excel')}
              style={{
                padding: '6px 12px', borderRadius: 7, border: 'none', cursor: 'pointer',
                fontWeight: 800, fontSize: '0.78rem',
                background: formTemplate === 'sss_excel' ? '#FF6A01' : 'transparent',
                color: 'white',
              }}
            >
              📘 SSS ปพ.6 ครบทุกหน้าตามไฟล์ปพ6.xlsx (8 ชีตห้อง + รายบุคคล 2 หน้า)
            </button>
            <button
              type="button"
              onClick={() => setFormTemplate('smartschool')}
              style={{
                padding: '6px 12px', borderRadius: 7, border: 'none', cursor: 'pointer',
                fontWeight: 800, fontSize: '0.78rem',
                background: formTemplate === 'smartschool' ? '#FF6A01' : 'transparent',
                color: 'white',
              }}
            >
              🏛️ ฟอร์ม ปพ.6 มาตรฐาน (ครบทุกช่อง 70/30/100)
            </button>
            <button
              type="button"
              onClick={() => setFormTemplate('kmd_excel')}
              style={{
                padding: '6px 12px', borderRadius: 7, border: 'none', cursor: 'pointer',
                fontWeight: 800, fontSize: '0.78rem',
                background: formTemplate === 'kmd_excel' ? '#FF6A01' : 'transparent',
                color: 'white',
              }}
            >
              📋 ฟอร์ม ปพ.6 {SCHOOL_NAME} (หน้าเดียว)
            </button>
            <button
              type="button"
              onClick={() => setFormTemplate('elective')}
              style={{
                padding: '6px 12px', borderRadius: 7, border: 'none', cursor: 'pointer',
                fontWeight: 800, fontSize: '0.78rem',
                background: formTemplate === 'elective' ? '#FF6A01' : 'transparent',
                color: 'white',
              }}
            >
              📑 ฟอร์มรายงานวิชาเพิ่มเติม/นอกหลักสูตร
            </button>
          </div>

          <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span style={{ fontSize: '0.82rem', color: '#CBD5E1', fontWeight: 700 }}>
              {printMode === 'batch'
                ? `พิมพ์ทั้งห้อง ${currentClass.shortName}/1 (${targetStudents.length} คน)`
                : `นักเรียน: ${targetStudents[0]?.name || ''}`}
            </span>
            <WordExportButton
              fileName={`ปพ6_${currentClass.shortName}_${printMode === 'batch' ? 'ทั้งห้อง' : (targetStudents[0]?.name || 'รายคน')}`}
              selector=".porpor6-print-container"
              label="ดาวน์โหลด Word (.docx)"
              style={{ background: '#0369A1', padding: '9px 16px', fontSize: '0.86rem' }}
            />
            <button
              type="button"
              onClick={() => window.print()}
              style={{
                background: '#DC2626', color: 'white', border: 'none', borderRadius: 8,
                padding: '9px 18px', fontWeight: 900, cursor: 'pointer',
                display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: '0.88rem',
                boxShadow: '0 4px 12px rgba(220,38,38,0.45)',
              }}
            >
              <Printer size={16} /> สั่งพิมพ์ ปพ.6 ทันที
            </button>
          </div>
        </div>

        {/* Printable A4 Pages */}
        <div className="porpor6-print-container print-area" style={{ maxWidth: '210mm', margin: '20px auto', padding: '0 8px' }}>
          {formTemplate === 'sss_excel' ? (
            <SssPorPor6PrintBook
              key={`${currentClass.classId}_${defaultSssSheet}_${targetStudents.length}`}
              classData={currentClass}
              targetStudents={targetStudents}
              ranksMap={ranksMap}
              plans={plans[currentClass.classId]}
              defaultSheet={defaultSssSheet}
            />
          ) : (
            targetStudents.map((st, idx) =>
              formTemplate === 'kmd_excel' ? (
                <KmdExcelPorPor6Form
                  key={st.code}
                  classData={currentClass}
                  student={st}
                  rankInfo={ranksMap[st.code] || { rank: idx + 1, total: currentClass.students.length, gpa: 0, hasGrades: false }}
                  isLast={idx === targetStudents.length - 1}
                />
              ) : (
                <OfficialPorPor6Form
                  key={st.code}
                  classData={currentClass}
                  student={st}
                  rankInfo={ranksMap[st.code] || { rank: idx + 1, total: currentClass.students.length, gpa: 0, hasGrades: false }}
                  variant={formTemplate === 'elective' ? 'elective' : 'core'}
                  isLast={idx === targetStudents.length - 1}
                />
              )
            )
          )}
        </div>

        <style>{PRINT_STYLES}</style>
      </div>
    );
  }

  return (
    <SmartSchoolLayout pageTitle="ระบบบริหารจัดการโรงเรียน">
      {/* Screen UI (hidden when Ctrl+P is pressed so only the official PorPor 6 forms print!) */}
      <div className="no-print">
        {/* Page Title Banner */}
        <div style={{ marginBottom: 16, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <h1 style={{ margin: 0, fontSize: '1.35rem', fontWeight: 900, color: '#0F172A', display: 'flex', alignItems: 'center', gap: 8 }}>
              📄 พิมพ์ ปพ.6 (ครูประจำชั้น)
            </h1>
            <div style={{ fontSize: '0.84rem', color: '#64748B', marginTop: 2 }}>
              สำหรับครูประจำชั้น ใช้ตรวจสอบผลการเรียนและสั่งพิมพ์แบบฟอร์ม ปพ.6 ทางการแจกนักเรียนและผู้ปกครอง
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              disabled={entryLocked || !canEditClassRecord(currentClass.classId)}
              title={closedByRegistrar ? 'งานทะเบียนปิดการบันทึกผลแล้ว' : !canEditClassRecord(currentClass.classId) ? 'ซิงค์ได้เฉพาะครูประจำชั้น' : undefined}
              onClick={async () => {
                if (entryLocked || !canEditClassRecord(currentClass.classId)) return;
                try {
                  const [evalSnap, clubSnap] = await Promise.all([
                    getDocs(collection(db, 'club_evaluations')),
                    getDocs(collection(db, 'clubs')),
                  ]);
                  const clubTypeById = new Map<string, string>();
                  clubSnap.forEach(d => {
                    const data = d.data() as { type?: string };
                    clubTypeById.set(d.id, data.type || 'ชุมนุม');
                  });

                  const rosterClass = rosterClasses.find(r => r.acadId === currentClass.classId || r.shortClass === currentClass.shortName);
                  const evalEntries: Array<{ sid: string; codeSuffix: string; result: 'ผ' | 'มผ'; kind: 'scout' | 'club' }> = [];
                  evalSnap.forEach(d => {
                    const data = d.data() as { clubId?: string; clubType?: string; records?: Record<string, { result?: 'ผ' | 'มผ' }> };
                    const cid = data.clubId || d.id.split('_')[0];
                    const cType = data.clubType || clubTypeById.get(cid) || 'ชุมนุม';
                    const kind: 'scout' | 'club' = cType.includes('ลูกเสือ') || cType.includes('ยุวกาชาด') ? 'scout' : 'club';
                    const recs = data.records || {};
                    for (const [sid, val] of Object.entries(recs)) {
                      if (val?.result === 'ผ' || val?.result === 'มผ') {
                        const lastSeg = sid.includes('_') ? sid.slice(sid.lastIndexOf('_') + 1) : sid;
                        evalEntries.push({ sid, codeSuffix: studentCodeOf(lastSeg), result: val.result, kind });
                      }
                    }
                  });

                  const clubActCode = currentClass.activities.find(a => a.name.includes('ชุมนุม') || a.name.includes('ชมรม'))?.code;
                  const scoutActCode = currentClass.activities.find(a => a.name.includes('ลูกเสือ') || a.name.includes('ยุวกาชาด'))?.code;
                  if (!clubActCode && !scoutActCode) {
                    toast.warn(`ไม่พบรหัสกิจกรรมชุมนุม/ลูกเสือในโครงสร้างชั้น ${currentClass.shortName}`);
                    return;
                  }
                  let failCount = 0;
                  let clubSynced = 0;
                  let scoutSynced = 0;
                  const batchItems: Array<{ classId: string; studentCode: string; activities: Record<string, ActivityMark> }> = [];
                  for (const st of currentClass.students) {
                    const rs = rosterClass?.students.find(r => r.code === st.code || r.name.trim() === st.name.trim());
                    const studentRef = { id: rs?.id || st.code, code: st.code, name: st.name };
                    const matched = evalEntries.filter(e =>
                      sameStudent({ studentId: e.sid }, studentRef) ||
                      sameStudent({ studentCode: e.sid }, studentRef) ||
                      e.sid === `s_${st.code}` ||
                      (!!st.code && e.codeSuffix === studentCodeOf(st.code))
                    );
                    if (!matched.length) continue;

                    const nextActivities: Record<string, ActivityMark> = { ...(st.activities || {}) };
                    let changed = false;

                    const clubMatches = matched.filter(m => m.kind === 'club');
                    if (clubActCode && clubMatches.length > 0) {
                      const res: ActivityMark = clubMatches.some(m => m.result === 'มผ') ? 'มผ' : 'ผ';
                      nextActivities[clubActCode] = res;
                      clubSynced += 1;
                      if (res === 'มผ') failCount += 1;
                      changed = true;
                    }
                    const scoutMatches = matched.filter(m => m.kind === 'scout');
                    if (scoutActCode && scoutMatches.length > 0) {
                      const res: ActivityMark = scoutMatches.some(m => m.result === 'มผ') ? 'มผ' : 'ผ';
                      nextActivities[scoutActCode] = res;
                      scoutSynced += 1;
                      if (res === 'มผ') failCount += 1;
                      changed = true;
                    }

                    if (changed) {
                      batchItems.push({
                        classId: currentClass.classId,
                        studentCode: st.code,
                        activities: nextActivities,
                      });
                    }
                  }
                  if (batchItems.length > 0) {
                    updateStudentActivitiesBatch(batchItems);
                    toast.success(
                      `ซิงค์ผลเข้า ปพ.6 สำเร็จ ${batchItems.length} คน (ชุมนุม ${clubSynced} · ลูกเสือ ${scoutSynced})` +
                      (failCount > 0 ? ` · ไม่ผ่าน/มผ ${failCount} รายการ` : ' · ผ่านทั้งหมด')
                    );
                  } else {
                    toast.info(`ยังไม่มีผลการประเมินชุมนุม/ลูกเสือที่ตรงกับนักเรียนชั้น ${currentClass.shortName}/1`);
                  }
                } catch (err: unknown) {
                  toast.error('ซิงค์ผลชุมนุมไม่สำเร็จ: ' + (err instanceof Error ? err.message : String(err)));
                }
              }}
              style={{
                background: '#059669', color: '#FFFFFF', border: 'none',
                borderRadius: 8, padding: '7px 14px', fontSize: '0.78rem', fontWeight: 800,
                cursor: entryLocked || !canEditClassRecord(currentClass.classId) ? 'not-allowed' : 'pointer',
                opacity: entryLocked || !canEditClassRecord(currentClass.classId) ? 0.5 : 1,
                display: 'inline-flex', alignItems: 'center', gap: 6,
              }}
            >
              🎯 ซิงค์ผลชุมนุม/ลูกเสือเข้า ปพ.6
            </button>
            <button
              type="button"
              onClick={() => {
                if (window.confirm('โหลดคะแนนล่าสุดที่ครูทุกคนบันทึกไว้ในระบบใหม่? (ไม่ลบหรือเขียนทับข้อมูลของใคร)')) {
                  resetToDefault();
                }
              }}
              style={{
                background: '#FFFFFF', color: '#475569', border: '1px solid #CBD5E1',
                borderRadius: 8, padding: '7px 12px', fontSize: '0.78rem', fontWeight: 700,
                cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6,
              }}
            >
              <RotateCcw size={14} /> โหลดคะแนนล่าสุด
            </button>
          </div>
        </div>

        {/* Filter Box (matching Screenshot 3) */}
        <div style={{
          background: '#FFFFFF',
          borderRadius: 14,
          padding: '18px 22px',
          marginBottom: 20,
          border: '1px solid #E2E8F0',
          boxShadow: '0 2px 10px rgba(15,23,42,0.03)',
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
          gap: 18,
        }}>
          <div>
            <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 800, color: '#334155', marginBottom: 6 }}>
              📅 ปีการศึกษา / ภาคเรียน
            </label>
            <select
              value={semesterLabel}
              onChange={e => setSemesterLabel(e.target.value)}
              style={selectStyle}
            >
              <option value="เทอม 1/2569 (ปัจจุบัน)">เทอม 1/2569 (ปัจจุบัน)</option>
              <option value="เทอม 2/2569">เทอม 2/2569</option>
              <option value="ตลอดปีการศึกษา 2569">ตลอดปีการศึกษา 2569</option>
            </select>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 800, color: '#334155', marginBottom: 6 }}>
              🏫 เลือกห้องเรียน
            </label>
            <select
              value={rawCurrentClass.classId}
              onChange={e => setSelectedClassId(e.target.value)}
              style={selectStyle}
            >
              {myClasses.map(c => (
                <option key={c.classId} value={c.classId}>
                  ชั้น{c.className} ({c.shortName}/1) — {c.students.length} คน
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Pre-Print Completeness Checker & Workload Shortcuts */}
        <div style={{
          background: '#F0F9FF', border: '1px solid #BAE6FD', borderRadius: 14,
          padding: '12px 16px', marginBottom: 14,
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10,
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800, color: '#0369A1', fontSize: '0.84rem' }}>
            <Sparkles size={16} /> ⚡ เครื่องมือลดภาระงานครูประจำชั้น (ปพ.6):
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => setShowPrePrintCheck(v => !v)}
              aria-expanded={showPrePrintCheck}
              style={{
                background: completeness.issueCount > 0 ? '#FFFBEB' : '#ECFDF5',
                color: completeness.issueCount > 0 ? '#92400E' : '#047857',
                border: `1.5px solid ${completeness.issueCount > 0 ? '#F59E0B' : '#34D399'}`,
                borderRadius: 8, padding: '6px 12px', fontWeight: 800, fontSize: '0.8rem', cursor: 'pointer',
                display: 'inline-flex', alignItems: 'center', gap: 6,
              }}
            >
              <ClipboardCheck size={14} /> 🔍 ตรวจความครบถ้วนก่อนพิมพ์ ปพ.6
              <span style={{
                background: completeness.issueCount > 0 ? '#D97706' : '#059669',
                color: 'white', borderRadius: 99, padding: '1px 7px', fontSize: '0.72rem',
              }}>
                {completeness.issueCount > 0 ? `พบ ${completeness.issueCount} จุด` : 'ครบ'}
              </span>
            </button>
            <button
              type="button"
              disabled={entryLocked || !canEditClassRecord(currentClass.classId)}
              onClick={summarizeTraitsFromPorPor5}
              style={{
                background: '#0284C7', color: 'white', border: 'none',
                borderRadius: 8, padding: '6px 12px', fontWeight: 800, fontSize: '0.8rem',
                cursor: entryLocked || !canEditClassRecord(currentClass.classId) ? 'not-allowed' : 'pointer',
                opacity: entryLocked || !canEditClassRecord(currentClass.classId) ? 0.5 : 1,
              }}
            >
              📊 สรุปคุณลักษณะฯ & อ่านคิดฯ จาก ปพ.5 ทั้งห้อง
            </button>
            <button
              type="button"
              disabled={entryLocked || !canEditClassRecord(currentClass.classId)}
              onClick={() => autoFillHomeroomComments(false)}
              style={{
                background: '#7C3AED', color: 'white', border: 'none',
                borderRadius: 8, padding: '6px 12px', fontWeight: 800, fontSize: '0.8rem',
                cursor: entryLocked || !canEditClassRecord(currentClass.classId) ? 'not-allowed' : 'pointer',
                opacity: entryLocked || !canEditClassRecord(currentClass.classId) ? 0.5 : 1,
              }}
            >
              ✨ เติมความเห็นครูอัตโนมัติทั้งห้อง
            </button>
          </div>
        </div>

        {/* Collapsible Pre-Print Completeness Checker Panel */}
        {showPrePrintCheck && (
          <div style={{
            background: '#FFFFFF', borderRadius: 14, border: '1.5px solid #F59E0B',
            padding: '14px 18px', marginBottom: 16, boxShadow: '0 4px 14px rgba(245,158,11,0.08)',
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <div style={{ fontWeight: 900, fontSize: '0.96rem', color: '#0F172A', display: 'flex', alignItems: 'center', gap: 6 }}>
                {completeness.issueCount > 0 ? <AlertTriangle size={18} color="#D97706" /> : <CheckCircle2 size={18} color="#059669" />}
                ผลการตรวจความครบถ้วนก่อนพิมพ์ ปพ.6 — ชั้น {currentClass.shortName}/1 ({semesterLabel})
              </div>
              <button type="button" onClick={() => setShowPrePrintCheck(false)} style={{ background: 'none', border: 'none', color: '#64748B', fontWeight: 800, cursor: 'pointer' }}>ปิด ✕</button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12, fontSize: '0.82rem' }}>
              <div style={{ background: '#F8FAFC', borderRadius: 10, padding: 12, border: '1px solid #E2E8F0' }}>
                <div style={{ fontWeight: 900, color: completeness.missingScoreSubjects.length ? '#B45309' : '#15803D', marginBottom: 6 }}>
                  1. คะแนนรายวิชา ({completeness.missingScoreSubjects.length === 0 ? 'ครบทุกวิชา ✓' : `ยังไม่ครบ ${completeness.missingScoreSubjects.length} วิชา`})
                </div>
                {completeness.missingScoreSubjects.length === 0 ? (
                  <div style={{ color: '#475569' }}>บันทึกคะแนนครบทุกวิชาแล้ว</div>
                ) : (
                  <ul style={{ margin: 0, paddingLeft: 16, color: '#334155', lineHeight: 1.55 }}>
                    {completeness.missingScoreSubjects.slice(0, 6).map(s => (
                      <li key={s.code}><b>{s.code}</b> {s.name} — ขาด {s.missingCount} คน ({s.teacher})</li>
                    ))}
                    {completeness.missingScoreSubjects.length > 6 && <li>และอีก {completeness.missingScoreSubjects.length - 6} วิชา…</li>}
                  </ul>
                )}
              </div>

              <div style={{ background: '#F8FAFC', borderRadius: 10, padding: 12, border: '1px solid #E2E8F0' }}>
                <div style={{ fontWeight: 900, color: completeness.missingActivityStudents.length || completeness.failedActivityStudents.length ? '#B45309' : '#15803D', marginBottom: 6 }}>
                  2. กิจกรรมพัฒนาผู้เรียน & สมรรถนะ 5 ด้าน
                </div>
                <div style={{ color: '#334155', lineHeight: 1.6 }}>
                  <div>• กิจกรรมยังไม่ครบ 4 กิจกรรม: <b>{completeness.missingActivityStudents.length}</b> คน</div>
                  {completeness.failedActivityStudents.length > 0 && (
                    <div style={{ color: '#DC2626' }}>• กิจกรรมไม่ผ่าน (มผ): <b>{completeness.failedActivityStudents.length}</b> คน</div>
                  )}
                  <div>• สมรรถนะ 5 ด้านยังไม่บันทึก: <b>{completeness.missingCompetencyStudents.length}</b> คน</div>
                  <div>• ความคิดเห็นครูยังไม่กรอก: <b>{completeness.missingCommentStudents.length}</b> คน</div>
                </div>
              </div>

              <div style={{ background: '#F8FAFC', borderRadius: 10, padding: 12, border: '1px solid #E2E8F0' }}>
                <div style={{ fontWeight: 900, color: completeness.missingBirthDateStudents.length ? '#DC2626' : '#15803D', marginBottom: 6 }}>
                  3. วันเดือนปีเกิดนักเรียน ({completeness.missingBirthDateStudents.length === 0 ? 'ครบทุกคน ✓' : `ขาด ${completeness.missingBirthDateStudents.length} คน`})
                </div>
                {completeness.missingBirthDateStudents.length === 0 ? (
                  <div style={{ color: '#475569' }}>มีข้อมูลวันเกิดครบทุกคน พร้อมพิมพ์และประกาศผล /results</div>
                ) : (
                  <div style={{ color: '#991B1B', lineHeight: 1.55 }}>
                    ยังไม่พบวันเกิดในทะเบียน: {completeness.missingBirthDateStudents.slice(0, 5).join(', ')}
                    {completeness.missingBirthDateStudents.length > 5 && ` และอีก ${completeness.missingBirthDateStudents.length - 5} คน`}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* กิจกรรมพัฒนาผู้เรียน ผ / มผ (SGS) */}
        <div style={{ background: 'white', borderRadius: 14, border: '1px solid #E2E8F0', marginBottom: 14, overflow: 'hidden' }}>
          <button type="button" onClick={() => setShowActivities(v => !v)} aria-expanded={showActivities}
            style={{ width: '100%', textAlign: 'left', border: 'none', background: 'white', padding: '12px 16px', fontWeight: 900, fontSize: '0.98rem', cursor: 'pointer', color: '#0F172A' }}>
            {showActivities ? '▾' : '▸'} บันทึกผลกิจกรรมพัฒนาผู้เรียน (ผ / มผ) — ชั้น {currentClass.shortName}
          </button>
          {showActivities && (
            <div style={{ padding: '0 12px 12px' }}>
              {!scoresLoaded && <div role="status" style={{ background: '#E0F2FE', color: '#075985', borderRadius: 8, padding: '8px 12px', marginBottom: 8, fontWeight: 700 }}>กำลังโหลดคะแนนจากระบบ… กรอกได้เมื่อโหลดเสร็จ</div>}
              {closedByRegistrar && <div role="status" style={{ background: '#FEF3C7', color: '#78350F', borderRadius: 8, padding: '8px 12px', marginBottom: 8, fontWeight: 700 }}>งานทะเบียนปิดการบันทึกผลแล้ว — แก้ไขไม่ได้</div>}
              {!canEditClassRecord(currentClass.classId) && <div role="status" style={{ background: '#FEF3C7', color: '#78350F', borderRadius: 8, padding: '8px 12px', marginBottom: 8, fontWeight: 700 }}>🔒 บันทึกได้เฉพาะครูประจำชั้น {currentClass.shortName}</div>}
              <ActivityGrid
                classData={currentClass}
                locked={entryLocked || !canEditClassRecord(currentClass.classId)}
                onSave={(code, activities) => updateStudentActivities(currentClass.classId, code, activities)}
                onBatchSave={items => updateStudentActivitiesBatch(items.map(it => ({ classId: currentClass.classId, studentCode: it.studentCode, activities: it.activities })))}
              />
            </div>
          )}
        </div>

        {/* ความคิดเห็นครูประจำชั้น & สมรรถนะสำคัญ 5 ด้าน (สำหรับพิมพ์แผ่นที่ 1–2 ปพ.6) */}
        <div style={{ background: 'white', borderRadius: 14, border: '1px solid #E2E8F0', marginBottom: 16, overflow: 'hidden' }}>
          <button type="button" onClick={() => setShowCommentsPanel(v => !v)} aria-expanded={showCommentsPanel}
            style={{ width: '100%', textAlign: 'left', border: 'none', background: 'white', padding: '12px 16px', fontWeight: 900, fontSize: '0.98rem', cursor: 'pointer', color: '#0F172A' }}>
            {showCommentsPanel ? '▾' : '▸'} ความคิดเห็นครูประจำชั้น & สมรรถนะสำคัญ 5 ด้าน (พิมพ์ลงแผ่นที่ 1–2 ปพ.6) — ชั้น {currentClass.shortName}
          </button>
          {showCommentsPanel && (
            <div style={{ padding: '0 14px 14px' }}>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10, padding: '8px 12px', background: '#F8FAFC', borderRadius: 10, border: '1px solid #E2E8F0' }}>
                <button
                  type="button"
                  disabled={entryLocked || !canEditClassRecord(currentClass.classId)}
                  onClick={() => autoFillHomeroomComments(false)}
                  style={{ background: '#7C3AED', color: 'white', border: 'none', borderRadius: 8, padding: '6px 12px', fontWeight: 800, fontSize: '0.78rem', cursor: 'pointer' }}
                >
                  ✨ เติมความเห็นอัตโนมัติ (เฉพาะที่ว่าง)
                </button>
                <button
                  type="button"
                  disabled={entryLocked || !canEditClassRecord(currentClass.classId)}
                  onClick={() => autoFillHomeroomComments(true)}
                  style={{ background: 'white', color: '#6D28D9', border: '1px solid #C4B5FD', borderRadius: 8, padding: '6px 12px', fontWeight: 800, fontSize: '0.78rem', cursor: 'pointer' }}
                >
                  ↻ สร้างความเห็นใหม่ทั้งห้อง
                </button>
                <span style={{ borderLeft: '1px solid #CBD5E1', height: 22 }} />
                <select
                  value={bulkCompLevel}
                  onChange={e => setBulkCompLevel(e.target.value as 'ดีเยี่ยม' | 'ดี' | 'ผ่าน')}
                  disabled={entryLocked || !canEditClassRecord(currentClass.classId)}
                  style={{ padding: '5px 8px', borderRadius: 8, border: '1px solid #CBD5E1', fontWeight: 800, fontSize: '0.78rem' }}
                >
                  <option value="ดีเยี่ยม">สมรรถนะ: ดีเยี่ยม</option>
                  <option value="ดี">สมรรถนะ: ดี</option>
                  <option value="ผ่าน">สมรรถนะ: ผ่าน</option>
                </select>
                <button
                  type="button"
                  disabled={entryLocked || !canEditClassRecord(currentClass.classId)}
                  onClick={bulkFillCompetencies}
                  style={{ background: '#059669', color: 'white', border: 'none', borderRadius: 8, padding: '6px 12px', fontWeight: 800, fontSize: '0.78rem', cursor: 'pointer' }}
                >
                  ✓ ติ๊กสมรรถนะ 5 ด้านผ่านครบทั้งห้อง
                </button>
              </div>
              <HomeroomExtrasTable
                classData={currentClass}
                term={selectedTerm === '2' ? 2 : 1}
                locked={entryLocked || !canEditClassRecord(currentClass.classId)}
                onSaveStudent={(studentCode, patch) => updateStudentEvaluationsBatch([{ classId: currentClass.classId, studentCode, patch }])}
              />
            </div>
          )}
        </div>

        {/* Student List Table Card (matching Screenshot 3) */}
        <div style={{
          background: '#FFFFFF',
          borderRadius: 16,
          border: '1px solid #E2E8F0',
          boxShadow: '0 4px 16px rgba(15,23,42,0.04)',
          overflow: 'hidden',
        }}>
          {/* Card Header */}
          <div style={{
            padding: '18px 22px',
            borderBottom: '1px solid #F1F5F9',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 12,
          }}>
            <div>
              <div style={{ fontSize: '1.05rem', fontWeight: 900, color: '#0F172A', display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ color: '#EF4444' }}>👥</span> รายชื่อนักเรียนในห้อง ({currentClass.shortName}/1)
              </div>
              <div style={{ fontSize: '0.78rem', color: '#64748B', marginTop: 3 }}>
                ครูประจำชั้น: <b>{currentClass.homeroomTeachers.join(', ')}</b> · ผู้อำนวยการ: <b>{currentClass.director}</b>
              </div>
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => {
                  setFormTemplate('sss_excel');
                  triggerBatchPrint('all_workbook');
                }}
                style={{
                  background: '#1D4ED8',
                  color: '#FFFFFF',
                  border: 'none',
                  borderRadius: 999,
                  padding: '10px 18px',
                  fontWeight: 900,
                  fontSize: '0.84rem',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 7,
                  boxShadow: '0 4px 14px rgba(29,78,216,0.3)',
                }}
              >
                <Printer size={16} /> พิมพ์เล่ม SSS ปพ.6 ทุกหน้า (8 ชีตห้อง + รายบุคคล)
              </button>

              <button
                type="button"
                onClick={() => {
                  setFormTemplate('sss_excel');
                  triggerBatchPrint('student_reports');
                }}
                style={{
                  background: '#DC2626',
                  color: '#FFFFFF',
                  border: 'none',
                  borderRadius: 999,
                  padding: '10px 18px',
                  fontWeight: 900,
                  fontSize: '0.84rem',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 7,
                  boxShadow: '0 4px 14px rgba(220,38,38,0.3)',
                }}
              >
                <Printer size={16} /> พิมพ์ ปพ.6 รายบุคคลทั้งห้อง (แผ่นที่ 1+2)
              </button>
            </div>
          </div>

          {/* Table Controls */}
          <div style={{
            padding: '12px 22px',
            background: '#F8FAFC',
            borderBottom: '1px solid #E2E8F0',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 10,
            fontSize: '0.82rem',
            color: '#475569',
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              แสดง
              <select
                value={rowsLimit}
                onChange={e => setRowsLimit(Number(e.target.value))}
                style={{ padding: '4px 8px', borderRadius: 6, border: '1px solid #CBD5E1', fontWeight: 700 }}
              >
                <option value={25}>25</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
              </select>
              แถว
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span>ค้นหาชื่อ/รหัส:</span>
              <div style={{ position: 'relative' }}>
                <Search size={14} style={{ position: 'absolute', left: 10, top: 9, color: '#94A3B8' }} />
                <input
                  type="text"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  placeholder="พิมพ์ชื่อ หรือรหัสประจำตัว..."
                  style={{
                    padding: '6px 12px 6px 30px',
                    borderRadius: 8,
                    border: '1px solid #CBD5E1',
                    fontSize: '0.82rem',
                    width: 220,
                  }}
                />
              </div>
            </div>
          </div>

          {/* Student Table */}
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.88rem' }}>
              <thead>
                <tr style={{ background: '#F8FAFC', borderBottom: '2px solid #E2E8F0', color: '#334155' }}>
                  <th style={{ ...thStyle, width: 70, textAlign: 'center' }}>เลขที่</th>
                  <th style={{ ...thStyle, width: 120, textAlign: 'center' }}>รหัสนักเรียน</th>
                  <th style={{ ...thStyle, textAlign: 'left', minWidth: 165, position: 'sticky', left: 0, zIndex: 3, background: '#F8FAFC', boxShadow: '2px 0 4px rgba(15,23,42,0.06)' }}>ชื่อ-นามสกุล</th>
                  <th style={{ ...thStyle, width: 110, textAlign: 'center' }}>หน่วยกิตที่ได้</th>
                  <th style={{ ...thStyle, width: 110, textAlign: 'center' }}>GPA</th>
                  <th style={{ ...thStyle, width: 110, textAlign: 'center' }}>ลำดับที่</th>
                  <th style={{ ...thStyle, width: 190, textAlign: 'center' }}>ดูข้อมูล/ตรวจสอบเกรด</th>
                  <th style={{ ...thStyle, width: 160, textAlign: 'center' }}>พิมพ์ ปพ.6</th>
                </tr>
              </thead>
              <tbody>
                {filteredStudents.map(st => {
                  const gpaInfo = calculateStudentGPA(st, currentClass.subjects, true);
                  const rInfo = ranksMap[st.code];
                  return (
                    <tr
                      key={st.code}
                      style={{ borderBottom: '1px solid #F1F5F9', transition: 'background 0.12s' }}
                      onMouseOver={e => (e.currentTarget.style.background = '#F8FAFC')}
                      onMouseOut={e => (e.currentTarget.style.background = 'transparent')}
                    >
                      <td style={{ ...tdStyle, textAlign: 'center', fontWeight: 800, color: '#0F172A' }}>
                        {st.no}
                      </td>
                      <td style={{ ...tdStyle, textAlign: 'center', fontWeight: 700, color: '#475569' }}>
                        {st.code}
                      </td>
                      <td style={{ ...tdStyle, fontWeight: 800, color: '#1E293B', position: 'sticky', left: 0, zIndex: 2, background: '#FFFFFF', boxShadow: '2px 0 4px rgba(15,23,42,0.06)' }}>
                        {st.name}
                      </td>
                      <td style={{ ...tdStyle, textAlign: 'center', color: '#475569', fontWeight: 700 }}>
                        {gpaInfo.totalCredits > 0 ? `${gpaInfo.earnedCredits.toFixed(1)} / ${gpaInfo.totalCredits.toFixed(1)}` : '-'}
                      </td>
                      <td style={{ ...tdStyle, textAlign: 'center' }}>
                        <span style={{
                          display: 'inline-block',
                          padding: '3px 10px',
                          borderRadius: 999,
                          fontWeight: 900,
                          fontSize: '0.84rem',
                          background: gpaInfo.totalCredits === 0 ? '#F1F5F9' : gpaInfo.gpa >= 3.5 ? '#DCFCE7' : gpaInfo.gpa >= 2.5 ? '#DBEAFE' : '#FEF3C7',
                          color: gpaInfo.totalCredits === 0 ? '#64748B' : gpaInfo.gpa >= 3.5 ? '#15803D' : gpaInfo.gpa >= 2.5 ? '#1D4ED8' : '#B45309',
                        }}>
                          {gpaInfo.gpaFormatted}
                        </span>
                      </td>
                      <td style={{ ...tdStyle, textAlign: 'center', fontWeight: 800, color: '#334155' }}>
                        {rInfo?.hasGrades ? `${rInfo.rank} / ${rInfo.total}` : '-'}
                      </td>
                      <td style={{ ...tdStyle, textAlign: 'center' }}>
                        <button
                          type="button"
                          onClick={() => setInspectStudentCode(st.code)}
                          style={{
                            background: '#FFFFFF',
                            color: '#0284C7',
                            border: '1.5px solid #38BDF8',
                            borderRadius: 999,
                            padding: '6px 14px',
                            fontWeight: 800,
                            fontSize: '0.8rem',
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 5,
                          }}
                        >
                          <Eye size={14} /> ดูข้อมูล/เกรด
                        </button>
                      </td>
                      <td style={{ ...tdStyle, textAlign: 'center' }}>
                        <button
                          type="button"
                          onClick={() => triggerSinglePrint(st.code)}
                          style={{
                            background: '#DC2626',
                            color: '#FFFFFF',
                            border: 'none',
                            borderRadius: 999,
                            padding: '6px 16px',
                            fontWeight: 800,
                            fontSize: '0.8rem',
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 5,
                            boxShadow: '0 2px 8px rgba(220,38,38,0.25)',
                          }}
                        >
                          <FileText size={14} /> พิมพ์ ปพ.6
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Print-Only Fallback: mounted only during browser print (beforeprint) so screen DOM stays light */}
      {printingCtrlP && (
        <div className="only-print-batch">
          <SssPorPor6PrintBook
            classData={currentClass}
            targetStudents={currentClass.students}
            ranksMap={ranksMap}
            plans={plans[currentClass.classId]}
            defaultSheet="all_workbook"
          />
        </div>
      )}

      {/* Modal: ดูข้อมูล/ตรวจสอบและแก้ไขเกรดรายบุคคล */}
      {inspectStudent && (
        <StudentGradeInspectModal
          classData={currentClass}
          student={inspectStudent}
          rankInfo={ranksMap[inspectStudent.code]}
          entryLocked={entryLocked}
          closedByRegistrar={closedByRegistrar}
          canEditEval={canEditClassRecord(currentClass.classId)}
          canEditSubject={subjCode => canEditSubjectIn(currentClass.classId, subjCode)}
          onClose={() => setInspectStudentCode(null)}
          onPrint={() => {
            const c = inspectStudent.code;
            setInspectStudentCode(null);
            triggerSinglePrint(c);
          }}
          onUpdateScore={(subjCode, patch) =>
            updateStudentScore(currentClass.classId, inspectStudent.code, subjCode, patch)
          }
          onBatchUpdateScores={items =>
            updateStudentScores(items.map(it => ({ classId: currentClass.classId, studentCode: inspectStudent.code, subjectCode: it.subjectCode, patch: it.patch })))
          }
          onUpdateEval={(tr, rt, act) =>
            updateStudentEvaluation(currentClass.classId, inspectStudent.code, tr, rt, act)
          }
          onUpdateEvalPatch={patch =>
            updateStudentEvaluationsBatch([{ classId: currentClass.classId, studentCode: inspectStudent.code, patch }])
          }
        />
      )}

      <style>{PRINT_STYLES}</style>
    </SmartSchoolLayout>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// FORM TEMPLATE 1 & 3: แบบฟอร์ม ปพ.6 มาตรฐาน สพฐ. / SmartSchool (ตามภาพตัวอย่างที่ 4 & 5 เป๊ะ 100%)
// ════════════════════════════════════════════════════════════════════════════
export function OfficialPorPor6Form({
  classData,
  student,
  rankInfo,
  variant,
  isLast,
}: {
  classData: ClassAcademicData;
  student: AcademicStudentRecord;
  rankInfo: { rank: number; total: number; gpa: number; hasGrades?: boolean };
  variant: 'core' | 'elective';
  isLast: boolean;
}) {
  const subjectsToShow = useMemo(() => {
    if (variant === 'elective') {
      return classData.subjects.filter(
        s => s.type === 'เพิ่มเติม' || PORPOR6_EXCLUDED_TECH_CODES.includes(s.code)
      );
    }
    return classData.subjects.filter(
      s => !PORPOR6_EXCLUDED_TECH_CODES.includes(s.code)
    );
  }, [classData.subjects, variant]);

  const scheme = scoreScheme(classData.level);
  const anyTerm2 = useMemo(
    () => subjectsToShow.some(subj => {
      const sc = student.scores[subj.code];
      return sc && (sc.term2Coursework !== undefined || sc.term2FinalExam !== undefined);
    }),
    [subjectsToShow, student.scores],
  );
  const cwHeaderMax = scheme.yearly ? scheme.courseworkMax * (anyTerm2 ? 2 : 1) : scheme.courseworkMax;
  const finHeaderMax = scheme.yearly ? scheme.finalMax * (anyTerm2 ? 2 : 1) : scheme.finalMax;
  const totalHeaderMax = cwHeaderMax + finHeaderMax;

  const gpaStats = useMemo(
    () => calculateStudentGPA(student, subjectsToShow, false),
    [student, subjectsToShow]
  );

  // For elective variant, compute rank over the displayed elective subjects instead of core-12
  const displayRank = useMemo(() => {
    if (variant !== 'elective') return rankInfo;
    const electiveRanks = calculateClassRanks(classData.students, subjectsToShow);
    return electiveRanks[student.code] || { rank: 0, total: classData.students.length, gpa: gpaStats.gpa, hasGrades: false };
  }, [variant, rankInfo, classData.students, subjectsToShow, student.code, gpaStats.gpa]);

  return (
    <div
      className={`porpor6-sheet ${!isLast ? 'porpor6-page-break' : ''}`}
      style={{
        background: '#FFFFFF',
        padding: '14mm 15mm',
        marginBottom: 24,
        borderRadius: 4,
        boxShadow: '0 8px 30px rgba(15,23,42,0.15)',
        color: '#000000',
        fontFamily: '"Sarabun", "TH SarabunPSK", "TH Sarabun New", sans-serif',
        boxSizing: 'border-box',
      }}
    >
      {/* Top School Emblem & Official Header */}
      <div style={{ textAlign: 'center', marginBottom: 8 }}>
        <img
          src={`${import.meta.env.BASE_URL}images/school-logo.png`}
          alt={`ตรา${SCHOOL_NAME}`}
          style={{ width: 52, height: 52, objectFit: 'contain', margin: '0 auto 4px', display: 'block' }}
        />
        <div style={{ fontSize: '1.1rem', fontWeight: 900, color: '#000', letterSpacing: 0.2 }}>
          {variant === 'core'
            ? 'แบบรายงานผลการพัฒนาคุณภาพผู้เรียนรายบุคคล (ปพ.6)'
            : 'แบบรายงานผลรายวิชาเพิ่มเติมและเทคโนโลยี (ปพ.6)'}
        </div>
        <div style={{ fontSize: '0.86rem', fontWeight: 700, color: '#000', marginTop: 2 }}>
          {classData.schoolName} สังกัด{classData.affiliation}
        </div>
        <div style={{ fontSize: '0.86rem', fontWeight: 800, color: '#000', marginTop: 1 }}>
          ชั้น{classData.className} ({classData.shortName}/{classData.room}) ภาคเรียนที่ {classData.semester} ปีการศึกษา {classData.year}
        </div>
      </div>

      {/* Student Identity Box */}
      <div style={{
        border: '1.5px solid #000',
        borderBottom: 'none',
        padding: '6px 12px',
        background: '#F8FAFC',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        fontSize: '0.85rem',
        fontWeight: 800,
      }}>
        <div>ชื่อ-นามสกุล: <span style={{ fontWeight: 900 }}>{student.name}</span></div>
        <div>เลขประจำตัวนักเรียน: <span style={{ fontWeight: 900 }}>{student.code}</span></div>
        <div>เลขที่: <span style={{ fontWeight: 900 }}>{student.no}</span></div>
      </div>

      {/* Main Official Grade Table */}
      <table style={{
        width: '100%',
        borderCollapse: 'collapse',
        border: '1.5px solid #000',
        fontSize: '0.78rem',
      }}>
        <thead>
          <tr style={{ background: '#F8FAFC' }}>
            <th rowSpan={3} style={{ ...pTh, width: 62 }}>รหัสวิชา</th>
            <th rowSpan={3} style={{ ...pTh, textAlign: 'center' }}>รายวิชา</th>
            <th rowSpan={3} style={{ ...pTh, width: 56 }}>ประเภท</th>
            <th colSpan={3} style={pTh}>น้ำหนัก</th>
            <th colSpan={3} style={pTh}>คะแนน</th>
            <th rowSpan={2} style={{ ...pTh, width: 52 }}>ระดับผล<br />การเรียน</th>
            <th rowSpan={2} style={{ ...pTh, width: 74 }}>คุณลักษณะ<br />อันพึงประสงค์</th>
            <th rowSpan={2} style={{ ...pTh, width: 84 }}>อ่าน คิด วิเคราะห์<br />และเขียนสื่อความ</th>
          </tr>
          <tr style={{ background: '#F8FAFC' }}>
            <th rowSpan={2} style={{ ...pTh, width: 46 }}>หน่วยกิต</th>
            <th colSpan={2} style={pTh}>เวลาเรียน</th>
            <th style={{ ...pTh, width: 48 }}>ระหว่าง<br />ภาค</th>
            <th style={{ ...pTh, width: 40 }}>สอบ</th>
            <th style={{ ...pTh, width: 42 }}>รวม</th>
          </tr>
          <tr style={{ background: '#F8FAFC' }}>
            <th style={{ ...pTh, width: 34 }}>เต็ม</th>
            <th style={{ ...pTh, width: 34 }}>มา</th>
            <th style={pTh}>{cwHeaderMax}</th>
            <th style={pTh}>{finHeaderMax}</th>
            <th style={pTh}>{totalHeaderMax}</th>
            <th style={pTh}>4</th>
            <th style={pTh}>0, 1, 2, 3</th>
            <th style={pTh}>0, 1, 2, 3</th>
          </tr>
        </thead>
        <tbody>
          {subjectsToShow.map(subj => {
            const sc = student.scores[subj.code];
            const hasT2 = sc && (sc.term2Coursework !== undefined || sc.term2FinalExam !== undefined);
            const cwTotal = sc
              ? (scheme.yearly && hasT2 ? (sc.coursework ?? 0) + (sc.term2Coursework ?? 0) : sc.coursework)
              : undefined;
            const finTotal = sc
              ? (scheme.yearly && hasT2 ? (sc.finalExam ?? 0) + (sc.term2FinalExam ?? 0) : sc.finalExam)
              : undefined;
            return (
              <tr key={subj.code}>
                <td style={{ ...pTd, textAlign: 'center' }}>{subj.code}</td>
                <td style={{ ...pTd, textAlign: 'left', paddingLeft: 6 }}>{subj.name}</td>
                <td style={{ ...pTd, textAlign: 'center' }}>{subj.type}</td>
                <td style={{ ...pTd, textAlign: 'center' }}>{subj.credits.toFixed(1)}</td>
                <td style={{ ...pTd, textAlign: 'center' }}>{subj.hours}</td>
                <td style={{ ...pTd, textAlign: 'center' }}>{dash(sc?.attendedHours)}</td>
                <td style={{ ...pTd, textAlign: 'center' }}>{dash(cwTotal)}</td>
                <td style={{ ...pTd, textAlign: 'center' }}>{dash(finTotal)}</td>
                <td style={{ ...pTd, textAlign: 'center', fontWeight: 700 }}>{dash(sc?.total)}</td>
                <td style={{ ...pTd, textAlign: 'center', fontWeight: 900 }}>{effectiveGrade(sc) || '-'}</td>
                <td style={{ ...pTd, textAlign: 'center' }}>{dash(sc?.traitScore)}</td>
                <td style={{ ...pTd, textAlign: 'center' }}>{dash(sc?.readThinkScore)}</td>
              </tr>
            );
          })}

          {variant === 'core' && (
            <tr>
              <td style={{ ...pTd, textAlign: 'center' }}>
                {classData.level === 'มัธยม' ? 'ก21101' : 'ก11101'}
              </td>
              <td style={{ ...pTd, textAlign: 'left', paddingLeft: 6 }}>
                กิจกรรมแนะแนว / ลูกเสือ-เนตรนารี / ชุมนุม / เพื่อสังคมฯ
              </td>
              <td style={{ ...pTd, textAlign: 'center' }}>กิจกรรม</td>
              <td style={{ ...pTd, textAlign: 'center' }}>-</td>
              <td style={{ ...pTd, textAlign: 'center' }}>{classData.activities.reduce((n, a) => n + a.hours, 0)}</td>
              <td style={{ ...pTd, textAlign: 'center' }}>-</td>
              <td style={{ ...pTd, textAlign: 'center' }}>-</td>
              <td style={{ ...pTd, textAlign: 'center' }}>-</td>
              <td style={{ ...pTd, textAlign: 'center' }}>-</td>
              <td style={{ ...pTd, textAlign: 'center', fontWeight: 900 }}>
                {student.activityResult === 'ผ่าน' ? 'ผ' : student.activityResult === 'ไม่ผ่าน' ? 'มผ' : '-'}
              </td>
              <td style={{ ...pTd, textAlign: 'center' }}>-</td>
              <td style={{ ...pTd, textAlign: 'center' }}>-</td>
            </tr>
          )}
        </tbody>
      </table>

      {/* Bottom Summary & Signature Box (matching Screenshot 4 & 5) */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: '44% 56%',
        borderLeft: '1.5px solid #000',
        borderRight: '1.5px solid #000',
        borderBottom: '1.5px solid #000',
        fontSize: '0.78rem',
      }}>
        {/* Left Evaluation Summary Table */}
        <div style={{ borderRight: '1.5px solid #000' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', height: '100%' }}>
            <thead>
              <tr style={{ background: '#F8FAFC' }}>
                <th rowSpan={2} style={{ ...pSubTh, textAlign: 'left', paddingLeft: 8 }}>รายการประเมิน</th>
                <th colSpan={2} style={pSubTh}>ผลการประเมิน</th>
              </tr>
              <tr style={{ background: '#F8FAFC' }}>
                <th style={{ ...pSubTh, width: 54 }}>เต็ม</th>
                <th style={{ ...pSubTh, width: 54 }}>ได้</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td style={pSubTd}>จำนวนหน่วยกิตที่เรียน</td>
                <td style={{ ...pSubTd, textAlign: 'center' }}>{gpaStats.totalCredits.toFixed(1)}</td>
                <td style={{ ...pSubTd, textAlign: 'center', fontWeight: 800 }}>{gpaStats.earnedCredits.toFixed(1)}</td>
              </tr>
              <tr>
                <td style={pSubTd}>ระดับผลการเรียนเฉลี่ย (GPA)</td>
                <td colSpan={2} style={{ ...pSubTd, textAlign: 'center', fontWeight: 900, fontSize: '0.88rem' }}>
                  {gpaStats.gpaFormatted}
                </td>
              </tr>
              <tr>
                <td style={pSubTd}>ลำดับที่ในห้องเรียน</td>
                <td colSpan={2} style={{ ...pSubTd, textAlign: 'center', fontWeight: 800 }}>
                  {displayRank.hasGrades ? `${displayRank.rank} / ${displayRank.total}` : '-'}
                </td>
              </tr>
              <tr>
                <td style={pSubTd}>ลำดับที่ในระดับชั้นเรียน</td>
                <td colSpan={2} style={{ ...pSubTd, textAlign: 'center', fontWeight: 800 }}>
                  {displayRank.hasGrades ? `${displayRank.rank} / ${displayRank.total}` : '-'}
                </td>
              </tr>
              <tr>
                <td style={pSubTd}>คุณลักษณะอันพึงประสงค์</td>
                <td colSpan={2} style={{ ...pSubTd, textAlign: 'center', fontWeight: 900 }}>
                  {student.traitResult}
                </td>
              </tr>
              <tr>
                <td style={pSubTd}>การอ่าน คิดวิเคราะห์ และเขียนสื่อความ</td>
                <td colSpan={2} style={{ ...pSubTd, textAlign: 'center', fontWeight: 900 }}>
                  {student.readThinkResult}
                </td>
              </tr>
              <tr>
                <td style={pSubTd}>กิจกรรมพัฒนาผู้เรียน</td>
                <td colSpan={2} style={{ ...pSubTd, textAlign: 'center', fontWeight: 900 }}>
                  {student.activityResult}
                </td>
              </tr>
              <tr>
                <td style={{ ...pSubTd, borderBottom: 'none', fontSize: '0.7rem', color: '#334155' }}>
                  (ลำดับที่จัดอันดับจากผลการเรียนเฉลี่ย GPA)
                </td>
                <td colSpan={2} style={{ ...pSubTd, borderBottom: 'none' }}></td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Right 3-Party Signature Section */}
        <div style={{
          padding: '14px 16px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          textAlign: 'center',
        }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 8 }}>
            <div>
              <div style={{ marginBottom: 22, fontSize: '0.76rem' }}>ลงชื่อ ....................................................</div>
              <div style={{ fontWeight: 800, fontSize: '0.76rem' }}>
                ({classData.homeroomTeachers[0] || 'ครูประจำชั้น'})
              </div>
              {classData.homeroomTeachers[1] && (
                <div style={{ fontWeight: 800, fontSize: '0.74rem', marginTop: 1 }}>
                  ({classData.homeroomTeachers[1]})
                </div>
              )}
              <div style={{ fontSize: '0.74rem', marginTop: 2 }}>ครูประจำชั้น</div>
            </div>

            <div>
              <div style={{ marginBottom: 22, fontSize: '0.76rem' }}>ลงชื่อ ....................................................</div>
              <div style={{ fontWeight: 800, fontSize: '0.76rem' }}>
                ({classData.director})
              </div>
              <div style={{ fontSize: '0.74rem', marginTop: 2 }}>ผู้อำนวยการโรงเรียน</div>
            </div>
          </div>

          <div style={{ marginTop: 18, marginBottom: 4 }}>
            <div style={{ fontSize: '0.76rem', marginBottom: 6 }}>
              ลงชื่อ ........................................................................... ผู้ปกครองนักเรียน
            </div>
            <div style={{ fontSize: '0.76rem', marginBottom: 6 }}>
              (...........................................................................)
            </div>
            <div style={{ fontSize: '0.74rem' }}>
              วันที่ ........ เดือน ............................... พ.ศ. ............
            </div>
          </div>
        </div>
      </div>

      <div style={{ textAlign: 'right', fontSize: '0.68rem', color: '#334155', marginTop: 4 }}>
        แบบรายงานผลการพัฒนาคุณภาพผู้เรียนรายบุคคล (ปพ.6) · {classData.schoolName}
      </div>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// FORM TEMPLATE 2: ฟอร์ม ปพ.6 ฉบับไฟล์ Excel โรงเรียนบ้านคลองมดแดง (ปพ.6_ม.1.xlsx ชีต รายงาน ปพ.6)
// ════════════════════════════════════════════════════════════════════════════
function KmdExcelPorPor6Form({
  classData,
  student,
  isLast,
}: {
  classData: ClassAcademicData;
  student: AcademicStudentRecord;
  rankInfo: { rank: number; total: number; gpa: number; hasGrades?: boolean };
  isLast: boolean;
}) {
  const core12Subjects = useMemo(
    () => classData.subjects.filter(
      s => !PORPOR6_EXCLUDED_TECH_CODES.includes(s.code)
    ),
    [classData.subjects]
  );

  const gpaStats = useMemo(
    () => calculateStudentGPA(student, core12Subjects, false),
    [student, core12Subjects]
  );

  const earnedByType = useMemo(() => {
    let earnedCore = 0;
    let earnedElective = 0;
    for (const s of core12Subjects) {
      const g = effectiveGrade(student.scores[s.code]);
      const passed = !!g && g !== '0' && g !== 'ร' && g !== 'มส';
      if (passed) {
        if (s.type === 'พื้นฐาน') earnedCore += s.credits;
        else earnedElective += s.credits;
      }
    }
    return { earnedCore, earnedElective };
  }, [core12Subjects, student.scores]);

  const totalHours = useMemo(
    () => core12Subjects.reduce((acc, s) => acc + s.hours, 0),
    [core12Subjects]
  );

  return (
    <div
      className={`porpor6-sheet ${!isLast ? 'porpor6-page-break' : ''}`}
      style={{
        background: '#FFFFFF',
        padding: '15mm 18mm',
        marginBottom: 24,
        borderRadius: 4,
        boxShadow: '0 8px 30px rgba(15,23,42,0.15)',
        color: '#000000',
        fontFamily: '"Sarabun", "TH SarabunPSK", "TH Sarabun New", sans-serif',
      }}
    >
      {/* Header matching ปพ.6_ม.1.xlsx Rows 1-5 */}
      <div style={{ textAlign: 'center', marginBottom: 10, lineHeight: 1.45 }}>
        <img
          src={`${import.meta.env.BASE_URL}images/school-logo.png`}
          alt={`ตรา${SCHOOL_NAME}`}
          style={{ width: 52, height: 52, objectFit: 'contain', margin: '0 auto 4px', display: 'block' }}
        />
        <div style={{ fontSize: '1.15rem', fontWeight: 900 }}>แบบรายงานผลการพัฒนาคุณภาพผู้เรียนรายบุคคล</div>
        <div style={{ fontSize: '1rem', fontWeight: 800 }}>โรงเรียน{classData.schoolName.replace(/^โรงเรียน/, '')}</div>
        <div style={{ fontSize: '0.92rem', fontWeight: 700 }}>{classData.affiliation}</div>
        <div style={{ fontSize: '0.92rem', fontWeight: 800, marginTop: 2 }}>
          ชั้น{classData.className} &nbsp;&nbsp;&nbsp;&nbsp; ภาคเรียนที่ {classData.semester} &nbsp;&nbsp;&nbsp;&nbsp; ปีการศึกษา {classData.year}
        </div>
      </div>

      <div style={{
        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        padding: '6px 4px', fontSize: '0.9rem', fontWeight: 800, marginBottom: 4,
      }}>
        <div>เลขประจำตัว &nbsp; <b>{student.code}</b></div>
        <div>ชื่อ-นามสกุล &nbsp; <b>{student.name}</b></div>
        <div>เลขที่ &nbsp; <b>{student.no}</b></div>
      </div>

      {/* Main 6-Column Table matching ปพ.6_ม.1.xlsx Rows 6-20 */}
      <table style={{ width: '100%', borderCollapse: 'collapse', border: '1.5px solid #000', fontSize: '0.84rem', marginBottom: 14 }}>
        <thead>
          <tr style={{ background: '#F8FAFC' }}>
            <th style={{ ...pTh, padding: '7px 8px' }}>ชื่อวิชา</th>
            <th style={{ ...pTh, width: 85 }}>ประเภท</th>
            <th style={{ ...pTh, width: 110 }}>จำนวนชั่วโมงเรียน</th>
            <th style={{ ...pTh, width: 80 }}>น้ำหนัก</th>
            <th style={{ ...pTh, width: 125 }}>
              คะแนนรวม ({scoreScheme(classData.level).yearly && !core12Subjects.some(sub => {
                const sc = student.scores[sub.code];
                return sc && (sc.term2Coursework !== undefined || sc.term2FinalExam !== undefined);
              }) ? '50' : '100'} คะแนน)
            </th>
            <th style={{ ...pTh, width: 85 }}>ผลการเรียน</th>
          </tr>
        </thead>
        <tbody>
          {core12Subjects.map(subj => {
            const sc = student.scores[subj.code];
            return (
              <tr key={subj.code}>
                <td style={{ ...pTd, padding: '5px 10px', textAlign: 'left' }}>{subj.name.replace(/\s+\d+$/, '')}</td>
                <td style={{ ...pTd, textAlign: 'center' }}>{subj.type}</td>
                <td style={{ ...pTd, textAlign: 'center' }}>{subj.hours}</td>
                <td style={{ ...pTd, textAlign: 'center' }}>{subj.credits.toFixed(1)}</td>
                <td style={{ ...pTd, textAlign: 'center' }}>{dash(sc?.total)}</td>
                <td style={{ ...pTd, textAlign: 'center', fontWeight: 900 }}>{effectiveGrade(sc) || '-'}</td>
              </tr>
            );
          })}
          {/* Row 20: ผลการเรียนเฉลี่ย */}
          <tr style={{ background: '#F8FAFC', fontWeight: 900 }}>
            <td colSpan={2} style={{ ...pTd, textAlign: 'center', padding: '6px' }}>ผลการเรียนเฉลี่ย</td>
            <td style={{ ...pTd, textAlign: 'center' }}>{totalHours}</td>
            <td style={{ ...pTd, textAlign: 'center' }}>{gpaStats.totalCredits.toFixed(1)}</td>
            <td style={{ ...pTd, textAlign: 'center' }}></td>
            <td style={{ ...pTd, textAlign: 'center', fontSize: '0.92rem' }}>{gpaStats.gpaFormatted}</td>
          </tr>
        </tbody>
      </table>

      {/* Bottom Summary & Signatures matching ปพ.6_ม.1.xlsx Rows 22-30 */}
      <div style={{ display: 'grid', gridTemplateColumns: '55% 45%', gap: 18, alignItems: 'start', fontSize: '0.84rem' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', border: '1.5px solid #000' }}>
          <thead>
            <tr style={{ background: '#F8FAFC' }}>
              <th rowSpan={2} style={{ ...pTh, textAlign: 'left', paddingLeft: 10 }}>สรุปผลการเรียนตลอดหลักสูตร</th>
              <th colSpan={2} style={pTh}>ผลการเรียน</th>
            </tr>
            <tr style={{ background: '#F8FAFC' }}>
              <th style={{ ...pTh, width: 65 }}>ที่เรียน</th>
              <th style={{ ...pTh, width: 65 }}>ที่ได้</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td style={{ ...pTd, padding: '5px 10px' }}>จำนวนหน่วยกิต/น้ำหนักวิชาพื้นฐาน</td>
              <td style={{ ...pTd, textAlign: 'center' }}>{gpaStats.coreCredits.toFixed(1)}</td>
              <td style={{ ...pTd, textAlign: 'center' }}>{earnedByType.earnedCore.toFixed(1)}</td>
            </tr>
            <tr>
              <td style={{ ...pTd, padding: '5px 10px' }}>จำนวนหน่วยกิต/น้ำหนักวิชาเพิ่มเติม</td>
              <td style={{ ...pTd, textAlign: 'center' }}>{gpaStats.electiveCredits.toFixed(1)}</td>
              <td style={{ ...pTd, textAlign: 'center' }}>{earnedByType.earnedElective.toFixed(1)}</td>
            </tr>
            <tr style={{ fontWeight: 800 }}>
              <td style={{ ...pTd, padding: '5px 10px' }}>รวมจำนวนหน่วยกิต/น้ำหนัก</td>
              <td style={{ ...pTd, textAlign: 'center' }}>{gpaStats.totalCredits.toFixed(1)}</td>
              <td style={{ ...pTd, textAlign: 'center' }}>{gpaStats.earnedCredits.toFixed(1)}</td>
            </tr>
            <tr style={{ fontWeight: 900 }}>
              <td style={{ ...pTd, padding: '5px 10px' }}>ระดับผลการเรียนเฉลี่ย (GPA)</td>
              <td colSpan={2} style={{ ...pTd, textAlign: 'center', fontSize: '0.92rem' }}>{gpaStats.gpaFormatted}</td>
            </tr>
            <tr>
              <td style={{ ...pTd, padding: '5px 10px' }}>คุณลักษณะอันพึงประสงค์ของสถานศึกษา*</td>
              <td colSpan={2} style={{ ...pTd, textAlign: 'center', fontWeight: 800 }}>{student.traitResult}</td>
            </tr>
            <tr>
              <td style={{ ...pTd, padding: '5px 10px' }}>การอ่าน คิด วิเคราะห์และเขียน**</td>
              <td colSpan={2} style={{ ...pTd, textAlign: 'center', fontWeight: 800 }}>{student.readThinkResult}</td>
            </tr>
            <tr>
              <td style={{ ...pTd, padding: '5px 10px' }}>กิจกรรมพัฒนาผู้เรียน</td>
              <td colSpan={2} style={{ ...pTd, textAlign: 'center', fontWeight: 800 }}>{student.activityResult}</td>
            </tr>
          </tbody>
        </table>

        {/* Right Stacked Signatures matching Rows 22-30 */}
        <div style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 18, paddingTop: 6 }}>
          <div>
            <div>ลงชื่อ...................................................</div>
            <div style={{ fontWeight: 800, marginTop: 3 }}>( {classData.homeroomTeachers.join(', ')} )</div>
            <div style={{ fontSize: '0.8rem' }}>ครูประจำชั้น</div>
          </div>

          <div>
            <div>ลงชื่อ..................................................</div>
            <div style={{ fontWeight: 800, marginTop: 3 }}>( {classData.director} )</div>
            <div style={{ fontSize: '0.8rem' }}>ผู้อำนวยการโรงเรียน</div>
          </div>

          <div>
            <div>ลงชื่อ.................................................</div>
            <div style={{ marginTop: 3 }}>(.................................................)</div>
            <div style={{ fontSize: '0.8rem' }}>ผู้ปกครอง</div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// Homeroom Comments & 5 Competencies Editor Table
// ════════════════════════════════════════════════════════════════════════════
function HomeroomExtrasTable({
  classData,
  term,
  locked,
  onSaveStudent,
}: {
  classData: ClassAcademicData;
  term: 1 | 2;
  locked: boolean;
  onSaveStudent: (studentCode: string, patch: EvaluationPatch) => void;
}) {
  const commentKey: 'homeroomComment1' | 'homeroomComment2' = term === 2 ? 'homeroomComment2' : 'homeroomComment1';
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});

  return (
    <div style={{ overflowX: 'auto' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
        <thead>
          <tr style={{ background: '#1E293B', color: 'white' }}>
            <th style={{ padding: '8px 6px', width: 44 }}>เลขที่</th>
            <th style={{ padding: '8px 8px', textAlign: 'left', minWidth: 155 }}>ชื่อ-นามสกุล</th>
            {COMPETENCY_SHORT.map((lbl, i) => (
              <th key={lbl} style={{ padding: '8px 4px', width: 58 }} title={COMPETENCY_ITEMS[i]}>{lbl}</th>
            ))}
            <th style={{ padding: '8px 6px', width: 92 }}>สรุปสมรรถนะ</th>
            <th style={{ padding: '8px 8px', textAlign: 'left', minWidth: 260 }}>ความคิดเห็นครูประจำชั้น (ระหว่างเรียน {term})</th>
          </tr>
        </thead>
        <tbody>
          {classData.students.map(st => {
            const comps = Array.from({ length: COMPETENCY_ITEMS.length }, (_, i) => Boolean(st.competencies?.[i]));
            const compRes = effectiveCompetencyResult(st) || '';
            const draftKey = `${st.code}|${commentKey}`;
            const commentVal = draftKey in commentDrafts ? commentDrafts[draftKey] : (st[commentKey] || '');
            return (
              <tr key={st.code} style={{ borderBottom: '1px solid #E2E8F0' }}>
                <td style={{ padding: '6px', textAlign: 'center', fontWeight: 800 }}>{st.no}</td>
                <td style={{ padding: '6px 8px', fontWeight: 700, color: '#0F172A' }}>{st.name}</td>
                {COMPETENCY_ITEMS.map((itemLabel, idx) => (
                  <td key={itemLabel} style={{ padding: '6px 4px', textAlign: 'center' }}>
                    <input
                      type="checkbox"
                      disabled={locked}
                      checked={comps[idx]}
                      aria-label={`${st.name} ${itemLabel}`}
                      onChange={e => {
                        const next = [...comps];
                        next[idx] = e.target.checked;
                        const passed = next.filter(Boolean).length;
                        const autoRes: AcademicStudentRecord['competencyResult'] =
                          passed >= 5 ? 'ดีเยี่ยม' : passed === 4 ? 'ดี' : passed === 3 ? 'ผ่าน' : 'ไม่ผ่าน';
                        onSaveStudent(st.code, { competencies: next, competencyResult: autoRes });
                      }}
                    />
                  </td>
                ))}
                <td style={{ padding: '6px 4px', textAlign: 'center' }}>
                  <select
                    disabled={locked}
                    value={compRes}
                    aria-label={`${st.name} ระดับสมรรถนะสำคัญ`}
                    onChange={e => {
                      if (!e.target.value) return;
                      onSaveStudent(st.code, { competencyResult: e.target.value as AcademicStudentRecord['competencyResult'] });
                    }}
                    style={{ padding: '4px 6px', borderRadius: 6, border: '1px solid #CBD5E1', fontWeight: 800, fontSize: '0.78rem' }}
                  >
                    <option value="">-</option>
                    <option value="ดีเยี่ยม">ดีเยี่ยม</option>
                    <option value="ดี">ดี</option>
                    <option value="ผ่าน">ผ่าน</option>
                    <option value="ไม่ผ่าน">ไม่ผ่าน</option>
                  </select>
                </td>
                <td style={{ padding: '6px 8px' }}>
                  <textarea
                    rows={2}
                    disabled={locked}
                    value={commentVal}
                    placeholder="พิมพ์ความคิดเห็นครูประจำชั้น หรือกดปุ่มเติมอัตโนมัติด้านบน..."
                    onChange={e => setCommentDrafts(prev => ({ ...prev, [draftKey]: e.target.value }))}
                    onBlur={e => {
                      const trimmed = e.target.value.trim();
                      if (trimmed !== (st[commentKey] || '').trim()) {
                        onSaveStudent(st.code, { [commentKey]: trimmed });
                      }
                      setCommentDrafts(prev => {
                        const next = { ...prev };
                        delete next[draftKey];
                        return next;
                      });
                    }}
                    style={{ width: '100%', padding: '5px 8px', borderRadius: 8, border: '1px solid #CBD5E1', fontSize: '0.8rem', fontFamily: 'inherit', resize: 'vertical' }}
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// Modal to Inspect & Edit Student Grades
// ════════════════════════════════════════════════════════════════════════════
function StudentGradeInspectModal({
  classData,
  student,
  rankInfo,
  entryLocked,
  closedByRegistrar,
  canEditEval,
  canEditSubject,
  onClose,
  onPrint,
  onUpdateScore,
  onBatchUpdateScores,
  onUpdateEval,
  onUpdateEvalPatch,
}: {
  classData: ClassAcademicData;
  student: AcademicStudentRecord;
  rankInfo?: { rank: number; total: number; gpa: number; hasGrades?: boolean };
  entryLocked: boolean;
  closedByRegistrar: boolean;
  canEditEval: boolean;
  canEditSubject: (subjectCode: string) => boolean;
  onClose: () => void;
  onPrint: () => void;
  onUpdateScore: (subjectCode: string, patch: ScorePatch) => void;
  onBatchUpdateScores: (items: Array<{ subjectCode: string; patch: ScorePatch }>) => void;
  onUpdateEval: (
    traitResult: AcademicStudentRecord['traitResult'],
    readThinkResult: AcademicStudentRecord['readThinkResult'],
    activityResult: AcademicStudentRecord['activityResult']
  ) => void;
  onUpdateEvalPatch: (patch: EvaluationPatch) => void;
}) {
  const scheme = scoreScheme(classData.level);
  const [editMode, setEditMode] = useState(false);
  const effectiveEditMode = editMode && !entryLocked;
  const gpaInfo = calculateStudentGPA(student, classData.subjects, true);
  const clamp = (v: number, max: number) => Math.max(0, Math.min(max, v));

  // Debounced input drafts (M6) so typing does not fire Firestore write on every keystroke
  type ModalNumCol = 'attendedHours' | 'coursework' | 'finalExam' | 'term2Coursework' | 'term2FinalExam';
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const pendingRef = useRef<Map<string, ScorePatch>>(new Map());
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onBatchUpdateScoresRef = useRef(onBatchUpdateScores);
  useEffect(() => { onBatchUpdateScoresRef.current = onBatchUpdateScores; }, [onBatchUpdateScores]);

  const flushDrafts = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const entries = [...pendingRef.current.entries()];
    if (!entries.length) return;
    pendingRef.current.clear();
    onBatchUpdateScoresRef.current(entries.map(([subjectCode, patch]) => ({ subjectCode, patch })));
    setDrafts({});
  }, []);

  useEffect(() => () => { flushDrafts(); }, [flushDrafts]);

  const queueNumEdit = (subjectCode: string, col: ModalNumCol, raw: string, max: number) => {
    if (entryLocked) return;
    const key = `${subjectCode}|${col}`;
    setDrafts(prev => ({ ...prev, [key]: raw }));
    const isTerm2 = col === 'term2Coursework' || col === 'term2FinalExam';
    let parsed: number | null;
    if (raw.trim() === '') {
      parsed = isTerm2 ? null : 0;
    } else {
      const n = Number(raw);
      if (Number.isNaN(n)) return;
      parsed = clamp(n, max);
    }
    const cur = pendingRef.current.get(subjectCode) || {};
    if (isTerm2) {
      cur[col] = parsed;
    } else if (parsed !== null) {
      cur[col] = parsed;
      if (col === 'attendedHours') cur.attendedHoursManual = true;
    }
    pendingRef.current.set(subjectCode, cur);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => { flushDrafts(); }, MODAL_DEBOUNCE_MS);
  };

  const handleClose = () => {
    flushDrafts();
    onClose();
  };

  const handlePrint = () => {
    flushDrafts();
    onPrint();
  };

  return (
    <div
      className="no-print"
      onClick={handleClose}
      style={{
        position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.6)',
        backdropFilter: 'blur(4px)', zIndex: 999,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: 16, overflowY: 'auto',
      }}
    >
      <div
        onClick={e => e.stopPropagation()}
        style={{
          background: '#FFFFFF', borderRadius: 18, maxWidth: 1080, width: '100%',
          maxHeight: '90vh', display: 'flex', flexDirection: 'column',
          boxShadow: '0 25px 60px rgba(0,0,0,0.3)', overflow: 'hidden',
        }}
      >
        <div style={{
          background: 'linear-gradient(135deg,#1E293B,#0F172A)', color: 'white',
          padding: '16px 22px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12,
        }}>
          <div style={{ minWidth: 200 }}>
            <div style={{ fontSize: '0.76rem', color: '#38BDF8', fontWeight: 800 }}>
              ตรวจสอบและแก้ไขผลการเรียนรายบุคคล (ปพ.6)
            </div>
            <div style={{ fontSize: '1.15rem', fontWeight: 900, marginTop: 2 }}>
              เลขที่ {student.no} · {student.name} (รหัส {student.code})
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              disabled={entryLocked}
              title={closedByRegistrar ? 'งานทะเบียนปิดการบันทึกผลการเรียนแล้ว' : entryLocked ? 'กำลังโหลดคะแนนจากระบบ' : undefined}
              onClick={() => {
                if (entryLocked) return;
                if (editMode) flushDrafts();
                setEditMode(m => !m);
              }}
              style={{
                background: effectiveEditMode ? '#16A34A' : 'rgba(255,255,255,0.14)',
                color: 'white', border: 'none', borderRadius: 8, padding: '8px 14px',
                fontWeight: 800, fontSize: '0.82rem',
                cursor: entryLocked ? 'not-allowed' : 'pointer',
                opacity: entryLocked ? 0.5 : 1,
                display: 'inline-flex', alignItems: 'center', gap: 6,
              }}
            >
              {entryLocked
                ? '🔒 ปิดรับการแก้ไข'
                : effectiveEditMode
                  ? <><Check size={15} /> เสร็จสิ้นการแก้ไข</>
                  : <><Edit3 size={15} /> แก้ไขคะแนน</>}
            </button>
            <button
              type="button"
              onClick={handlePrint}
              style={{
                background: '#EF4444', color: 'white', border: 'none', borderRadius: 8,
                padding: '8px 14px', fontWeight: 800, fontSize: '0.82rem', cursor: 'pointer',
                display: 'inline-flex', alignItems: 'center', gap: 6,
              }}
            >
              <Printer size={15} /> พิมพ์ฟอร์ม ปพ.6
            </button>
            <button
              type="button"
              onClick={handleClose}
              style={{
                background: 'rgba(255,255,255,0.1)', color: 'white', border: 'none',
                borderRadius: 8, padding: '8px 12px', fontWeight: 800, cursor: 'pointer',
              }}
            >
              ✕
            </button>
          </div>
        </div>

        <div style={{ padding: 20, overflowY: 'auto', flex: 1 }}>
          {entryLocked && (
            <div
              role="status"
              style={{
                background: closedByRegistrar ? '#FEF3C7' : '#E0F2FE',
                color: closedByRegistrar ? '#78350F' : '#075985',
                border: `1px solid ${closedByRegistrar ? '#FDE68A' : '#BAE6FD'}`,
                borderRadius: 10,
                padding: '10px 14px',
                marginBottom: 14,
                fontSize: '0.84rem',
                fontWeight: 800,
              }}
            >
              {closedByRegistrar
                ? '🔒 งานทะเบียนปิดการบันทึกผลการเรียนแล้ว — สามารถตรวจสอบและพิมพ์ใบ ปพ.6 ได้เท่านั้น ไม่สามารถแก้ไขคะแนนหรือผลประเมินได้'
                : 'กำลังโหลดคะแนนจากระบบ… สามารถแก้ไขได้เมื่อโหลดข้อมูลเสร็จ'}
            </div>
          )}
          <div style={{
            display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
            gap: 12, marginBottom: 16,
          }}>
            <div style={statBox}>
              <div style={statLbl}>เกรดเฉลี่ย (GPA)</div>
              <div style={{ ...statVal, color: '#0284C7' }}>{gpaInfo.gpaFormatted}</div>
            </div>
            <div style={statBox}>
              <div style={statLbl}>ลำดับที่ในห้อง</div>
              <div style={statVal}>{rankInfo?.hasGrades ? `${rankInfo.rank} / ${rankInfo.total}` : '-'}</div>
            </div>
            <div style={statBox}>
              <div style={statLbl}>คุณลักษณะอันพึงประสงค์</div>
              {effectiveEditMode && canEditEval ? (
                <select
                  disabled={entryLocked || !canEditEval}
                  value={student.traitResult}
                  onChange={e => { if (!entryLocked && canEditEval) onUpdateEval(e.target.value as AcademicStudentRecord['traitResult'], student.readThinkResult, student.activityResult); }}
                  style={{ marginTop: 4, padding: '4px 8px', borderRadius: 6, fontWeight: 800 }}
                >
                  <option value="ดีเยี่ยม">ดีเยี่ยม</option>
                  <option value="ดี">ดี</option>
                  <option value="ผ่าน">ผ่าน</option>
                  <option value="ไม่ผ่าน">ไม่ผ่าน</option>
                </select>
              ) : (
                <div style={{ ...statVal, color: '#16A34A', fontSize: '1.05rem' }}>{student.traitResult}</div>
              )}
            </div>
            <div style={statBox}>
              <div style={statLbl}>อ่าน คิดวิเคราะห์ เขียน</div>
              {effectiveEditMode && canEditEval ? (
                <select
                  disabled={entryLocked || !canEditEval}
                  value={student.readThinkResult}
                  onChange={e => { if (!entryLocked && canEditEval) onUpdateEval(student.traitResult, e.target.value as AcademicStudentRecord['readThinkResult'], student.activityResult); }}
                  style={{ marginTop: 4, padding: '4px 8px', borderRadius: 6, fontWeight: 800 }}
                >
                  <option value="ดีเยี่ยม">ดีเยี่ยม</option>
                  <option value="ดี">ดี</option>
                  <option value="ผ่าน">ผ่าน</option>
                  <option value="ไม่ผ่าน">ไม่ผ่าน</option>
                </select>
              ) : (
                <div style={{ ...statVal, color: '#16A34A', fontSize: '1.05rem' }}>{student.readThinkResult}</div>
              )}
            </div>
            <div style={statBox}>
              <div style={statLbl}>กิจกรรมพัฒนาผู้เรียน</div>
              {effectiveEditMode && canEditEval ? (
                <select
                  disabled={entryLocked || !canEditEval}
                  value={student.activityResult}
                  onChange={e => { if (!entryLocked && canEditEval) onUpdateEval(student.traitResult, student.readThinkResult, e.target.value as AcademicStudentRecord['activityResult']); }}
                  style={{ marginTop: 4, padding: '4px 8px', borderRadius: 6, fontWeight: 800 }}
                >
                  <option value="ผ่าน">ผ่าน</option>
                  <option value="ไม่ผ่าน">ไม่ผ่าน</option>
                </select>
              ) : (
                <div style={{ ...statVal, color: '#16A34A', fontSize: '1.05rem' }}>{student.activityResult}</div>
              )}
            </div>
            <div style={statBox}>
              <div style={statLbl}>สมรรถนะสำคัญ 5 ด้าน</div>
              {effectiveEditMode && canEditEval ? (
                <select
                  disabled={entryLocked || !canEditEval}
                  value={effectiveCompetencyResult(student) || ''}
                  onChange={e => {
                    if (!entryLocked && canEditEval && e.target.value) {
                      onUpdateEvalPatch({ competencyResult: e.target.value as AcademicStudentRecord['competencyResult'] });
                    }
                  }}
                  style={{ marginTop: 4, padding: '4px 8px', borderRadius: 6, fontWeight: 800 }}
                >
                  <option value="">-</option>
                  <option value="ดีเยี่ยม">ดีเยี่ยม</option>
                  <option value="ดี">ดี</option>
                  <option value="ผ่าน">ผ่าน</option>
                  <option value="ไม่ผ่าน">ไม่ผ่าน</option>
                </select>
              ) : (
                <div style={{ ...statVal, color: '#0284C7', fontSize: '1.05rem' }}>{effectiveCompetencyResult(student) || '-'}</div>
              )}
            </div>
          </div>

          <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.84rem', border: '1px solid #E2E8F0' }}>
            <thead>
              <tr style={{ background: '#F1F5F9', color: '#1E293B', borderBottom: '2px solid #CBD5E1' }}>
                <th style={thStyle}>รหัสวิชา</th>
                <th style={{ ...thStyle, textAlign: 'left' }}>ชื่อรายวิชา</th>
                <th style={thStyle}>ประเภท</th>
                <th style={thStyle}>{scheme.weightLabel}</th>
                <th style={thStyle}>เวลาเรียน</th>
                <th style={thStyle}>{scheme.yearly ? 'ภาค 1 เก็บ' : 'ระหว่างภาค'} ({scheme.courseworkMax})</th>
                <th style={thStyle}>{scheme.yearly ? 'ภาค 1 ปลายภาค' : 'ปลายภาค'} ({scheme.finalMax})</th>
                {scheme.yearly && (
                  <>
                    <th style={thStyle}>ภาค 2 เก็บ ({scheme.courseworkMax})</th>
                    <th style={thStyle}>ภาค 2 ปลายภาค ({scheme.finalMax})</th>
                  </>
                )}
                <th style={thStyle}>{scheme.yearly ? 'รวม' : 'รวม (100)'}</th>
                <th style={thStyle}>เกรด</th>
                <th style={thStyle}>สถานะพิเศษ</th>
                <th style={thStyle}>คุณลักษณะ</th>
                <th style={thStyle}>อ่านคิดฯ</th>
              </tr>
            </thead>
            <tbody>
              {classData.subjects.map(subj => {
                const sc = student.scores[subj.code] || {
                  coursework: 0, finalExam: 0, total: 0, grade: '',
                  attendedHours: subj.hours, traitScore: 3, readThinkScore: 3,
                };
                const rowEditable = effectiveEditMode && canEditSubject(subj.code);
                const effGrade = effectiveGrade(sc);
                const specialVal = sc.grade === 'ร' || sc.grade === 'มส' ? sc.grade : '';
                const hasT2 = sc.term2Coursework !== undefined || sc.term2FinalExam !== undefined;
                const valOf = (col: ModalNumCol, fallback: number | string) => {
                  const k = `${subj.code}|${col}`;
                  return k in drafts ? drafts[k] : fallback;
                };
                return (
                  <tr key={subj.code} style={{ borderBottom: '1px solid #E2E8F0' }}>
                    <td style={{ ...tdStyle, textAlign: 'center', fontWeight: 700 }}>{subj.code}</td>
                    <td style={{ ...tdStyle, fontWeight: 700 }}>{subj.name}</td>
                    <td style={{ ...tdStyle, textAlign: 'center' }}>{subj.type}</td>
                    <td style={{ ...tdStyle, textAlign: 'center' }}>{subj.credits.toFixed(1)}</td>
                    <td style={{ ...tdStyle, textAlign: 'center' }}>
                      {rowEditable ? (
                        <input
                          type="number"
                          disabled={entryLocked}
                          min={0}
                          max={subj.hours}
                          value={valOf('attendedHours', sc.attendedHours)}
                          onChange={e => queueNumEdit(subj.code, 'attendedHours', e.target.value, subj.hours)}
                          onBlur={() => flushDrafts()}
                          style={numInput}
                        />
                      ) : `${sc.attendedHours}/${subj.hours}`}
                    </td>
                    <td style={{ ...tdStyle, textAlign: 'center' }}>
                      {rowEditable ? (
                        <input
                          type="number"
                          disabled={entryLocked}
                          min={0}
                          max={scheme.courseworkMax}
                          value={valOf('coursework', sc.coursework)}
                          onChange={e => queueNumEdit(subj.code, 'coursework', e.target.value, scheme.courseworkMax)}
                          onBlur={() => flushDrafts()}
                          style={numInput}
                        />
                      ) : sc.coursework}
                    </td>
                    <td style={{ ...tdStyle, textAlign: 'center' }}>
                      {rowEditable ? (
                        <input
                          type="number"
                          disabled={entryLocked}
                          min={0}
                          max={scheme.finalMax}
                          value={valOf('finalExam', sc.finalExam)}
                          onChange={e => queueNumEdit(subj.code, 'finalExam', e.target.value, scheme.finalMax)}
                          onBlur={() => flushDrafts()}
                          style={numInput}
                        />
                      ) : sc.finalExam}
                    </td>
                    {scheme.yearly && (
                      <>
                        <td style={{ ...tdStyle, textAlign: 'center' }}>
                          {rowEditable ? (
                            <input
                              type="number"
                              disabled={entryLocked}
                              min={0}
                              max={scheme.courseworkMax}
                              value={valOf('term2Coursework', sc.term2Coursework ?? '')}
                              onChange={e => queueNumEdit(subj.code, 'term2Coursework', e.target.value, scheme.courseworkMax)}
                              onBlur={() => flushDrafts()}
                              style={numInput}
                            />
                          ) : (sc.term2Coursework ?? '-')}
                        </td>
                        <td style={{ ...tdStyle, textAlign: 'center' }}>
                          {rowEditable ? (
                            <input
                              type="number"
                              disabled={entryLocked}
                              min={0}
                              max={scheme.finalMax}
                              value={valOf('term2FinalExam', sc.term2FinalExam ?? '')}
                              onChange={e => queueNumEdit(subj.code, 'term2FinalExam', e.target.value, scheme.finalMax)}
                              onBlur={() => flushDrafts()}
                              style={numInput}
                            />
                          ) : (sc.term2FinalExam ?? '-')}
                        </td>
                      </>
                    )}
                    <td style={{ ...tdStyle, textAlign: 'center', fontWeight: 800, color: '#0F172A' }}>
                      {sc.total}
                      {scheme.yearly && !hasT2 && (
                        <div style={{ fontSize: '0.68rem', color: '#64748B', fontWeight: 700 }}>/50</div>
                      )}
                    </td>
                    <td style={{ ...tdStyle, textAlign: 'center', fontWeight: 900, color: effGrade === '0' || effGrade === 'ร' || effGrade === 'มส' ? '#DC2626' : effGrade ? '#0284C7' : '#64748B' }}>
                      {effGrade || (scheme.yearly ? 'รอภาค 2' : '-')}
                    </td>
                    <td style={{ ...tdStyle, textAlign: 'center' }}>
                      {rowEditable ? (
                        <select
                          disabled={entryLocked}
                          value={specialVal}
                          aria-label={`${subj.code} สถานะพิเศษ`}
                          onChange={e => {
                            flushDrafts();
                            onUpdateScore(subj.code, { specialGrade: e.target.value || null });
                          }}
                          style={{ ...numInput, width: 70, color: specialVal ? '#DC2626' : '#475569' }}
                        >
                          <option value="">ปกติ</option>
                          <option value="ร">ติด ร</option>
                          <option value="มส">ติด มส</option>
                        </select>
                      ) : (specialVal || 'ปกติ')}
                    </td>
                    <td style={{ ...tdStyle, textAlign: 'center' }}>
                      {rowEditable ? (
                        <select
                          disabled={entryLocked}
                          value={sc.traitScore}
                          onChange={e => {
                            flushDrafts();
                            if (!entryLocked) onUpdateScore(subj.code, { traitScore: Number(e.target.value) });
                          }}
                          style={numInput}
                        >
                          {[3, 2, 1, 0].map(v => <option key={v} value={v}>{v}</option>)}
                        </select>
                      ) : sc.traitScore}
                    </td>
                    <td style={{ ...tdStyle, textAlign: 'center' }}>
                      {rowEditable ? (
                        <select
                          disabled={entryLocked}
                          value={sc.readThinkScore}
                          onChange={e => {
                            flushDrafts();
                            if (!entryLocked) onUpdateScore(subj.code, { readThinkScore: Number(e.target.value) });
                          }}
                          style={numInput}
                        >
                          {[3, 2, 1, 0].map(v => <option key={v} value={v}>{v}</option>)}
                        </select>
                      ) : sc.readThinkScore}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
        </div>
      </div>
    </div>
  );
}

/** A recorded number as printed; "-" when nothing was recorded */
const dash = (v: number | null | undefined) => (typeof v === 'number' ? (Number.isInteger(v) ? String(v) : v.toFixed(1)) : '-');

const PRINT_STYLES = `
  .only-print-batch { display: none; }
  @media print {
    @page { size: A4 portrait; margin: 10mm 12mm; }
    body { background: white !important; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    .no-print { display: none !important; }
    .only-print-batch { display: block !important; }
    .porpor6-print-container { max-width: 100% !important; margin: 0 !important; padding: 0 !important; }
    .porpor6-sheet {
      box-shadow: none !important;
      margin: 0 !important;
      padding: 0 !important;
      border: none !important;
      width: 100% !important;
    }
    .porpor6-page-break {
      page-break-after: always !important;
      break-after: page !important;
    }
  }
`;

const selectStyle: React.CSSProperties = {
  width: '100%',
  padding: '10px 14px',
  borderRadius: 10,
  border: '1.5px solid #CBD5E1',
  fontSize: '0.9rem',
  fontWeight: 700,
  color: '#0F172A',
  background: '#FFFFFF',
};

const thStyle: React.CSSProperties = {
  padding: '11px 12px',
  fontWeight: 800,
  fontSize: '0.82rem',
};

const tdStyle: React.CSSProperties = {
  padding: '11px 12px',
};

const pTh: React.CSSProperties = {
  border: '1px solid #000',
  padding: '4px 4px',
  fontWeight: 800,
  textAlign: 'center',
  lineHeight: 1.2,
  color: '#000',
};

const pTd: React.CSSProperties = {
  border: '1px solid #000',
  padding: '4px 6px',
  lineHeight: 1.25,
  color: '#000',
};

const pSubTh: React.CSSProperties = {
  borderBottom: '1px solid #000',
  borderRight: '1px solid #000',
  padding: '4px 6px',
  fontWeight: 800,
  textAlign: 'center',
  color: '#000',
};

const pSubTd: React.CSSProperties = {
  borderBottom: '1px solid #000',
  borderRight: '1px solid #000',
  padding: '4px 8px',
  color: '#000',
};

const statBox: React.CSSProperties = {
  background: '#F8FAFC',
  border: '1px solid #E2E8F0',
  borderRadius: 10,
  padding: '10px 12px',
  textAlign: 'center',
};

const statLbl: React.CSSProperties = {
  fontSize: '0.74rem',
  color: '#64748B',
  fontWeight: 700,
};

const statVal: React.CSSProperties = {
  fontSize: '1.25rem',
  fontWeight: 900,
  color: '#0F172A',
  marginTop: 2,
};

const numInput: React.CSSProperties = {
  width: 58,
  padding: '4px 6px',
  borderRadius: 6,
  border: '1px solid #94A3B8',
  textAlign: 'center',
  fontWeight: 800,
};
