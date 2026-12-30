import { useState, useEffect, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { collection, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import { useSchoolRoster } from '../utils/useSchoolRoster';
import { useStaffScope } from '../utils/staffScope';
import { ChevronLeft, Printer } from 'lucide-react';
import { useTeacherAuth, type Role } from '../utils/teacherAuth';
import { useFirestoreAuthed } from '../utils/useSignedIn';
import TeacherLoginGate from '../components/TeacherLoginGate';
import type { HomeroomDoc } from '../data/homeroom';
import { termOfDate, academicYearOfDate } from '../data/homeroom';
import { OfficialDocument, OfficialHeader, SignatureBlock, WordExportButton } from '../components/print/Official';
import { DIRECTOR_SIGNER } from '../components/print/officialStyles';

// Collect unique, non-empty lines from a field across all logs
function collectUniqueLines(termLogs: HomeroomDoc[], field: 'problems' | 'solutions' | 'suggestions'): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  termLogs.forEach(l => {
    (l[field] || '').split('\n').forEach(line => {
      const t = line.trim().replace(/^[-•*]\s*/, '');
      if (!t) return;
      const key = t.replace(/\s+/g, '');
      if (seen.has(key)) return;
      seen.add(key);
      out.push(t);
    });
  });
  return out;
}

export default function HomeroomPrintPage() {
  const auth = useTeacherAuth();
  if (!auth.authed) return <TeacherLoginGate title="🖨️ พิมพ์แบบสรุปโฮมรูม" />;
  return <App role={auth.role} userName={auth.name} />;
}

function App({ role, userName }: { role: Role; userName: string }) {
  const [searchParams] = useSearchParams();
  const paramClassId = searchParams.get('classId') || '';
  const paramMonth = searchParams.get('month') || '';
  const paramTerm = Number(searchParams.get('term'));
  const paramYear = Number(searchParams.get('year'));

  const now = new Date();
  const defaultIso = /^\d{4}-\d{2}$/.test(paramMonth)
    ? `${paramMonth}-01`
    : `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;

  const { classes: allRosterClasses } = useSchoolRoster();
  // PDPA scope: non-admin teachers only see & print their own homeroom classes
  const staffScope = useStaffScope({ role, name: userName, authed: true }, allRosterClasses);
  const availableClasses = useMemo(
    () => allRosterClasses.filter(c => staffScope.canManageClass(c)),
    [allRosterClasses, staffScope],
  );
  const [selectedClassId, setSelectedClassId] = useState('');
  const [term, setTerm] = useState<1 | 2>(paramTerm === 1 || paramTerm === 2 ? paramTerm : termOfDate(defaultIso));
  const [year, setYear] = useState(paramYear >= 2500 && paramYear <= 2700 ? paramYear : academicYearOfDate(defaultIso));
  const [logs, setLogs] = useState<HomeroomDoc[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [extra, setExtra] = useState('');

  const firestoreAuthed = useFirestoreAuthed();
  useEffect(() => {
    if (!firestoreAuthed) return;
    return onSnapshot(
      collection(db, 'homeroom'),
      snap => {
        const arr: HomeroomDoc[] = [];
        snap.forEach(d => arr.push({ ...(d.data() as Omit<HomeroomDoc, 'id'>), id: d.id }));
        setLogs(arr);
        setLoadError(null);
      },
      err => {
        console.error('[HomeroomPrint] failed to load homeroom logs:', err);
        setLoadError('โหลดข้อมูลโฮมรูมไม่สำเร็จ กรุณารีเฟรชหรือตรวจสอบอินเทอร์เน็ต');
      },
    );
  }, [firestoreAuthed]);

  // Derive active classId synchronously whenever roster loads or classId becomes stale (never lock on a seed id)
  const classId = useMemo(() => {
    if (availableClasses.length === 0) return '';
    if (selectedClassId && availableClasses.some(c => c.id === selectedClassId)) return selectedClassId;
    if (paramClassId && availableClasses.some(c => c.id === paramClassId)) return paramClassId;
    return availableClasses[0].id;
  }, [availableClasses, selectedClassId, paramClassId]);

  const current = availableClasses.find(c => c.id === classId);

  // Logs for this class + term + academic year
  const termLogs = useMemo(() => logs.filter(l =>
    l.classId === classId &&
    termOfDate(l.date) === term &&
    academicYearOfDate(l.date) === year
  ).sort((a, b) => a.date.localeCompare(b.date)), [logs, classId, term, year]);

  const problems = useMemo(() => collectUniqueLines(termLogs, 'problems'), [termLogs]);
  const solutions = useMemo(() => collectUniqueLines(termLogs, 'solutions'), [termLogs]);
  const suggestions = useMemo(() => collectUniqueLines(termLogs, 'suggestions'), [termLogs]);

  const gradeLabel = (current?.label || '').split('/')[0];
  const roomLabel = (current?.label || '').split('/')[1] || '';
  const levelWord = gradeLabel.startsWith('อ.') ? 'ชั้นอนุบาลปีที่'
    : gradeLabel.startsWith('ม.') ? 'ชั้นมัธยมศึกษาปีที่'
    : 'ชั้นประถมศึกษาปีที่';
  const gradeNum = gradeLabel.replace(/[^0-9]/g, '');

  return (
    <div style={{ minHeight: '100vh', background: '#FFF7ED' }}>
      <header className="no-print" style={{ background: 'linear-gradient(135deg,#7C3AED,#A78BFA)', color: 'white', padding: '1.2rem 1.25rem' }}>
        <div style={{ maxWidth: 1200, margin: '0 auto', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <Link to="/homeroom" style={lnk}><ChevronLeft size={16} />กลับ</Link>
          <div style={{ flex: 1, minWidth: 200 }}>
            <div style={{ fontSize: '1.2rem', fontWeight: 900 }}>🖨️ สรุปปัญหาและข้อเสนอแนะ (โฮมรูม)</div>
            <div style={{ fontSize: '0.78rem', opacity: 0.9 }}>
              รวมจากบันทึกรายวัน {termLogs.length} ครั้ง · A4 แนวตั้ง
            </div>
          </div>
          {availableClasses.length > 0 && (
            <>
              <select value={classId} onChange={e => setSelectedClassId(e.target.value)} style={ctl}>
                {availableClasses.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
              <select value={term} onChange={e => setTerm(Number(e.target.value) as 1 | 2)} style={ctl}>
                <option value={1}>ภาคเรียนที่ 1</option>
                <option value={2}>ภาคเรียนที่ 2</option>
              </select>
              <input
                type="number"
                value={year}
                onChange={e => {
                  const n = Number(e.target.value);
                  if (Number.isFinite(n) && n >= 2500 && n <= 2700) setYear(n);
                }}
                style={{ ...ctl, width: 86 }}
              />
              <WordExportButton
                fileName={`สรุปโฮมรูม_${current?.label || ''}_เทอม${term}_${year}`}
                style={{ background: 'white', color: '#1D4ED8', padding: '8px 14px', fontSize: '0.88rem' }}
              />
              <button type="button" onClick={() => window.print()} style={btnPrint}><Printer size={16} /> พิมพ์</button>
            </>
          )}
        </div>
      </header>

      {loadError && (
        <div className="no-print" style={{ maxWidth: 820, margin: '14px auto 0', padding: '0 1rem' }}>
          <div style={{ background: '#FEE2E2', border: '1px solid #FCA5A5', color: '#991B1B', borderRadius: 10, padding: '12px 14px', fontWeight: 700, fontSize: '0.88rem' }}>
            ⚠️ {loadError}
          </div>
        </div>
      )}

      {availableClasses.length === 0 ? (
        <div style={{ maxWidth: 820, margin: '20px auto', padding: '0 1rem' }}>
          <div style={{ background: 'white', borderRadius: 14, padding: '2.5rem', textAlign: 'center', color: '#64748B' }}>
            <div style={{ fontSize: '2rem', marginBottom: 8 }}>🏫</div>
            <div style={{ fontWeight: 800, color: '#0F172A', marginBottom: 6 }}>ยังไม่มีชั้นเรียนที่ท่านเป็นครูประจำชั้น</div>
            <div style={{ fontSize: '0.85rem' }}>พิมพ์แบบสรุปโฮมรูมได้เฉพาะห้องที่ท่านเป็นครูประจำชั้นตามสิทธิ์ข้อมูลนักเรียน</div>
          </div>
        </div>
      ) : (
        <>
          {/* extra suggestion box (not printed as input) */}
          <div className="no-print" style={{ maxWidth: 820, margin: '14px auto 0', padding: '0 1rem' }}>
            <div style={{ background: 'white', borderRadius: 12, padding: '1rem' }}>
              <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 800, color: '#64748B', marginBottom: 6 }}>
                ข้อเสนอแนะเพิ่มเติมสำหรับแบบสรุปนี้ (จะแสดงในข้อ 3 ต่อท้าย)
              </label>
              <textarea value={extra} onChange={e => setExtra(e.target.value)} rows={3}
                placeholder="พิมพ์ข้อเสนอแนะสรุปภาพรวมของภาคเรียนนี้"
                style={{ width: '100%', padding: '10px 12px', borderRadius: 8, border: '1px solid #E2E8F0', fontSize: '0.92rem', resize: 'vertical' }} />
            </div>
          </div>

          {/* ── Printable A4 (แนวตั้ง ขอบซ้าย 3 ซม. ขอบขวา 2 ซม. ฟอนต์ TH Sarabun New 16pt) ── */}
          <OfficialDocument style={{ margin: '14px auto', boxShadow: '0 4px 12px rgba(0,0,0,0.08)', minHeight: '297mm' }}>
            <OfficialHeader
              title="แบบสรุปผลการดำเนินงานกิจกรรมโฮมรูม (Homeroom) และการดูแลช่วยเหลือนักเรียน"
              lines={[
                `${levelWord} ${gradeNum || '.........'}${roomLabel ? `/${roomLabel}` : '/.........'}   ภาคเรียนที่ ${term} ปีการศึกษา ${year}`,
              ]}
            />

            <Section title="1. ปัญหาของนักเรียนในการจัดกิจกรรมโฮมรูม" items={problems} prefix="1" />
            <Section title="2. แนวทางแก้ไขปัญหาของครูที่ปรึกษา" items={solutions} prefix="2" />

            <div style={{ marginTop: 14 }}>
              <div className="official-section-title">3. ข้อเสนอแนะ</div>
              {suggestions.length === 0 && !extra.trim() ? (
                <div style={{ paddingLeft: '2.5em' }}>—</div>
              ) : (
                <div style={{ paddingLeft: '1.5em', lineHeight: 1.5, textIndent: '1.5em' }}>
                  {suggestions.map((s, i) => <div key={i} style={{ marginBottom: 4 }}>{s}</div>)}
                  {extra.trim() && <div style={{ whiteSpace: 'pre-wrap' }}>{extra.trim()}</div>}
                </div>
              )}
            </div>

            <SignatureBlock signers={[
              { role: 'ครูประจำชั้น', name: current?.homeroomTeacher, position: `ครูประจำชั้น${current?.label ? ` ${current.label}` : ''}` },
              DIRECTOR_SIGNER,
            ]} />

            {termLogs.length === 0 && (
              <div className="no-print" style={{
                marginTop: 24, padding: '12px 14px', background: '#FEF3C7',
                color: '#92400E', borderRadius: 8, fontSize: '0.85rem',
              }}>
                ⚠️ ยังไม่มีบันทึกโฮมรูมของชั้นนี้ในภาคเรียนที่ {term} ปีการศึกษา {year} —
                ไป <Link to="/homeroom" style={{ color: '#92400E', fontWeight: 800 }}>บันทึกโฮมรูม</Link> ก่อน
                แล้วข้อ 1–3 จะรวมให้อัตโนมัติ
              </div>
            )}
          </OfficialDocument>
        </>
      )}

      <style>{`@media print {
        @page { size: A4 portrait; margin: 20mm 20mm 20mm 30mm; }
        body { background: white !important; }
        .no-print { display: none !important; }
        .print-area { box-shadow: none !important; margin: 0 !important; padding: 0 !important; min-height: 0 !important; max-width: 100% !important; }
      }`}</style>
    </div>
  );
}

function Section({ title, items, prefix }: { title: string; items: string[]; prefix: string }) {
  return (
    <div style={{ marginTop: 14 }}>
      <div className="official-section-title">{title}</div>
      {items.length === 0 ? (
        <div style={{ paddingLeft: '2.5em' }}>—</div>
      ) : (
        <div style={{ paddingLeft: '1.5em' }}>
          {items.map((t, i) => (
            <div key={i} style={{ display: 'flex', gap: 8, marginBottom: 4, lineHeight: 1.5 }}>
              <span style={{ flexShrink: 0, fontWeight: 700 }}>{prefix}.{i + 1}</span>
              <span>{t}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const lnk: React.CSSProperties = { color: 'white', display: 'inline-flex', alignItems: 'center', gap: 4, textDecoration: 'none', fontSize: '0.85rem', opacity: 0.9 };
const ctl: React.CSSProperties = { padding: '7px 10px', borderRadius: 8, border: 'none', fontSize: '0.85rem', fontWeight: 700 };
const btnPrint: React.CSSProperties = { background: 'white', color: '#5B21B6', border: 'none', borderRadius: 8, padding: '8px 16px', fontWeight: 900, fontSize: '0.9rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 };
