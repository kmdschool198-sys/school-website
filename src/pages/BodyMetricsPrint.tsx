import { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { collection, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import { useSchoolRoster } from '../utils/useSchoolRoster';
import { findStudentDetails, useStudentDetails } from '../data/studentDetails';
import { bmiInterpretation, resolveStudentAge } from '../utils/bmi';
import { sameStudent } from '../utils/studentKey';
import { useStaffScope } from '../utils/staffScope';
import { defaultSemesterForDate } from '../data/academicData';
import { ChevronLeft, Printer } from 'lucide-react';
import { useTeacherAuth, type Role } from '../utils/teacherAuth';
import { useFirestoreAuthed } from '../utils/useSignedIn';
import TeacherLoginGate from '../components/TeacherLoginGate';
import { toast } from '../components/GlobalToast';
import { SCHOOL_NAME } from '../config/siteLinks';
import { OfficialDocument, OfficialHeader, SignatureBlock, WordExportButton } from '../components/print/Official';
import { DIRECTOR_SIGNER, officialTh, officialTd, officialTdLeft } from '../components/print/officialStyles';

const THAI_MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];

interface BodyMetricDoc {
  id: string;
  classLabel?: string;
  studentId?: string;
  studentCode?: string;
  studentName?: string;
  weight?: number;
  height?: number;
  bmi?: number;
  date?: string;
}

const errorMessage = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

function currentAcademicYearThai(): number {
  const now = new Date();
  const ceYear = now.getMonth() + 1 >= 5 ? now.getFullYear() : now.getFullYear() - 1;
  return ceYear + 543;
}

export default function BodyMetricsPrintPage() {
  const auth = useTeacherAuth();
  if (!auth.authed) return <TeacherLoginGate title="🖨️ พิมพ์แบบบันทึกน้ำหนัก-ส่วนสูงราชการ" />;
  return <App role={auth.role} userName={auth.name} />;
}

function App({ role, userName }: { role: Role; userName: string }) {
  const { classes: allRosterClasses, loaded: rosterLoaded } = useSchoolRoster();
  const staffScope = useStaffScope({ role, name: userName, authed: true }, allRosterClasses);
  const availableClasses = useMemo(
    () => allRosterClasses.filter(c => staffScope.canManageClass(c)),
    [allRosterClasses, staffScope],
  );
  const studentDetails = useStudentDetails();
  const [classId, setClassId] = useState('');
  const [term, setTerm] = useState<1 | 2>(() => (defaultSemesterForDate() === '1' ? 1 : 2));
  const [year, setYear] = useState(currentAcademicYearThai);
  const [logs, setLogs] = useState<BodyMetricDoc[]>([]);

  const activeClassId = availableClasses.some(c => c.id === classId) ? classId : (availableClasses[0]?.id || '');

  const firestoreAuthed = useFirestoreAuthed();
  useEffect(() => {
    if (!firestoreAuthed) return;
    return onSnapshot(
      collection(db, 'log_body_metrics'),
      snap => {
        const arr: BodyMetricDoc[] = [];
        snap.forEach(d => arr.push({ ...(d.data() as Omit<BodyMetricDoc, 'id'>), id: d.id }));
        setLogs(arr);
      },
      err => {
        console.error('[BodyMetricsPrint] onSnapshot error:', err);
        toast.error('โหลดข้อมูลน้ำหนัก-ส่วนสูงไม่สำเร็จ: ' + errorMessage(err));
      },
    );
  }, [firestoreAuthed]);

  const current = availableClasses.find(c => c.id === activeClassId);
  const students = current?.students || [];

  // Term months — 1 = พ.ค.-ต.ค. (5-10), 2 = พ.ย.-เม.ย. (11-12, 1-4)
  const termMonths: number[] = term === 1 ? [5, 6, 7, 8, 9, 10] : [11, 12, 1, 2, 3, 4];

  // For each student × month → latest measurement
  // Only fall back to May DMC 1/2569 baseline on Term 1 May (NEVER copy May baseline into Term 2 November!)
  const getMeasurement = (student: { id: string; code?: string; name: string }, classLabel: string, m: number) => {
    const studentCode = student.code;
    const studentName = student.name;
    const ceYear = year - 543;
    const effectiveYear = (term === 2 && m <= 4) ? ceYear + 1 : ceYear;
    const monthStr = String(m).padStart(2, '0');
    const yrStr = String(effectiveYear);
    const matches = logs.filter(l =>
      (l.classLabel === classLabel || !l.classLabel) &&
      sameStudent(l, student) &&
      l.date && l.date.startsWith(`${yrStr}-${monthStr}`)
    );
    if (matches.length > 0) {
      const latest = matches.sort((a, b) => (b.date || '').localeCompare(a.date || ''))[0];
      return { weight: latest.weight || '', height: latest.height || '', bmi: latest.bmi };
    }
    if (term === 1 && m === 5 && year === 2569) {
      const dmc = findStudentDetails(studentDetails, studentCode, studentName);
      if (dmc) return { weight: dmc.weight || '', height: dmc.height || '', bmi: dmc.bmi };
    }
    return { weight: '', height: '', bmi: undefined };
  };

  return (
    <div style={{ minHeight: '100vh', background: '#FFF7ED' }}>
      <header className="no-print" style={{ background: 'linear-gradient(135deg,#BE185D,#EC4899)', color: 'white', padding: '1.2rem 1.25rem' }}>
        <div style={{ maxWidth: 1400, margin: '0 auto', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <Link to="/body-metrics" style={lnk}><ChevronLeft size={16} />กลับหน้าบันทึก</Link>
          <div style={{ flex: 1, minWidth: 200 }}>
            <div style={{ fontSize: '1.2rem', fontWeight: 900 }}>🖨️ แบบบันทึกน้ำหนัก-ส่วนสูงและภาวะโภชนาการ (ฟอร์มราชการ)</div>
            <div style={{ fontSize: '0.78rem', opacity: 0.9 }}>พิมพ์รายภาคเรียน · A4 แนวนอน · เกณฑ์เด็กไทย (กรมอนามัย) · {SCHOOL_NAME}</div>
          </div>
          {availableClasses.length > 0 && (
            <select value={activeClassId} onChange={e => setClassId(e.target.value)} style={inp}>
              {availableClasses.map(c => <option key={c.id} value={c.id}>{c.label} ({c.students.length} คน)</option>)}
            </select>
          )}
          <select value={term} onChange={e => setTerm(Number(e.target.value) as 1 | 2)} style={inp}>
            <option value={1}>ภาคเรียนที่ 1</option>
            <option value={2}>ภาคเรียนที่ 2</option>
          </select>
          <input type="number" value={year} onChange={e => setYear(Number(e.target.value) || currentAcademicYearThai())} style={{ ...inp, width: 86 }} />
          {current && (
            <>
              <WordExportButton
                fileName={`แบบบันทึกน้ำหนักส่วนสูง_${current.label}_เทอม${term}_${year}`}
                landscape
                style={{ background: 'white', color: '#1D4ED8', padding: '8px 14px', fontSize: '0.88rem' }}
              />
              <button onClick={() => window.print()} style={btnPrint}><Printer size={16} /> สั่งพิมพ์ A4</button>
            </>
          )}
        </div>
      </header>

      {!current ? (
        <div style={{ maxWidth: 540, margin: '48px auto', background: 'white', borderRadius: 16, padding: '32px 24px', textAlign: 'center', border: '1px solid #E2E8F0' }}>
          <div style={{ fontSize: '1.08rem', fontWeight: 900, color: '#0F172A', marginBottom: 8 }}>
            {!rosterLoaded ? '⏳ กำลังโหลดรายชื่อชั้นเรียน…' : 'ยังไม่มีห้องเรียนที่ท่านรับผิดชอบ'}
          </div>
          <div style={{ fontSize: '0.86rem', color: '#64748B', lineHeight: 1.6, marginBottom: 18 }}>
            {!rosterLoaded
              ? 'กรุณารอสักครู่ ระบบกำลังดึงข้อมูลห้องเรียนจากฐานข้อมูล'
              : 'หน้าพิมพ์แบบบันทึกน้ำหนัก-ส่วนสูงแสดงเฉพาะห้องที่ท่านเป็นครูประจำชั้นตามหลัก PDPA'}
          </div>
          <Link to="/teacher-hub" style={{ background: '#BE185D', color: 'white', textDecoration: 'none', padding: '8px 16px', borderRadius: 10, fontWeight: 800, fontSize: '0.85rem' }}>
            กลับหน้า Hub ครู
          </Link>
        </div>
      ) : (
        <OfficialDocument landscape style={{ margin: '14px auto', boxShadow: '0 4px 12px rgba(0,0,0,0.08)' }}>
          <OfficialHeader
            title="แบบบันทึกน้ำหนัก - ส่วนสูง และเฝ้าระวังภาวะโภชนาการนักเรียน"
            lines={[
              <>ระดับชั้น {current.fullClassName || current.label || '-'} &nbsp; ภาคเรียนที่ {term} ปีการศึกษา {year} &nbsp; จำนวนนักเรียน {students.length} คน (ชาย {current.maleCount || 0} คน หญิง {current.femaleCount || 0} คน)</>,
            ]}
          />

          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13pt' }}>
            <thead>
              <tr>
                <th rowSpan={2} style={{ ...officialTh, width: '3.5%' }}>เลขที่</th>
                <th rowSpan={2} style={{ ...officialTh, width: '7.5%' }}>รหัสประจำตัว</th>
                <th rowSpan={2} style={{ ...officialTh, width: '21%', textAlign: 'left', paddingLeft: 6 }}>ชื่อ - นามสกุล</th>
                {termMonths.map(m => (
                  <th key={m} colSpan={2} style={officialTh}>{THAI_MONTHS[m - 1]}</th>
                ))}
                <th rowSpan={2} style={{ ...officialTh, width: '6%' }}>BMI</th>
                <th rowSpan={2} style={{ ...officialTh, width: '9%' }}>แปลผลภาวะ<br />โภชนาการ</th>
              </tr>
              <tr>
                {termMonths.map(m => [
                  <th key={`w${m}`} style={{ ...officialTh, fontSize: '11.5pt' }}>นน.<br />(กก.)</th>,
                  <th key={`h${m}`} style={{ ...officialTh, fontSize: '11.5pt' }}>สส.<br />(ซม.)</th>,
                ])}
              </tr>
            </thead>
            <tbody>
              {students.map((s, i) => {
                // Latest available BMI in this term (DMC 1/2569 fallback ONLY in Term 1/2569)
                const dmc = findStudentDetails(studentDetails, s.code, s.name);
                const age = resolveStudentAge(s, dmc);
                let latestBmi: number | undefined = (term === 1 && year === 2569) ? (s.bmi ?? dmc?.bmi) : undefined;
                termMonths.forEach(m => {
                  const mes = getMeasurement(s, current.label || '', m);
                  if (mes.bmi) latestBmi = mes.bmi;
                  else if (mes.weight && mes.height) {
                    latestBmi = Math.round((Number(mes.weight) / Math.pow(Number(mes.height) / 100, 2)) * 10) / 10;
                  }
                });

                return (
                  <tr key={s.id}>
                    <td style={officialTd}>{i + 1}</td>
                    <td style={officialTd}>{s.code || '-'}</td>
                    <td style={{ ...officialTdLeft, paddingLeft: 6 }}>{s.name}</td>
                    {termMonths.map(m => {
                      const mes = getMeasurement(s, current.label || '', m);
                      return [
                        <td key={`w${m}`} style={officialTd}>{mes.weight || ''}</td>,
                        <td key={`h${m}`} style={officialTd}>{mes.height || ''}</td>,
                      ];
                    })}
                    <td style={{ ...officialTd, fontWeight: 700 }}>{latestBmi || '-'}</td>
                    <td style={officialTd}>{bmiInterpretation(latestBmi, age, s.gender)}</td>
                  </tr>
                );
              })}
              {students.length === 0 && (
                <tr>
                  <td colSpan={termMonths.length * 2 + 5} style={{ ...officialTd, padding: 24 }}>
                    ยังไม่มีรายชื่อนักเรียน
                  </td>
                </tr>
              )}
            </tbody>
          </table>

          <SignatureBlock signers={[
            { role: 'ครูประจำชั้น', name: current.homeroomTeacher, position: `ครูประจำชั้น${current.label ? ` ${current.label}` : ''}` },
            DIRECTOR_SIGNER,
          ]} />
        </OfficialDocument>
      )}

      <style>{`@media print {
        @page { size: A4 landscape; margin: 10mm 12mm 10mm 15mm; }
        body { background: white !important; }
        .no-print { display: none !important; }
        .print-area { box-shadow: none !important; margin: 0 !important; padding: 0 !important; max-width: 100% !important; }
      }`}</style>
    </div>
  );
}

const lnk: React.CSSProperties = { color: 'white', display: 'inline-flex', alignItems: 'center', gap: 4, textDecoration: 'none', fontSize: '0.85rem', opacity: 0.9 };
const inp: React.CSSProperties = { padding: '6px 10px', borderRadius: 8, border: 'none', fontSize: '0.85rem', fontWeight: 700 };
const btnPrint: React.CSSProperties = { background: 'white', color: '#7C2D12', border: 'none', borderRadius: 8, padding: '8px 16px', fontWeight: 800, fontSize: '0.9rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 };
