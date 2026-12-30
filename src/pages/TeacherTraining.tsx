import { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { collection, doc, onSnapshot, setDoc, deleteDoc, query, orderBy } from 'firebase/firestore';
import { db } from '../firebase';
import { usePersonnel, personnelIdByName } from '../utils/usePersonnel';
import { ChevronLeft, LogOut, Plus, Trash2, Edit2, Save, X, Award, Download } from 'lucide-react';
import { canManageStaffUsers, useTeacherAuth, type Role } from '../utils/teacherAuth';
import { useFirestoreAuthed } from '../utils/useSignedIn';
import { namesInclude } from '../utils/staffScope';
import TeacherLoginGate from '../components/TeacherLoginGate';
import { SCHOOL_NAME } from '../config/siteLinks';
import { OfficialDocument, OfficialHeader, SignatureBlock, WordExportButton } from '../components/print/Official';
import { DIRECTOR_SIGNER, officialTh, officialTd, officialTdLeft, SHADE } from '../components/print/officialStyles';

const BRAND = '#FF6A01';

interface TrainingRecord {
  id: string;
  teacherName: string;
  teacherId?: string;       // personnel doc id (older records have only the name)
  topic: string;            // หัวข้อการอบรม
  organizer: string;        // หน่วยงานจัดการอบรม
  startDate: string;
  endDate: string;
  hours: number;            // จำนวนชั่วโมง
  location: string;
  category: 'PA' | 'วPA' | 'พัฒนาวิชาชีพ' | 'IT' | 'อื่น ๆ';
  certificateUrl?: string;
  budget?: number;          // งบประมาณ
  note?: string;
  createdAt: number;
  createdBy: string;
}

const CATEGORIES: TrainingRecord['category'][] = ['PA', 'วPA', 'พัฒนาวิชาชีพ', 'IT', 'อื่น ๆ'];

export default function TeacherTrainingPage() {
  const auth = useTeacherAuth();
  if (!auth.authed) return <TeacherLoginGate title="🎓 ระบบบันทึกข้อมูลการอบรมครู" />;
  return <App userName={auth.name} role={auth.role} onLogout={auth.logout} />;
}

function App({ userName, role, onLogout }: { userName: string; role: Role; onLogout: () => void }) {
  // a teacher records and changes only their own trainings; admins change everyone's
  const isAdmin = canManageStaffUsers(role);
  const canChange = (t: TrainingRecord) => isAdmin || namesInclude(t.teacherName, userName) || namesInclude(t.createdBy, userName);
  const [items, setItems] = useState<TrainingRecord[]>([]);
  const [editing, setEditing] = useState<TrainingRecord | null>(null);
  const [filter, setFilter] = useState<string>('');
  const people = usePersonnel();
  const [yearFilter, setYearFilter] = useState<string>('');

  const firestoreAuthed = useFirestoreAuthed();
  useEffect(() => {
    if (!firestoreAuthed) return;
    return onSnapshot(
      query(collection(db, 'teacher_trainings'), orderBy('startDate', 'desc')),
      snap => {
        const arr: TrainingRecord[] = [];
        snap.forEach(d => arr.push({ id: d.id, ...(d.data() as Omit<TrainingRecord, 'id'>) }));
        setItems(arr);
      },
      err => console.error('TeacherTraining snapshot error:', err),
    );
  }, [firestoreAuthed]);

  const teachers = useMemo(() => Array.from(new Set(items.map(i => i.teacherName))).filter(Boolean).sort(), [items]);
  const years = useMemo(() => {
    const ys = new Set<string>();
    items.forEach(i => { if (i.startDate) ys.add(String(Number(i.startDate.slice(0, 4)) + 543)); });
    return Array.from(ys).sort().reverse();
  }, [items]);

  const filtered = items.filter(i =>
    (!filter || i.teacherName === filter) &&
    (!yearFilter || (i.startDate && String(Number(i.startDate.slice(0, 4)) + 543) === yearFilter))
  );

  const totalHours = filtered.reduce((s, x) => s + (x.hours || 0), 0);

  const teacherSummary = useMemo(() => {
    const map: Record<string, { name: string; totalHours: number; count: number; paHours: number }> = {};
    filtered.forEach(item => {
      if (!item.teacherName) return;
      // One row per person: the personnel id when the record has it, so spelling variants add up
      const key = item.teacherId || personnelIdByName(people, item.teacherName) || item.teacherName;
      if (!map[key]) {
        map[key] = { name: item.teacherName, totalHours: 0, count: 0, paHours: 0 };
      }
      map[key].totalHours += Number(item.hours) || 0;
      map[key].count += 1;
      if (item.category === 'PA' || item.category === 'วPA' || item.category === 'พัฒนาวิชาชีพ') {
        map[key].paHours += Number(item.hours) || 0;
      }
    });
    return Object.values(map).sort((a, b) => b.totalHours - a.totalHours);
  }, [filtered, people]);

  const create = () => {
    const today = todayStr();
    setEditing({
      id: `train_${Date.now()}`, teacherName: isAdmin ? '' : userName, topic: '', organizer: '',
      startDate: today, endDate: today, hours: 0, location: '', category: 'PA',
      certificateUrl: '', budget: 0, note: '', createdAt: Date.now(), createdBy: userName,
    });
  };

  const save = async (t: TrainingRecord) => {
    if (!isAdmin && !namesInclude(t.teacherName, userName)) {
      alert('บันทึกได้เฉพาะข้อมูลการอบรมของตนเอง');
      return;
    }
    try {
      const clean: any = { ...t, teacherId: personnelIdByName(people, t.teacherName) || t.teacherId || '' };
      if (!clean.certificateUrl) delete clean.certificateUrl;
      if (!clean.note) delete clean.note;
      if (!clean.budget) delete clean.budget;
      await setDoc(doc(db, 'teacher_trainings', t.id), clean);
      setEditing(null);
    } catch (e: any) { alert('❌ ' + (e?.message || e)); }
  };

  const del = async (t: TrainingRecord) => {
    if (!canChange(t)) return;
    if (!confirm(`ลบข้อมูล "${t.topic}"?`)) return;
    try { await deleteDoc(doc(db, 'teacher_trainings', t.id)); }
    catch (e: any) { alert('❌ ' + (e?.message || e)); }
  };

  const exportCsv = () => {
    const rows = [['ชื่อครู', 'หัวข้อ', 'หน่วยงาน', 'ประเภท', 'วันที่เริ่ม', 'วันที่สิ้นสุด', 'จำนวนชั่วโมง', 'สถานที่', 'งบประมาณ', 'หมายเหตุ']];
    filtered.forEach(t => rows.push([
      t.teacherName, t.topic, t.organizer, t.category,
      t.startDate, t.endDate, String(t.hours || 0), t.location || '',
      String(t.budget || 0), t.note || '',
    ]));
    const csv = '﻿' + rows.map(r => r.map(c => `"${c.replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `ข้อมูลการอบรม_${filter || 'ทั้งหมด'}.csv`; a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div style={{ minHeight: '100vh', background: '#FFF7ED' }}>
      <header className="no-print" style={{ background: 'linear-gradient(135deg,#FF6A01,#FB923C)', color: 'white', padding: '1.2rem 1.25rem' }}>
        <div style={{ maxWidth: 1200, margin: '0 auto', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <Link to="/" style={lnk}><ChevronLeft size={16} />หน้าหลัก</Link>
          <div style={{ flex: 1, minWidth: 200 }}>
            <div style={{ fontSize: '1.3rem', fontWeight: 900 }}>🎓 ระบบบันทึกข้อมูลการอบรมครู</div>
            <div style={{ fontSize: '0.78rem', opacity: 0.9 }}>{SCHOOL_NAME} · {userName}</div>
          </div>
          <button onClick={onLogout} style={btnLogout}><LogOut size={12} />ออกจากระบบ</button>
        </div>
      </header>

      <main className="no-print" style={{ maxWidth: 1200, margin: '0 auto', padding: '1.25rem' }}>
        {/* Filters + actions */}
        <div style={{ background: 'white', borderRadius: 12, padding: '1rem', marginBottom: 14,
          display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))', gap: 10 }}>
          <div>
            <label style={lbl}>ครูผู้เข้าอบรม</label>
            <select value={filter} onChange={e => setFilter(e.target.value)} style={inp}>
              <option value="">— ทุกคน —</option>
              {teachers.map(t => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>
          <div>
            <label style={lbl}>ปีการศึกษา</label>
            <select value={yearFilter} onChange={e => setYearFilter(e.target.value)} style={inp}>
              <option value="">— ทุกปี —</option>
              {years.map(y => <option key={y} value={y}>{y}</option>)}
            </select>
          </div>
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8 }}>
            <button onClick={create} style={btnPrimary}><Plus size={14} /> เพิ่มข้อมูลอบรม</button>
            <button onClick={exportCsv} style={btnSecondary}><Download size={14} /> Export CSV</button>
          </div>
        </div>

        {/* Stats */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 10, marginBottom: 14 }}>
          <Stat label="📋 จำนวนรายการ" value={filtered.length} color="#3B82F6" />
          <Stat label="⏱️ ชั่วโมงรวม" value={totalHours} color="#10B981" />
          <Stat label="👨‍🏫 ครู" value={filter ? 1 : teachers.length} color={BRAND} />
        </div>

        {/* วPA 20 Hours Target Summary Cards */}
        {teacherSummary.length > 0 && (
          <div style={{ background: 'white', borderRadius: 12, padding: '1rem', marginBottom: 14, border: '1px solid #FFEDD5' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
              <h6 style={{ margin: 0, fontWeight: 900, color: '#0F172A' }}>
                🏆 สรุปชั่วโมงการพัฒนาตนเองตามเกณฑ์ วPA (เป้าหมาย ≥ 20 ชั่วโมง/ปีการศึกษา)
              </h6>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <WordExportButton
                  fileName={`สรุปการอบรมครู_${filter || 'ทั้งหมด'}_${yearFilter || 'ทุกปี'}`}
                  selector=".training-print-doc"
                />
                <button onClick={() => window.print()} style={btnSecondary}>🖨️ พิมพ์สรุปเสนอ ผอ. (A4)</button>
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 10 }}>
              {teacherSummary.map(t => {
                const passed = t.totalHours >= 20;
                const pct = Math.min(100, Math.round((t.totalHours / 20) * 100));
                return (
                  <div key={t.name} style={{ padding: '10px 12px', borderRadius: 10, border: `1px solid ${passed ? '#86EFAC' : '#FDE68A'}`, background: passed ? '#F0FDF4' : '#FFFBEB' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 800, fontSize: '0.86rem', color: '#0F172A' }}>
                      <span>{t.name}</span>
                      <span style={{ color: passed ? '#15803D' : '#B45309' }}>{t.totalHours} / 20 ชม.</span>
                    </div>
                    <div style={{ height: 8, background: '#E2E8F0', borderRadius: 999, overflow: 'hidden', margin: '6px 0' }}>
                      <div style={{ width: `${pct}%`, height: '100%', background: passed ? '#16A34A' : '#F59E0B' }} />
                    </div>
                    <div style={{ fontSize: '0.74rem', color: '#475569', display: 'flex', justifyContent: 'space-between' }}>
                      <span>อบรม {t.count} ครั้ง</span>
                      <span style={{ fontWeight: 800, color: passed ? '#15803D' : '#D97706' }}>
                        {passed ? '✓ ผ่านเกณฑ์ วPA' : `ขาดอีก ${20 - t.totalHours} ชม.`}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {filtered.length === 0 ? (
          <Empty msg="ยังไม่มีข้อมูล — กดปุ่ม 'เพิ่มข้อมูลอบรม' เพื่อเริ่ม" />
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {filtered.map(t => (
              <div key={t.id} style={{ background: 'white', borderRadius: 12, padding: '14px 16px', borderLeft: `5px solid ${catColor(t.category)}` }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 6 }}>
                  <span style={{ background: catColor(t.category) + '22', color: catColor(t.category), padding: '2px 10px', borderRadius: 999, fontSize: '0.78rem', fontWeight: 800 }}>{t.category}</span>
                  <span style={{ background: '#FFEDD5', color: '#7C2D12', padding: '2px 10px', borderRadius: 999, fontSize: '0.78rem', fontWeight: 700 }}>⏱️ {t.hours} ชั่วโมง</span>
                  <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
                    {canChange(t) ? <>
                      <button onClick={() => setEditing(t)} style={btnSm}><Edit2 size={12} /></button>
                      <button onClick={() => del(t)} style={{ ...btnSm, color: '#DC2626' }}><Trash2 size={12} /></button>
                    </> : <span title="แก้ไขได้เฉพาะเจ้าของข้อมูล" style={{ color: '#94A3B8' }}>🔒</span>}
                  </span>
                </div>
                <div style={{ fontWeight: 900, fontSize: '1.05rem', color: '#0F172A' }}>{t.topic}</div>
                <div style={{ fontSize: '0.85rem', color: '#475569', marginBottom: 8 }}>
                  👤 {t.teacherName} · จัดโดย <b>{t.organizer}</b>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))', gap: 8, fontSize: '0.85rem', color: '#64748B' }}>
                  <div>📅 {fmtThai(t.startDate)}{t.endDate !== t.startDate && ` - ${fmtThai(t.endDate)}`}</div>
                  <div>📍 {t.location || '-'}</div>
                  {!!t.budget && <div>💰 {t.budget.toLocaleString('th-TH')} บาท</div>}
                </div>
                {t.certificateUrl && (
                  <div style={{ marginTop: 8 }}>
                    <a href={t.certificateUrl} target="_blank" rel="noreferrer"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 4, background: '#FEF3C7', color: '#92400E', padding: '4px 12px', borderRadius: 999, fontSize: '0.78rem', fontWeight: 700, textDecoration: 'none' }}>
                      <Award size={12} /> ดูเกียรติบัตร
                    </a>
                  </div>
                )}
                {t.note && <div style={{ marginTop: 8, fontSize: '0.85rem', color: '#64748B' }}>💬 {t.note}</div>}
              </div>
            ))}
          </div>
        )}

        <datalist id="personnel-names">
          {people.map(p => <option key={p.id} value={p.name}>{p.position || ''}</option>)}
        </datalist>
        {editing && <Editor item={editing} onSave={save} onCancel={() => setEditing(null)} />}
      </main>

      {/* Official A4 Print & Word Export Sheet (TH Sarabun New 16pt, left 3cm right 2cm) */}
      <OfficialDocument className="training-print-doc" style={{ display: 'none' }}>
        <OfficialHeader
          title="แบบรายงานสรุปการอบรมและพัฒนาตนเองของข้าราชการครูและบุคลากรทางการศึกษา (วPA)"
          lines={[
            `${filter ? `ครูผู้เข้าอบรม ${filter}` : 'บุคลากรทุกคน'}${yearFilter ? `   ปีการศึกษา ${yearFilter}` : ''}   รวม ${filtered.length} รายการ (${totalHours} ชั่วโมง)`,
          ]}
        />

        {teacherSummary.length > 0 && (
          <>
            <div className="official-section-title">1. สรุปชั่วโมงการพัฒนาตนเองรายบุคคล (เกณฑ์ วPA ไม่น้อยกว่า 20 ชั่วโมง/ปี)</div>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '14pt', marginBottom: 12 }}>
              <thead>
                <tr>
                  <th style={{ ...officialTh, width: '7%' }}>ที่</th>
                  <th style={{ ...officialTh, width: '38%' }}>ชื่อ - นามสกุล</th>
                  <th style={{ ...officialTh, width: '15%' }}>จำนวนครั้ง</th>
                  <th style={{ ...officialTh, width: '18%' }}>ชั่วโมงสะสม</th>
                  <th style={{ ...officialTh, width: '22%' }}>ผลการประเมินเกณฑ์ วPA</th>
                </tr>
              </thead>
              <tbody>
                {teacherSummary.map((t, i) => (
                  <tr key={t.name}>
                    <td style={officialTd}>{i + 1}</td>
                    <td style={officialTdLeft}>{t.name}</td>
                    <td style={officialTd}>{t.count}</td>
                    <td style={{ ...officialTd, fontWeight: 700 }}>{t.totalHours} ชม.</td>
                    <td className={t.totalHours >= 20 ? 'shade' : undefined} style={{ ...officialTd, background: t.totalHours >= 20 ? SHADE : undefined }}>
                      {t.totalHours >= 20 ? 'ผ่านเกณฑ์ (≥ 20 ชม.)' : `ขาดอีก ${20 - t.totalHours} ชม.`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}

        <div className="official-section-title">2. รายละเอียดการเข้ารับการอบรม / พัฒนาตนเอง</div>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13.5pt' }}>
          <thead>
            <tr>
              <th style={{ ...officialTh, width: '6%' }}>ที่</th>
              <th style={{ ...officialTh, width: '18%' }}>วัน/เดือน/ปี</th>
              <th style={{ ...officialTh, width: '20%' }}>ชื่อครู</th>
              <th style={{ ...officialTh, width: '28%' }}>หลักสูตร / หัวข้ออบรม</th>
              <th style={{ ...officialTh, width: '18%' }}>หน่วยงานที่จัด</th>
              <th style={{ ...officialTh, width: '10%' }}>ชั่วโมง</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr><td colSpan={6} style={{ ...officialTd, padding: 14 }}>ยังไม่มีข้อมูลการอบรม</td></tr>
            ) : filtered.map((t, i) => (
              <tr key={t.id}>
                <td style={officialTd}>{i + 1}</td>
                <td style={officialTd}>{fmtThai(t.startDate)}{t.endDate && t.endDate !== t.startDate ? ` - ${fmtThai(t.endDate)}` : ''}</td>
                <td style={officialTdLeft}>{t.teacherName}</td>
                <td style={officialTdLeft}>{t.topic}</td>
                <td style={officialTdLeft}>{t.organizer || '-'}</td>
                <td style={officialTd}>{t.hours}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <SignatureBlock signers={[
          { role: 'ผู้รายงาน', name: userName || '', position: 'ผู้สรุปรายงาน' },
          DIRECTOR_SIGNER,
        ]} />
      </OfficialDocument>

      <style>{`
        @media print {
          @page { size: A4 portrait; margin: 20mm 20mm 20mm 30mm; }
          body { background: white !important; }
          .no-print { display: none !important; }
          .training-print-doc { display: block !important; }
        }
      `}</style>
    </div>
  );
}

function Editor({ item, onSave, onCancel }: { item: TrainingRecord; onSave: (t: TrainingRecord) => void; onCancel: () => void }) {
  const [t, setT] = useState(item);
  return (
    <div onClick={onCancel} style={modalBg}>
      <div onClick={e => e.stopPropagation()} style={modalBox}>
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 12 }}>
          <h5 style={{ margin: 0, fontWeight: 900, flex: 1 }}>✏️ ข้อมูลการอบรม</h5>
          <button onClick={onCancel} style={{ background: 'none', border: 'none', cursor: 'pointer' }}><X size={22} /></button>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2,1fr)', gap: 10 }}>
          <div><label style={lbl}>ชื่อครู *</label><input list="personnel-names" value={t.teacherName} onChange={e => setT({ ...t, teacherName: e.target.value })} style={inp} /></div>
          <div><label style={lbl}>ประเภท</label>
            <select value={t.category} onChange={e => setT({ ...t, category: e.target.value as any })} style={inp}>
              {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div style={{ gridColumn: '1 / -1' }}>
            <label style={lbl}>หัวข้อการอบรม *</label>
            <input value={t.topic} onChange={e => setT({ ...t, topic: e.target.value })} style={inp} />
          </div>
          <div><label style={lbl}>หน่วยงานจัดการอบรม *</label><input value={t.organizer} onChange={e => setT({ ...t, organizer: e.target.value })} style={inp} /></div>
          <div><label style={lbl}>สถานที่</label><input value={t.location} onChange={e => setT({ ...t, location: e.target.value })} style={inp} /></div>
          <div><label style={lbl}>วันที่เริ่ม *</label><input type="date" value={t.startDate} onChange={e => setT({ ...t, startDate: e.target.value })} style={inp} /></div>
          <div><label style={lbl}>วันที่สิ้นสุด *</label><input type="date" value={t.endDate} onChange={e => setT({ ...t, endDate: e.target.value })} style={inp} /></div>
          <div><label style={lbl}>จำนวนชั่วโมง *</label><input type="number" value={t.hours} onChange={e => setT({ ...t, hours: Number(e.target.value) || 0 })} style={inp} /></div>
          <div><label style={lbl}>งบประมาณ (บาท)</label><input type="number" value={t.budget || ''} onChange={e => setT({ ...t, budget: Number(e.target.value) || 0 })} style={inp} /></div>
          <div style={{ gridColumn: '1 / -1' }}>
            <label style={lbl}>ลิงก์เกียรติบัตร (Google Drive)</label>
            <input value={t.certificateUrl || ''} onChange={e => setT({ ...t, certificateUrl: e.target.value })} placeholder="https://drive.google.com/..." style={inp} />
          </div>
          <div style={{ gridColumn: '1 / -1' }}>
            <label style={lbl}>หมายเหตุ</label>
            <textarea value={t.note || ''} onChange={e => setT({ ...t, note: e.target.value })} rows={2} style={{ ...inp, resize: 'vertical' }} />
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 16, justifyContent: 'flex-end' }}>
          <button onClick={onCancel} style={btnSecondary}>ยกเลิก</button>
          <button onClick={() => onSave(t)} disabled={!t.teacherName || !t.topic || !t.organizer}
            style={{ ...btnPrimary, opacity: (!t.teacherName || !t.topic || !t.organizer) ? 0.4 : 1 }}>
            <Save size={14} /> บันทึก
          </button>
        </div>
      </div>
    </div>
  );
}

const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const fmtThai = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); const months = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.']; return `${d} ${months[m - 1]} ${y + 543}`; };
const catColor = (c: TrainingRecord['category']) => ({ 'PA': '#3B82F6', 'วPA': '#A855F7', 'พัฒนาวิชาชีพ': '#10B981', 'IT': '#F59E0B', 'อื่น ๆ': '#64748B' }[c] || '#64748B');

function Stat({ label, value, color }: { label: string; value: number; color: string }) {
  return <div style={{ background: 'white', padding: '10px 14px', borderRadius: 10, textAlign: 'center', borderTop: `3px solid ${color}` }}>
    <div style={{ fontSize: '1.6rem', fontWeight: 900, color }}>{value}</div>
    <div style={{ fontSize: '0.78rem', color: '#64748B', fontWeight: 700 }}>{label}</div>
  </div>;
}
function Empty({ msg }: { msg: string }) {
  return <div style={{ background: 'white', padding: '3rem', textAlign: 'center', color: '#94A3B8', borderRadius: 12 }}>{msg}</div>;
}

const lnk: React.CSSProperties = { color: 'white', display: 'inline-flex', alignItems: 'center', gap: 4, textDecoration: 'none', fontSize: '0.85rem', opacity: 0.9 };
const inp: React.CSSProperties = { width: '100%', padding: '8px 12px', borderRadius: 8, border: '1px solid #E2E8F0', fontSize: '0.9rem' };
const lbl: React.CSSProperties = { display: 'block', fontSize: '0.78rem', color: '#64748B', marginBottom: 4, fontWeight: 700 };
const btnPrimary: React.CSSProperties = { background: BRAND, color: 'white', border: 'none', borderRadius: 8, padding: '8px 14px', fontWeight: 800, fontSize: '0.85rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 };
const btnSecondary: React.CSSProperties = { background: 'white', color: '#475569', border: '1px solid #E2E8F0', borderRadius: 8, padding: '8px 14px', fontWeight: 700, fontSize: '0.85rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 };
const btnSm: React.CSSProperties = { background: '#F1F5F9', border: 'none', borderRadius: 6, padding: '6px 10px', fontSize: '0.78rem', fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4, color: '#475569' };
const btnLogout: React.CSSProperties = { background: 'rgba(255,255,255,0.2)', color: 'white', border: '1px solid rgba(255,255,255,0.4)', padding: '6px 12px', borderRadius: 8, fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4 };
const modalBg: React.CSSProperties = { position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' };
const modalBox: React.CSSProperties = { background: 'white', borderRadius: 16, maxWidth: 700, width: '100%', maxHeight: '90vh', overflow: 'auto', padding: '1.5rem' };
