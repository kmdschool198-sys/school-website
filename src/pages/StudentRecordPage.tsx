// ผลการเรียนรายบุคคล: a class's whole year at a glance, one student's year (both terms), and the
// student's earlier years. Reads the same data as ปพ.5 / ปพ.6 (no data of its own):
//   this year  -> useAcademicData() (class structure + config/academic_scores_2569)
//   past years -> config/academic_scores_{year}, found by student code
import { useEffect, useMemo, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { Printer } from 'lucide-react';
import SmartSchoolLayout from '../components/SmartSchoolLayout';
import TeacherLoginGate from '../components/TeacherLoginGate';
import { useTeacherAuth } from '../utils/teacherAuth';
import { useFirestoreAuthed } from '../utils/useSignedIn';
import { useAcademicData } from '../utils/academicStorage';
import {
  INITIAL_ACADEMIC_DATA,
  calculateStudentGPA,
  scoreScheme,
  type AcademicStudentRecord,
  type ClassAcademicData,
  type StudentSubjectScore,
} from '../data/academicData';
import { findStudentInYear, yearRows, yearsBack, type SubjectRow } from '../utils/studentRecord';
import { activityOverall } from '../utils/assessment';
import { OfficialDocument, OfficialHeader, SignatureBlock, WordExportButton } from '../components/print/Official';
import { DIRECTOR_SIGNER, officialTd, officialTdLeft, officialTh, SHADE } from '../components/print/officialStyles';
import { useStaffScope } from '../utils/staffScope';
import type { Role } from '../utils/teacherAuth';

const YEARS_TO_LOOK_BACK = 6; // ม.3 has at most 9 school years here; 6 covers ป.1 -> ป.6 / ม.1 -> ม.3

type SavedYear = Record<string, Record<string, Record<string, StudentSubjectScore>>>;

/** Aligns GPA calculation with calculateStudentGPA(..., true) used in /porpor6 */
function alignedGpaOf(st: AcademicStudentRecord, rows: SubjectRow[]): { gpa: number | null; credits: number; pending: number } {
  const info = calculateStudentGPA(st, rows.map(r => r.subject), true);
  return {
    gpa: info.totalCredits > 0 ? info.gpa : null,
    credits: info.totalCredits,
    pending: info.pendingCount,
  };
}

function thaiClassLabel(classId: string, allClasses: ClassAcademicData[]): string {
  const found = allClasses.find(c => c.classId === classId) || INITIAL_ACADEMIC_DATA.find(c => c.classId === classId);
  if (found) return found.className;
  const m = /^([pm])(\d+)$/i.exec(classId);
  if (m) return `${m[1].toLowerCase() === 'p' ? 'ประถมศึกษาปีที่' : 'มัธยมศึกษาปีที่'} ${m[2]}`;
  return classId;
}

export default function StudentRecordPage() {
  const auth = useTeacherAuth();
  if (!auth.authed) return <TeacherLoginGate title="ผลการเรียนรายบุคคล" subtitle="รายปี · รายคน · ย้อนหลัง" />;
  return <StudentRecord auth={auth} />;
}

function StudentRecord({ auth }: { auth: { role: Role; name: string; authed: boolean } }) {
  const { classesData: allClasses, loaded } = useAcademicData();
  // a teacher sees the classes they are homeroom teacher of or teach a subject in; admins see all
  const staffScope = useStaffScope(auth, allClasses);
  const classesData = useMemo(() => staffScope.isAdmin ? allClasses : allClasses.filter(c =>
    staffScope.canManageClass(c) || c.subjects.some(s => staffScope.canEditSubject(s.teacher))), [allClasses, staffScope]);
  const [classId, setClassId] = useState('');
  const [studentCode, setStudentCode] = useState('');
  const cls = classesData.find(c => c.classId === classId) || classesData[0];
  const student = cls?.students.find(s => s.code === studentCode);

  // earlier years: one score document per year, read once (only with real Firebase Auth session)
  const firestoreAuthed = useFirestoreAuthed();
  const [pastYears, setPastYears] = useState<{ year: string; saved: SavedYear }[]>([]);
  const currentYear = cls?.year || '2569';
  useEffect(() => {
    if (!firestoreAuthed) return;
    let cancelled = false;
    Promise.all(yearsBack(currentYear, YEARS_TO_LOOK_BACK).map(async year => {
      const snap = await getDoc(doc(db, 'config', `academic_scores_${year}`)).catch(() => null);
      return snap?.exists() ? { year, saved: (snap.data().scores || {}) as SavedYear } : null;
    })).then(list => { if (!cancelled) setPastYears(list.filter((x): x is { year: string; saved: SavedYear } => !!x)); });
    return () => { cancelled = true; };
  }, [firestoreAuthed, currentYear]);

  if (!cls) {
    const stillLoading = allClasses.length === 0;
    return (
      <SmartSchoolLayout pageTitle="ผลการเรียนรายบุคคล">
        <div style={{
          ...card,
          maxWidth: 560,
          margin: '28px auto',
          padding: '32px 24px',
          textAlign: 'center',
          border: '1px solid #E2E8F0',
        }}>
          <h2 style={{ ...h2, fontSize: '1.1rem', marginBottom: 8 }}>
            {stillLoading ? 'กำลังโหลดรายชื่อชั้นเรียน…' : 'ยังไม่มีห้องเรียนที่ท่านรับผิดชอบ'}
          </h2>
          <p style={{ ...muted, margin: 0, lineHeight: 1.65 }}>
            {stillLoading
              ? 'กรุณารอสักครู่ ระบบกำลังดึงข้อมูลชั้นเรียน'
              : 'หน้านี้แสดงเฉพาะชั้นเรียนที่ท่านเป็นครูประจำชั้นหรือมีรายวิชาที่สอน หากยังไม่มีข้อมูล กรุณาแจ้งผู้ดูแลระบบเพื่อตรวจสอบรายชื่อครูประจำชั้นและรายวิชาผู้สอน'}
          </p>
        </div>
      </SmartSchoolLayout>
    );
  }

  const hasTerm2Subjects = cls.level === 'มัธยม' && cls.subjects.some(s => (s.semester || cls.semester) === '2');
  const term2SubjectCodes = new Set(cls.subjects.filter(s => (s.semester || cls.semester) === '2').map(s => s.code));
  const term2Started = hasTerm2Subjects && cls.students.some(st =>
    [...term2SubjectCodes].some(code => st.scores[code] !== undefined)
  );

  const classSummary = cls.students.map(st => {
    const rows = yearRows(cls, st);
    const t1 = alignedGpaOf(st, rows.filter(r => r.term === '1'));
    const t2 = alignedGpaOf(st, rows.filter(r => r.term === '2'));
    const year = alignedGpaOf(st, rows);
    // Do not count unstarted Term 2 subjects as missing/pending during Term 1
    const activePending = cls.level === 'ประถม'
      ? year.pending
      : t1.pending + (term2Started ? t2.pending : 0);
    return { st, t1, t2, year, activePending };
  });

  return (
    <SmartSchoolLayout pageTitle="ผลการเรียนรายบุคคล">
      <div className="no-print" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 14 }}>
        <label style={label}>ชั้น
          <select value={cls.classId} onChange={e => { setClassId(e.target.value); setStudentCode(''); }} style={input}>
            {classesData.map(c => <option key={c.classId} value={c.classId}>{c.className} ({c.shortName})</option>)}
          </select>
        </label>
        <label style={label}>นักเรียน
          <select value={studentCode} onChange={e => setStudentCode(e.target.value)} style={{ ...input, minWidth: 260 }}>
            <option value="">— ทั้งห้อง (สรุปรายปี) —</option>
            {cls.students.map(s => <option key={s.code} value={s.code}>{s.no}. {s.name}</option>)}
          </select>
        </label>
        {student && (
          <>
            <WordExportButton fileName={`ผลการเรียนรายบุคคล_${student.code}_${student.name}`} selector=".official-doc" />
            <button type="button" onClick={() => window.print()} style={printBtn}><Printer size={16} /> พิมพ์</button>
          </>
        )}
        {!loaded && <span style={{ color: '#475569' }}>กำลังโหลดคะแนน…</span>}
      </div>

      {!student ? (
        <section className="no-print" style={card}>
          <h2 style={h2}>สรุปผลการเรียนทั้งปี — {cls.className} ปีการศึกษา {cls.year}</h2>
          <p style={muted}>
            เกรดเฉลี่ยคำนวณตามเกณฑ์ ปพ.6 และนับเฉพาะวิชาที่มีผลแล้ว{cls.level === 'ประถม' ? ' (ประถมตัดเกรดเมื่อครบ 2 ภาคเรียน)' : ''} · คลิกชื่อเพื่อดูรายคน
          </p>
          <div style={{ overflowX: 'auto' }}>
            <table style={table}>
              <thead><tr style={{ background: '#F1F5F9' }}>
                <th style={th}>เลขที่</th><th style={{ ...th, textAlign: 'left' }}>ชื่อ-สกุล</th>
                {cls.level === 'มัธยม' && <><th style={th}>เกรดเฉลี่ยภาค 1</th><th style={th}>เกรดเฉลี่ยภาค 2</th></>}
                <th style={th}>เกรดเฉลี่ยทั้งปี</th>
                <th style={th}>{cls.level === 'มัธยม' && !term2Started ? 'วิชาภาค 1 ที่ยังรอผล' : 'วิชาที่ยังรอผล'}</th>
              </tr></thead>
              <tbody>
                {classSummary.map(({ st, t1, t2, year, activePending }) => (
                  <tr key={st.code} style={{ borderBottom: '1px solid #E2E8F0' }}>
                    <td style={td}>{st.no}</td>
                    <td style={{ ...td, textAlign: 'left' }}>
                      <button type="button" onClick={() => setStudentCode(st.code)} style={linkBtn}>{st.name}</button>
                    </td>
                    {cls.level === 'มัธยม' && <><td style={td}>{fmt(t1.gpa)}</td><td style={td}>{hasTerm2Subjects ? fmt(t2.gpa) : '-'}</td></>}
                    <td style={{ ...td, fontWeight: 900 }}>{fmt(year.gpa)}</td>
                    <td style={{ ...td, color: activePending ? '#B45309' : '#475569' }}>{activePending || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {cls.level === 'มัธยม' && hasTerm2Subjects && !term2Started && (
            <p style={{ ...muted, marginTop: 10 }}>ภาคเรียนที่ 2 ยังไม่เริ่มบันทึกคะแนน จึงยังไม่นับรวมในช่อง &ldquo;วิชาที่ยังรอผล&rdquo;</p>
          )}
          {cls.level === 'มัธยม' && !hasTerm2Subjects && (
            <p style={{ ...muted, marginTop: 10 }}>ยังไม่มีรายวิชาภาคเรียนที่ 2 ของชั้นนี้ในระบบ — เมื่อเพิ่มแล้วจะแสดงเกรดเฉลี่ยภาค 2 และทั้งปีอัตโนมัติ</p>
          )}
        </section>
      ) : (
        <StudentYear
          cls={cls}
          allClasses={allClasses}
          studentCode={student.code}
          hasTerm2Subjects={hasTerm2Subjects}
          term2Started={term2Started}
          pastYears={pastYears}
        />
      )}
    </SmartSchoolLayout>
  );
}

function StudentYear({ cls, allClasses, studentCode, hasTerm2Subjects, term2Started, pastYears }: {
  cls: ClassAcademicData;
  allClasses: ClassAcademicData[];
  studentCode: string;
  hasTerm2Subjects: boolean;
  term2Started: boolean;
  pastYears: { year: string; saved: SavedYear }[];
}) {
  const st = cls.students.find(s => s.code === studentCode)!;
  const scheme = scoreScheme(cls.level);
  const rows = yearRows(cls, st);
  const t1Rows = rows.filter(r => r.term === '1');
  const t2Rows = rows.filter(r => r.term === '2');
  const t1Gpa = alignedGpaOf(st, t1Rows);
  const t2Gpa = alignedGpaOf(st, t2Rows);
  const year = alignedGpaOf(st, rows);
  const yearPendingDisplay = cls.level === 'ประถม' ? year.pending : t1Gpa.pending + (term2Started ? t2Gpa.pending : 0);
  const history = pastYears.map(y => ({ year: y.year, found: findStudentInYear(y.saved, studentCode) })).filter(h => h.found);

  // Align traitResult, readThinkResult, and activities directly with PorPor6
  const activities = activityOverall(st.activities, cls.activities.map(a => a.code))
    ?? (st.activities && Object.keys(st.activities).length > 0 ? 'ยังบันทึกไม่ครบ' : (st.activityResult || '-'));

  const termTable = (title: string, list: SubjectRow[], opts?: { note?: string; unstarted?: boolean }) => {
    const gpaStats = alignedGpaOf(st, list);
    return (
      <>
        <h4 style={sectionTitle}>{title}</h4>
        {list.length === 0 ? <p style={{ fontSize: '14pt' }}>{opts?.note}</p> : (
          <table style={{ fontSize: '13pt' }}>
            <thead><tr>
              <th style={officialTh}>รหัสวิชา</th><th style={officialTh}>รายวิชา</th><th style={officialTh}>{scheme.weightLabel}</th>
              {scheme.yearly
                ? <><th style={officialTh}>ภาค 1 (50)</th><th style={officialTh}>ภาค 2 (50)</th><th style={officialTh}>รวม (100)</th></>
                : <><th style={officialTh}>ระหว่างเรียน ({scheme.courseworkMax})</th><th style={officialTh}>ปลายภาค ({scheme.finalMax})</th><th style={officialTh}>รวม (100)</th></>}
              <th style={officialTh}>ผลการเรียน</th><th style={officialTh}>ผลการแก้ตัว</th>
            </tr></thead>
            <tbody>
              {list.map(r => {
                const sc = r.score;
                const hasT2 = sc && (sc.term2Coursework !== undefined || sc.term2FinalExam !== undefined);
                return (
                  <tr key={r.subject.code}>
                    <td style={officialTd}>{r.subject.code}</td>
                    <td style={officialTdLeft}>{r.subject.name}</td>
                    <td style={officialTd}>{r.subject.credits}</td>
                    {scheme.yearly ? <>
                      <td style={officialTd}>{sc ? sc.coursework + sc.finalExam : ''}</td>
                      <td style={officialTd}>{hasT2 ? (sc!.term2Coursework ?? 0) + (sc!.term2FinalExam ?? 0) : ''}</td>
                      <td style={officialTd}>{hasT2 ? sc!.total : ''}</td>
                    </> : <>
                      <td style={officialTd}>{sc?.coursework ?? ''}</td>
                      <td style={officialTd}>{sc?.finalExam ?? ''}</td>
                      <td style={officialTd}>{sc?.total ?? ''}</td>
                    </>}
                    <td style={officialTd}>{sc?.grade || (scheme.yearly ? 'รอภาค 2' : '')}</td>
                    <td style={officialTd}>{sc?.remedial?.grade ?? ''}</td>
                  </tr>
                );
              })}
              <tr className="shade" style={{ background: SHADE, fontWeight: 700 }}>
                <td style={officialTd} colSpan={3}>เกรดเฉลี่ย</td>
                <td style={officialTd} colSpan={5}>
                  {fmt(gpaStats.gpa)}
                  {opts?.unstarted
                    ? ' (ยังไม่เริ่มบันทึกคะแนน)'
                    : gpaStats.pending
                      ? ` (รอผล ${gpaStats.pending} วิชา)`
                      : ''}
                </td>
              </tr>
            </tbody>
          </table>
        )}
      </>
    );
  };

  return (
    <OfficialDocument style={paper}>
      <OfficialHeader
        title={`ผลการเรียนรายบุคคล ปีการศึกษา ${cls.year}`}
        lines={[`${st.name}  เลขประจำตัว ${st.code}  ชั้น${cls.className}  เลขที่ ${st.no}`]}
      />

      {scheme.yearly
        ? termTable('ผลการเรียนทั้งปี (ภาคเรียนที่ 1 และ 2)', rows)
        : <>
          {termTable('ภาคเรียนที่ 1', t1Rows)}
          {termTable('ภาคเรียนที่ 2', t2Rows, {
            note: hasTerm2Subjects ? '' : 'ยังไม่มีรายวิชาภาคเรียนที่ 2 ในระบบ',
            unstarted: !term2Started,
          })}
        </>}

      <h4 style={sectionTitle}>สรุปทั้งปี</h4>
      <table style={{ fontSize: '13pt' }}>
        <tbody>
          <tr>
            <td style={officialTdLeft}>เกรดเฉลี่ยทั้งปี</td>
            <td style={officialTd}>
              {fmt(year.gpa)}
              {yearPendingDisplay ? ` (รอผล ${yearPendingDisplay} วิชา)` : ''}
            </td>
          </tr>
          <tr><td style={officialTdLeft}>คุณลักษณะอันพึงประสงค์ (ผลประเมิน ปพ.6)</td><td style={officialTd}>{st.traitResult || '-'}</td></tr>
          <tr><td style={officialTdLeft}>การอ่าน คิด วิเคราะห์ และเขียน (ผลประเมิน ปพ.6)</td><td style={officialTd}>{st.readThinkResult || '-'}</td></tr>
          <tr><td style={officialTdLeft}>กิจกรรมพัฒนาผู้เรียน</td><td style={officialTd}>{activities}</td></tr>
        </tbody>
      </table>

      <h4 style={sectionTitle}>ผลการเรียนย้อนหลัง</h4>
      {history.length === 0 ? (
        <p style={{ fontSize: '14pt' }}>ยังไม่มีผลการเรียนปีก่อนหน้าในระบบ (ระบบเริ่มเก็บปีการศึกษา {cls.year})</p>
      ) : history.map(h => (
        <div key={h.year} style={{ marginBottom: 8 }}>
          <div style={{ fontSize: '14pt', fontWeight: 700 }}>
            ปีการศึกษา {h.year} (ชั้น{thaiClassLabel(h.found!.classId, allClasses)})
          </div>
          <table style={{ fontSize: '13pt' }}>
            <thead><tr><th style={officialTh}>รหัสวิชา</th><th style={officialTh}>คะแนนรวม</th><th style={officialTh}>ผลการเรียน</th></tr></thead>
            <tbody>
              {Object.entries(h.found!.scores).map(([code, sc]) => (
                <tr key={code}><td style={officialTd}>{code}</td><td style={officialTd}>{sc.total}</td><td style={officialTd}>{sc.remedial?.grade || sc.grade}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}

      <SignatureBlock signers={[{ role: 'ครูประจำชั้น', name: cls.homeroomTeachers[0], position: `ครูประจำชั้น${cls.className}` }, DIRECTOR_SIGNER]} />
      <style>{`@media print { @page { size: A4 portrait; margin: 20mm 20mm 20mm 30mm; } .print-area { padding: 0 !important; box-shadow: none !important; } }`}</style>
    </OfficialDocument>
  );
}

const fmt = (gpa: number | null) => (gpa === null ? '-' : gpa.toFixed(2));

const card: React.CSSProperties = { background: 'white', borderRadius: 12, padding: '14px 16px', boxShadow: '0 1px 4px rgba(0,0,0,0.06)' };
const h2: React.CSSProperties = { fontSize: '1.05rem', fontWeight: 900, color: '#0F172A', margin: 0 };
const muted: React.CSSProperties = { fontSize: '0.85rem', color: '#475569', margin: '4px 0 10px' };
const label: React.CSSProperties = { display: 'grid', gap: 4, fontSize: '0.8rem', fontWeight: 800, color: '#334155' };
const input: React.CSSProperties = { padding: '7px 10px', borderRadius: 8, border: '1px solid #CBD5E1', fontSize: '0.9rem' };
const printBtn: React.CSSProperties = { background: '#0F172A', color: 'white', border: 'none', borderRadius: 8, padding: '8px 14px', fontWeight: 800, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 };
const linkBtn: React.CSSProperties = { background: 'none', border: 0, padding: 0, color: '#C2410C', fontWeight: 800, cursor: 'pointer', textAlign: 'left' };
const table: React.CSSProperties = { width: '100%', borderCollapse: 'collapse', fontSize: '0.88rem' };
const th: React.CSSProperties = { padding: '8px 10px', fontWeight: 800, textAlign: 'center', fontSize: '0.82rem' };
const td: React.CSSProperties = { padding: '7px 10px', textAlign: 'center' };
const paper: React.CSSProperties = { background: 'white', maxWidth: '210mm', margin: '0 auto', padding: '15mm 15mm 15mm 20mm', boxShadow: '0 4px 12px rgba(0,0,0,0.08)' };
const sectionTitle: React.CSSProperties = { fontSize: '16pt', fontWeight: 700, margin: '12pt 0 4pt' };
