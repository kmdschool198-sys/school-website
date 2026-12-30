import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { collection, doc, getDoc, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import { THAI_MONTHS } from '../utils/dates';
import { ChevronLeft, Search, Calendar, X as XIcon, FileText, Award, Printer } from 'lucide-react';
import type { PublicResultAnnouncement, ResultLookupDoc, ResultRow } from '../data/results';
import { normalizeResultCode, resultLookupDocId, totalScore, pctColor } from '../data/results';
import ShareBar from '../components/ShareBar';
import { useAcademicData } from '../utils/academicStorage';
import { calculateStudentGPA, calculateClassRanks, effectiveGrade } from '../data/academicData';
import { findStudentDetails, useStudentDetails } from '../data/studentDetails';
import { useSignedIn } from '../utils/useSignedIn';
import { useTeacherAuth } from '../utils/teacherAuth';
import { useStaffScope } from '../utils/staffScope';
import { useSchoolRoster } from '../utils/useSchoolRoster';
import { SCHOOL_NAME, SCHOOL_AFFILIATION } from '../config/siteLinks';
import { SignatureBlock, WordExportButton } from '../components/print/Official';
import { DIRECTOR_SIGNER } from '../components/print/officialStyles';

const BRAND = '#FF6A01';

export default function ResultsPage() {
  // a 4-digit student code is not a secret, so the full-record lookup below is staff-only;
  // visitors use the published announcements (result_lookup), which show only what was released
  const signedIn = useSignedIn();
  const [announcements, setAnnouncements] = useState<PublicResultAnnouncement[]>([]);
  const [selected, setSelected] = useState<PublicResultAnnouncement | null>(null);
  const [code, setCode] = useState('');
  // birth date as day / month / Buddhist year: results open only with code + birth date
  const [birth, setBirth] = useState({ day: '', month: '', year: '' });
  const [foundRow, setFoundRow] = useState<ResultRow | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [lookupLoading, setLookupLoading] = useState(false);

  useEffect(() => {
    try {
      return onSnapshot(collection(db, 'result_announcements'), snap => {
        const arr: PublicResultAnnouncement[] = [];
        snap.forEach(d => arr.push({ id: d.id, ...(d.data() as any) }));
        const visible = arr.filter(a => a.visible).sort((a, b) => b.publishedAt - a.publishedAt);
        setAnnouncements(visible);
      }, err => console.error('[result_announcements]', err));
    } catch (e) { console.error(e); }
  }, []);

  const lookup = async () => {
    const normalizedCode = normalizeResultCode(code);
    if (!selected || !normalizedCode) return;
    const lookupId = await resultLookupDocId(selected.id, normalizedCode, `${birth.day}/${birth.month}/${birth.year}`);
    if (!lookupId) { setFoundRow(null); setNotFound(true); return; }
    setLookupLoading(true);
    try {
      const snap = await getDoc(doc(db, 'result_lookup', lookupId));
      if (snap.exists()) {
        const rec = snap.data() as ResultLookupDoc;
        if (rec.announcementId === selected.id && normalizeResultCode(rec.code) === normalizedCode) {
          setFoundRow(rec);
          setNotFound(false);
          return;
        }
      }
      setFoundRow(null);
      setNotFound(true);
    } catch (e) {
      console.error('[result_lookup]', e);
      setFoundRow(null);
      setNotFound(true);
    } finally {
      setLookupLoading(false);
    }
  };

  const closeModal = () => {
    setSelected(null); setCode(''); setFoundRow(null); setNotFound(false); setLookupLoading(false);
  };

  const modalPrintActive = Boolean(selected && foundRow);

  return (
    <div className={modalPrintActive ? 'results-modal-printing' : ''} style={{ minHeight: '100vh', background: 'linear-gradient(180deg,#FFF7ED 0%, #FFFFFF 60%)' }}>
      {/* Header */}
      <header className="no-print" style={{
        background: 'linear-gradient(135deg,#FF6A01,#FB923C)', color: 'white',
        padding: '4rem 1.25rem 3rem', boxShadow: '0 4px 20px rgba(255,106,1,0.3)',
      }}>
        <div style={{ maxWidth: 1100, margin: '0 auto' }}>
          <Link to="/" style={{ color: 'white', display: 'inline-flex', alignItems: 'center', gap: 4, textDecoration: 'none', fontSize: '0.9rem', opacity: 0.9, marginBottom: 16 }}>
            <ChevronLeft size={16} />หน้าหลัก
          </Link>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 8 }}>
            <Award size={36} />
            <h1 style={{ margin: 0, fontSize: '2.2rem', fontWeight: 900 }}>📢 ประกาศผลสอบนักเรียน</h1>
          </div>
          <p style={{ opacity: 0.95, fontSize: '1rem', margin: 0, marginBottom: 14 }}>
            เลือกประกาศ → กรอกเลขประจำตัวนักเรียน → ตรวจสอบผลสอบของตัวเอง
          </p>
          {/* Let staff/parents share this page to LINE groups easily */}
          <ShareBar url="/results" title="ประกาศผลสอบนักเรียน" compact />
        </div>
      </header>

      <main className={modalPrintActive ? 'no-print' : ''} style={{ maxWidth: 1100, margin: '-1.5rem auto 3rem', padding: '0 1.25rem' }}>
        {/* 360 Student Portal Card (mounted only for signed-in staff) */}
        {signedIn && <StaffStudent360Card />}
        <div className="no-print">
        {announcements.length === 0 ? (
          <div style={{
            background: 'white', borderRadius: 20, padding: '3rem', textAlign: 'center',
            border: '1px solid #FFEDD5', boxShadow: '0 10px 30px rgba(0,0,0,0.05)',
          }}>
            <FileText size={56} color="#FFD7B0" style={{ marginBottom: 12 }} />
            <h4 style={{ fontWeight: 800, color: '#0F172A' }}>ยังไม่มีประกาศผลสอบ</h4>
            <p style={{ color: '#64748B' }}>ติดตามใหม่อีกครั้งเมื่อโรงเรียนประกาศผล</p>
          </div>
        ) : (
          <div style={{
            display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px,1fr))', gap: 14,
          }}>
            {announcements.map(a => (
              <button key={a.id} onClick={() => setSelected(a)} style={{
                background: 'white', border: '2px solid #FFEDD5', borderRadius: 16,
                padding: '1.25rem', textAlign: 'left', cursor: 'pointer',
                transition: 'transform .2s, box-shadow .2s, border-color .2s',
                boxShadow: '0 4px 12px rgba(0,0,0,0.04)',
              }}
                onMouseOver={e => {
                  e.currentTarget.style.transform = 'translateY(-3px)';
                  e.currentTarget.style.borderColor = BRAND;
                  e.currentTarget.style.boxShadow = '0 12px 24px rgba(255,106,1,0.18)';
                }}
                onMouseOut={e => {
                  e.currentTarget.style.transform = '';
                  e.currentTarget.style.borderColor = '#FFEDD5';
                  e.currentTarget.style.boxShadow = '0 4px 12px rgba(0,0,0,0.04)';
                }}>
                <div style={{
                  background: 'linear-gradient(135deg,#FF6A01,#FB923C)', color: 'white',
                  width: 44, height: 44, borderRadius: 12, display: 'inline-flex',
                  alignItems: 'center', justifyContent: 'center', marginBottom: 10,
                }}>
                  <Award size={22} />
                </div>
                <div style={{ fontWeight: 900, color: '#0F172A', fontSize: '1.05rem', marginBottom: 4 }}>
                  {a.title}
                </div>
                <div style={{ fontSize: '0.85rem', color: '#475569', marginBottom: 8 }}>
                  ชั้น <b>{a.className}</b> · {a.recordCount} คน · {a.subjects.length} วิชา
                </div>
                <div style={{ fontSize: '0.75rem', color: '#94A3B8', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <Calendar size={12} /> ประกาศเมื่อ {new Date(a.publishedAt).toLocaleDateString('th-TH', { day: 'numeric', month: 'long', year: 'numeric' })}
                </div>
                <div style={{
                  marginTop: 10, padding: '8px 12px', background: '#FFF7ED', borderRadius: 8,
                  color: BRAND, fontSize: '0.85rem', fontWeight: 800, textAlign: 'center',
                }}>
                  🔍 คลิกเพื่อตรวจสอบผลสอบ
                </div>
              </button>
            ))}
          </div>
        )}
        </div>
      </main>

      {/* Lookup modal / Report card */}
      {selected && (
        <div onClick={foundRow ? undefined : closeModal} style={{
          position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.6)', backdropFilter: 'blur(6px)',
          zIndex: 9990, display: 'flex', alignItems: 'flex-start', justifyContent: 'center',
          padding: '1rem', overflowY: 'auto',
        }} className="modal-bg">
          <div onClick={e => e.stopPropagation()} style={{
            background: 'white', borderRadius: 24, maxWidth: foundRow ? 820 : 720, width: '100%',
            position: 'relative', boxShadow: '0 30px 60px rgba(255,106,1,0.25)',
            margin: 'auto',
          }}>
            <button onClick={closeModal} className="no-print" style={{
              position: 'absolute', top: 14, right: 14, background: '#FFF7ED', border: 'none',
              borderRadius: '50%', width: 38, height: 38, display: 'flex', alignItems: 'center',
              justifyContent: 'center', cursor: 'pointer', zIndex: 1,
            }}>
              <XIcon size={18} color={BRAND} />
            </button>

            {!foundRow ? (
              <>
                {/* Header */}
                <div style={{
                  background: 'linear-gradient(135deg,#FF6A01,#FB923C)', color: 'white',
                  padding: '1.5rem 1.5rem 1.25rem', borderRadius: '24px 24px 0 0',
                }}>
                  <div style={{ fontSize: '0.78rem', opacity: 0.9, fontWeight: 800, letterSpacing: 2 }}>📢 ประกาศผลสอบ</div>
                  <h3 style={{ margin: '4px 0 4px', fontWeight: 900 }}>{selected.title}</h3>
                  <div style={{ fontSize: '0.85rem', opacity: 0.9 }}>ชั้น {selected.className} · {selected.recordCount} คน</div>
                </div>

                <div style={{ padding: '1.5rem' }}>
                  <label style={{ display: 'block', fontSize: '0.9rem', fontWeight: 800, color: '#0F172A', marginBottom: 8 }}>
                    🔢 กรอกเลขประจำตัวนักเรียนของคุณ
                  </label>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input value={code} onChange={e => { setCode(e.target.value); setNotFound(false); }}
                      onKeyDown={e => e.key === 'Enter' && lookup()}
                      placeholder="เช่น 3069" autoFocus
                      style={{
                        flex: 1, padding: '12px 14px', borderRadius: 12, border: '2px solid #E2E8F0',
                        fontSize: '1.1rem', fontWeight: 700, letterSpacing: 1,
                      }} />
                    <button onClick={lookup} disabled={lookupLoading} style={{
                      background: BRAND, color: 'white', border: 'none', borderRadius: 12,
                      padding: '0 20px', fontWeight: 900, cursor: lookupLoading ? 'wait' : 'pointer', fontSize: '0.95rem',
                      display: 'inline-flex', alignItems: 'center', gap: 6,
                      opacity: lookupLoading ? 0.65 : 1,
                    }}>
                      <Search size={16} /> {lookupLoading ? 'กำลังค้นหา' : 'ค้นหา'}
                    </button>
                  </div>
                  <div style={{ marginTop: 12 }}>
                    <div style={{ fontSize: '0.9rem', fontWeight: 800, color: '#0F172A', marginBottom: 8 }}>วันเดือนปีเกิด</div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.6fr 1.2fr', gap: 8 }}>
                      <select aria-label="วันเกิด" value={birth.day} onChange={e => { setBirth(b => ({ ...b, day: e.target.value })); setNotFound(false); }} style={birthSelect}>
                        <option value="">วัน</option>
                        {Array.from({ length: 31 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
                      </select>
                      <select aria-label="เดือนเกิด" value={birth.month} onChange={e => { setBirth(b => ({ ...b, month: e.target.value })); setNotFound(false); }} style={birthSelect}>
                        <option value="">เดือน</option>
                        {THAI_MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
                      </select>
                      <select aria-label="ปีเกิด (พ.ศ.)" value={birth.year} onChange={e => { setBirth(b => ({ ...b, year: e.target.value })); setNotFound(false); }} style={birthSelect}>
                        <option value="">ปี พ.ศ.</option>
                        {BIRTH_YEARS.map(y => <option key={y} value={y}>{y}</option>)}
                      </select>
                    </div>
                  </div>
                  {notFound && (
                    <div style={{
                      marginTop: 14, padding: '12px 14px', background: '#FEE2E2', color: '#DC2626',
                      borderRadius: 10, fontSize: '0.9rem', fontWeight: 700,
                    }}>
                      ❌ ไม่พบผลของเลขประจำตัว <b>{code}</b> กับวันเกิดนี้ — ตรวจสอบเลขประจำตัวและวันเดือนปีเกิดอีกครั้ง
                    </div>
                  )}
                  <div style={{
                    marginTop: 16, padding: '10px 14px', background: '#FEF3C7', color: '#92400E',
                    borderRadius: 10, fontSize: '0.8rem',
                  }}>
                    💡 ใช้เลขประจำตัวนักเรียนคู่กับวันเดือนปีเกิด (พ.ศ.) เพื่อไม่ให้คนอื่นเปิดดูผลของนักเรียนได้ · เลขประจำตัวอยู่ในใบรายชื่อนักเรียน หรือถามคุณครู
                  </div>
                </div>
              </>
            ) : (
              <ReportCard announcement={selected} row={foundRow}
                onBack={() => { setFoundRow(null); setCode(''); }} />
            )}
          </div>
        </div>
      )}

      <style>{`
        @media print {
          @page { size: A4 portrait; margin: 1.2cm; }
          .results-modal-printing .modal-bg { position: static !important; background: white !important; backdrop-filter: none !important; padding: 0 !important; }
          .results-modal-printing .modal-bg > div { box-shadow: none !important; max-width: 100% !important; border-radius: 0 !important; }
          .no-print { display: none !important; }
          .student-360-card { border: none !important; box-shadow: none !important; padding: 0 !important; margin: 0 !important; }
        }
      `}</style>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════
// Staff-only 360 Student Portal Card (only mounted when signedIn === true
// so visitor sessions never mount useAcademicData/useStudentDetails or read cache)
function StaffStudent360Card() {
  const teacherAuth = useTeacherAuth();
  const { classes: rosterClasses } = useSchoolRoster();
  const staffScope = useStaffScope(teacherAuth, rosterClasses);
  const studentDetails = useStudentDetails();
  const { classesData } = useAcademicData();
  const [quickStudentCode, setQuickStudentCode] = useState('');
  const [student360, setStudent360] = useState<{
    student: any;
    classData: any;
    gpaInfo: any;
    rankInfo: any;
    dmcInfo: any;
  } | null>(null);
  const [quickError, setQuickError] = useState<string>('');

  const scopedClasses = classesData.filter(cls => {
    if (staffScope.isAdmin) return true;
    const rosterMatch = rosterClasses.find(r => r.acadId === cls.classId || r.shortClass === cls.shortName);
    if (rosterMatch && staffScope.canManageClass(rosterMatch)) return true;
    return cls.subjects.some(sub => staffScope.canEditSubject(sub.teacher));
  });

  const handleSearch360 = () => {
    const q = quickStudentCode.trim();
    if (!q) return;
    for (const cls of scopedClasses) {
      const found = cls.students.find(s => s.code === q);
      if (found) {
        const gpaInfo = calculateStudentGPA(found, cls.subjects, true);
        const ranks = calculateClassRanks(cls.students, cls.subjects);
        const dmcInfo = findStudentDetails(studentDetails, found.code, found.name);
        setStudent360({
          student: found,
          classData: cls,
          gpaInfo,
          rankInfo: ranks[found.code],
          dmcInfo,
        });
        setQuickError('');
        return;
      }
    }
    setStudent360(null);
    setQuickError(
      staffScope.isAdmin
        ? `❌ ไม่พบเลขประจำตัวนักเรียน "${quickStudentCode}" ในระบบ กรุณาตรวจสอบตัวเลข 4 หลักอีกครั้ง`
        : `❌ ไม่พบเลขประจำตัวนักเรียน "${quickStudentCode}" ในชั้นเรียน/วิชาที่คุณรับผิดชอบ`
    );
  };

  const isPrathom = student360?.classData?.level === 'prathom';

  return (
    <div className="student-360-card" style={{
      background: 'white', borderRadius: 20, padding: '1.5rem', marginBottom: 20,
      border: '2px solid #FFEDD5', boxShadow: '0 12px 30px rgba(255,106,1,0.08)',
    }}>
      <div className="no-print">
        <div style={{ fontWeight: 900, fontSize: '1.15rem', color: '#0F172A', marginBottom: 4 }}>
          🎓 ตรวจสอบผลการเรียน สมุดพก ปพ.6 และข้อมูลสุขภาพออนไลน์ (ค้นหาด้วยเลขประจำตัวนักเรียน 4 หลัก)
        </div>
        <div style={{ fontSize: '0.84rem', color: '#64748B', marginBottom: 12 }}>
          เชื่อมข้อมูลอัตโนมัติจากระบบวัดผล ปพ.5 / ปพ.6 และทะเบียนนักเรียน {SCHOOL_NAME}
          {!staffScope.isAdmin && ' · แสดงเฉพาะห้องประจำชั้น/วิชาที่รับผิดชอบ'}
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input
            value={quickStudentCode}
            onChange={e => { setQuickStudentCode(e.target.value); setQuickError(''); }}
            onKeyDown={e => e.key === 'Enter' && handleSearch360()}
            placeholder="กรอกเลขประจำตัวนักเรียน 4 หลัก เช่น 2538..."
            style={{ flex: 1, minWidth: 220, padding: '11px 14px', borderRadius: 12, border: '1.5px solid #CBD5E1', fontSize: '1rem', fontWeight: 800 }}
          />
          <button
            onClick={handleSearch360}
            style={{
              background: BRAND, color: 'white', border: 'none', borderRadius: 12,
              padding: '11px 22px', fontWeight: 900, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6,
            }}
          >
            <Search size={17} /> ตรวจสอบผลการเรียนทันที
          </button>
        </div>
        {quickError && (
          <div style={{ marginTop: 10, color: '#DC2626', fontWeight: 800, fontSize: '0.85rem' }}>
            {quickError}
          </div>
        )}
      </div>
      {student360 && (
        <div className="print-area" style={{ marginTop: 18, paddingTop: 16, borderTop: '1px solid #E2E8F0' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
            <div>
              <div style={{ fontSize: '1.15rem', fontWeight: 900, color: '#0F172A' }}>
                {student360.student.name} (รหัสประจำตัว {student360.student.code})
              </div>
              <div style={{ fontSize: '0.84rem', color: '#475569', fontWeight: 700 }}>
                ชั้น {student360.classData.className} ({student360.classData.shortName}/1) · ครูประจำชั้น: {student360.classData.homeroomTeachers.join(', ')}
              </div>
            </div>
            <button
              className="no-print"
              onClick={() => window.print()}
              style={{ background: '#0F172A', color: 'white', border: 'none', borderRadius: 8, padding: '8px 14px', fontWeight: 800, fontSize: '0.8rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              <Printer size={14} /> พิมพ์ใบแจ้งผลการเรียน
            </button>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10, marginBottom: 14 }}>
            <div style={{ background: '#F8FAFC', padding: '10px 14px', borderRadius: 10, border: '1px solid #E2E8F0' }}>
              <div style={{ fontSize: '0.74rem', color: '#64748B', fontWeight: 700 }}>📘 เกรดเฉลี่ย (GPA)</div>
              <div style={{ fontSize: '1.3rem', fontWeight: 900, color: '#0284C7' }}>{student360.gpaInfo.gpaFormatted}</div>
            </div>
            <div style={{ background: '#F8FAFC', padding: '10px 14px', borderRadius: 10, border: '1px solid #E2E8F0' }}>
              <div style={{ fontSize: '0.74rem', color: '#64748B', fontWeight: 700 }}>🏆 ลำดับที่ในชั้น</div>
              <div style={{ fontSize: '1.3rem', fontWeight: 900, color: '#15803D' }}>{student360.rankInfo ? `${student360.rankInfo.rank} / ${student360.rankInfo.total}` : '-'}</div>
            </div>
            <div style={{ background: '#F8FAFC', padding: '10px 14px', borderRadius: 10, border: '1px solid #E2E8F0' }}>
              <div style={{ fontSize: '0.74rem', color: '#64748B', fontWeight: 700 }}>🌟 คุณลักษณะอันพึงประสงค์</div>
              <div style={{ fontSize: '1.1rem', fontWeight: 800, color: '#D97706' }}>{student360.student.traitResult}</div>
            </div>
            <div style={{ background: '#F8FAFC', padding: '10px 14px', borderRadius: 10, border: '1px solid #E2E8F0' }}>
              <div style={{ fontSize: '0.74rem', color: '#64748B', fontWeight: 700 }}>⚖️ น้ำหนัก / ส่วนสูง (DMC)</div>
              <div style={{ fontSize: '0.95rem', fontWeight: 800, color: '#475569' }}>
                {student360.dmcInfo?.weight ? `${student360.dmcInfo.weight} กก. / ${student360.dmcInfo.height} ซม.` : 'ปกติ'}
              </div>
            </div>
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.84rem', border: '1px solid #CBD5E1' }}>
              <thead>
                <tr style={{ background: '#0F172A', color: 'white' }}>
                  <th style={{ padding: '8px', border: '1px solid #334155', textAlign: 'center' }}>รหัสวิชา</th>
                  <th style={{ padding: '8px', border: '1px solid #334155', textAlign: 'left' }}>รายวิชา</th>
                  <th style={{ padding: '8px', border: '1px solid #334155', textAlign: 'center' }}>{isPrathom ? 'ชม./ปี' : 'หน่วยกิต'}</th>
                  <th style={{ padding: '8px', border: '1px solid #334155', textAlign: 'center' }}>{isPrathom ? 'ภาคเรียนที่ 1 (50)' : 'ระหว่างภาค (70)'}</th>
                  <th style={{ padding: '8px', border: '1px solid #334155', textAlign: 'center' }}>{isPrathom ? 'ภาคเรียนที่ 2 (50)' : 'ปลายภาค (30)'}</th>
                  <th style={{ padding: '8px', border: '1px solid #334155', textAlign: 'center' }}>รวม (100)</th>
                  <th style={{ padding: '8px', border: '1px solid #334155', textAlign: 'center' }}>เกรด</th>
                </tr>
              </thead>
              <tbody>
                {student360.classData.subjects.map((sub: any) => {
                  const sc = student360.student.scores[sub.code];
                  const t1 = isPrathom
                    ? (sc?.term1Coursework != null || sc?.term1Final != null ? (sc?.term1Coursework ?? 0) + (sc?.term1Final ?? 0) : (sc?.coursework != null || sc?.finalExam != null ? (sc?.coursework ?? 0) + (sc?.finalExam ?? 0) : null))
                    : sc?.coursework;
                  const t2 = isPrathom
                    ? (sc?.term2Coursework != null || sc?.term2Final != null ? (sc?.term2Coursework ?? 0) + (sc?.term2Final ?? 0) : null)
                    : sc?.finalExam;
                  const gradeDisplay = sc ? effectiveGrade(sc) : '';
                  return (
                    <tr key={sub.code} style={{ borderBottom: '1px solid #E2E8F0' }}>
                      <td style={{ padding: '8px', border: '1px solid #E2E8F0', textAlign: 'center', fontWeight: 700 }}>{sub.code}</td>
                      <td style={{ padding: '8px', border: '1px solid #E2E8F0' }}>{sub.name}</td>
                      <td style={{ padding: '8px', border: '1px solid #E2E8F0', textAlign: 'center' }}>{sub.credits}</td>
                      <td style={{ padding: '8px', border: '1px solid #E2E8F0', textAlign: 'center' }}>{t1 ?? '-'}</td>
                      <td style={{ padding: '8px', border: '1px solid #E2E8F0', textAlign: 'center' }}>{t2 ?? '-'}</td>
                      <td style={{ padding: '8px', border: '1px solid #E2E8F0', textAlign: 'center', fontWeight: 800 }}>{sc?.total ?? '-'}</td>
                      <td style={{ padding: '8px', border: '1px solid #E2E8F0', textAlign: 'center', fontWeight: 900, color: '#FF6A01' }}>{gradeDisplay === '' ? '-' : gradeDisplay}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

// ════════════════════════════════════════════════════════════════
// ปพ.6-style Report Card
function ReportCard({ announcement, row, onBack }: {
  announcement: PublicResultAnnouncement; row: ResultRow; onBack: () => void;
}) {
  const t = totalScore(row.scores, announcement.subjects);
  const print = () => window.print();

  // Group subjects by category
  return (
    <div style={{ padding: '1.5rem' }}>
      {/* Toolbar (no-print) */}
      <div className="no-print" style={{ display: 'flex', gap: 8, marginBottom: 14, alignItems: 'center', flexWrap: 'wrap' }}>
        <button onClick={onBack} style={{
          background: 'white', color: '#475569', border: '1px solid #E2E8F0',
          borderRadius: 8, padding: '8px 14px', fontWeight: 700, cursor: 'pointer',
        }}>← ย้อนกลับ</button>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <WordExportButton
            fileName={`ใบรายงานผลการเรียน_${row.code}_${row.name}`}
            selector=".report-print"
            label="ดาวน์โหลด Word (.docx)"
          />
          <button onClick={print} style={{
            background: BRAND, color: 'white', border: 'none',
            borderRadius: 8, padding: '8px 14px', fontWeight: 800, cursor: 'pointer',
            display: 'inline-flex', alignItems: 'center', gap: 6,
          }}>
            <Printer size={14} /> พิมพ์ใบรายงานผล
          </button>
        </div>
      </div>

      {/* Print area */}
      <div className="report-print print-area" style={{ fontSize: '0.92rem' }}>
        {/* School header */}
        <div style={{ textAlign: 'center', marginBottom: 16, paddingBottom: 14, borderBottom: '2px solid #FF6A01' }}>
          <div style={{ fontSize: '0.85rem', color: '#64748B', fontWeight: 700 }}>
            แบบรายงานผลการพัฒนาคุณภาพผู้เรียน (ปพ.6)
          </div>
          <h2 style={{ fontWeight: 900, color: '#0F172A', margin: '4px 0' }}>{SCHOOL_NAME}</h2>
          <div style={{ fontSize: '0.85rem', color: '#475569' }}>
            {SCHOOL_AFFILIATION}
          </div>
          <div style={{ fontSize: '1.05rem', fontWeight: 800, color: '#FF6A01', marginTop: 8 }}>
            {announcement.title}
          </div>
        </div>

        {/* Student info */}
        <div style={{
          display: 'grid', gridTemplateColumns: 'repeat(2,1fr)', gap: 8, marginBottom: 16,
          padding: '12px 16px', background: '#FFF7ED', borderRadius: 10,
          border: '1px solid #FFEDD5',
        }}>
          <div><b style={{ color: '#7C2D12' }}>ชื่อ-สกุล:</b> {row.name}</div>
          <div><b style={{ color: '#7C2D12' }}>เลขประจำตัว:</b> {row.code}</div>
          <div><b style={{ color: '#7C2D12' }}>ชั้น:</b> {announcement.className}</div>
          <div><b style={{ color: '#7C2D12' }}>วันที่ออกเอกสาร:</b> {new Date(announcement.publishedAt).toLocaleDateString('th-TH')}</div>
        </div>

        {/* Scores table */}
        <table style={{
          width: '100%', borderCollapse: 'collapse', marginBottom: 16,
          fontSize: '0.88rem', border: '1px solid #CBD5E1',
        }}>
          <thead>
            <tr style={{ background: 'linear-gradient(135deg,#0F172A,#1E3A8A)', color: 'white' }}>
              <th style={th}>ที่</th>
              <th style={{ ...th, textAlign: 'left' }}>รายวิชา</th>
              <th style={th}>คะแนนเต็ม</th>
              <th style={th}>คะแนนที่ได้</th>
              <th style={th}>ร้อยละ</th>
              <th style={{ ...th, textAlign: 'left' }}>ครูผู้สอน</th>
            </tr>
          </thead>
          <tbody>
            {announcement.subjects.map((s, i) => {
              const raw = row.scores[s.name];
              const num = typeof raw === 'number' ? raw : Number(raw);
              const hasScore = raw != null && raw !== '' && !isNaN(num);
              const subjPct = hasScore && s.maxScore ? (num / s.maxScore) * 100 : 0;
              return (
                <tr key={s.name} style={{ borderBottom: '1px solid #E2E8F0' }}>
                  <td style={tdCenter}>{i + 1}</td>
                  <td style={td}>{s.name}</td>
                  <td style={tdCenter}>{s.maxScore}</td>
                  <td style={{ ...tdCenter, fontWeight: 900, fontSize: '1.05rem',
                    color: hasScore ? pctColor(subjPct) : '#94A3B8' }}>
                    {hasScore ? num.toFixed(1) : '-'}
                  </td>
                  <td style={{ ...tdCenter, color: hasScore ? pctColor(subjPct) : '#94A3B8', fontWeight: 700 }}>
                    {hasScore ? `${subjPct.toFixed(1)}%` : '-'}
                  </td>
                  <td style={td}>{s.teacher || '-'}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr style={{ background: '#FFF7ED', fontWeight: 900 }}>
              <td colSpan={2} style={{ ...td, textAlign: 'right' }}>คะแนนรวม</td>
              <td style={tdCenter}>{t.max}</td>
              <td style={{ ...tdCenter, color: pctColor(t.pct), fontSize: '1.2rem' }}>{t.sum.toFixed(1)}</td>
              <td style={{ ...tdCenter, color: pctColor(t.pct), fontSize: '1.2rem' }}>{t.pct.toFixed(1)}%</td>
              <td style={td}></td>
            </tr>
          </tfoot>
        </table>

        {/* Stats row */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 10, marginBottom: 16 }}>
          <Stat label="📊 คะแนนรวม" value={`${t.sum.toFixed(1)} / ${t.max}`} />
          <Stat label="💯 ร้อยละ" value={`${t.pct.toFixed(1)}%`} />
        </div>

        {/* Note */}
        {row.note && (
          <div style={{
            padding: '10px 14px', background: '#FEF3C7', borderRadius: 8,
            color: '#92400E', fontSize: '0.85rem', marginBottom: 16,
            borderLeft: '4px solid #F59E0B',
          }}>
            💬 <b>หมายเหตุจากครูประจำชั้น:</b> {row.note}
          </div>
        )}

        {/* Signature block (มาตรฐานราชการ: ลงชื่อ / ตำแหน่ง / วันที่ ตรงแนวเดียวกัน) */}
        <SignatureBlock signers={[
          { role: 'ครูประจำชั้น', position: `ครูประจำชั้น ${announcement.className}` },
          DIRECTOR_SIGNER,
        ]} />

        <div style={{
          marginTop: 20, padding: '8px 12px', background: '#F1F5F9', borderRadius: 8,
          fontSize: '0.7rem', color: '#64748B', textAlign: 'center',
        }}>
          เอกสารนี้สร้างโดยระบบอิเล็กทรอนิกส์ เพื่อแจ้งผลการเรียนเบื้องต้นเท่านั้น —
          เอกสารทางการ ปพ.6 ฉบับจริงรับได้ที่โรงเรียน
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div style={{
      background: 'white', border: '1px solid #E2E8F0', borderRadius: 10,
      padding: 12, textAlign: 'center', borderTop: `4px solid ${BRAND}`,
    }}>
      <div style={{ fontSize: '0.78rem', color: '#64748B', fontWeight: 700 }}>{label}</div>
      <div style={{ fontSize: '1.4rem', fontWeight: 900, color: '#0F172A', marginTop: 4 }}>{value}</div>
    </div>
  );
}

const th: React.CSSProperties = { padding: '8px 10px', fontWeight: 800, fontSize: '0.82rem', borderRight: '1px solid rgba(255,255,255,0.2)' };
const td: React.CSSProperties = { padding: '8px 10px', borderRight: '1px solid #E2E8F0' };
const tdCenter: React.CSSProperties = { ...td, textAlign: 'center' };

const BIRTH_YEARS = (() => {
  const thisYear = new Date().getFullYear() + 543;
  return Array.from({ length: 20 }, (_, i) => thisYear - 3 - i); // ages 3 to 22
})();

const birthSelect: React.CSSProperties = {
  padding: '11px 10px', borderRadius: 12, border: '2px solid #E2E8F0', fontSize: '1rem', fontWeight: 700, background: 'white',
};
