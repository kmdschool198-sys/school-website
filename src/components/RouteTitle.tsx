import { useEffect } from 'react';
import { matchPath, useLocation } from 'react-router-dom';
import { pageContent } from '../data/pageContent';
import { SCHOOL_NAME } from '../config/siteLinks';

const DEFAULT_DESCRIPTION = `เว็บไซต์${SCHOOL_NAME} ข่าวสาร ตารางเรียน ระบบครู และบริการออนไลน์ของโรงเรียน`;

const staticTitles: Record<string, string> = {
  '/': 'หน้าแรก',
  '/admin': 'ระบบผู้ดูแล',
  '/calendar': 'ปฏิทินโรงเรียน',
  '/attendance': 'ระบบเช็คชื่อนักเรียน',
  '/results': 'ประกาศผลสอบ',
  '/privacy': 'นโยบายความเป็นส่วนตัว',
  '/club-attendance': 'เช็คชื่อชุมนุมและลูกเสือ',
  '/teacher-hub': 'ศูนย์รวมระบบครู',
  '/milk-report': 'รายงานการดื่มนม',
  '/body-metrics': 'น้ำหนัก ส่วนสูง และ BMI',
  '/saving': 'ระบบออมเงิน',
  '/print-body-metrics': 'พิมพ์ฟอร์มน้ำหนักส่วนสูง',
  '/print-club': 'พิมพ์ฟอร์มชุมนุม',
  '/manage-clubs': 'จัดการชุมนุม',
  '/manage-roster': 'จัดการรายชื่อนักเรียน',
  '/brush-log': 'บันทึกการแปรงฟัน',
  '/milk-brush-report': 'รายงานนมและแปรงฟัน',
  '/class-dashboard': 'แดชบอร์ดรายชั้นเรียน',
  '/school-stats-report': 'รายงานสถิติประจำเดือน',
  '/homeroom': 'บันทึกกิจกรรมโฮมรูม',
  '/school-calendar': 'ปฏิทินการศึกษา',
  '/porpor6': 'พิมพ์สมุดพก ปพ.6 (ครูประจำชั้น)',
  '/academic-summary': 'สรุปผลสัมฤทธิ์ทางการเรียน 8 กลุ่มสาระฯ',
  '/remedial': 'บันทึกผลการแก้ตัว (งานทะเบียน/วัดผล)',
  '/student-record': 'ผลการเรียนรายบุคคล',
  '/porpor5': 'บันทึกคะแนนรายวิชา ปพ.5',
  '/print-hub': 'ศูนย์รวมการพิมพ์ (Print Hub)',
  '/behavior': 'ระบบคะแนนความประพฤติ (กิจการนักเรียน)',
  '/lunch': 'โครงการอาหารกลางวันนักเรียน',
  '/duty': 'ระบบเวรประจำวันและเขตพื้นที่ความสะอาด',
  '/lunch-duty': 'โครงการอาหารกลางวันนักเรียน',
  '/janitor-tasks': 'ระบบตรวจสอบการปฏิบัติงานนักการภารโรง',
  '/janitor-duty': 'ตารางเวรและรายงานนักการภารโรง',
  '/executive': 'แดชบอร์ดผู้บริหาร',
  '/home-visit': 'ระบบบันทึกการเยี่ยมบ้านนักเรียน',
  '/supervision': 'การนิเทศภายในรายบุคคล',
  '/procurement': 'ระบบงานพัสดุและจัดซื้อจัดจ้าง',
  '/supplies': 'ระบบงานพัสดุและจัดซื้อจัดจ้าง',
  '/timetable': 'ตารางเรียนและตารางสอน',
  '/print-homeroom': 'พิมพ์บันทึกกิจกรรมโฮมรูม',
};

const printFormTitles: Record<string, string> = {
  attendance: 'พิมพ์ฟอร์มเช็คชื่อ',
  milk: 'พิมพ์ฟอร์มดื่มนม',
  brush: 'พิมพ์ฟอร์มแปรงฟัน',
  lunch: 'พิมพ์ฟอร์มอาหารกลางวัน',
  duty: 'พิมพ์ฟอร์มเวรทำความสะอาด',
};

export default function RouteTitle() {
  const location = useLocation();

  useEffect(() => {
    const sectionTitle = getSectionTitle(location.pathname);
    const fullTitle = sectionTitle ? `${sectionTitle} - ${SCHOOL_NAME}` : `${SCHOOL_NAME} - Modern Learning Portal`;
    document.title = fullTitle;
    updateMeta('description', DEFAULT_DESCRIPTION);
    updateMetaProperty('og:title', fullTitle);
    updateMetaProperty('og:description', DEFAULT_DESCRIPTION);
    updateMetaProperty('og:type', 'website');
    updateMetaProperty('og:url', window.location.href);
  }, [location.pathname]);

  return null;
}

function getSectionTitle(pathname: string) {
  if (staticTitles[pathname]) return staticTitles[pathname];

  const printMatch = matchPath('/print-form/:type', pathname);
  if (printMatch?.params.type) {
    return printFormTitles[printMatch.params.type] || 'พิมพ์แบบฟอร์ม';
  }

  const pageMatch = matchPath('/page/:slug', pathname);
  if (pageMatch?.params.slug) {
    return pageContent[pageMatch.params.slug]?.title || 'เนื้อหาโรงเรียน';
  }

  const personnelMatch = matchPath('/personnel/:slug', pathname);
  if (personnelMatch?.params.slug) {
    return pageContent[personnelMatch.params.slug]?.title || 'บุคลากร';
  }

  return 'ไม่พบหน้า';
}

function updateMeta(name: string, content: string) {
  let meta = document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`);
  if (!meta) {
    meta = document.createElement('meta');
    meta.name = name;
    document.head.appendChild(meta);
  }
  meta.content = content;
}

function updateMetaProperty(property: string, content: string) {
  let meta = document.querySelector<HTMLMetaElement>(`meta[property="${property}"]`);
  if (!meta) {
    meta = document.createElement('meta');
    meta.setAttribute('property', property);
    document.head.appendChild(meta);
  }
  meta.content = content;
}
