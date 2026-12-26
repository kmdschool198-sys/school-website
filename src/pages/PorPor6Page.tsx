import { useState, useMemo, useEffect } from 'react';
import { collection, getDocs } from 'firebase/firestore';
import { db } from '../firebase';
import { toast } from '../components/GlobalToast';
import { SCHOOL_NAME, DIRECTOR_NAME } from '../config/siteLinks';
import { Printer, Search, Eye, FileText, ArrowLeft, Edit3, Check, RotateCcw } from 'lucide-react';
import SmartSchoolLayout from '../components/SmartSchoolLayout';
import TeacherLoginGate from '../components/TeacherLoginGate';
import { canManageStaffUsers, useTeacherAuth } from '../utils/teacherAuth';
import { useStaffScope } from '../utils/staffScope';
import { useSchoolRoster } from '../utils/useSchoolRoster';
import { useAssessmentPlans, useGradingStatus } from '../utils/assessmentStorage';
import ActivityGrid from '../components/sgs/ActivityGrid';
import { useAcademicData, type ScorePatch } from '../utils/academicStorage';
import {
  calculateStudentGPA,
  calculateClassRanks,
  defaultSemesterForDate,
  scoreScheme,
  subjectsForSemester,
  effectiveGrade,
  type ClassAcademicData,
  type AcademicStudentRecord,
} from '../data/academicData';
import { sameStudent, studentCodeOf } from '../utils/studentKey';
import SssPorPor6PrintBook, { type SssPp6SheetKey } from '../components/SssPorPor6PrintBook';
import { WordExportButton } from '../components/print/Official';

type PrintMode = 'none' | 'single' | 'batch';
type FormTemplate = 'sss_excel' | 'smartschool' | 'kmd_excel' | 'elective';

export default function PorPor6Page() {
  const auth = useTeacherAuth();
  if (!auth.authed) {
    return <TeacherLoginGate title="📄 ระบบพิมพ์ ปพ.6 (ครูประจำชั้น)" subtitle="สมุดรายงานผลการพัฒนาคุณภาพผู้เรียนรายบุคคล" />;
  }
  return <PorPor6Content />;
}

