import { useState, useEffect, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  Home, Printer, CheckSquare, School, Users, Coffee, Smile, Wallet,
  BookOpen, BarChart2, FileText, Heart, Calendar, Settings, LogOut,
  Menu, X, Clock, ChevronRight, Globe, FileCheck, Utensils, ClipboardCheck, ShieldAlert, ShieldCheck,
  Gauge, House, Wrench, CalendarClock, ClipboardList, Package,
} from 'lucide-react';
import { canManageStaffUsers, canUseWebsiteAdmin, useTeacherAuth, type Role } from '../utils/teacherAuth';
import { SCHOOL_NAME } from '../config/siteLinks';

type NavAccess = 'all' | 'admin' | 'websiteAdmin';

interface NavItem {
  to: string;
  label: string;
  icon: ReactNode;
  highlightColor?: string;
  badge?: string;
  access?: NavAccess;
}

function canSeeNavItem(access: NavAccess | undefined, role: Role): boolean {
  if (access === 'admin') return canManageStaffUsers(role);
  if (access === 'websiteAdmin') return canUseWebsiteAdmin(role);
  return true;
}

interface NavGroup {
  title?: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    items: [
      { to: '/teacher-hub', label: 'หน้าหลัก (Dashboard)', icon: <Home size={17} />, highlightColor: '#2563EB' },
      { to: '/executive', label: 'แดชบอร์ดผู้บริหาร', icon: <Gauge size={17} />, highlightColor: '#7C3AED' },
      { to: '/print-hub', label: 'ศูนย์รวมการพิมพ์ (One-Stop)', icon: <Printer size={17} />, highlightColor: '#BE123C', badge: 'ครบวงจร' },
      { to: '/attendance', label: 'เช็คชื่อรายวัน', icon: <CheckSquare size={17} />, highlightColor: '#059669' },
    ],
  },
  {
    title: 'งานประจำชั้น & กิจวัตร',
    items: [
      { to: '/lunch', label: 'อาหารกลางวัน (22 บ.)', icon: <Utensils size={17} />, highlightColor: '#EA580C' },
      { to: '/duty', label: 'เวรประจำวัน & เขตพื้นที่', icon: <ClipboardCheck size={17} />, highlightColor: '#059669' },
      { to: '/homeroom', label: 'กิจกรรมโฮมรูม', icon: <School size={17} /> },
      { to: '/milk-report', label: 'บันทึกการดื่มนม', icon: <Coffee size={17} /> },
      { to: '/brush-log', label: 'บันทึกการแปรงฟัน', icon: <Smile size={17} /> },
      { to: '/saving', label: 'ระบบออมทรัพย์', icon: <Wallet size={17} /> },
      { to: '/club-attendance', label: 'กิจกรรมชุมนุม', icon: <Users size={17} /> },
      { to: '/manage-clubs', label: 'จัดการชุมนุม', icon: <Settings size={17} />, access: 'admin' },
    ],
  },
  {
    title: 'งานวัดผล (ปพ.5 / ปพ.6)',
    items: [
      { to: '/porpor6', label: 'พิมพ์ ปพ.6 (ครูประจำชั้น)', icon: <FileText size={17} />, highlightColor: '#DC2626', badge: 'A4' },
      { to: '/porpor5', label: 'วิชาที่ฉันสอน (ปพ.5)', icon: <BookOpen size={17} />, highlightColor: '#0284C7' },
      { to: '/academic-summary', label: 'สรุปผลสัมฤทธิ์ (8 กลุ่มสาระฯ)', icon: <BarChart2 size={17} />, highlightColor: '#D97706' },
      { to: '/student-record', label: 'ผลการเรียนรายบุคคล (รายปี/ย้อนหลัง)', icon: <FileText size={17} /> },
      { to: '/remedial', label: 'ปิดบันทึกผล & ผลการแก้ตัว', icon: <FileCheck size={17} /> },
    ],
  },
  {
    title: 'งานกิจการนักเรียน',
    items: [
      { to: '/behavior', label: 'คะแนนความประพฤติ & ใบเตือน', icon: <ShieldAlert size={17} />, highlightColor: '#B91C1C', badge: 'ใหม่' },
      { to: '/body-metrics', label: 'ข้อมูลสุขภาพ (BMI)', icon: <Heart size={17} /> },
      { to: '/home-visit', label: 'เยี่ยมบ้านนักเรียน', icon: <House size={17} /> },
      { to: '/class-dashboard', label: 'แดชบอร์ดรายชั้นเรียน', icon: <FileCheck size={17} /> },
      { to: '/manage-roster', label: 'จัดการรายชื่อนักเรียน', icon: <Users size={17} />, access: 'admin' },
      { to: '/school-stats-report', label: 'รายงานสถิติประจำเดือน', icon: <BarChart2 size={17} /> },
    ],
  },
  {
    title: 'งานวิชาการ & บริหาร',
    items: [
      { to: '/procurement', label: 'งานพัสดุ & จัดซื้อจัดจ้าง', icon: <Package size={17} />, highlightColor: '#0F766E', badge: 'ใหม่' },
      { to: '/timetable', label: 'ตารางสอน & จัดสอนแทน', icon: <Calendar size={17} />, highlightColor: '#4F46E5', badge: 'อัจฉริยะ' },
      { to: '/supervision', label: 'การนิเทศภายใน (ผลของฉัน)', icon: <ClipboardList size={17} />, highlightColor: '#7C3AED', badge: 'ใหม่' },
      { to: '/school-calendar', label: 'ปฏิทินการศึกษา', icon: <Calendar size={17} />, access: 'admin' },
      { to: '/janitor-duty', label: 'ตารางเวร & รายงานนักการ', icon: <CalendarClock size={17} /> },
      { to: '/janitor-tasks', label: 'บันทึกงานนักการ (เช้า-บ่าย)', icon: <Wrench size={17} /> },
      { to: '/admin', label: 'จัดการเว็บไซต์ (ผู้ดูแล)', icon: <Settings size={17} />, access: 'websiteAdmin' },
    ],
  },
];

