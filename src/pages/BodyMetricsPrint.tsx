import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { collection, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import { useSchoolRoster } from '../utils/useSchoolRoster';
import { findStudentDetails, useStudentDetails } from '../data/studentDetails';
import { bmiInterpretation } from '../utils/bmi';
import { sameStudent } from '../utils/studentKey';
import { ChevronLeft, Printer } from 'lucide-react';
import { useTeacherAuth } from '../utils/teacherAuth';
import TeacherLoginGate from '../components/TeacherLoginGate';
import { SCHOOL_NAME } from '../config/siteLinks';
import { OfficialDocument, OfficialHeader, SignatureBlock, WordExportButton } from '../components/print/Official';
import { DIRECTOR_SIGNER, officialTh, officialTd, officialTdLeft } from '../components/print/officialStyles';

const THAI_MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];


export default function BodyMetricsPrintPage() {
  const auth = useTeacherAuth();
  if (!auth.authed) return <TeacherLoginGate title="🖨️ พิมพ์แบบบันทึกน้ำหนัก-ส่วนสูงราชการ" />;
  return <App />;
}

function App() {
  const { classes: availableClasses } = useSchoolRoster();
  const studentDetails = useStudentDetails();
  const [classId, setClassId] = useState('');
  const [term, setTerm] = useState<1 | 2>(1);
  const [year, setYear] = useState(2569);
  const [logs, setLogs] = useState<any[]>([]);

  useEffect(() => {
    return onSnapshot(collection(db, 'log_body_metrics'), snap => {
      const arr: any[] = [];
      snap.forEach(d => arr.push(d.data()));
      setLogs(arr);
    });
  }, []);

  useEffect(() => {
    if (!classId && availableClasses.length) setClassId(availableClasses[0].id);
  }, [availableClasses, classId]);

  const current = availableClasses.find(c => c.id === classId);
  const students = current?.students || [];

  // Term months — 1 = พ.ค.-ต.ค. (5-10), 2 = พ.ย.-เม.ย. (11-12, 1-4)
  const termMonths: number[] = term === 1 ? [5, 6, 7, 8, 9, 10] : [11, 12, 1, 2, 3, 4];

  // For each student × month → latest measurement (fallback to DMC baseline on first month of term)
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
    if ((term === 1 && m === 5) || (term === 2 && m === 11)) {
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
            <div style={{ fontSize: '0.78rem', opacity: 0.9 }}>พิมพ์รายภาคเรียน · A4 แนวนอน · {SCHOOL_NAME}</div>
          </div>
          <select value={classId} onChange={e => setClassId(e.target.value)} style={inp}>
            {availableClasses.map(c => <option key={c.id} value={c.id}>{c.label} ({c.students.length} คน)</option>)}
          </select>
          <select value={term} onChange={e => setTerm(Number(e.target.value) as 1 | 2)} style={inp}>
            <option value={1}>ภาคเรียนที่ 1</option>
            <option value={2}>ภาคเรียนที่ 2</option>
          </select>
          <input type="number" value={year} onChange={e => setYear(Number(e.target.value))} style={{ ...inp, width: 86 }} />
          <WordExportButton
            fileName={`แบบบันทึกน้ำหนักส่วนสูง_${current?.label || ''}_เทอม${term}_${year}`}
            landscape
            style={{ background: 'white', color: '#1D4ED8', padding: '8px 14px', fontSize: '0.88rem' }}
          />
          <button onClick={() => window.print()} style={btnPrint}><Printer size={16} /> สั่งพิมพ์ A4</button>
        </div>
      </header>

      <OfficialDocument landscape style={{ margin: '14px auto', boxShadow: '0 4px 12px rgba(0,0,0,0.08)' }}>
        <OfficialHeader
          title="แบบบันทึกน้ำหนัก - ส่วนสูง และเฝ้าระวังภาวะโภชนาการนักเรียน"
          lines={[
            <>ระดับชั้น {current?.fullClassName || current?.label || '-'} &nbsp; ภาคเรียนที่ {term} ปีการศึกษา {year} &nbsp; จำนวนนักเรียน {students.length} คน (ชาย {current?.maleCount || 0} คน หญิง {current?.femaleCount || 0} คน)</>,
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
              // Latest available BMI in the term or DMC baseline
              const dmc = findStudentDetails(studentDetails, s.code, s.name);
              let latestBmi = s.bmi ?? dmc?.bmi;
              termMonths.forEach(m => {
                const mes = getMeasurement(s, current?.label || '', m);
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
                    const mes = getMeasurement(s, current?.label || '', m);
                    return [
                      <td key={`w${m}`} style={officialTd}>{mes.weight || ''}</td>,
                      <td key={`h${m}`} style={officialTd}>{mes.height || ''}</td>,
                    ];
                  })}
                  <td style={{ ...officialTd, fontWeight: 700 }}>{latestBmi || '-'}</td>
                  <td style={officialTd}>{bmiInterpretation(latestBmi)}</td>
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
          { role: 'ครูประจำชั้น', name: current?.homeroomTeacher, position: `ครูประจำชั้น${current?.label ? ` ${current.label}` : ''}` },
          DIRECTOR_SIGNER,
        ]} />
      </OfficialDocument>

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