function PorPor6Content() {
  const { classesData, loaded: scoresLoaded, updateStudentScore: writeStudentScore, updateStudentEvaluation: writeStudentEvaluation, updateStudentActivities: writeStudentActivities, resetToDefault } = useAcademicData();
  const { classes: rosterClasses } = useSchoolRoster();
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
  const updateStudentEvaluation: typeof writeStudentEvaluation = (classId, ...rest) => {
    if (entryLocked) {
      toast.warn(closedByRegistrar ? 'งานทะเบียนปิดการบันทึกผลการเรียนแล้ว' : 'กำลังโหลดคะแนนจากระบบ — รอสักครู่');
      return;
    }
    if (canEditClassRecord(classId)) return writeStudentEvaluation(classId, ...rest);
    toast.warn('แก้ไขผลประเมินได้เฉพาะห้องที่ท่านเป็นครูประจำชั้น');
  };
  const updateStudentActivities: typeof writeStudentActivities = (classId, ...rest) => {
    if (entryLocked) {
      toast.warn(closedByRegistrar ? 'งานทะเบียนปิดการบันทึกผลการเรียนแล้ว' : 'กำลังโหลดคะแนนจากระบบ — รอสักครู่');
      return;
    }
    if (canEditClassRecord(classId)) return writeStudentActivities(classId, ...rest);
  };
  const [showActivities, setShowActivities] = useState(false);
  const [selectedClassId, setSelectedClassId] = useState<string>('m1');
  const [semesterLabel, setSemesterLabel] = useState<string>(() =>
    defaultSemesterForDate() === '2' ? 'เทอม 2/2569' : 'เทอม 1/2569 (ปัจจุบัน)'
  );
  const [search, setSearch] = useState<string>('');
  const [rowsLimit, setRowsLimit] = useState<number>(50);

  // Modal / Print states
  const [inspectStudentCode, setInspectStudentCode] = useState<string | null>(null);
  const [printMode, setPrintMode] = useState<PrintMode>('none');
  const [printStudentCode, setPrintStudentCode] = useState<string | null>(null);
  const [formTemplate, setFormTemplate] = useState<FormTemplate>('sss_excel');
  const [defaultSssSheet, setDefaultSssSheet] = useState<SssPp6SheetKey>('all_workbook');
  // Lightweight Ctrl+P hook: only mount heavy <SssPorPor6PrintBook> when user actually prints
  const [printingCtrlP, setPrintingCtrlP] = useState(false);

  useEffect(() => {
    const onBeforePrint = () => { if (printMode === 'none') setPrintingCtrlP(true); };
    const onAfterPrint = () => setPrintingCtrlP(false);
    window.addEventListener('beforeprint', onBeforePrint);
    window.addEventListener('afterprint', onAfterPrint);
    return () => {
      window.removeEventListener('beforeprint', onBeforePrint);
      window.removeEventListener('afterprint', onAfterPrint);
    };
  }, [printMode]);

  const rawCurrentClass = useMemo(
    () => classesData.find(c => c.classId === selectedClassId) || classesData[0],
    [classesData, selectedClassId]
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

  // open on a class this teacher works with
  useEffect(() => {
    if (!staffScope.isAdmin && myClasses.length && !myClasses.some(c => c.classId === selectedClassId)) setSelectedClassId(myClasses[0].classId);
  }, [staffScope, myClasses, selectedClassId]);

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
                  rankInfo={ranksMap[st.code] || { rank: idx + 1, total: currentClass.students.length, gpa: 0 }}
                  isLast={idx === targetStudents.length - 1}
                />
              ) : (
                <OfficialPorPor6Form
                  key={st.code}
                  classData={currentClass}
                  student={st}
                  rankInfo={ranksMap[st.code] || { rank: idx + 1, total: currentClass.students.length, gpa: 0 }}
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
                  const snap = await getDocs(collection(db, 'club_evaluations'));
                  const rosterClass = rosterClasses.find(r => r.acadId === currentClass.classId || r.shortClass === currentClass.shortName);
                  const evalEntries: Array<{ sid: string; codeSuffix: string; result: 'ผ' | 'มผ' }> = [];
                  snap.forEach(d => {
                    const recs = d.data()?.records || {};
                    for (const [sid, val] of Object.entries(recs as Record<string, { result?: 'ผ' | 'มผ' }>)) {
                      if (val?.result === 'ผ' || val?.result === 'มผ') {
                        const lastSeg = sid.includes('_') ? sid.slice(sid.lastIndexOf('_') + 1) : sid;
                        evalEntries.push({ sid, codeSuffix: studentCodeOf(lastSeg), result: val.result });
                      }
                    }
                  });
                  let updated = 0;
                  let failCount = 0;
                  const clubActCode = currentClass.activities.find(a => a.name.includes('ชุมนุม'))?.code;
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
                    // If any club evaluation marks มผ, the student fails that activity
                    const res: 'ผ' | 'มผ' = matched.some(m => m.result === 'มผ') ? 'มผ' : 'ผ';
                    if (res === 'มผ') failCount += 1;
                    if (clubActCode) {
                      updateStudentActivities(currentClass.classId, st.code, {
                        ...(st.activities || {}),
                        [clubActCode]: res,
                      });
                    }
                    updateStudentEvaluation(
                      currentClass.classId,
                      st.code,
                      st.traitResult,
                      st.readThinkResult,
                      res === 'มผ' ? 'ไม่ผ่าน' : 'ผ่าน'
                    );
                    updated += 1;
                  }
                  if (updated > 0) {
                    toast.success(
                      `ซิงค์ผลกิจกรรมชุมนุมเข้าใบ ปพ.6 สำเร็จ ${updated} คน` +
                      (failCount > 0 ? ` (ไม่ผ่าน/มผ ${failCount} คน)` : ' (ผ่านทั้งหมด)')
                    );
                  } else {
                    toast.info(`ยังไม่มีผลการประเมินชุมนุมที่ตรงกับนักเรียนชั้น ${currentClass.shortName}/1`);
                  }
                } catch (err: any) {
                  toast.error('ซิงค์ผลชุมนุมไม่สำเร็จ: ' + (err?.message || err));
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
              value={selectedClassId}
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

        {/* กิจกรรมพัฒนาผู้เรียน ผ / มผ (SGS) */}
        <div style={{ background: 'white', borderRadius: 14, border: '1px solid #E2E8F0', marginBottom: 16, overflow: 'hidden' }}>
          <button type="button" onClick={() => setShowActivities(v => !v)} aria-expanded={showActivities}
            style={{ width: '100%', textAlign: 'left', border: 'none', background: 'white', padding: '12px 16px', fontWeight: 900, fontSize: '1rem', cursor: 'pointer', color: '#0F172A' }}>
            {showActivities ? '▾' : '▸'} บันทึกผลกิจกรรมพัฒนาผู้เรียน (ผ / มผ) — ชั้น {currentClass.shortName}
          </button>
          {showActivities && (
            <div style={{ padding: '0 12px 12px' }}>
              {!scoresLoaded && <div role="status" style={{ background: '#E0F2FE', color: '#075985', borderRadius: 8, padding: '8px 12px', marginBottom: 8, fontWeight: 700 }}>กำลังโหลดคะแนนจากระบบ… กรอกได้เมื่อโหลดเสร็จ</div>}
              {closedByRegistrar && <div role="status" style={{ background: '#FEF3C7', color: '#78350F', borderRadius: 8, padding: '8px 12px', marginBottom: 8, fontWeight: 700 }}>งานทะเบียนปิดการบันทึกผลแล้ว — แก้ไขไม่ได้</div>}
              {!canEditClassRecord(currentClass.classId) && <div role="status" style={{ background: '#FEF3C7', color: '#78350F', borderRadius: 8, padding: '8px 12px', marginBottom: 8, fontWeight: 700 }}>🔒 บันทึกได้เฉพาะครูประจำชั้น {currentClass.shortName}</div>}
              <ActivityGrid classData={currentClass} locked={entryLocked || !canEditClassRecord(currentClass.classId)}
                onSave={(code, activities) => updateStudentActivities(currentClass.classId, code, activities)} />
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
          onUpdateEval={(tr, rt, act) =>
            updateStudentEvaluation(currentClass.classId, inspectStudent.code, tr, rt, act)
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
  rankInfo: { rank: number; total: number; gpa: number };
  variant: 'core' | 'elective';
  isLast: boolean;
}) {
  const subjectsToShow = useMemo(() => {
    if (variant === 'elective') {
      return classData.subjects.filter(
        s => s.type === 'เพิ่มเติม' || ['ว21103', 'ว21104', 'ว22103', 'ว22104', 'ว23103', 'ว23104'].includes(s.code)
      );
    }
    return classData.subjects.filter(
      s => !['ว21103', 'ว21104', 'ว22103', 'ว22104', 'ว23103', 'ว23104'].includes(s.code)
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
                  {rankInfo.rank} / {rankInfo.total}
                </td>
              </tr>
              <tr>
                <td style={pSubTd}>ลำดับที่ในระดับชั้นเรียน</td>
                <td colSpan={2} style={{ ...pSubTd, textAlign: 'center', fontWeight: 800 }}>
                  {rankInfo.rank} / {rankInfo.total}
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
  rankInfo: { rank: number; total: number; gpa: number };
  isLast: boolean;
}) {
  const core12Subjects = useMemo(
    () => classData.subjects.filter(
      s => !['ว21103', 'ว21104', 'ว22103', 'ว22104', 'ว23103', 'ว23104'].includes(s.code)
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
            <th style={{ ...pTh, width: 125 }}>คะแนนรวม (100 คะแนน)</th>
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
  onUpdateEval,
}: {
  classData: ClassAcademicData;
  student: AcademicStudentRecord;
  rankInfo?: { rank: number; total: number; gpa: number };
  entryLocked: boolean;
  closedByRegistrar: boolean;
  canEditEval: boolean;
  canEditSubject: (subjectCode: string) => boolean;
  onClose: () => void;
  onPrint: () => void;
  onUpdateScore: (subjectCode: string, patch: ScorePatch) => void;
  onUpdateEval: (
    traitResult: AcademicStudentRecord['traitResult'],
    readThinkResult: AcademicStudentRecord['readThinkResult'],
    activityResult: AcademicStudentRecord['activityResult']
  ) => void;
}) {
  const scheme = scoreScheme(classData.level);
  const [editMode, setEditMode] = useState(false);
  const effectiveEditMode = editMode && !entryLocked;
  const gpaInfo = calculateStudentGPA(student, classData.subjects, true);
  const clamp = (v: number, max: number) => Math.max(0, Math.min(max, v));

  return (
    <div
      className="no-print"
      onClick={onClose}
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
          background: '#FFFFFF', borderRadius: 18, maxWidth: 1040, width: '100%',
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
              onClick={() => { if (!entryLocked) setEditMode(m => !m); }}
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
              onClick={onPrint}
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
              onClick={onClose}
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
              <div style={statVal}>{rankInfo ? `${rankInfo.rank} / ${rankInfo.total}` : '-'}</div>
            </div>
            <div style={statBox}>
              <div style={statLbl}>คุณลักษณะอันพึงประสงค์</div>
              {effectiveEditMode && canEditEval ? (
                <select
                  disabled={entryLocked || !canEditEval}
                  value={student.traitResult}
                  onChange={e => { if (!entryLocked && canEditEval) onUpdateEval(e.target.value as any, student.readThinkResult, student.activityResult); }}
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
                  onChange={e => { if (!entryLocked && canEditEval) onUpdateEval(student.traitResult, e.target.value as any, student.activityResult); }}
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
                  onChange={e => { if (!entryLocked && canEditEval) onUpdateEval(student.traitResult, student.readThinkResult, e.target.value as any); }}
                  style={{ marginTop: 4, padding: '4px 8px', borderRadius: 6, fontWeight: 800 }}
                >
                  <option value="ผ่าน">ผ่าน</option>
                  <option value="ไม่ผ่าน">ไม่ผ่าน</option>
                </select>
              ) : (
                <div style={{ ...statVal, color: '#16A34A', fontSize: '1.05rem' }}>{student.activityResult}</div>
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
                const hasT2 = sc.term2Coursework !== undefined || sc.term2FinalExam !== undefined;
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
                          value={sc.attendedHours}
                          onChange={e => {
                            if (entryLocked) return;
                            const v = e.target.value === '' ? 0 : clamp(Number(e.target.value), subj.hours);
                            if (!Number.isNaN(v)) onUpdateScore(subj.code, { attendedHours: v, attendedHoursManual: true });
                          }}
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
                          value={sc.coursework}
                          onChange={e => {
                            if (entryLocked) return;
                            const v = e.target.value === '' ? 0 : clamp(Number(e.target.value), scheme.courseworkMax);
                            if (!Number.isNaN(v)) onUpdateScore(subj.code, { coursework: v });
                          }}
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
                          value={sc.finalExam}
                          onChange={e => {
                            if (entryLocked) return;
                            const v = e.target.value === '' ? 0 : clamp(Number(e.target.value), scheme.finalMax);
                            if (!Number.isNaN(v)) onUpdateScore(subj.code, { finalExam: v });
                          }}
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
                              value={sc.term2Coursework ?? ''}
                              onChange={e => {
                                if (entryLocked) return;
                                if (e.target.value === '') {
                                  onUpdateScore(subj.code, { term2Coursework: null });
                                  return;
                                }
                                const v = clamp(Number(e.target.value), scheme.courseworkMax);
                                if (!Number.isNaN(v)) onUpdateScore(subj.code, { term2Coursework: v });
                              }}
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
                              value={sc.term2FinalExam ?? ''}
                              onChange={e => {
                                if (entryLocked) return;
                                if (e.target.value === '') {
                                  onUpdateScore(subj.code, { term2FinalExam: null });
                                  return;
                                }
                                const v = clamp(Number(e.target.value), scheme.finalMax);
                                if (!Number.isNaN(v)) onUpdateScore(subj.code, { term2FinalExam: v });
                              }}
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
                    <td style={{ ...tdStyle, textAlign: 'center', fontWeight: 900, color: '#0284C7' }}>
                      {effGrade || (scheme.yearly ? 'รอภาค 2' : '-')}
                    </td>
                    <td style={{ ...tdStyle, textAlign: 'center' }}>
                      {rowEditable ? (
                        <select
                          disabled={entryLocked}
                          value={sc.traitScore}
                          onChange={e => { if (!entryLocked) onUpdateScore(subj.code, { traitScore: Number(e.target.value) }); }}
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
                          onChange={e => { if (!entryLocked) onUpdateScore(subj.code, { readThinkScore: Number(e.target.value) }); }}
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
