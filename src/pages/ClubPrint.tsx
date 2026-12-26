import { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { collection, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import { ChevronLeft, Printer } from 'lucide-react';
import { useTeacherAuth } from '../utils/teacherAuth';
import TeacherLoginGate from '../components/TeacherLoginGate';
import { doc as fbDoc } from 'firebase/firestore';
import type { Club, ClubAttendanceDoc, ClubEvaluation, EvalLevel } from '../data/clubs';
import { SCHOOL_NAME, SCHOOL_AFFILIATION } from '../config/siteLinks';
import { OfficialDocument, OfficialHeader, SignatureBlock, WordExportButton } from '../components/print/Official';
import { DIRECTOR_SIGNER, OFFICIAL_DOTS, officialTh, officialTd, officialTdLeft, SHADE } from '../components/print/officialStyles';

export default function ClubPrintPage() {
  const auth = useTeacherAuth();
  if (!auth.authed) return <TeacherLoginGate title="🖨️ พิมพ์แบบบันทึกชุมนุม" />;
  return <App />;
}

function App() {
  const [clubs, setClubs] = useState<Club[]>([]);
  const [clubId, setClubId] = useState('');
  const [year, setYear] = useState(new Date().getFullYear() + 543);
  const [term, setTerm] = useState<1 | 2>(1);
  const [attendance, setAttendance] = useState<ClubAttendanceDoc[]>([]);
  const [evals, setEvals] = useState<ClubEvaluation['records']>({});

  useEffect(() => {
    return onSnapshot(collection(db, 'clubs'), snap => {
      const arr: Club[] = [];
      snap.forEach(d => arr.push({ id: d.id, ...(d.data() as any) }));
      arr.sort((a, b) => a.name.localeCompare(b.name, 'th'));
      setClubs(arr);
    });
  }, []);

  useEffect(() => {
    return onSnapshot(collection(db, 'club_attendance'), snap => {
      const arr: ClubAttendanceDoc[] = [];
      snap.forEach(d => arr.push(d.data() as ClubAttendanceDoc));
      setAttendance(arr);
    });
  }, []);

  useEffect(() => {
    if (!clubId && clubs.length) setClubId(clubs[0].id);
  }, [clubs]);

  useEffect(() => {
    if (!clubId) return;
    return onSnapshot(fbDoc(db, 'club_evaluations', clubId), snap => {
      if (snap.exists()) setEvals((snap.data() as ClubEvaluation).records || {});
      else setEvals({});
    });
  }, [clubId]);

  const current = clubs.find(c => c.id === clubId);

  // Get all attendance dates for this club, sorted
  const dates = useMemo(() => {
    if (!current) return [];
    return attendance
      .filter(a => a.clubId === current.id)
      .map(a => a.date)
      .sort()
      .slice(0, 10);  // form supports up to 10
  }, [attendance, current]);

  const attMap = useMemo(() => {
    const m: Record<string, ClubAttendanceDoc> = {};
    attendance.forEach(a => { if (current && a.clubId === current.id) m[a.date] = a; });
    return m;
  }, [attendance, current]);

  const presentCount = (studentId: string) =>
    dates.filter(d => attMap[d]?.records?.[studentId]?.status === 'present').length;

  const totalMembers = current?.members.length || 0;
  const passed = current?.members.filter(m => presentCount(m.studentId) >= dates.length * 0.8).length || 0;
  const failed = totalMembers - passed;

  if (!current) {
    return (
      <div style={{ padding: 40, textAlign: 'center', color: '#94A3B8' }}>
        ยังไม่มีชุมนุมในระบบ
      </div>
    );
  }

  const fmtDateShort = (iso: string) => {
    const [, m, d] = iso.split('-');
    return `${Number(d)}/${Number(m)}`;
  };

  return (
    <div style={{ minHeight: '100vh', background: '#FFF7ED' }}>
      <header className="no-print" style={{ background: 'linear-gradient(135deg,#3B82F6,#60A5FA)', color: 'white', padding: '1.2rem 1.25rem' }}>
        <div style={{ maxWidth: 1400, margin: '0 auto', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <Link to="/teacher-hub" style={lnk}><ChevronLeft size={16} />Hub</Link>
          <div style={{ flex: 1, minWidth: 200 }}>
            <div style={{ fontSize: '1.2rem', fontWeight: 900 }}>🖨️ แบบบันทึกกิจกรรมชุมนุม</div>
            <div style={{ fontSize: '0.78rem', opacity: 0.9 }}>4 หน้า: ปก + สรุปผล + ทะเบียนเวลา + ประเมินผล</div>
          </div>
          <select value={clubId} onChange={e => setClubId(e.target.value)} style={inp}>
            {clubs.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <select value={term} onChange={e => setTerm(Number(e.target.value) as 1 | 2)} style={inp}>
            <option value={1}>ภาคเรียนที่ 1</option>
            <option value={2}>ภาคเรียนที่ 2</option>
          </select>
          <input type="number" value={year} onChange={e => setYear(Number(e.target.value))} style={{ ...inp, width: 80 }} />
          <WordExportButton
            fileName={`แบบบันทึกชุมนุม_${current.name}_เทอม${term}_${year}`}
            style={{ background: 'white', color: '#1D4ED8', padding: '8px 14px', fontSize: '0.88rem' }}
          />
          <button onClick={() => window.print()} style={btnPrint}><Printer size={16} /> พิมพ์</button>
        </div>
      </header>

      <OfficialDocument style={{ margin: '14px auto', background: 'transparent', padding: 0 }}>
        {/* COVER */}
        <div className="official-sheet" style={{ minHeight: '260mm' }}>
          <div style={{ textAlign: 'center', marginTop: '2.5cm' }}>
            <img
              src={`${import.meta.env.BASE_URL}images/school-logo.png`}
              alt="ตราโรงเรียน"
              className="official-logo"
              style={{ width: '2.6cm', height: '2.6cm', marginBottom: '12pt' }}
            />
            <div style={{ fontWeight: 700, fontSize: '24pt', margin: '0 0 14pt' }}>แบบบันทึกกิจกรรมชุมนุม</div>
            <div style={{ fontSize: '20pt', fontWeight: 700, margin: '20pt 0' }}>
              กิจกรรม <u>{current.name}</u>
            </div>
            <div style={{ fontSize: '16pt', margin: '8pt 0' }}>
              ครูที่ปรึกษาชุมนุม {current.advisor || OFFICIAL_DOTS}
            </div>
            <div style={{ fontSize: '16pt', marginTop: '3cm', lineHeight: 1.6 }}>
              <div style={{ fontWeight: 700 }}>{SCHOOL_NAME}</div>
              <div>{SCHOOL_AFFILIATION}</div>
              <div>สำนักงานคณะกรรมการการศึกษาขั้นพื้นฐาน</div>
              <div>กระทรวงศึกษาธิการ</div>
            </div>
            <div style={{ marginTop: '2cm', fontSize: '18pt', fontWeight: 700 }}>
              ภาคเรียนที่ {term} ปีการศึกษา {year}
            </div>
          </div>
        </div>

        {/* SUMMARY PAGE */}
        <div className="official-sheet">
          <OfficialHeader
            title="แบบบันทึกผลการประเมินกิจกรรมพัฒนาผู้เรียน"
            lines={[
              `กิจกรรม ${current.name}   ภาคเรียนที่ ${term} ปีการศึกษา ${year}`,
              `ครูประจำชุมนุม ${current.advisor || OFFICIAL_DOTS}`,
            ]}
          />
          <div className="official-section-title" style={{ textAlign: 'center', margin: '14pt 0 8pt' }}>
            สรุปผลการประเมินกิจกรรมชุมนุม
          </div>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '15pt' }}>
            <thead>
              <tr>
                <th style={officialTh}>จำนวนนักเรียนทั้งหมด (คน)</th>
                <th colSpan={2} style={officialTh}>ผลการประเมิน</th>
                <th style={officialTh}>หมายเหตุ</th>
              </tr>
              <tr>
                <th style={officialTh}></th>
                <th style={officialTh}>ผ่าน (คน)</th>
                <th style={officialTh}>ไม่ผ่าน (คน)</th>
                <th style={officialTh}></th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td style={{ ...officialTd, fontSize: '16pt', fontWeight: 700 }}>{totalMembers}</td>
                <td style={{ ...officialTd, fontSize: '16pt', fontWeight: 700 }}>{passed}</td>
                <td style={{ ...officialTd, fontSize: '16pt', fontWeight: 700 }}>{failed}</td>
                <td style={officialTd}></td>
              </tr>
            </tbody>
          </table>
          <SignatureBlock signers={[
            { role: 'ครูประจำชุมนุม', name: current.advisor, position: 'ครูประจำชุมนุม' },
            DIRECTOR_SIGNER,
          ]} />
        </div>

        {/* ATTENDANCE TABLE PAGE */}
        <div className="official-sheet">
          <OfficialHeader
            title="ตารางบันทึกเวลาของการเข้าร่วมกิจกรรม"
            showLogo={false}
            lines={[`ชุมนุม ${current.name}   ภาคเรียนที่ ${term} ปีการศึกษา ${year}`]}
          />
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13pt' }}>
            <thead>
              <tr>
                <th rowSpan={2} style={{ ...officialTh, width: '5%' }}>ลำดับ</th>
                <th rowSpan={2} style={{ ...officialTh, width: '31%', textAlign: 'left', paddingLeft: 6 }}>ชื่อ-สกุล</th>
                <th rowSpan={2} style={{ ...officialTh, width: '7%' }}>ชั้น</th>
                <th colSpan={10} style={officialTh}>เวลาเข้าร่วมกิจกรรม (วัน/เดือน)</th>
                <th rowSpan={2} className="shade" style={{ ...officialTh, width: '7%', background: SHADE }}>รวม</th>
              </tr>
              <tr>
                {Array.from({ length: 10 }, (_, i) => (
                  <th key={i} style={{ ...officialTh, fontSize: '11.5pt', padding: '2px 1px' }}>
                    {dates[i] ? fmtDateShort(dates[i]) : i + 1}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {current.members.map((m, i) => {
                const n = presentCount(m.studentId);
                return (
                  <tr key={m.studentId}>
                    <td style={officialTd}>{i + 1}</td>
                    <td style={{ ...officialTdLeft, paddingLeft: 6 }}>{m.name}</td>
                    <td style={officialTd}>{m.classLabel.split('/')[0]}</td>
                    {Array.from({ length: 10 }, (_, j) => {
                      const d = dates[j];
                      const status = d ? attMap[d]?.records?.[m.studentId]?.status : undefined;
                      const mark = status === 'present' ? '✓' : status === 'absent' ? '✗' : status === 'leave' ? 'ล' : '';
                      return <td key={j} style={{ ...officialTd, fontWeight: 700 }}>{mark}</td>;
                    })}
                    <td className="shade" style={{ ...officialTd, fontWeight: 700, background: SHADE }}>{n}</td>
                  </tr>
                );
              })}
              {current.members.length === 0 && <tr><td colSpan={14} style={{ ...officialTd, padding: 24 }}>ยังไม่มีสมาชิก</td></tr>}
            </tbody>
          </table>
        </div>

        {/* EVALUATION PAGE */}
        <div className="official-sheet">
          <OfficialHeader
            title="การประเมินผลการเข้าร่วมกิจกรรมของนักเรียน"
            showLogo={false}
            lines={[`ชุมนุม ${current.name}   ภาคเรียนที่ ${term} ปีการศึกษา ${year}`]}
          />
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5pt' }}>
            <thead>
              <tr>
                <th rowSpan={2} style={{ ...officialTh, width: '5%' }}>ลำดับ</th>
                <th rowSpan={2} style={{ ...officialTh, width: '27%', textAlign: 'left', paddingLeft: 6 }}>ชื่อ-สกุล</th>
                <th rowSpan={2} style={{ ...officialTh, width: '6%' }}>ชั้น</th>
                <th colSpan={4} style={officialTh}>การมีส่วนร่วมในกิจกรรม</th>
                <th colSpan={4} style={officialTh}>การทำกิจกรรมได้ตามวัตถุประสงค์</th>
                <th rowSpan={2} className="shade" style={{ ...officialTh, width: '10%', background: SHADE }}>ผลการประเมิน<br />(ผ/มผ)</th>
              </tr>
              <tr>
                <th style={officialTh}>ดีเยี่ยม</th><th style={officialTh}>ดี</th><th style={officialTh}>ผ่าน</th><th style={officialTh}>ไม่ผ่าน</th>
                <th style={officialTh}>ดีเยี่ยม</th><th style={officialTh}>ดี</th><th style={officialTh}>ผ่าน</th><th style={officialTh}>ไม่ผ่าน</th>
              </tr>
            </thead>
            <tbody>
              {current.members.map((m, i) => {
                const n = presentCount(m.studentId);
                const passRate = dates.length ? n / dates.length : 0;
                const ev = evals[m.studentId] || {};
                const pass = ev.result || (passRate >= 0.8 ? 'ผ' : 'มผ');
                const levels: EvalLevel[] = ['excellent', 'good', 'pass', 'fail'];
                return (
                  <tr key={m.studentId}>
                    <td style={officialTd}>{i + 1}</td>
                    <td style={{ ...officialTdLeft, paddingLeft: 6 }}>{m.name}</td>
                    <td style={officialTd}>{m.classLabel.split('/')[0]}</td>
                    {levels.map(l => (
                      <td key={`p${l}`} style={{ ...officialTd, fontWeight: 700 }}>
                        {ev.participation === l ? '✓' : ''}
                      </td>
                    ))}
                    {levels.map(l => (
                      <td key={`o${l}`} style={{ ...officialTd, fontWeight: 700 }}>
                        {ev.objectives === l ? '✓' : ''}
                      </td>
                    ))}
                    <td className="shade" style={{ ...officialTd, fontWeight: 700, background: SHADE }}>{pass}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <SignatureBlock signers={[
            { role: 'ครูประจำชุมนุม', name: current.advisor, position: 'ครูประจำชุมนุม' },
            DIRECTOR_SIGNER,
          ]} />
        </div>
      </OfficialDocument>

      <style>{`@media print {
        @page { size: A4 portrait; margin: 20mm 20mm 20mm 30mm; }
        body { background: white !important; }
        .no-print { display: none !important; }
      }`}</style>
    </div>
  );
}

const lnk: React.CSSProperties = { color: 'white', display: 'inline-flex', alignItems: 'center', gap: 4, textDecoration: 'none', fontSize: '0.85rem', opacity: 0.9 };
const inp: React.CSSProperties = { padding: '6px 10px', borderRadius: 8, border: 'none', fontSize: '0.85rem', fontWeight: 700 };
const btnPrint: React.CSSProperties = { background: 'white', color: '#1E40AF', border: 'none', borderRadius: 8, padding: '8px 16px', fontWeight: 800, fontSize: '0.9rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 };
