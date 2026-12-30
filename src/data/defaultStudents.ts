// Default aggregate student counts only (no individual student PII is imported into public pages)
import { SCHOOL_NAME } from '../config/siteLinks';

export interface DefaultStudentCountRow {
  class: string;
  shortClass: string;
  label: string;
  roomId: string;
  male: number;
  female: number;
  total: number;
  teacher: string;
  note: string;
}

const DEFAULT_ROWS: DefaultStudentCountRow[] = [
  { class: 'อนุบาล 2', shortClass: 'อ.2', label: 'อ.2/1', roomId: 'kg_a2_1', male: 9, female: 3, total: 12, teacher: 'นางสาวณัฐณิชา ภักดี', note: '' },
  { class: 'อนุบาล 3', shortClass: 'อ.3', label: 'อ.3/1', roomId: 'kg_a3_1', male: 6, female: 7, total: 13, teacher: 'นางสาวณัฐณิชา ภักดี', note: '' },
  { class: 'ประถมศึกษาปีที่ 1', shortClass: 'ป.1', label: 'ป.1/1', roomId: 'p1_1', male: 7, female: 6, total: 13, teacher: 'นางสาวธิดารัตน์ แรตสอน', note: '' },
  { class: 'ประถมศึกษาปีที่ 2', shortClass: 'ป.2', label: 'ป.2/1', roomId: 'p2_1', male: 6, female: 3, total: 9, teacher: 'นางสาวธญาภรณ์ คล้ายเพ็ง', note: '' },
  { class: 'ประถมศึกษาปีที่ 3', shortClass: 'ป.3', label: 'ป.3/1', roomId: 'p3_1', male: 6, female: 4, total: 10, teacher: 'นางสาวไอยรดา อาจจีน', note: '' },
  { class: 'ประถมศึกษาปีที่ 4', shortClass: 'ป.4', label: 'ป.4/1', roomId: 'p4_1', male: 11, female: 2, total: 13, teacher: 'นายพีระ เดชะผล', note: '' },
  { class: 'ประถมศึกษาปีที่ 5', shortClass: 'ป.5', label: 'ป.5/1', roomId: 'p5_1', male: 10, female: 6, total: 16, teacher: 'นายนวพานิชณ์ วังคีรี', note: '' },
  { class: 'ประถมศึกษาปีที่ 6', shortClass: 'ป.6', label: 'ป.6/1', roomId: 'p6_1', male: 6, female: 4, total: 10, teacher: 'นางสาวอาริษา ฉิมสุพร, นายพิศุทธิ์ เชาวลิตโรจน์', note: '' },
  { class: 'มัธยมศึกษาปีที่ 1', shortClass: 'ม.1', label: 'ม.1/1', roomId: 'm1_1', male: 6, female: 6, total: 12, teacher: 'นางสาวจิราภา พานชัย, นายอนันตชัย เพ็ชรรี่', note: '' },
  { class: 'มัธยมศึกษาปีที่ 2', shortClass: 'ม.2', label: 'ม.2/1', roomId: 'm2_1', male: 8, female: 6, total: 14, teacher: 'นายอรรถชัย แก้วเอี่ยม', note: '' },
  { class: 'มัธยมศึกษาปีที่ 3', shortClass: 'ม.3', label: 'ม.3/1', roomId: 'm3_1', male: 5, female: 3, total: 8, teacher: 'นางสาวนริศรา ทำจิตรเหมาะ, นายธิติวุฒิ เตยไธสง', note: '' },
];

export const DEFAULT_STUDENTS = {
  title: `สรุปจำนวนนักเรียน${SCHOOL_NAME}`,
  subtitle: 'ข้อมูลตามระบบ DMC ภาคเรียนที่ 1 ปีการศึกษา 2569 (รวม 130 คน · ชาย 80 คน · หญิง 50 คน)',
  rows: DEFAULT_ROWS,
};