function formatThaiLiveDateTime(d: Date) {
  const days = ['วันอาทิตย์', 'วันจันทร์', 'วันอังคาร', 'วันพุธ', 'วันพฤหัสบดี', 'วันศุกร์', 'วันเสาร์'];
  const months = [
    'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
    'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม',
  ];
  const dayName = days[d.getDay()];
  const dateNum = d.getDate();
  const monthName = months[d.getMonth()];
  const buddhistYear = d.getFullYear() + 543;
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return {
    datePart: `${dayName}ที่ ${dateNum} ${monthName} ${buddhistYear}`,
    timePart: `${hh}:${mm}:${ss} น.`,
  };
}

export default function SmartSchoolLayout({
  children,
  pageTitle = 'ระบบบริหารจัดการโรงเรียน',
}: {
  children: ReactNode;
  pageTitle?: string;
}) {
  const auth = useTeacherAuth();
  const location = useLocation();
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 960 : false
  );
  const [isNarrow, setIsNarrow] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false
  );
  const [sidebarOpen, setSidebarOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 960 : true
  );
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    const onResize = () => {
      const mobile = window.innerWidth < 960;
      const narrow = window.innerWidth < 768;
      setIsMobile(mobile);
      setIsNarrow(narrow);
      if (mobile) setSidebarOpen(false);
      else setSidebarOpen(true);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    if (!isMobile || !sidebarOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSidebarOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isMobile, sidebarOpen]);

  const { datePart, timePart } = formatThaiLiveDateTime(now);
  const userInitial = (auth.name || 'ครู').trim().charAt(0);

  return (
    <div style={{ display: 'flex', minHeight: '100vh', background: '#F8FAFC', fontFamily: 'inherit', position: 'relative' }}>
      {/* Mobile Backdrop Overlay */}
      {isMobile && sidebarOpen && (
        <div
          className="no-print"
          onClick={() => setSidebarOpen(false)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.55)',
            backdropFilter: 'blur(2px)',
            zIndex: 45,
          }}
        />
      )}

      {/* Left Dark Sidebar */}
      <aside
        className="no-print"
        aria-hidden={!sidebarOpen}
        style={{
          position: isMobile ? 'fixed' : 'sticky',
          top: 0,
          left: 0,
          height: '100vh',
          width: sidebarOpen ? 260 : 0,
          minWidth: sidebarOpen ? 260 : 0,
          background: 'linear-gradient(180deg, #0F172A 0%, #1E293B 100%)',
          color: '#E2E8F0',
          transition: 'width 0.22s ease, min-width 0.22s ease',
          overflowX: 'hidden',
          overflowY: 'auto',
          display: isMobile && !sidebarOpen ? 'none' : 'flex',
          visibility: sidebarOpen ? 'visible' : 'hidden',
          pointerEvents: sidebarOpen ? 'auto' : 'none',
          flexDirection: 'column',
          boxShadow: sidebarOpen ? '4px 0 24px rgba(15,23,42,0.22)' : 'none',
          zIndex: 50,
        }}
      >
        {/* Brand Top */}
        <div style={{
          padding: '16px 16px 14px',
          borderBottom: '1px solid rgba(255,255,255,0.08)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
        }}>
          <Link
            to="/teacher-hub"
            style={{ display: 'flex', alignItems: 'center', gap: 10, textDecoration: 'none', overflow: 'hidden' }}
          >
            <img
              src={`${import.meta.env.BASE_URL}images/school-logo.png`}
              alt={`ตรา${SCHOOL_NAME}`}
              style={{
                width: 38, height: 38, borderRadius: 10,
                background: '#FFFFFF', padding: 2, objectFit: 'contain', flexShrink: 0,
              }}
            />
            <div style={{ overflow: 'hidden' }}>
              <div style={{ fontWeight: 900, fontSize: '0.92rem', color: '#FFFFFF', letterSpacing: 0.4, whiteSpace: 'nowrap' }}>
                SMART SCHOOL OS
              </div>
              <div style={{ fontSize: '0.73rem', color: '#FDBA74', fontWeight: 700, whiteSpace: 'nowrap' }}>
                {SCHOOL_NAME}
              </div>
            </div>
          </Link>

          {isMobile && (
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              aria-label="ปิดแถบเมนู"
              style={{
                background: 'rgba(255,255,255,0.1)', border: 'none', color: '#FFF',
                borderRadius: 8, width: 36, height: 36, minWidth: 36, minHeight: 36, cursor: 'pointer',
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              }}
            >
              <X size={18} />
            </button>
          )}
        </div>

        {/* Compact Mobile Sidebar Info: User + Live Date/Time */}
        {isNarrow && (
          <div style={{
            padding: '10px 14px',
            borderBottom: '1px solid rgba(255,255,255,0.08)',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            fontSize: '0.74rem',
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#F8FAFC', fontWeight: 800 }}>
              <span style={{
                width: 24, height: 24, borderRadius: '50%',
                background: '#2563EB', color: '#FFFFFF',
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                fontSize: '0.74rem', flexShrink: 0,
              }}>
                {userInitial}
              </span>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {auth.name || 'ครูผู้สอน'}
              </span>
            </div>
            <div style={{
              display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6,
              padding: '5px 8px', borderRadius: 8, background: 'rgba(255,255,255,0.06)',
              color: '#CBD5E1', fontWeight: 700,
            }}>
              <span>📅 {datePart}</span>
              <span style={{ color: '#FCA5A5', display: 'inline-flex', alignItems: 'center', gap: 3, whiteSpace: 'nowrap' }}>
                <Clock size={12} /> {timePart}
              </span>
            </div>
          </div>
        )}

        {/* Navigation Groups */}
        <nav style={{ padding: '10px 10px 18px', flex: 1 }}>
          {NAV_GROUPS.map(grp => ({
            ...grp,
            items: grp.items.filter(item => canSeeNavItem(item.access, auth.role)),
          }))
            .filter(grp => grp.items.length > 0)
            .map((grp, gIdx) => (
            <div key={gIdx} style={{ marginBottom: 12 }}>
              {grp.title && (
                <div style={{
                  fontSize: '0.68rem',
                  fontWeight: 800,
                  color: '#94A3B8',
                  padding: '8px 10px 4px',
                  letterSpacing: 0.5,
                  textTransform: 'uppercase',
                }}>
                  {grp.title}
                </div>
              )}
              {grp.items.map(item => {
                const active = location.pathname === item.to;
                const activeBg = item.highlightColor || '#0284C7';
                const itemLabel =
                  item.to === '/supervision' && canManageStaffUsers(auth.role)
                    ? 'การนิเทศภายใน'
                    : item.label;
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    onClick={() => { if (isMobile) setSidebarOpen(false); }}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      padding: '9px 12px',
                      marginBottom: 3,
                      borderRadius: 10,
                      textDecoration: 'none',
                      fontSize: '0.83rem',
                      fontWeight: active ? 800 : 600,
                      color: active ? '#FFFFFF' : '#CBD5E1',
                      background: active ? activeBg : 'transparent',
                      boxShadow: active ? `0 4px 12px ${activeBg}44` : 'none',
                      transition: 'background 0.15s, color 0.15s',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    <span style={{ display: 'inline-flex', color: active ? '#FFFFFF' : '#94A3B8' }}>
                      {item.icon}
                    </span>
                    <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {itemLabel}
                    </span>
                    {item.badge && (
                      <span style={{
                        fontSize: '0.62rem',
                        fontWeight: 900,
                        padding: '1px 6px',
                        borderRadius: 999,
                        background: active ? 'rgba(255,255,255,0.22)' : 'rgba(251,146,60,0.2)',
                        color: active ? '#FFFFFF' : '#FDBA74',
                      }}>
                        {item.badge}
                      </span>
                    )}
                    {!active && !item.badge && <ChevronRight size={13} style={{ opacity: 0.3 }} />}
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>

        {/* Bottom Database Protection Status & Website Link */}
        <div style={{ padding: '12px', borderTop: '1px solid rgba(255,255,255,0.08)', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{
            display: 'flex', alignItems: 'center', gap: 8, padding: '7px 10px',
            borderRadius: 8, background: 'rgba(16,185,129,0.12)', border: '1px solid rgba(16,185,129,0.25)',
            color: '#A7F3D0', fontSize: '0.72rem', fontWeight: 700,
          }}>
            <ShieldCheck size={15} color="#34D399" style={{ flexShrink: 0 }} />
            <span>ฐานข้อมูลหลักปลอดภัย (ป้องกันการลบข้อมูล)</span>
          </div>
          <Link
            to="/"
            style={{
              display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px',
              borderRadius: 8, background: 'rgba(255,255,255,0.06)', color: '#E2E8F0',
              textDecoration: 'none', fontSize: '0.78rem', fontWeight: 700,
            }}
          >
            <Globe size={15} color="#38BDF8" /> กลับหน้าเว็บไซต์หลักโรงเรียน
          </Link>
        </div>
      </aside>

      {/* Main Content Area */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
        {/* Top Live Header Bar */}
        <header
          className="no-print smart-school-header"
          style={{
            background: '#FFFFFF',
            borderBottom: '1px solid #E2E8F0',
            padding: isNarrow ? '6px 10px' : '10px 20px',
            display: 'flex',
            alignItems: 'center',
            gap: isNarrow ? 8 : 12,
            flexWrap: isNarrow ? 'nowrap' : 'wrap',
            boxShadow: '0 1px 4px rgba(15,23,42,0.04)',
            position: 'sticky',
            top: 0,
            zIndex: 30,
          }}
        >
          <button
            type="button"
            onClick={() => setSidebarOpen(o => !o)}
            aria-label="เปิด/ปิดแถบเมนู"
            aria-expanded={sidebarOpen}
            style={{
              background: '#F8FAFC', border: '1px solid #CBD5E1', borderRadius: 8,
              width: isNarrow ? 40 : 36, height: isNarrow ? 40 : 36,
              flexShrink: 0, display: 'inline-flex', alignItems: 'center',
              justifyContent: 'center', cursor: 'pointer', color: '#1E293B',
            }}
            title="เปิด/ปิดแถบเมนู"
          >
            <Menu size={18} />
          </button>

          <div
            title={pageTitle}
            style={{
              fontWeight: 900,
              fontSize: isNarrow ? '0.92rem' : '1.02rem',
              color: '#0F172A',
              flex: isNarrow ? '1 1 auto' : '0 1 auto',
              minWidth: 0,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {pageTitle}
          </div>

          {/* Live Date & Clock Pill (hidden on <768px; moved into sidebar) */}
          {!isNarrow && (
            <div
              className="smart-school-header-clock"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                padding: '5px 12px',
                background: '#F8FAFC',
                border: '1px solid #E2E8F0',
                borderRadius: 8,
                fontSize: '0.78rem',
                fontWeight: 700,
                color: '#475569',
              }}
            >
              <span style={{ color: '#0284C7' }}>📅 {datePart}</span>
              <span style={{ color: '#CBD5E1' }}>|</span>
              <span style={{ color: '#DC2626', display: 'inline-flex', alignItems: 'center', gap: 4, fontWeight: 800 }}>
                <Clock size={13} /> {timePart}
              </span>
            </div>
          )}

          {/* Right User / Online Status */}
          <div style={{ marginLeft: isNarrow ? 0 : 'auto', display: 'flex', alignItems: 'center', gap: isNarrow ? 6 : 10, flexShrink: 0 }}>
            <span
              role="status"
              aria-live="polite"
              title={isOnline ? 'เชื่อมต่ออินเทอร์เน็ตปกติ' : 'ออฟไลน์ — ข้อมูลจะรอซิงค์เมื่อกลับมาเชื่อมต่อ'}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                fontSize: isNarrow ? '0.7rem' : '0.75rem',
                fontWeight: 800,
                color: isOnline ? '#15803D' : '#B91C1C',
                background: isOnline ? '#DCFCE7' : '#FEE2E2',
                border: `1px solid ${isOnline ? '#BBF7D0' : '#FECACA'}`,
                padding: isNarrow ? '3px 7px' : '4px 10px',
                borderRadius: 999,
                whiteSpace: 'nowrap',
              }}
            >
              {isOnline ? '🟢 ออนไลน์' : '🔴 ออฟไลน์ (รอซิงค์)'}
            </span>

            {!isNarrow && (
              <div
                className="smart-school-header-username"
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 8,
                  padding: '4px 10px 4px 4px', borderRadius: 999,
                  background: '#EFF6FF', border: '1px solid #BFDBFE',
                }}
              >
                <div style={{
                  width: 26, height: 26, borderRadius: '50%',
                  background: '#2563EB', color: 'white',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  fontWeight: 900, fontSize: '0.78rem',
                }}>
                  {userInitial}
                </div>
                <span style={{ fontSize: '0.78rem', fontWeight: 800, color: '#1E3A8A' }}>
                  {auth.name || 'ครูผู้สอน'}
                </span>
              </div>
            )}

            {auth.authed && (
              <button
                type="button"
                onClick={auth.logout}
                aria-label="ออกจากระบบ"
                style={{
                  background: '#FEF2F2', color: '#DC2626', border: '1px solid #FECACA',
                  borderRadius: 8, padding: isNarrow ? '6px 8px' : '6px 10px',
                  fontSize: '0.76rem', fontWeight: 800,
                  cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4,
                  whiteSpace: 'nowrap',
                }}
              >
                <LogOut size={14} /> ออก
              </button>
            )}
          </div>
        </header>

        {/* Page Body */}
        <main style={{ flex: 1, padding: isMobile ? '14px 12px' : '20px', maxWidth: 1440, width: '100%', margin: '0 auto' }}>
          {children}
        </main>
      </div>
    </div>
  );
}
