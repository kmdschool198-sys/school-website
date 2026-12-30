import { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { collection, doc as fbDoc, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import { ChevronLeft, Printer } from 'lucide-react';
import { canManageStaffUsers, useTeacherAuth, type Role } from '../utils/teacherAuth';
import { useFirestoreAuthed } from '../utils/useSignedIn';
import { namesInclude } from '../utils/staffScope';
import { defaultSemesterForDate } from '../data/academicData';
import TeacherLoginGate from '../components/TeacherLoginGate';
import { toast } from '../components/GlobalToast';
import type { Club, ClubAttendanceDoc, ClubEvaluation, EvalLevel } from '../data/clubs';
import { SCHOOL_NAME, SCHOOL_AFFILIATION } from '../config/siteLinks';
import { OfficialDocument, OfficialHeader, SignatureBlock, WordExportButton } from '../components/print/Official';
import { DIRECTOR_SIGNER, OFFICIAL_DOTS, officialTh, officialTd, officialTdLeft, SHADE } from '../components/print/officialStyles';

const errorMessage = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

function currentAcademicYearThai(): number {
  const now = new Date();
  const ceYear = now.getMonth() + 1 >= 5 ? now.getFullYear() : now.getFullYear() - 1;
  return ceYear + 543;
}

function isDateInTerm(isoDate: string, term: 1 | 2, thaiYear: number): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return false;
  const ceYear = thaiYear - 543;
  if (term === 1) {
    return isoDate >= `${ceYear}-05-01` && isoDate <= `${ceYear}-10-31`;
  }
  return isoDate >= `${ceYear}-11-01` && isoDate <= `${ceYear + 1}-04-30`;
}

export default function ClubPrintPage() {
  const auth = useTeacherAuth();
  if (!auth.authed) return <TeacherLoginGate title="🖨️ พิมพ์แบบบันทึกชุมนุม" />;
  return <App role={auth.role} userName={auth.name} />;
}

function App({ role, userName }: { role: Role; userName: string }) {
  const [allClubs, setAllClubs] = useState<Club[]>([]);
  const [clubsLoaded, setClubsLoaded] = useState(false);
  const [clubId, setClubId] = useState('');
  const [year, setYear] = useState(currentAcademicYearThai);
  const [term, setTerm] = useState<1 | 2>(() => (defaultSemesterForDate() === '1' ? 1 : 2));
  const [attendance, setAttendance] = useState<ClubAttendanceDoc[]>([]);
  const [evals, setEvals] = useState<ClubEvaluation['records']>({});

  const isAdmin = canManageStaffUsers(role);
  const clubs = useMemo(
    () => (isAdmin ? allClubs : allClubs.filter(c => namesInclude(c.advisor, userName))),
    [allClubs, isAdmin, userName],
  );
  const activeClubId = clubs.some(c => c.id === clubId) ? clubId : (clubs[0]?.id || '');

  const firestoreAuthed = useFirestoreAuthed();
  useEffect(() => {
    if (!firestoreAuthed) return;
    return onSnapshot(
      collection(db, 'clubs'),
      snap => {
        const arr: Club[] = [];
        snap.forEach(d => arr.push({ ...(d.data() as Omit<Club, 'id'>), id: d.id }));
        arr.sort((a, b) => a.name.localeCompare(b.name, 'th'));
        setAllClubs(arr);
        setClubsLoaded(true);
      },
      err => {
        console.error('[ClubPrint] clubs snapshot error:', err);
        toast.error('โหลดรายชื่อชุมนุมไม่สำเร็จ: ' + errorMessage(err));
        setClubsLoaded(true);
      },
    );
  }, [firestoreAuthed]);

  useEffect(() => {
    if (!firestoreAuthed) return;
    return onSnapshot(
      collection(db, 'club_attendance'),
      snap => {
        const arr: ClubAttendanceDoc[] = [];
        snap.forEach(d => arr.push(d.data() as ClubAttendanceDoc));
        setAttendance(arr);
      },
      err => {
        console.error('[ClubPrint] club_attendance snapshot error:', err);
        toast.error('โหลดข้อมูลเช็คชื่อชุมนุมไม่สำเร็จ: ' + errorMessage(err));
      },
    );
  }, [firestoreAuthed]);

  useEffect(() => {
    if (!firestoreAuthed || !activeClubId) return;
    return onSnapshot(
      fbDoc(db, 'club_evaluations', activeClubId),
      snap => {
        if (snap.exists()) setEvals((snap.data() as ClubEvaluation).records || {});
        else setEvals({});
      },
      err => {
        console.error('[ClubPrint] club_evaluations snapshot error:', err);
        toast.error('โหลดข้อมูลประเมินผลชุมนุมไม่สำเร็จ: ' + errorMessage(err));
      },
    );
  }, [firestoreAuthed, activeClubId]);

  const current = clubs.find(c => c.id === activeClubId);
  const activeEvals = useMemo(() => (activeClubId ? evals : {}), [activeClubId, evals]);

  // Filter attendance dates by selected term and academic year, supporting up to 20 periods
  const dates = useMemo(() => {
    if (!current) return [];
    const unique = Array.from(new Set(
      attendance
        .filter(a => a.clubId === current.id && isDateInTerm(a.date, term, year))
        .map(a => a.date),
    ));
    return unique.sort().slice(0, 20);
  }, [attendance, current, term, year]);

  const attMap = useMemo(() => {
    const m: Record<string, ClubAttendanceDoc> = {};
    if (!current) return m;
    attendance.forEach(a => {
      if (a.clubId === current.id && isDateInTerm(a.date, term, year)) {
        m[a.date] = a;
      }
    });
    return m;
  }, [attendance, current, term, year]);

  const presentInSlice = (studentId: string, sliceDates: string[]) =>
    sliceDates.filter(d => attMap[d]?.records?.[studentId]?.status === 'present').length;

  const presentCount = (studentId: string) => presentInSlice(studentId, dates);

  // Unified evaluation helper used by BOTH Page 2 summary and Page 4 per-student result.
  // Never claims 100% pass when dates.length === 0.
  const memberResult = (studentId: string): 'ผ' | 'มผ' => {
    const manual = activeEvals[studentId]?.result;
    if (manual === 'ผ' || manual === 'มผ') return manual;
    return dates.length > 0 && presentCount(studentId) / dates.length >= 0.8 ? 'ผ' : 'มผ';
  };

  const totalMembers = current?.members.length || 0;
  const passed = current ? current.members.filter(m => memberResult(m.studentId) === 'ผ').length : 0;
  const failed = totalMembers - passed;

  const fmtDateShort = (iso: string) => {
    const [, m, d] = iso.split('-');
    return `${Number(d)}/${Number(m)}`;
  };

  const periodGroups = [
    { start: 0, count: 10, titleSuffix: 'ครั้งที่ 1–10', showGrandTotal: false },
    { start: 10, count: 10, titleSuffix: 'ครั้งที่ 11–20', showGrandTotal: true },
  ];

  return (
    <div style={{ minHeight: '100vh', background: '#FFF7ED' }}>
      <header className="no-print" style={{ background: 'linear-gradient(135deg,#3B82F6,#60A5FA)', color: 'white', padding: '1.2rem 1.25rem' }}>
        <div style={{ maxWidth: 1400, margin: '0 auto', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <Link to="/teacher-hub" style={lnk}><ChevronLeft size={16} />Hub</Link>
          <Link to="/club-attendance" style={lnk}>หน้าเช็คชื่อชุมนุม</Link>
          <div style={{ flex: 1, minWidth: 200 }}>
            <div style={{ fontSize: '1.2rem', fontWeight: 900 }}>🖨️ แบบบันทึกกิจกรรมชุมนุม</div>
            <div style={{ fontSize: '0.78rem', opacity: 0.9 }}>ปก + สรุปผล + ทะเบียนเวลา (20 คาบ) + ประเมินผล</div>
          </div>
          {clubs.length > 0 && (
            <select value={activeClubId} onChange={e => setClubId(e.target.value)} style={inp}>
              {clubs.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          )}
          <select value={term} onChange={e => setTerm(Number(e.target.value) as 1 | 2)} style={inp}>
            <option value={1}>ภาคเรียนที่ 1</option>
            <option value={2}>ภาคเรียนที่ 2</option>
          </select>
          <input type="number" value={year} onChange={e => setYear(Number(e.target.value) || currentAcademicYearThai())} style={{ ...inp, width: 84 }} />
          {current && (
            <>
              <WordExportButton
                fileName={`แบบบันทึกชุมนุม_${current.name}_เทอม${term}_${year}`}
                style={{ background: 'white', color: '#1D4ED8', padding: '8px 14px', fontSize: '0.88rem' }}
              />
              <button onClick={() => window.print()} style={btnPrint}><Printer size={16} /> พิมพ์</button>
            </>
          )}
        </div>
      </header>

      {!current ? (
        <div style={{ maxWidth: 540, margin: '48px auto', background: 'white', borderRadius: 16, padding: '32px 24px', textAlign: 'center', border: '1px solid #E2E8F0' }}>
          <div style={{ fontSize: '1.08rem', fontWeight: 900, color: '#0F172A', marginBottom: 8 }}>
            {!clubsLoaded ? '⏳ กำลังโหลดรายชื่อชุมนุม…' : 'ยังไม่มีชุมนุมที่ท่านรับผิดชอบ'}
          </div>
          <div style={{ fontSize: '0.86rem', color: '#64748B', lineHeight: 1.6, marginBottom: 18 }}>
            {!clubsLoaded
              ? 'กรุณารอสักครู่ ระบบกำลังดึงข้อมูลชุมนุมจากฐานข้อมูล'
              : 'แบบบันทึกชุมนุมแสดงเฉพาะชุมนุมที่ท่านเป็นครูที่ปรึกษา หากยังไม่มีชุมนุม กรุณาติดต่อผู้ดูแลระบบเพื่อตรวจสอบรายชื่อครูที่ปรึกษา'}
          </div>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
            <Link to="/club-attendance" style={{ background: '#3B82F6', color: 'white', textDecoration: 'none', padding: '8px 16px', borderRadius: 10, fontWeight: 800, fontSize: '0.85rem' }}>
              ไปหน้าเช็คชื่อชุมนุม
            </Link>
            <Link to="/teacher-hub" style={{ background: '#0F172A', color: 'white', textDecoration: 'none', padding: '8px 16px', borderRadius: 10, fontWeight: 800, fontSize: '0.85rem' }}>
              กลับหน้า Hub ครู
            </Link>
          </div>
        </div>
      ) : (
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
                  <td style={officialTd}>
                    {dates.length > 0 ? `บันทึกเวลาเรียนแล้ว ${dates.length} ครั้ง` : 'ยังไม่มีบันทึกเวลาเรียน'}
                  </td>
                </tr>
              </tbody>
            </table>
            <SignatureBlock signers={[
              { role: 'ครูประจำชุมนุม', name: current.advisor, position: 'ครูประจำชุมนุม' },
              DIRECTOR_SIGNER,
            ]} />
          </div>

          {/* ATTENDANCE TABLE PAGES (Periods 1-10 and 11-20) */}
          {periodGroups.map(group => {
            const sliceDates = dates.slice(group.start, group.start + group.count);
            return (
              <div key={group.start} className="official-sheet">
                <OfficialHeader
                  title={`ตารางบันทึกเวลาของการเข้าร่วมกิจกรรม (${group.titleSuffix})`}
                  showLogo={false}
                  lines={[`ชุมนุม ${current.name}   ภาคเรียนที่ ${term} ปีการศึกษา ${year}`]}
                />
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13pt' }}>
                  <thead>
                    <tr>
                      <th rowSpan={2} style={{ ...officialTh, width: '5%' }}>ลำดับ</th>
                      <th rowSpan={2} style={{ ...officialTh, width: group.showGrandTotal ? '28%' : '31%', textAlign: 'left', paddingLeft: 6 }}>ชื่อ-สกุล</th>
                      <th rowSpan={2} style={{ ...officialTh, width: '7%' }}>ชั้น</th>
                      <th colSpan={group.count} style={officialTh}>เวลาเข้าร่วมกิจกรรม ({group.titleSuffix})</th>
                      <th rowSpan={2} className="shade" style={{ ...officialTh, width: '7%', background: SHADE }}>รวม</th>
                      {group.showGrandTotal && (
                        <th rowSpan={2} className="shade" style={{ ...officialTh, width: '8%', background: SHADE }}>รวม<br />ทั้งสิ้น</th>
                      )}
                    </tr>
                    <tr>
                      {Array.from({ length: group.count }, (_, idx) => {
                        const dateIso = sliceDates[idx];
                        return (
                          <th key={idx} style={{ ...officialTh, fontSize: '11pt', padding: '2px 1px' }}>
                            {dateIso ? fmtDateShort(dateIso) : group.start + idx + 1}
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {current.members.map((m, i) => {
                      const nSlice = presentInSlice(m.studentId, sliceDates);
                      const nTotal = presentCount(m.studentId);
                      return (
                        <tr key={m.studentId}>
                          <td style={officialTd}>{i + 1}</td>
                          <td style={{ ...officialTdLeft, paddingLeft: 6 }}>{m.name}</td>
                          <td style={officialTd}>{m.classLabel.split('/')[0]}</td>
                          {Array.from({ length: group.count }, (_, j) => {
                            const d = sliceDates[j];
                            const status = d ? attMap[d]?.records?.[m.studentId]?.status : undefined;
                            const mark = status === 'present' ? '✓' : status === 'absent' ? '✗' : status === 'leave' ? 'ล' : '';
                            return <td key={j} style={{ ...officialTd, fontWeight: 700 }}>{mark}</td>;
                          })}
                          <td className="shade" style={{ ...officialTd, fontWeight: 700, background: SHADE }}>{nSlice}</td>
                          {group.showGrandTotal && (
                            <td className="shade" style={{ ...officialTd, fontWeight: 700, background: SHADE }}>{nTotal}</td>
                          )}
                        </tr>
                      );
                    })}
                    {current.members.length === 0 && (
                      <tr>
                        <td colSpan={group.count + (group.showGrandTotal ? 5 : 4)} style={{ ...officialTd, padding: 24 }}>
                          ยังไม่มีสมาชิก
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            );
          })}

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
                  const ev = activeEvals[m.studentId] || {};
                  const pass = memberResult(m.studentId);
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
                {current.members.length === 0 && (
                  <tr>
                    <td colSpan={12} style={{ ...officialTd, padding: 24 }}>ยังไม่มีสมาชิก</td>
                  </tr>
                )}
              </tbody>
            </table>
            <SignatureBlock signers={[
              { role: 'ครูประจำชุมนุม', name: current.advisor, position: 'ครูประจำชุมนุม' },
              DIRECTOR_SIGNER,
            ]} />
          </div>
        </OfficialDocument>
      )}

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
