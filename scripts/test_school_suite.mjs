import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

// -------------------------------------------------------------
// Test Suite 1: School Identity & Metadata Verification
// -------------------------------------------------------------
test('Suite 1: School Metadata & Branding Integrity', async (t) => {
  await t.test('siteLinks.ts should contain correct School Name & Affiliation', () => {
    const siteLinksPath = path.join(rootDir, 'src', 'config', 'siteLinks.ts');
    assert.ok(fs.existsSync(siteLinksPath), 'siteLinks.ts exists');

    const content = fs.readFileSync(siteLinksPath, 'utf-8');
    assert.match(content, /SCHOOL_NAME\s*=\s*['"]โรงเรียนบ้านคลองมดแดง['"]/);
    assert.match(content, /SCHOOL_AFFILIATION\s*=\s*['"]สังกัดสำนักงานเขตพื้นที่การศึกษาประถมศึกษากำแพงเพชร เขต 2['"]/);
    assert.match(content, /SCHOOL_ADDRESS\s*=\s*['"]198 หมู่ 3 ตำบลโป่งน้ำร้อน อำเภอคลองลาน จังหวัดกำแพงเพชร 62180['"]/);
    assert.match(content, /SCHOOL_PHONE\s*=\s*['"]0880998990['"]/);
    assert.match(content, /SCHOOL_EMAIL\s*=\s*['"]kmdschool198@gmail.com['"]/);
  });

  await t.test('Name of another school ("บ้านแม่แดดน้อย") must not appear in src code', () => {
    const srcDir = path.join(rootDir, 'src');
    const otherSchool = /แม่แดดน้อย|Mae\s*Daed/i;
    const foundFiles = [];

    function scanDir(dir) {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          scanDir(fullPath);
        } else if (/\.(tsx?|jsx?|json|css|html)$/.test(entry.name)) {
          const text = fs.readFileSync(fullPath, 'utf-8');
          if (otherSchool.test(text)) {
            foundFiles.push(path.relative(rootDir, fullPath));
          }
        }
      }
    }

    scanDir(srcDir);
    assert.deepEqual(foundFiles, [], `Found another school's name in files: ${foundFiles.join(', ')}`);
  });

  // Everything under src/ ships in the public JS bundle; student personal data belongs in
  // Firestore student_details (staff-only), uploaded from private/ by npm run upload:student-details
  await t.test('No student personal data (PDPA) in src code', () => {
    const forbidden = [
      [/["']?citizenId["']?\s*:\s*["']\d{13}["']/, 'citizen ID'],
      [/(?<![.\w])["']?(guardianName|fatherName|motherName)["']?\s*:\s*["'][^"'\-.]{2,}["']/, 'guardian/parent name'],
      [/บ้านเลขที่\s*\S+\s*หมู่/, 'home address'],
      [/["']?disadvantage["']?\s*:\s*["'][^"'\-]{2,}["']/, 'disadvantage status'],
    ];
    const hits = [];
    function scan(dir) {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) scan(fullPath);
        else if (/\.(tsx?|jsx?|json)$/.test(entry.name)) {
          const text = fs.readFileSync(fullPath, 'utf-8');
          for (const [re, label] of forbidden) {
            if (re.test(text)) hits.push(`${path.relative(rootDir, fullPath)} (${label})`);
          }
        }
      }
    }
    scan(path.join(rootDir, 'src'));
    assert.deepEqual(hits, [], `Student personal data found in src: ${hits.join(', ')}`);
  });
});

// -------------------------------------------------------------
// Test Suite 2: Excel & Thai Number Paste Parsing Utilities
// -------------------------------------------------------------
test('Suite 2: Excel Paste & Thai Data Extraction', async (t) => {
  const thaiDigits = ['๐', '๑', '๒', '๓', '๔', '๕', '๖', '๗', '๘', '๙'];

  function parseThaiFloat(value) {
    if (value === null || value === undefined) return null;
    let str = String(value).trim();
    if (!str || str === '-' || str === '—' || str === 'ขาด' || str === 'ลา' || str.toLowerCase() === 'n/a') {
      return null;
    }
    str = str.replace(/[๐-๙]/g, d => String(thaiDigits.indexOf(d)));
    str = str.replace(/,/g, '').replace(/฿|บาท|กก\.?|ซม\.?|ครั้ง|วัน|คะแนน|\s+/g, '');
    const match = str.match(/-?\d+(\.\d+)?/);
    if (!match) return null;
    const num = parseFloat(match[0]);
    return (Number.isFinite(num) && !Number.isNaN(num)) ? num : null;
  }

  function parseExcelPaste(text) {
    if (!text || typeof text !== 'string') return [];
    const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const lines = normalized.split('\n');
    while (lines.length > 0 && lines[lines.length - 1].trim() === '') {
      lines.pop();
    }
    return lines.map(line => line.split('\t').map(c => c.trim()));
  }

  await t.test('parseThaiFloat handles standard numerals and Thai numerals', () => {
    assert.strictEqual(parseThaiFloat('100'), 100);
    assert.strictEqual(parseThaiFloat('๑๐๐'), 100);
    assert.strictEqual(parseThaiFloat('๓.๗๕'), 3.75);
    assert.strictEqual(parseThaiFloat('๑,๒๕๐.๕๐'), 1250.5);
  });

  await t.test('parseThaiFloat strips units (บาท, กก, ซม, etc.) correctly', () => {
    assert.strictEqual(parseThaiFloat('๕๐ บาท'), 50);
    assert.strictEqual(parseThaiFloat('42.5 กก.'), 42.5);
    assert.strictEqual(parseThaiFloat('๑๔๕.๐ ซม.'), 145);
    assert.strictEqual(parseThaiFloat('฿ 2,500'), 2500);
  });

  await t.test('parseThaiFloat handles absent / invalid values gracefully', () => {
    assert.strictEqual(parseThaiFloat('-'), null);
    assert.strictEqual(parseThaiFloat('—'), null);
    assert.strictEqual(parseThaiFloat('ขาด'), null);
    assert.strictEqual(parseThaiFloat('ลา'), null);
    assert.strictEqual(parseThaiFloat('N/A'), null);
    assert.strictEqual(parseThaiFloat(''), null);
  });

  await t.test('parseExcelPaste splits tab-delimited cells and lines', () => {
    const raw = "1\tสมชาย\t85\n2\tสมหญิง\t92\n";
    const matrix = parseExcelPaste(raw);
    assert.strictEqual(matrix.length, 2);
    assert.deepEqual(matrix[0], ['1', 'สมชาย', '85']);
    assert.deepEqual(matrix[1], ['2', 'สมหญิง', '92']);
  });
});

// -------------------------------------------------------------
// Test Suite 3: Academic GPA, Credits & Ranking Calculations
// -------------------------------------------------------------
test('Suite 3: Academic Core Logic & Evaluation', async (t) => {
  function scoreToGrade(score) {
    if (score >= 80) return 4;
    if (score >= 75) return 3.5;
    if (score >= 70) return 3;
    if (score >= 65) return 2.5;
    if (score >= 60) return 2;
    if (score >= 55) return 1.5;
    if (score >= 50) return 1;
    return 0;
  }

  function calculateGPA(subjects) {
    let totalGradePoints = 0;
    let totalCredits = 0;
    for (const sub of subjects) {
      if (typeof sub.grade === 'number' && !isNaN(sub.grade)) {
        totalGradePoints += sub.grade * sub.credits;
        totalCredits += sub.credits;
      }
    }
    return totalCredits > 0 ? parseFloat((totalGradePoints / totalCredits).toFixed(2)) : 0;
  }

  function calculateRanks(students) {
    // Sort descending by GPA
    const sorted = [...students].sort((a, b) => b.gpa - a.gpa);
    let currentRank = 1;
    return sorted.map((student, idx) => {
      if (idx > 0 && student.gpa < sorted[idx - 1].gpa) {
        currentRank = idx + 1;
      }
      return { ...student, rank: currentRank };
    });
  }

  await t.test('scoreToGrade converts Thai 8-level grading scale accurately', () => {
    assert.strictEqual(scoreToGrade(100), 4);
    assert.strictEqual(scoreToGrade(80), 4);
    assert.strictEqual(scoreToGrade(79), 3.5);
    assert.strictEqual(scoreToGrade(75), 3.5);
    assert.strictEqual(scoreToGrade(74), 3);
    assert.strictEqual(scoreToGrade(70), 3);
    assert.strictEqual(scoreToGrade(65), 2.5);
    assert.strictEqual(scoreToGrade(60), 2);
    assert.strictEqual(scoreToGrade(55), 1.5);
    assert.strictEqual(scoreToGrade(50), 1);
    assert.strictEqual(scoreToGrade(49), 0);
  });

  await t.test('calculateGPA calculates credit-weighted average accurately', () => {
    const subjects = [
      { name: 'ไทย', credits: 1.5, grade: 4 },     // 6.0
      { name: 'คณิต', credits: 1.5, grade: 3 },    // 4.5
      { name: 'วิทย์', credits: 1.0, grade: 3.5 }  // 3.5
      // Total points: 14.0 / Total credits: 4.0 = 3.50
    ];
    const gpa = calculateGPA(subjects);
    assert.strictEqual(gpa, 3.5);
  });

  await t.test('calculateRanks assigns tied ranks correctly', () => {
    const list = [
      { id: '1', name: 'ก', gpa: 3.8 },
      { id: '2', name: 'ข', gpa: 3.5 },
      { id: '3', name: 'ค', gpa: 3.8 },
      { id: '4', name: 'ง', gpa: 3.2 }
    ];
    const ranked = calculateRanks(list);
    assert.strictEqual(ranked.find(s => s.id === '1').rank, 1);
    assert.strictEqual(ranked.find(s => s.id === '3').rank, 1);
    assert.strictEqual(ranked.find(s => s.id === '2').rank, 3);
    assert.strictEqual(ranked.find(s => s.id === '4').rank, 4);
  });
});

// -------------------------------------------------------------
// Test Suite 4: Timetable Conflict Detection & Substitute Finding
// -------------------------------------------------------------
test('Suite 4: Timetable & Substitute Teacher Coordination', async (t) => {
  function findTimetableConflicts(schedule) {
    const conflicts = [];
    const map = new Map();
    for (const item of schedule) {
      const key = `${item.day}-${item.period}-${item.teacher}`;
      if (map.has(key)) {
        conflicts.push({
          teacher: item.teacher,
          day: item.day,
          period: item.period,
          firstClass: map.get(key).classId,
          secondClass: item.classId
        });
      } else {
        map.set(key, item);
      }
    }
    return conflicts;
  }

  function getAvailableSubstituteTeachers(allTeachers, schedule, day, period) {
    const busyTeachers = new Set(
      schedule
        .filter(s => s.day === day && s.period === period)
        .map(s => s.teacher)
    );
    return allTeachers.filter(t => !busyTeachers.has(t.name) && !t.onLeave);
  }

  await t.test('findTimetableConflicts detects teacher double booking on same period', () => {
    const testSchedule = [
      { day: 'จันทร์', period: 1, teacher: 'ครูสมชาย', classId: 'p1' },
      { day: 'จันทร์', period: 1, teacher: 'ครูสมชาย', classId: 'p2' },
      { day: 'จันทร์', period: 2, teacher: 'ครูสมหญิง', classId: 'p1' }
    ];
    const conflicts = findTimetableConflicts(testSchedule);
    assert.strictEqual(conflicts.length, 1);
    assert.strictEqual(conflicts[0].teacher, 'ครูสมชาย');
    assert.strictEqual(conflicts[0].period, 1);
  });

  await t.test('getAvailableSubstituteTeachers filters out busy and on-leave teachers', () => {
    const teachers = [
      { name: 'ครูเอ', onLeave: false },
      { name: 'ครูบี', onLeave: false },
      { name: 'ครูซี', onLeave: true },
      { name: 'ครูดี', onLeave: false }
    ];
    const schedule = [
      { day: 'อังคาร', period: 3, teacher: 'ครูเอ', classId: 'p3' }
    ];
    const available = getAvailableSubstituteTeachers(teachers, schedule, 'อังคาร', 3);
    const names = available.map(t => t.name);
    assert.ok(names.includes('ครูบี'));
    assert.ok(names.includes('ครูดี'));
    assert.ok(!names.includes('ครูเอ'), 'Busy teacher should not be available');
    assert.ok(!names.includes('ครูซี'), 'Teacher on leave should not be available');
  });
});

// -------------------------------------------------------------
// Test Suite 5: Attendance Rate & Weighted Aggregation
// -------------------------------------------------------------
test('Suite 5: Attendance Statistics & Aggregation', async (t) => {
  function computeWeightedAttendance(classRecords) {
    let sumPresent = 0;
    let sumChecked = 0;
    for (const rec of classRecords) {
      sumPresent += rec.presentCount;
      sumChecked += rec.totalChecked;
    }
    return sumChecked > 0 ? parseFloat(((sumPresent / sumChecked) * 100).toFixed(1)) : 0;
  }

  await t.test('computes true weighted attendance rate instead of simple unweighted average', () => {
    // Class A has 10 students, 10 present (100%)
    // Class B has 90 students, 45 present (50%)
    // Simple average would be (100 + 50) / 2 = 75% (WRONG)
    // True weighted average = (10 + 45) / (10 + 90) = 55 / 100 = 55.0% (CORRECT)
    const records = [
      { classId: 'p1', presentCount: 10, totalChecked: 10 },
      { classId: 'p2', presentCount: 45, totalChecked: 90 }
    ];
    const rate = computeWeightedAttendance(records);
    assert.strictEqual(rate, 55.0);
  });
});

// -------------------------------------------------------------
// Test Suite 6: Linking records to students
// -------------------------------------------------------------
test('Suite 6: Student record matching', async (t) => {
  const { sameStudent, normalizeThaiName } = await import('../src/utils/studentKey.ts');
  const s = { id: 'student_3206', code: '3206', name: 'เด็กชายสมชาย ใจดี' };

  await t.test('roster id wins when the record has one', () => {
    assert.equal(sameStudent({ studentId: 'student_3206', studentName: 'คนอื่น' }, s), true);
    assert.equal(sameStudent({ studentId: 'student_9999', studentCode: '3206' }, s), false);
  });

  await t.test('older records fall back to code, then to name with prefix changes', () => {
    assert.equal(sameStudent({ studentCode: '3206' }, s), true);
    assert.equal(sameStudent({ studentCode: 'student_3206' }, s), true);
    assert.equal(sameStudent({ studentName: 'นายสมชาย  ใจดี' }, s), true);
    assert.equal(sameStudent({ studentName: 'เด็กชายสมชาย ใจร้าย' }, s), false);
    assert.equal(normalizeThaiName('ด.ญ. สมหญิง  รักเรียน'), 'สมหญิงรักเรียน');
  });
});

// -------------------------------------------------------------
// Test Suite 7: Concurrent score entry must not lose another teacher's work
// -------------------------------------------------------------
test('Suite 7: Score saves are per cell, not whole-school overwrites', async (t) => {
  const { scoreWrite, applyScoreOverrides, mergeWrite } = await import('../src/utils/academicScores.ts');
  const base = [
    { classId: 'm1', subjects: [{ code: 'ว21103', hours: 40 }], students: [{ code: '2536', name: 'ก', scores: {} }] },
    { classId: 'm2', subjects: [{ code: 'ว22103', hours: 40 }], students: [{ code: '2403', name: 'ข', scores: {} }] },
  ];
  const score = (cw, fin) => ({ coursework: cw, finalExam: fin, total: cw + fin, grade: '4', attendedHours: 40, traitScore: 3, readThinkScore: 3 });

  await t.test('two teachers saving different classes at the same time both keep their scores', () => {
    let server = {};
    // both teachers start from the same (empty) server copy, then each saves one cell
    const fromA = scoreWrite('m1', '2536', 'ว21103', score(60, 25));
    const fromB = scoreWrite('m2', '2403', 'ว22103', score(55, 20));
    server = mergeWrite(server, fromA);
    server = mergeWrite(server, fromB);
    const view = applyScoreOverrides(base, server);
    assert.equal(view[0].students[0].scores['ว21103'].total, 85);
    assert.equal(view[1].students[0].scores['ว22103'].total, 75);
  });

  await t.test('a save only contains the edited cell', () => {
    const w = scoreWrite('m1', '2536', 'ว21103', score(60, 25));
    assert.deepEqual(Object.keys(w.scores), ['m1']);
    assert.deepEqual(Object.keys(w.scores.m1), ['2536']);
    assert.deepEqual(Object.keys(w.scores.m1['2536']), ['ว21103']);
  });

  await t.test('scores for a student who is not in the bundled list are kept, not dropped', () => {
    const view = applyScoreOverrides(base, mergeWrite({}, scoreWrite('m1', '9999', 'ว21103', score(50, 10))), {
      m1: [{ code: '9999', name: 'นักเรียนย้ายเข้า' }],
    });
    const added = view[0].students.find(s => s.code === '9999');
    assert.ok(added, 'roster student added to the class');
    assert.equal(added.scores['ว21103'].total, 60);
  });

  await t.test('a student with no score has no grade, not a made-up pass', () => {
    const view = applyScoreOverrides(base, {}, { m1: [{ code: '9999', name: 'นักเรียนย้ายเข้า' }] });
    const added = view[0].students.find(s => s.code === '9999');
    assert.deepEqual(added.scores, {});
  });
});

// -------------------------------------------------------------
// Test Suite 8: Global styles load for every (lazy-loaded) page
// -------------------------------------------------------------
test('Suite 8: Site-wide CSS is imported once, at the entry, in cascade order', () => {
  const main = fs.readFileSync(path.join(rootDir, 'src', 'main.tsx'), 'utf-8');
  const order = ["'./index.css'", "'./App.css'", "'bootstrap/dist/css/bootstrap.min.css'"].map(s => main.indexOf(s));
  assert.ok(order.every(i => i >= 0), 'main.tsx imports index.css, App.css and Bootstrap');
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'index.css, then App.css, then Bootstrap');

  // a CSS import inside a lazy page only loads when that page is opened (e.g. Bootstrap only on /admin)
  const pagesDir = path.join(rootDir, 'src', 'pages');
  const offenders = fs.readdirSync(pagesDir).filter(f => /import\s+['"][^'"]+\.css['"]/.test(fs.readFileSync(path.join(pagesDir, f), 'utf-8')));
  assert.deepEqual(offenders, [], `pages importing CSS: ${offenders.join(', ')}`);
});

// -------------------------------------------------------------
// Test Suite 9: Term start dates match the school calendar
// -------------------------------------------------------------
test('Suite 9: Each term opens on a school day', async () => {
  const { DEFAULT_ACTIVITIES } = await import('../src/data/defaultActivities.ts');
  const openings = DEFAULT_ACTIVITIES.filter(a => a.id.startsWith('d-open-'));
  assert.ok(openings.length >= 2, 'both term openings are listed');
  for (const a of openings) {
    const weekday = new Date(`${a.date}T00:00:00`).getDay();
    assert.ok(weekday >= 1 && weekday <= 5, `${a.title} (${a.date}) falls on a weekend`);
  }
  // ปฏิทินโรงเรียน 2569: 2 พ.ย. 2569 = เปิดเทอมภาคเรียนที่ 2 วันเรียนที่ 1
  assert.equal(openings.find(a => a.id === 'd-open-2-69')?.date, '2026-11-02');
});

// -------------------------------------------------------------
// Test Suite 10: Facebook posts become website news without duplicates
// -------------------------------------------------------------
test('Suite 10: Facebook Page sync maps posts and skips ones already on the site', async () => {
  const { toSitePost, newSitePosts, postKeys, thaiDate, titleFromMessage } = await import('./lib/facebookPosts.mjs');

  // 23:30 UTC is already the next day in Thailand
  assert.equal(thaiDate('2026-11-01T23:30:00+0000'), '2026-11-02');
  assert.equal(titleFromMessage('\n  เปิดภาคเรียนที่ 2/2569  \nรายละเอียด'), 'เปิดภาคเรียนที่ 2/2569');
  assert.ok(titleFromMessage('ก '.repeat(200)).endsWith('…'));
  assert.equal(toSitePost({ id: '1_2', message: '   ', created_time: '2026-11-02T01:00:00+0000' }), null, 'posts without text are skipped');

  // a numeric page id before /posts/ is not a post id
  assert.deepEqual(postKeys('https://www.facebook.com/100064/posts/987654321/'), ['987654321']);
  assert.deepEqual(postKeys('https://www.facebook.com/BnKhlngMddang/posts/pfbid0abcXYZ'), ['pfbid0abcXYZ']);

  const fb = [
    { id: '100064_111111111', message: 'ประชุมผู้ปกครอง 2/2569\nรายละเอียด', created_time: '2026-11-03T02:00:00+0000', permalink_url: 'https://www.facebook.com/100064/posts/pfbidAAA' },
    { id: '100064_222222222', message: 'ตลาดนัดทักษะอาชีพ ประจำภาคเรียน', created_time: '2026-11-06T02:00:00+0000', permalink_url: 'https://www.facebook.com/100064/posts/pfbidBBB' },
    { id: '100064_333333333', message: 'เปิดเทอมภาคเรียนที่ 2/2569 วันเรียนที่ 1', created_time: '2026-11-02T01:00:00+0000', permalink_url: 'https://www.facebook.com/100064/posts/pfbidCCC' },
    { id: '100064_444444444', message: 'กีฬาสีภายใน', created_time: '2026-11-10T01:00:00+0000', permalink_url: 'https://www.facebook.com/100064/posts/pfbidDDD' },
  ];
  const existing = [
    { id: 'fb_100064_111111111', title: 'ประชุมผู้ปกครอง 2/2569', date: '2026-11-03', facebookUrl: 'https://www.facebook.com/100064/posts/pfbidAAA' }, // synced before
    { id: 'manual1', title: 'ตลาดนัดทักษะอาชีพ', date: '2026-11-06', facebookUrl: 'https://www.facebook.com/share/p/xyz/' }, // typed by a teacher, other link
    { id: 'manual2', title: 'x', date: '2026-01-01', facebookUrl: 'https://www.facebook.com/BnKhlngMddang/posts/333333333' }, // same numeric id
  ];
  const added = newSitePosts(fb, existing);
  assert.deepEqual(added.map(p => p.docId), ['fb_100064_444444444']);
  assert.equal(added[0].data.date, '2026-11-10');
  assert.equal(added[0].data.source, 'facebook');
});

test('Suite 11: Facebook sync writes only new posts and never overwrites news', async () => {
  const { syncFacebookPosts } = await import('./lib/facebookPosts.mjs');
  const docs = new Map([
    ['teacher1', { title: 'ข่าวที่ครูลงเอง', date: '2026-10-01', facebookUrl: '' }],
    ['fb_9_100000001', { title: 'โพสต์เก่า', date: '2026-10-20', source: 'facebook', imageUrl: 'https://old.jpg' }],
  ]);
  const calls = [];
  const db = {
    collection: () => ({
      get: async () => ({ docs: [...docs].map(([id, data]) => ({ id, data: () => data })) }),
      doc: id => ({
        create: async data => { if (docs.has(id)) throw new Error('exists'); calls.push(['create', id]); docs.set(id, data); },
        update: async data => { calls.push(['update', id, Object.keys(data).sort().join()]); },
      }),
    }),
  };
  const fetchImpl = async () => ({
    ok: true,
    json: async () => ({ data: [
      { id: '9_100000001', message: 'โพสต์เก่า', created_time: '2026-10-20T01:00:00+0000', permalink_url: 'https://www.facebook.com/9/posts/100000001', full_picture: 'https://new.jpg' },
      { id: '9_100000002', message: 'ข่าวใหม่จากเพจ', created_time: '2026-11-02T01:00:00+0000', permalink_url: 'https://www.facebook.com/9/posts/100000002', full_picture: 'https://p2.jpg' },
    ] }),
  });

  const preview = await syncFacebookPosts({ db, pageId: '9', token: 't', fetchImpl });
  assert.equal(calls.length, 0, 'dry run writes nothing');
  assert.deepEqual(preview.added.map(p => p.id), ['fb_9_100000002']);
  assert.equal(preview.imagesRefreshed, 1);

  await syncFacebookPosts({ db, pageId: '9', token: 't', fetchImpl, write: true });
  assert.deepEqual(calls, [['create', 'fb_9_100000002'], ['update', 'fb_9_100000001', 'imageUrl,syncedAt']]);
  assert.equal(docs.get('teacher1').title, 'ข่าวที่ครูลงเอง', "a teacher's news is untouched");
});

// -------------------------------------------------------------
// Test Suite 12: ประถม and มัธยม are scored differently (แบบ ปพ.5 ของโรงเรียน)
// -------------------------------------------------------------
test('Suite 12: ประถม grades the year (50 + 50), มัธยม grades each semester (100)', async () => {
  const { scoreScheme, scoreFromParts, scorePercents, INITIAL_ACADEMIC_DATA } = await import('../src/data/academicData.ts');

  assert.deepEqual(scoreScheme('ประถม'), { courseworkMax: 35, finalMax: 15, yearly: true, weightLabel: 'น้ำหนัก' });
  assert.deepEqual(scoreScheme('มัธยม'), { courseworkMax: 70, finalMax: 30, yearly: false, weightLabel: 'หน่วยกิต' });

  // มัธยม: one semester out of 100
  assert.deepEqual(scoreFromParts('มัธยม', { coursework: 60, finalExam: 22 }), { total: 82, grade: '4' });
  // ประถม term 1 only: total out of 50 shown, no grade yet
  assert.deepEqual(scoreFromParts('ประถม', { coursework: 30, finalExam: 12 }), { total: 42, grade: '' });
  // ประถม both terms: year total out of 100 graded
  assert.deepEqual(scoreFromParts('ประถม', { coursework: 30, finalExam: 12, term2Coursework: 28, term2FinalExam: 10 }), { total: 80, grade: '4' });
  // ร / มส apply even before term 2
  assert.equal(scoreFromParts('ประถม', { coursework: 30, finalExam: 12 }, 'มส').grade, 'มส');

  assert.deepEqual(scorePercents('ประถม', { coursework: 35, finalExam: 7.5 }), { courseworkPct: 100, finalPct: 50 });
  assert.deepEqual(scorePercents('มัธยม', { coursework: 35, finalExam: 15 }), { courseworkPct: 50, finalPct: 50 });

  // the term maximum holds for every ประถม class, whatever a teacher types in
  for (const cls of INITIAL_ACADEMIC_DATA.filter(c => c.level === 'ประถม')) {
    const sc = scoreScheme(cls.level);
    assert.equal(sc.courseworkMax + sc.finalMax, 50, `${cls.classId} term is out of 50`);
    assert.equal((sc.courseworkMax + sc.finalMax) * 2, 100, `${cls.classId} year is out of 100`);
  }
});

// -------------------------------------------------------------
// Test Suite 13: SGS rules (full marks per indicator, remedial, item levels, activities)
// -------------------------------------------------------------
test('Suite 13: SGS-style assessment rules', async () => {
  const a = await import('../src/utils/assessment.ts');
  const { scoreScheme, calculateStudentGPA, effectiveGrade } = await import('../src/data/academicData.ts');
  const sec = scoreScheme('มัธยม');
  const pri = scoreScheme('ประถม');

  // indicators + midterm must equal the level's coursework share
  const plan = { before: [10, 10, 10], midterm: 20, after: [10, 10], final: 30 };
  assert.deepEqual(a.planErrors(plan, sec), []);
  assert.ok(a.planErrors({ ...plan, midterm: 10 }, sec).some(e => e.includes('ต้องเท่ากับ 70')));
  assert.ok(a.planErrors({ before: [10, 10, 15], midterm: 0, after: [], final: 15 }, pri).length === 0);
  assert.ok(a.planErrors({ ...plan, before: Array(10).fill(1) }, sec).some(e => e.includes('ไม่เกิน 9')));

  // marks never exceed their full mark; coursework is their sum
  const d = a.fitDetail({ before: [12, 7, null], midterm: 25, after: [5] }, plan);
  assert.deepEqual(d, { before: [10, 7, null], midterm: 20, after: [5, null] });
  assert.equal(a.courseworkFromDetail(d), 42);
  assert.equal(a.detailHasMarks(a.fitDetail(undefined, plan)), false);

  // remedial caps: 0 and มส up to 1, ร and เรียนซ้ำ 0-4; the remedial grade counts in GPA
  assert.deepEqual(a.remedialGradeOptions('0', 'แก้ตัว'), ['0', '1']);
  assert.deepEqual(a.remedialGradeOptions('มส', 'แก้ตัว'), ['0', '1']);
  assert.equal(a.remedialGradeOptions('ร', 'แก้ตัว').at(-1), '4');
  assert.equal(a.remedialGradeOptions('0', 'เรียนซ้ำ').at(-1), '4');
  assert.equal(effectiveGrade({ grade: '0', remedial: { grade: '1', type: 'แก้ตัว', date: '2026-11-02', by: 'ครู' } }), '1');
  const subjects = [{ code: 'X', name: 'x', type: 'พื้นฐาน', group: '', credits: 1, hours: 40, teacher: '' }];
  const student = { scores: { X: { grade: '0', remedial: { grade: '1', type: 'แก้ตัว', date: '', by: '' } } } };
  assert.equal(calculateStudentGPA(student, subjects).gpa, 1);

  // item levels: rounded mean of the items entered
  assert.equal(a.itemsLevel([3, 3, 2, 2, 3, 3, 3, 3]), 3);
  assert.equal(a.itemsLevel([1, 2, null]), 2);
  assert.equal(a.itemsLevel([null, null]), null);

  // activities: ผ่าน only when all are ผ, ไม่ผ่าน as soon as one is มผ
  assert.equal(a.activityOverall({ A: 'ผ', B: 'ผ' }, ['A', 'B']), 'ผ่าน');
  assert.equal(a.activityOverall({ A: 'ผ', B: 'มผ' }, ['A', 'B']), 'ไม่ผ่าน');
  assert.equal(a.activityOverall({ A: 'ผ' }, ['A', 'B']), null);
});

// -------------------------------------------------------------
// Test Suite 14: ปพ.5 / ปพ.6 data lives in Firestore, never in the site bundle
// -------------------------------------------------------------
test('Suite 14: scores come from Firestore, the bundle only carries class structure', async (t) => {
  const { INITIAL_ACADEMIC_DATA, calculateStudentGPA, calculateClassRanks } = await import('../src/data/academicData.ts');
  const { applyScoreOverrides } = await import('../src/utils/academicScores.ts');

  await t.test('no student record, name or score is bundled', () => {
    for (const cls of INITIAL_ACADEMIC_DATA) {
      assert.deepEqual(cls.students, [], `${cls.classId} ships student records`);
      assert.ok(cls.subjects.length > 0, `${cls.classId} keeps its subjects`);
      assert.ok(cls.activities.length > 0, `${cls.classId} keeps its activities`);
    }
    // the source file itself must stay free of entered marks and student names
    const src = fs.readFileSync(path.join(rootDir, 'src', 'data', 'academicData.ts'), 'utf-8');
    const dataPart = src.slice(src.indexOf('export const INITIAL_ACADEMIC_DATA'));
    for (const leak of ['"coursework"', '"finalExam"', '"traitResult"', 'เด็กชาย', 'เด็กหญิง']) {
      assert.ok(!dataPart.includes(leak), `academicData.ts ships ${leak}`);
    }
  });

  // one ประถม and one มัธยม class, filled the way config/academic_scores_2569 stores it
  const roster = {
    p1: [{ code: '3069', name: 'นักเรียน ก' }, { code: '3070', name: 'นักเรียน ข' }],
    m1: [{ code: '2536', name: 'นักเรียน ค' }],
  };
  const overrides = {
    scores: {
      p1: {
        3069: { ท11101: { coursework: 32.5, finalExam: 11.5, term2Coursework: 30, term2FinalExam: 12, total: 86, grade: '4', attendedHours: 200, traitScore: 3, readThinkScore: 3 } },
      },
      m1: {
        2536: { ว21103: { coursework: 60, finalExam: 25, total: 85, grade: '4', attendedHours: 40, traitScore: 3, readThinkScore: 3 } },
      },
    },
    evaluations: {
      p1: { 3069: { traitResult: 'ดีเยี่ยม', readThinkResult: 'ดี', activityResult: 'ผ่าน', activities: { แนะแนว: 'ผ' } } },
    },
  };

  await t.test('the roster plus the Firestore document rebuild the whole form', () => {
    const view = applyScoreOverrides(INITIAL_ACADEMIC_DATA, overrides, roster);
    const p1 = view.find(c => c.classId === 'p1');
    assert.deepEqual(p1.students.map(s => [s.no, s.code, s.name]), [[1, '3069', 'นักเรียน ก'], [2, '3070', 'นักเรียน ข']]);
    assert.equal(p1.students[0].scores['ท11101'].total, 86);
    assert.equal(p1.students[0].traitResult, 'ดีเยี่ยม');
    assert.equal(p1.students[0].activities['แนะแนว'], 'ผ');
    // a roster student with nothing entered prints an empty row, not a made-up pass
    assert.deepEqual(p1.students[1].scores, {});
    assert.equal(p1.students[1].traitResult, 'ผ่าน');
    const m1 = view.find(c => c.classId === 'm1');
    assert.equal(m1.students.length, 1);
    assert.equal(m1.students[0].scores['ว21103'].grade, '4');
  });

  await t.test('GPA and class ranks come out of the Firestore-backed view', () => {
    const view = applyScoreOverrides(INITIAL_ACADEMIC_DATA, overrides, roster);
    const p1 = view.find(c => c.classId === 'p1');
    const subject = p1.subjects.find(s => s.code === 'ท11101');
    assert.equal(calculateStudentGPA(p1.students[0], [subject]).gpa, 4);
    assert.equal(calculateStudentGPA(p1.students[1], [subject]).gpa, 0);
    const ranks = calculateClassRanks(p1.students, p1.subjects);
    assert.equal(ranks['3069'].rank, 1);
    assert.equal(ranks['3069'].total, 2);
  });

  await t.test('a class with no roster yet shows no students instead of stale ones', () => {
    const view = applyScoreOverrides(INITIAL_ACADEMIC_DATA, overrides, {});
    assert.deepEqual(view.find(c => c.classId === 'p1').students, []);
  });
});

// -------------------------------------------------------------
// Test Suite 15: score entry waits for the score document
// -------------------------------------------------------------
test('Suite 15: no score is saved before the scores have loaded', async () => {
  const { scoresSnapshotReady } = await import('../src/utils/academicScores.ts');
  // a new device: nothing cached yet, the server has not answered — editing now would save blanks
  assert.equal(scoresSnapshotReady(false, true), false);
  // a copy this device synced before, or anything from the server, is safe to edit
  assert.equal(scoresSnapshotReady(true, true), true);
  assert.equal(scoresSnapshotReady(true, false), true);
  // the server says there is no score document yet: nothing to overwrite
  assert.equal(scoresSnapshotReady(false, false), true);
});

// -------------------------------------------------------------
// Test Suite 16: homeroom counts come from that day's attendance
// -------------------------------------------------------------
test('Suite 16: homeroom attendance is counted against the students recorded that day', async () => {
  const { homeroomCounts } = await import('../src/data/homeroom.ts');
  // 13 recorded on 2026-05-05, one of whom has since left the roster (today 12)
  const records = Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`m1_${2530 + i}`, { status: 'present' }]));
  assert.deepEqual(homeroomCounts(records), { presentCount: 13, totalCount: 13 });
  // absent and leave count towards the total, not towards present
  assert.deepEqual(homeroomCounts({ a: { status: 'present' }, b: { status: 'absent' }, c: { status: 'leave' } }), { presentCount: 1, totalCount: 3 });
  assert.deepEqual(homeroomCounts({}), { presentCount: 0, totalCount: 0 });
});

// -------------------------------------------------------------
// Test Suite 17: attendance is only recorded for days that happened and were school days
// -------------------------------------------------------------
test('Suite 17: attendance date guard', async () => {
  const { attendanceDateIssue } = await import('../src/utils/dates.ts');
  const today = '2026-07-01';
  assert.equal(attendanceDateIssue('2026-07-01', today), null);            // Wednesday, today
  assert.equal(attendanceDateIssue('2026-06-30', today), null);            // a past school day
  assert.equal(attendanceDateIssue('2026-07-26', today), 'future');        // the record found on ป.6/1
  assert.equal(attendanceDateIssue('2026-06-28', today), 'weekend');       // Sunday
  assert.equal(attendanceDateIssue('2026-06-27', today, { open: true }), null);   // Saturday make-up day
  assert.equal(attendanceDateIssue('2026-06-30', today, { open: false }), 'closed');
  assert.equal(attendanceDateIssue('2026-06-30', today, undefined, 'วันหยุดราชการ'), 'closed');
  assert.equal(attendanceDateIssue('2026-02-30', today), 'invalid');
  assert.equal(attendanceDateIssue('30/06/2026', today), 'invalid');
});

// -------------------------------------------------------------
// Test Suite 18: ปพ.5 study time comes from the daily attendance check
// -------------------------------------------------------------
test('Suite 18: attendance hours use real ids, the term only, and the 80% rule', async () => {
  const h = await import('../src/utils/attendanceHours.ts');
  const calendar = [
    { id: 'd-open-1-69', date: '2026-05-18' }, { id: 'd-close-1-69', date: '2026-10-11' },
    { id: 'd-open-2-69', date: '2026-11-02' }, { id: 'd-close-2-69', date: '2027-04-01' },
  ];
  assert.deepEqual(h.termRange(calendar, 1), { from: '2026-05-18', to: '2026-10-10' });
  assert.deepEqual(h.termRange(calendar, 2), { from: '2026-11-02', to: '2027-03-31' });

  const id = 'mnnbhd8om45cr_3203';
  const days = [
    { date: '2026-05-18', records: { [id]: { status: 'present' } } },
    { date: '2026-05-19', records: { [id]: { status: 'absent' } } },
    { date: '2026-05-20', records: { [id]: { status: 'leave' } } },
    { date: '2026-05-21', records: { [id]: {} } },                        // no status = present
    { date: '2026-05-22', records: { other_1: { status: 'present' } } },  // not checked for this student
    { date: '2026-11-03', records: { [id]: { status: 'absent' } } },      // term 2, not counted in term 1
  ];
  const count = h.attendanceCount(days, id, h.termRange(calendar, 1));
  assert.deepEqual(count, { checked: 4, present: 2 });
  assert.equal(h.attendedHours(count, 40), 20);
  assert.equal(h.attendedHours({ checked: 0, present: 0 }, 40), null, 'no data is not full time');
  assert.equal(h.isUnderAttendance(31, 40), true);
  assert.equal(h.isUnderAttendance(32, 40), false);
});

// -------------------------------------------------------------
// Test Suite 19: closed days come from the calendar, term breaks included
// -------------------------------------------------------------
test('Suite 19: no attendance is due on weekends, holidays or the term break', async () => {
  const { holidayDates, attendanceDateIssue } = await import('../src/utils/dates.ts');
  const holidays = holidayDates([
    { date: '2026-10-11', endDate: '2026-10-31', isHoliday: true, title: 'ปิดภาคเรียนที่ 1/2569' },
    { date: '2026-10-23', isHoliday: true, title: 'วันปิยมหาราช' },
    { date: '2026-11-02', title: 'เปิดภาคเรียนที่ 2/2569' }, // not a holiday
  ]);
  assert.equal(holidays['2026-10-11'], 'ปิดภาคเรียนที่ 1/2569');
  assert.equal(holidays['2026-10-30'], 'ปิดภาคเรียนที่ 1/2569');
  assert.equal(holidays['2026-10-31'], 'ปิดภาคเรียนที่ 1/2569');
  assert.equal(holidays['2026-11-01'], undefined);
  assert.equal(holidays['2026-11-02'], undefined);
  assert.equal(Object.keys(holidays).length, 21);

  const today = '2026-11-03';
  const due = d => attendanceDateIssue(d, today, undefined, holidays[d]) === null;
  assert.equal(due('2026-10-30'), false, 'Friday in the term break');
  assert.equal(due('2026-11-01'), false, 'Sunday');
  assert.equal(due('2026-11-02'), true, 'first day of term 2');
  assert.equal(attendanceDateIssue('2026-10-30', today, { open: true }, holidays['2026-10-30']), null, 'school_calendar can open a closed day');
});

// -------------------------------------------------------------
// Test Suite 20: per-student year view and history
// -------------------------------------------------------------
test('Suite 20: student record rows, GPA over decided grades, earlier years by code', async () => {
  const r = await import('../src/utils/studentRecord.ts');
  const subj = (code, credits, semester) => ({ code, name: code, type: 'พื้นฐาน', group: '', credits, hours: 40, teacher: '', ...(semester ? { semester } : {}) });
  const sec = { level: 'มัธยม', semester: '1', subjects: [subj('ท21101', 1.5), subj('ค21101', 1.5), subj('ท21102', 1.5, '2')] };
  const st = { scores: {
    ท21101: { grade: '4' }, ค21101: { grade: '0', remedial: { grade: '1' } }, ท21102: { grade: '' },
  } };
  const rows = r.yearRows(sec, st);
  assert.deepEqual(rows.map(x => [x.subject.code, x.term, x.grade]), [['ท21101', '1', '4'], ['ค21101', '1', '1'], ['ท21102', '2', '']]);
  assert.deepEqual(r.gpaOf(rows.filter(x => x.term === '1')), { gpa: 2.5, credits: 3, pending: 0 });
  assert.deepEqual(r.gpaOf(rows), { gpa: 2.5, credits: 3, pending: 1 }, 'a subject without a result is pending, not 0');
  assert.deepEqual(r.gpaOf([{ grade: 'ร', subject: subj('x', 1) }]), { gpa: null, credits: 0, pending: 1 });

  const pri = { level: 'ประถม', semester: '1', subjects: [subj('ท11101', 4)] };
  assert.equal(r.yearRows(pri, { scores: {} })[0].term, 'ปี');

  const saved = { p5: { '3203': { ท15101: { grade: '3' } } }, p6: { '9999': {} } };
  assert.equal(r.findStudentInYear(saved, '3203').classId, 'p5');
  assert.equal(r.findStudentInYear(saved, '1111'), null);
  assert.deepEqual(r.yearsBack('2569', 3), ['2568', '2567', '2566']);
});

// -------------------------------------------------------------
// Test Suite 21: online results need the student code AND birth date
// -------------------------------------------------------------
test('Suite 21: result lookup id depends on code and birth date, never exposes them', async () => {
  const { resultLookupDocId, normalizeBirthDate } = await import('../src/utils/resultLookup.ts');
  assert.equal(normalizeBirthDate('1/2/2555'), '01/02/2555');
  assert.equal(normalizeBirthDate(' 01 / 02 / 2555 '), '01/02/2555');
  assert.equal(normalizeBirthDate('2012-02-01'), null);
  assert.equal(normalizeBirthDate('32/01/2555'), null);

  const a = await resultLookupDocId('acad_m1_2569_1', '3203', '1/2/2555');
  assert.equal(a, await resultLookupDocId('acad_m1_2569_1', ' 3203 ', '01/02/2555'), 'same student, same id');
  assert.notEqual(a, await resultLookupDocId('acad_m1_2569_1', '3203', '02/02/2555'), 'wrong birth date, other id');
  assert.notEqual(a, await resultLookupDocId('acad_m1_2569_1', '3204', '01/02/2555'), 'next code, other id');
  assert.ok(a.startsWith('acad_m1_2569_1__') && !a.includes('3203') && !a.includes('2555'), 'id shows neither code nor birth date');
  assert.equal(await resultLookupDocId('acad_m1_2569_1', '3203', ''), null, 'no birth date, no lookup');
});

// -------------------------------------------------------------
// Test Suite 22: the roster manager keeps the saved class ids
// -------------------------------------------------------------
test('Suite 22: loading the saved roster keeps its class ids, not the built-in ones', async () => {
  const { mergeSavedRoster } = await import('../src/utils/studentRosterSync.ts');
  // built-in list uses 'p4_1'; attendance history is keyed by the id saved in Firestore
  const builtIn = [
    { classId: 'p4_1', label: 'ป.4/1', students: [{ id: 'seed_1', name: 'เก่า' }] },
    { classId: 'kg_a2_1', label: 'อ.2/1', students: [] },
  ];
  const saved = [{ classId: 'mnnbhd8on7ezz', label: 'ป.4/1', students: [{ id: 'mnnbhd8on7ezz_2840', code: '2840', name: 'จริง' }] }];
  const merged = mergeSavedRoster(builtIn, saved);
  assert.equal(merged[0].classId, 'mnnbhd8on7ezz', 'saved class id wins, so attendance history still matches');
  assert.deepEqual(merged[0].students.map(s => s.id), ['mnnbhd8on7ezz_2840']);
  // a class never saved keeps the built-in id and students
  assert.equal(merged[1].classId, 'kg_a2_1');
});

// -------------------------------------------------------------
// Test Suite 23: internal supervision scoring (แบบนิเทศ 2569)
// -------------------------------------------------------------
test('Suite 23: supervision percent, level, per-round summary', async () => {
  const s = await import('../src/data/supervision.ts');
  assert.deepEqual(s.SUPERVISION_ASPECTS.map(a => a.items.length), [16, 8, 12], 'items as in the 2569 form');
  assert.deepEqual(s.SUPERVISION_ASPECTS.map(a => a.maxPerItem), [2, 1, 1]);
  // ด้านห้องเรียน 16 ข้อ x 2 = 32: all 2 -> 100, all 1 -> 50
  const all = v => Object.fromEntries(Array.from({ length: 16 }, (_, i) => [String(i), v]));
  assert.equal(s.scoreSupervision(1, all(2)).percent, 100);
  assert.equal(s.scoreSupervision(1, all(1)).percent, 50);
  assert.equal(s.scoreSupervision(1, all(1)).level, 'ควรปรับปรุงแก้ไข');
  // 7 of 8 -> 87.5 ดีมาก; scores above max are capped; missing items are counted
  const seven = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [String(i), i < 7 ? 1 : 0]));
  assert.equal(s.scoreSupervision(2, seven).percent, 87.5);
  assert.equal(s.scoreSupervision(2, seven).level, 'ดีมาก');
  assert.equal(s.scoreSupervision(2, { 0: 5 }).total, 1);
  assert.equal(s.scoreSupervision(2, { 0: 1 }).missing, 7);
  // level bands from the form, 89.5 rounds up to ดีเยี่ยม
  assert.equal(s.supervisionLevel(89.5).label, 'ดีเยี่ยม');
  assert.equal(s.supervisionLevel(69).label, 'พอใช้');
  assert.equal(s.supervisionLevel(49).label, 'ควรปรับปรุงแก้ไขอย่างยิ่ง');
  // summary: average of done rounds only, per year
  const rec = (round, percent, year = 2569) => ({ round, percent, year });
  const sum = s.summarizeSupervision([rec(1, 90), rec(2, 80), rec(3, 10, 2568)], 2569);
  assert.equal(sum.done, 2);
  assert.equal(sum.sumPercent, 170);
  assert.equal(sum.averagePercent, 85);
  assert.equal(sum.level, 'ดีมาก');
  assert.equal(s.summarizeSupervision([], 2569).averagePercent, null);
  // one doc per teacher per round per year; links cleaned
  assert.equal(s.supervisionDocId(2569, ' Kru.A@Gmail.com ', 2), '2569_kru_a_gmail_com_r2');
  assert.deepEqual(s.cleanPhotoLinks('https://a.com/x  javascript:alert(1)\nnot-a-link https://a.com/x'), ['https://a.com/x']);
});

// -------------------------------------------------------------
// Test Suite 24: janitor reports are weekly (Monday to Sunday)
// -------------------------------------------------------------
test('Suite 24: week of a date runs Monday to Sunday, label in Thai', async () => {
  const { weekDates, thaiWeekLabel } = await import('../src/utils/dates.ts');
  const w = weekDates('2026-11-06'); // Friday
  assert.equal(w.length, 7);
  assert.equal(w[0], '2026-11-02', 'Monday');
  assert.equal(w[6], '2026-11-08', 'Sunday');
  assert.deepEqual(weekDates('2026-11-08'), w, 'Sunday belongs to the same week');
  assert.equal(weekDates('2026-11-09')[0], '2026-11-09', 'next Monday starts a new week');
  assert.equal(thaiWeekLabel(w), '2 - 8 พฤศจิกายน พ.ศ. 2569');
  assert.equal(thaiWeekLabel(weekDates('2026-12-31')), '28 ธันวาคม พ.ศ. 2569 - 3 มกราคม พ.ศ. 2570');
});

// -------------------------------------------------------------
// Test Suite 25: ปพ.5 study time follows attendance automatically
// -------------------------------------------------------------
test('Suite 25: automatic study time keeps typed hours, sets มส only with enough days', async () => {
  const { autoHoursPatch, attendanceRangeFor, MIN_CHECKED_DAYS_FOR_MS } = await import('../src/utils/attendanceHours.ts');
  const { DEFAULT_ACTIVITIES } = await import('../src/data/defaultActivities.ts');
  // 90 of 95 days -> 95% of 80 h = 76 h
  assert.deepEqual(autoHoursPatch({ attendedHours: 80, grade: '3' }, { checked: 95, present: 90 }, 80), { attendedHours: 76 });
  assert.equal(autoHoursPatch({ attendedHours: 76, grade: '3' }, { checked: 95, present: 90 }, 80), null, 'no change, no write');
  assert.equal(autoHoursPatch({ attendedHours: 80, attendedHoursManual: true }, { checked: 95, present: 10 }, 80), null, 'typed hours stay');
  assert.equal(autoHoursPatch({ attendedHours: 80 }, { checked: 0, present: 0 }, 80), null, 'no check-ins, nothing to say');
  // under 80%: มส once enough days are checked, not after a few days
  assert.deepEqual(autoHoursPatch({ attendedHours: 80, grade: '2' }, { checked: 40, present: 20 }, 80), { attendedHours: 40, specialGrade: 'มส' });
  assert.deepEqual(autoHoursPatch({ attendedHours: 80, grade: '' }, { checked: MIN_CHECKED_DAYS_FOR_MS - 1, present: 10 }, 80), { attendedHours: 42 });
  assert.deepEqual(autoHoursPatch({ attendedHours: 40, grade: 'มส' }, { checked: 40, present: 38 }, 80), { attendedHours: 76, specialGrade: null }, 'มส lifted');
  assert.deepEqual(autoHoursPatch({ attendedHours: 80, grade: 'ร' }, { checked: 40, present: 20 }, 80), { attendedHours: 40 }, 'ร stays');
  // term 1 opened 5 May 2569; ประถม counts the whole year
  assert.deepEqual(attendanceRangeFor(DEFAULT_ACTIVITIES, false, 1), { from: '2026-05-05', to: '2026-10-10' });
  assert.deepEqual(attendanceRangeFor(DEFAULT_ACTIVITIES, true, 1), { from: '2026-05-05', to: '2027-03-31' });
});

// -------------------------------------------------------------
// Test Suite 26: Academic GPA (ประถม Term 1, remedial, Term 2 subjects)
// -------------------------------------------------------------
test('Suite 26: calculateStudentGPA excludes undecided grades, honors remedial, and ม.1-ม.3 have Term 2 subjects', async () => {
  const {
    calculateStudentGPA,
    calculateClassRanks,
    defaultSemesterForDate,
    INITIAL_ACADEMIC_DATA,
    scoreFromParts,
    subjectsForSemester,
  } = await import('../src/data/academicData.ts');

  const p1 = INITIAL_ACADEMIC_DATA.find(c => c.classId === 'p1');
  assert.ok(p1, 'p1 class exists');
  // ประถม Term 1 only: grade is blank (''), so totalCredits = 0 and gpaFormatted = '-' (never 0.00 fail)
  const p1Term1Student = {
    no: 1,
    code: '3101',
    name: 'เด็กประถม ภาค 1',
    gender: 'male',
    scores: Object.fromEntries(
      p1.subjects.map(s => [
        s.code,
        {
          coursework: 30,
          finalExam: 12,
          ...scoreFromParts('ประถม', { coursework: 30, finalExam: 12 }),
          attendedHours: s.hours,
          traitScore: 3,
          readThinkScore: 3,
        },
      ]),
    ),
    traitResult: 'ดีเยี่ยม',
    readThinkResult: 'ดีเยี่ยม',
    activityResult: 'ผ่าน',
  };
  const t1Gpa = calculateStudentGPA(p1Term1Student, p1.subjects, true);
  assert.equal(t1Gpa.totalCredits, 0, 'undecided primary Term 1 subjects excluded from denominator');
  assert.equal(t1Gpa.gpaFormatted, '-');
  assert.equal(t1Gpa.pendingCount, p1.subjects.length);

  // One subject with grade '0' (actual fail) DOES count in totalCredits (GPA 0.00)
  const m1 = INITIAL_ACADEMIC_DATA.find(c => c.classId === 'm1');
  const m1Term1 = subjectsForSemester(m1, '1');
  const m1Term2 = subjectsForSemester(m1, '2');
  assert.ok(m1Term1.length >= 12, 'm1 keeps all Term 1 subjects');
  assert.ok(m1Term2.length >= 10, 'm1 defines Term 2 subjects');
  assert.ok(m1Term2.some(s => s.code === 'ท21102') && m1Term2.some(s => s.code === 'ค21102'));
  assert.ok(subjectsForSemester(INITIAL_ACADEMIC_DATA.find(c => c.classId === 'm2'), '2').some(s => s.code === 'ท22102'));
  assert.ok(subjectsForSemester(INITIAL_ACADEMIC_DATA.find(c => c.classId === 'm3'), '2').some(s => s.code === 'ท23102'));

  const subjs = [
    { code: 'A', name: 'A', type: 'พื้นฐาน', group: '', credits: 1.5, hours: 60, teacher: '' },
    { code: 'B', name: 'B', type: 'พื้นฐาน', group: '', credits: 1.5, hours: 60, teacher: '' },
    { code: 'C', name: 'C', type: 'พื้นฐาน', group: '', credits: 1.0, hours: 40, teacher: '' },
  ];
  // Failing student (all 0) has totalCredits > 0 and GPA 0.00 (must not be filtered out of at-risk alerts)
  const failStudent = {
    no: 1, code: '1', name: 'fail', gender: 'male',
    scores: { A: { grade: '0' }, B: { grade: '0' } },
    traitResult: 'ผ่าน', readThinkResult: 'ผ่าน', activityResult: 'ผ่าน',
  };
  const failGpa = calculateStudentGPA(failStudent, subjs);
  assert.equal(failGpa.totalCredits, 3);
  assert.equal(failGpa.gpa, 0);
  assert.equal(failGpa.gpaFormatted, '0.00');
  assert.equal(failGpa.pendingCount, 1);

  // Student with remedial 0 -> 1, one 4, and one pending ร (excluded from denominator)
  const mixedStudent = {
    no: 2, code: '2', name: 'mixed', gender: 'female',
    scores: {
      A: { grade: '4' },
      B: { grade: '0', remedial: { grade: '1', type: 'แก้ตัว', date: '2026-11-10', by: 'ครู' } },
      C: { grade: 'ร' },
    },
    traitResult: 'ดี', readThinkResult: 'ดี', activityResult: 'ผ่าน',
  };
  const mixedGpa = calculateStudentGPA(mixedStudent, subjs);
  assert.equal(mixedGpa.totalCredits, 3);
  assert.equal(mixedGpa.earnedCredits, 3);
  assert.equal(mixedGpa.gpa, 2.5);
  assert.equal(mixedGpa.pendingCount, 1);

  // Ranks put graded students ahead of ungraded ones
  const ranks = calculateClassRanks([p1Term1Student, { ...p1Term1Student, code: '3102', scores: { [p1.subjects[0].code]: { grade: '0' } } }], p1.subjects);
  assert.equal(ranks['3102'].hasGrades, true);
  assert.equal(ranks['3102'].rank, 1);
  assert.equal(ranks['3101'].hasGrades, false);

  // Default semester by calendar month: May-Oct = '1', Nov-Apr = '2'
  assert.equal(defaultSemesterForDate(new Date(2026, 4, 15)), '1');  // May
  assert.equal(defaultSemesterForDate(new Date(2026, 9, 10)), '1');  // Oct
  assert.equal(defaultSemesterForDate(new Date(2026, 10, 2)), '2');  // Nov
  assert.equal(defaultSemesterForDate(new Date(2027, 2, 15)), '2');  // Mar
});

// -------------------------------------------------------------
// Test Suite 27: ExcelPaste header detection & blank-row preservation
// -------------------------------------------------------------
test('Suite 27: ExcelPaste skips numeric headers like "(70)" and preserves blank student rows', async () => {
  const { cleanNumeric, parseClipboardTable, isLikelyHeaderRow, matchPastedRowsToStudents } = await import('../src/utils/excelPaste.ts');

  // Header labels with embedded max scores must NOT parse as numbers
  assert.equal(cleanNumeric('ระหว่างภาค (70)'), null);
  assert.equal(cleanNumeric('ปลายภาค (30)'), null);
  assert.equal(cleanNumeric('เต็ม 100'), null);
  assert.equal(cleanNumeric('ภาค 1 เก็บ (35)'), null);

  // Valid numbers with Thai numerals and units still parse cleanly
  assert.equal(cleanNumeric('๕๐ บาท'), 50);
  assert.equal(cleanNumeric('42.5 กก.'), 42.5);
  assert.equal(cleanNumeric('๑๔๕.๐ ซม.'), 145);
  assert.equal(cleanNumeric('฿ 2,500'), 2500);
  assert.equal(cleanNumeric('68.5 คะแนน'), 68.5);

  // Header row with "(70)" / "(30)" is cleanly detected as a header
  const withHeader = parseClipboardTable('ระหว่างภาค (70)\tปลายภาค (30)\n65\t25\n58\t22\n');
  assert.equal(isLikelyHeaderRow(withHeader), true);

  // Blank row between two students is preserved so student #3 does NOT shift into student #2
  const withBlank = parseClipboardTable('60\t25\n\t\n50\t20\n');
  assert.equal(withBlank.length, 3, 'blank middle row preserved, trailing newline stripped');
  assert.deepEqual(withBlank[0], ['60', '25']);
  assert.deepEqual(withBlank[1], ['', '']);
  assert.deepEqual(withBlank[2], ['50', '20']);

  const students = [
    { id: '1', code: '3001', name: 'ก' },
    { id: '2', code: '3002', name: 'ข' },
    { id: '3', code: '3003', name: 'ค' },
  ];
  const cols = [
    { key: 'coursework', label: 'ระหว่างภาค', min: 0, max: 70 },
    { key: 'finalExam', label: 'ปลายภาค', min: 0, max: 30 },
  ];
  const matched = matchPastedRowsToStudents(withBlank, students, cols);
  assert.equal(matched[0].values.coursework, 60);
  assert.equal(matched[1].values.coursework, null, 'student 2 stays blank');
  assert.equal(matched[2].values.coursework, 50, 'student 3 keeps their own score without shifting');
});

// -------------------------------------------------------------
// Test Suite 28: Attendance hours exclude holidays, weekends, and October term break
// -------------------------------------------------------------
test('Suite 28: attendance hours filter closed holidays/weekends, exclude Oct break, and protect ร', async () => {
  const { attendanceCount, attendanceRangesFor, autoHoursPatch, filterSchoolAttendanceDays, MIN_CHECKED_DAYS_FOR_MS } = await import('../src/utils/attendanceHours.ts');
  const { DEFAULT_ACTIVITIES } = await import('../src/data/defaultActivities.ts');
  const { resolveSchoolDay } = await import('../src/data/schoolCalendar.ts');
  const { holidayDates } = await import('../src/utils/dates.ts');

  const holidays = holidayDates(DEFAULT_ACTIVITIES);
  const overrides = { '2026-06-06': { date: '2026-06-06', open: true, note: 'เรียนชดเชย', updatedAt: 1 } };
  const isOpenDay = (d) => resolveSchoolDay(d, overrides, holidays).open;

  const yearlyRanges = attendanceRangesFor(DEFAULT_ACTIVITIES, true, 1);
  assert.equal(yearlyRanges.length, 2, 'yearly counts Term 1 and Term 2 separately');

  const sid = 'p1_3001';
  const days = [
    { date: '2026-05-05', records: { [sid]: { status: 'present' } } },  // Term 1 open day
    { date: '2026-06-03', records: { [sid]: { status: 'absent' } } },   // National holiday -> excluded
    { date: '2026-06-06', records: { [sid]: { status: 'present' } } },  // Saturday make-up override -> included
    { date: '2026-06-07', records: { [sid]: { status: 'absent' } } },   // Sunday -> excluded
    { date: '2026-10-20', records: { [sid]: { status: 'absent' } } },   // October term break -> excluded
    { date: '2026-11-02', records: { [sid]: { status: 'present' } } },  // Term 2 open day
  ];

  const valid = filterSchoolAttendanceDays(days, yearlyRanges, { isOpenDay });
  assert.deepEqual(valid.map(d => d.date), ['2026-05-05', '2026-06-06', '2026-11-02']);

  const count = attendanceCount(days, sid, yearlyRanges, { isOpenDay });
  assert.deepEqual(count, { checked: 3, present: 3 });

  // Forced manual sync still enforces MIN_CHECKED_DAYS_FOR_MS and NEVER overwrites ร with มส
  const belowMin = autoHoursPatch({ attendedHours: 40, attendedHoursManual: true, grade: '2' }, { checked: MIN_CHECKED_DAYS_FOR_MS - 1, present: 5 }, 40, { force: true });
  assert.equal(belowMin.attendedHoursManual, false);
  assert.equal(belowMin.specialGrade, undefined, 'manual sync under 20 checked days does not assign มส');

  const keepR = autoHoursPatch({ attendedHours: 40, attendedHoursManual: true, grade: 'ร' }, { checked: 30, present: 10 }, 40, { force: true });
  assert.equal(keepR.specialGrade, undefined, 'manual sync never overwrites existing ร with มส');
});

// -------------------------------------------------------------
// Test Suite 29: Official Document Standards & Real OOXML .docx Generator
// -------------------------------------------------------------
test('Suite 29: officialDocx produces valid OOXML .docx with TH Sarabun New, 3cm/2cm margins, repeat headers, mixed orientation, and aligned signatures', async () => {
  const { buildOfficialDocxZip, PORTRAIT_MARGINS, textWidthTwips } = await import('../src/utils/officialDocx.ts');
  const OFFICIAL_DOTS = '..................................................';
  const OFFICIAL_DATE_LINE = 'วันที่.........เดือน.........................พ.ศ.............';

  // Verify Thai Sarabun width estimation handles zero-width combining marks and narrow dots
  assert.ok(textWidthTwips('ลงชื่อ', 15.5) > 400 && textWidthTwips('ลงชื่อ', 15.5) < 500, 'prefix width accurate');
  assert.ok(textWidthTwips(OFFICIAL_DOTS, 15.5) > textWidthTwips('(นายปรัชญา ปรางค์ชัยภูมิ)', 15.5), '50 dots wider than director name');
  assert.ok(textWidthTwips('(นายปรัชญา ปรางค์ชัยภูมิ)', 15.5) > textWidthTwips('(ครูทดสอบ)', 15.5), 'longer name wider than short name');

  const zip = await buildOfficialDocxZip({
    sections: [
      {
        landscape: false,
        blocks: [
          { type: 'paragraph', runs: [{ text: 'แบบรายงานสรุปผลการดำเนินงาน', bold: true, sizePt: 18 }], align: 'center', sizePt: 18 },
          {
            type: 'paragraph',
            runs: [
              { text: 'ที่ ศธ.04024.137/123', bold: false },
              { text: '', tab: true },
              { text: 'วันที่ 26 ธันวาคม 2569', bold: false },
            ],
            rightTabPos: -1,
          },
          {
            type: 'table',
            rows: [
              {
                isHeader: true,
                cells: [
                  { text: 'ที่', rowSpan: 2, align: 'center', shade: 'header' },
                  { text: 'ชื่อ - สกุล', rowSpan: 2, align: 'left', shade: 'header' },
                  { text: 'ผลการประเมิน', colSpan: 2, align: 'center', shade: 'header' },
                ],
              },
              {
                isHeader: true,
                cells: [
                  { text: 'ภาค 1', align: 'center', shade: 'header' },
                  { text: 'ภาค 2', align: 'center', shade: 'header' },
                ],
              },
              {
                cells: [
                  { text: '1', align: 'center' },
                  { text: 'เด็กชายทดสอบ ตัวอย่าง', align: 'left' },
                  { text: '✓', align: 'center' },
                  { text: '/', align: 'center', shade: 'shade' },
                ],
              },
            ],
          },
          {
            type: 'signatures',
            signers: [
              {
                signLine: `ลงชื่อ${OFFICIAL_DOTS}`,
                nameLine: '(ครูทดสอบ)',
                positionLine: 'ตำแหน่ง ครูประจำชั้น ป.1/1',
                dateLine: OFFICIAL_DATE_LINE,
              },
              {
                approvalLine: '☐ ทราบ     ☐ อนุมัติ',
                signLine: `ลงชื่อ${OFFICIAL_DOTS}`,
                nameLine: '(นายปรัชญา ปรางค์ชัยภูมิ)',
                positionLine: 'ตำแหน่ง ผู้อำนวยการโรงเรียนบ้านคลองมดแดง',
                dateLine: OFFICIAL_DATE_LINE,
              },
            ],
          },
          {
            type: 'signatures',
            columns: 3,
            signers: [
              { signLine: `ลงชื่อ${OFFICIAL_DOTS}`, nameLine: '(นายพีระ เดชะผล)', positionLine: 'ตำแหน่ง ประธานกรรมการ', dateLine: OFFICIAL_DATE_LINE },
              { signLine: `ลงชื่อ${OFFICIAL_DOTS}`, nameLine: '(นางสาวธิดารัตน์ แรดสอน)', positionLine: 'ตำแหน่ง กรรมการ', dateLine: OFFICIAL_DATE_LINE },
              { signLine: `ลงชื่อ${OFFICIAL_DOTS}`, nameLine: '(นางสาวชญาภรณ์ คล้ายเพ็ง)', positionLine: 'ตำแหน่ง กรรมการและเลขานุการ', dateLine: OFFICIAL_DATE_LINE },
            ],
          },
        ],
      },
      {
        landscape: true,
        blocks: [
          { type: 'paragraph', runs: [{ text: 'ส่วนที่ 2 ตารางกว้างแนวนอน', bold: true }], align: 'center' },
        ],
      },
    ],
  });

  // Verify core OOXML files exist inside the zip archive
  for (const required of ['[Content_Types].xml', '_rels/.rels', 'word/_rels/document.xml.rels', 'word/document.xml', 'word/styles.xml', 'word/fontTable.xml']) {
    assert.ok(zip.file(required), `missing ${required} in .docx archive`);
  }

  const docXml = await zip.file('word/document.xml').async('string');
  const stylesXml = await zip.file('word/styles.xml').async('string');
  const fontTableXml = await zip.file('word/fontTable.xml').async('string');

  // Font: TH Sarabun New with altName TH SarabunPSK & 16pt default (32 half-points)
  assert.ok(fontTableXml.includes('w:name="TH Sarabun New"'));
  assert.ok(fontTableXml.includes('<w:altName w:val="TH SarabunPSK"/>'));
  assert.ok(stylesXml.includes('<w:sz w:val="32"/><w:szCs w:val="32"/>'));

  // Margins: A4 Portrait left=3cm (1701 twips), right=2cm (1134 twips) + Landscape section present
  assert.equal(PORTRAIT_MARGINS.left, 1701);
  assert.equal(PORTRAIT_MARGINS.right, 1134);
  assert.ok(docXml.includes('w:left="1701"'), 'portrait left margin 3cm');
  assert.ok(docXml.includes('w:right="1134"'), 'portrait right margin 2cm');
  assert.ok(docXml.includes('w:orient="landscape"'), 'mixed landscape section supported');

  // Right-tabbed memo ref row separates ที่ and วันที่ cleanly
  assert.ok(docXml.includes('<w:tabs><w:tab w:val="right" w:pos="9071"/></w:tabs>'), 'right tab stop at contentWidth');
  assert.ok(docXml.includes('<w:tab/>'), 'tab run emitted between left/right spans');

  // Tables: repeat header row, cantSplit, colspan/rowspan, grey shade D9D9D9
  assert.ok(docXml.includes('<w:tblHeader/>'), 'header rows repeat across pages');
  assert.ok(docXml.includes('<w:cantSplit/>'), 'rows do not split mid-line');
  assert.ok(docXml.includes('<w:gridSpan w:val="2"/>'), 'colSpan exported');
  assert.ok(docXml.includes('<w:vMerge w:val="restart"/>') && docXml.includes('<w:vMerge/>'), 'rowSpan exported');
  assert.ok(docXml.includes('w:fill="D9D9D9"'), 'grey shading exported for .shade cells');

  // Signature block: Thai official date line present & aligned; short name offset farther right under dots than longer name
  assert.ok(docXml.includes('วันที่.........เดือน.........................พ.ศ.............'));
  assert.ok(docXml.includes('☐ ทราบ'));
  const pIndents = [...docXml.matchAll(/<w:p><w:pPr>(?:(?!(?:<\/w:pPr>)).)*?<w:ind w:left="(\d+)"\/>(?:(?!(?:<\/w:p>)).)*?<w:t[^>]*>([^<]+)<\/w:t><\/w:r><\/w:p>/g)]
    .map(m => ({ left: Number(m[1]), text: m[2] }));
  const shortNameP = pIndents.find(p => p.text === '(ครูทดสอบ)');
  const longNameP = pIndents.find(p => p.text === '(นายปรัชญา ปรางค์ชัยภูมิ)');
  const dirPosP = pIndents.find(p => p.text === 'ตำแหน่ง ผู้อำนวยการโรงเรียนบ้านคลองมดแดง');
  const dirApprovalP = pIndents.find(p => p.text.includes('☐ ทราบ'));
  assert.ok(shortNameP && longNameP && dirPosP && dirApprovalP, 'name, position, and approval indents emitted');
  assert.equal(dirApprovalP.left, dirPosP.left, 'approvalLine and positionLine share exact flush-left indent');
  assert.ok(shortNameP.left > longNameP.left, `shorter name (${shortNameP.left}) centered farther right under dots than longer name (${longNameP.left})`);
  assert.ok(longNameP.left > dirPosP.left + 400, 'director name sits under the dotted portion past ลงชื่อ');

  // 3-column Portrait signatures tighten to 13.5pt (sz=27) and compact date line so zero wrapping occurs
  assert.ok(docXml.includes('<w:sz w:val="27"/>'), '3-col portrait uses 13.5pt (27 half-points)');
  assert.ok(docXml.includes('วันที่.......เดือน...................พ.ศ.........'), '3-col portrait compacts date line to single line');
});

// -------------------------------------------------------------
// Test Suite 30: Procurement (3 Stages / 4 Types) & Supplies Inventory
// -------------------------------------------------------------
test('Suite 30: Procurement formatters, 3-stage 4-type forms, inventory ledger/assets/audit utils, and Firestore rules', async () => {
  const { toThaiBahtText, calculateVat, calculateBudgetBalance } = await import('../src/procurement/utils/thaiFormatters.ts');
  const { DEFAULT_SCHOOL_CONFIG, emptyRecord } = await import('../src/procurement/types/procurement.ts');
  const { buildSampleData } = await import('../src/procurement/sampleData.ts');
  const { buildDocCtx } = await import('../src/procurement/utils/docContext.ts');
  const { formsFor, buildPages } = await import('../src/procurement/documents/forms.ts');
  const {
    nextAssetCode,
    nextMaterialCode,
    nextRequisitionNo,
    applyStockDelta,
    isLowStock,
    summarizeAssets,
    summarizeAudit,
    buildAssetQrPayload,
    buildSampleInventory,
  } = await import('../src/procurement/inventory/inventoryUtils.ts');

  // 1. Thai baht text, VAT, and real-world budget balance check (4,000 - 1,920 = 2,080)
  assert.equal(toThaiBahtText(1920), 'หนึ่งพันเก้าร้อยยี่สิบบาทถ้วน');
  assert.equal(toThaiBahtText(100.5), 'หนึ่งร้อยบาทห้าสิบสตางค์');
  assert.equal(calculateVat(1070, 'INCLUDED').subtotal, 1000);
  assert.equal(calculateVat(1070, 'INCLUDED').vat, 70);
  assert.equal(calculateVat(1000, 'EXCLUDED').grandTotal, 1070);

  const bal = calculateBudgetBalance(4000, 0, 1920);
  assert.equal(bal.remaining, 2080);
  assert.equal(bal.overBudget, false);
  assert.equal(calculateBudgetBalance(1000, 800, 500).overBudget, true);

  // 2. All 4 procurement types generate valid 3-stage document lists & renderable pages
  const sample = buildSampleData(DEFAULT_SCHOOL_CONFIG);
  for (const pType of ['BUY', 'HIRE', 'CONTRACT_HIRE', 'ADVANCE_BUY']) {
    const rec = { ...emptyRecord(DEFAULT_SCHOOL_CONFIG, pType), ...sample.record, type: pType };
    const ctx = buildDocCtx(rec, DEFAULT_SCHOOL_CONFIG, sample.vendors[0], sample.project, bal, 1920);
    const list = formsFor(ctx);
    assert.ok(list.some(f => f.stage === 'before'), `${pType} must have before stage`);
    assert.ok(list.some(f => f.stage === 'procure'), `${pType} must have procure stage`);
    assert.ok(list.some(f => f.stage === 'after'), `${pType} must have after stage`);
    const pages = buildPages(ctx, list.map(f => f.id));
    assert.ok(pages.length >= 6, `${pType} builds multiple A4 pages`);
  }

  // 3. Asset codes, material codes, requisition numbers
  assert.equal(nextAssetCode([], '7440', '2569'), '7440-001-0001/2569');
  assert.equal(nextAssetCode(['7440-001-0001/2569', '7440-001-0009/2569'], '7440', '2569'), '7440-001-0010/2569');
  assert.equal(nextMaterialCode(['วสด-001', 'วสด-014']), 'วสด-015');
  assert.equal(nextRequisitionNo(['บก-2569-001'], 'material', '2569'), 'บก-2569-002');
  assert.equal(nextRequisitionNo([], 'repair', '2569'), 'ซม-2569-001');
  assert.equal(nextRequisitionNo([], 'purchase_request', '2569'), 'ซอ-2569-001');

  // 4. Stock ledger arithmetic prevents negative balance on issue
  assert.deepEqual(applyStockDelta(10, 'receive', 5), { valid: true, nextQty: 15 });
  assert.deepEqual(applyStockDelta(10, 'issue', 4), { valid: true, nextQty: 6 });
  assert.equal(applyStockDelta(3, 'issue', 5).valid, false, 'cannot issue more than available stock');
  assert.deepEqual(applyStockDelta(3, 'adjust', 7), { valid: true, nextQty: 7 });
  assert.equal(isLowStock({ archived: false, minStock: 10, quantityOnHand: 8 }), true);
  assert.equal(isLowStock({ archived: false, minStock: 10, quantityOnHand: 15 }), false);

  // 5. Asset summary, audit summary, and QR payload
  const inv = buildSampleInventory('2569', 'ครูทดสอบ');
  const assetStats = summarizeAssets(inv.assets);
  assert.equal(assetStats.totalItems, 3);
  assert.equal(assetStats.activeCount, 2);
  assert.equal(assetStats.repairingCount, 1);

  const auditStats = summarizeAudit(inv.assets, inv.materials, {
    id: 'audit_2569',
    fiscalYear: '2569',
    auditDate: '2026-09-30',
    orderNo: '100/2569',
    orderDate: '2026-09-20',
    committee: [],
    assetChecks: { [inv.assets[0].id]: { condition: 'good' }, [inv.assets[1].id]: { condition: 'damaged' } },
    materialChecks: { [inv.materials[0].id]: { countedQty: inv.materials[0].quantityOnHand - 2 } },
    summaryNote: '',
    status: 'in_progress',
    updatedAt: '',
  });
  assert.equal(auditStats.assetsChecked, 2);
  assert.equal(auditStats.goodCount, 1);
  assert.equal(auditStats.damagedCount, 1);
  assert.equal(auditStats.materialsDiscrepancy, 1);

  const qrText = buildAssetQrPayload(inv.assets[0], DEFAULT_SCHOOL_CONFIG.schoolName);
  assert.ok(qrText.includes(inv.assets[0].assetCode) && qrText.includes(DEFAULT_SCHOOL_CONFIG.schoolName));

  // 6. Firestore rules declare all 8 new procurement & inventory collections explicitly
  const rulesText = fs.readFileSync(path.join(rootDir, 'firestore.rules'), 'utf8');
  assert.ok(rulesText.includes('function isSuppliesManager()'), 'firestore.rules defines isSuppliesManager()');
  for (const col of [
    'procurement_records',
    'procurement_projects',
    'procurement_vendors',
    'inventory_assets',
    'inventory_materials',
    'inventory_stock_logs',
    'inventory_requisitions',
    'inventory_audits',
    'inventory_monthly_counts',
    'inventory_borrows',
    'inventory_repairs',
    'inventory_fy_closures',
  ]) {
    assert.ok(rulesText.includes(`match /${col}/{documentId}`), `firestore.rules matches ${col}`);
  }
});

// -------------------------------------------------------------
// Test Suite 31: Supplies Lifecycle (Fiscal Ledger, Depreciation, Borrow/Overdue, Audit 5-Step, Rollover)
// -------------------------------------------------------------
test('Suite 31: Material opening/receive/issue ledger, straight-line depreciation, borrow overdue, 5-step audit progress, and FY rollover', async () => {
  const {
    fiscalYearOfDate,
    nextStockDocNo,
    nextBorrowNo,
    nextRepairNo,
    computeMaterialFiscalSummary,
    calculateAssetDepreciation,
    isBorrowOverdue,
    computeAuditProgress,
    buildFiscalYearRolloverSnapshots,
    buildMonthlyReceiveIssueChart,
    buildSampleInventory,
  } = await import('../src/procurement/inventory/inventoryUtils.ts');

  // 1. Thai fiscal year boundaries (Oct 1 starts next fiscal year)
  assert.equal(fiscalYearOfDate('2026-09-30'), '2569');
  assert.equal(fiscalYearOfDate('2026-10-01'), '2570');

  // 2. Auto document numbering for stock, borrow, repair
  assert.equal(nextStockDocNo([], 'receive', '2570'), 'ร.1/2570');
  assert.equal(nextStockDocNo(['ร.1/2570', 'ร.4/2570'], 'receive', '2570'), 'ร.5/2570');
  assert.equal(nextStockDocNo(['จ.2/2570'], 'issue', '2570'), 'จ.3/2570');
  assert.equal(nextBorrowNo(['ยม-2570-001'], '2570'), 'ยม-2570-002');
  assert.equal(nextRepairNo(['ซม-2570-003'], '2570'), 'ซม-2570-004');

  // 3. Exact video scenario: A4 paper opening 28 + receive 116 - issue 133 = 11 reams @ 160 = 1,760.00
  const paper = {
    id: 'mat-a4',
    code: 'V001',
    name: 'กระดาษถ่ายเอกสาร A4',
    spec: 'A4 80 แกรม',
    category: 'วัสดุสำนักงาน',
    unit: 'รีม',
    unitPrice: 160,
    quantityOnHand: 11,
    minStock: 12,
    maxStock: 100,
    openingBalances: { '2570': 28 },
    location: 'คลังพัสดุกลาง',
    notes: '',
    createdAt: '',
    updatedAt: '',
  };
  const paperLogs = [
    { id: '1', materialId: 'mat-a4', materialCode: 'V001', materialName: 'A4', unit: 'รีม', type: 'receive', date: '2026-10-05', fiscalYear: '2570', docNo: 'ร.1/2570', referenceText: 'ร้านสมาร์ท', quantity: 116, unitPrice: 160, totalPrice: 18560, balanceAfter: 144, actorName: 'ครู', notes: '', createdAt: '2026-10-05T08:00:00Z' },
    { id: '2', materialId: 'mat-a4', materialCode: 'V001', materialName: 'A4', unit: 'รีม', type: 'issue', date: '2026-11-10', fiscalYear: '2570', docNo: 'จ.1/2570', referenceText: 'ครูสมชาย', quantity: 133, unitPrice: 160, totalPrice: 21280, balanceAfter: 11, actorName: 'ครู', notes: '', createdAt: '2026-11-10T08:00:00Z' },
  ];
  const ledger = computeMaterialFiscalSummary(paper, paperLogs, '2570');
  assert.equal(ledger.openingQty, 28);
  assert.equal(ledger.receivedQty, 116);
  assert.equal(ledger.issuedQty, 133);
  assert.equal(ledger.closingQty, 11);
  assert.equal(ledger.closingValue, 1760);

  // 4. Monthly chart covers 12 fiscal months (Oct..Sep)
  const chart = buildMonthlyReceiveIssueChart(paperLogs, '2570');
  assert.equal(chart.length, 12);
  assert.equal(chart[0].label, 'ต.ค.');
  assert.equal(chart[0].receivedValue, 18560);
  assert.equal(chart[1].label, 'พ.ย.');
  assert.equal(chart[1].issuedValue, 21280);

  // 5. Straight-line depreciation (caps accumulated so netBookValue >= 1 baht)
  const oldPc = { quantity: 1, unitPrice: 20001, acquiredDate: '2018-10-01', usefulLifeYears: 5, salvageValue: 1, status: 'active' };
  const depOld = calculateAssetDepreciation(oldPc, '2570');
  assert.equal(depOld.cost, 20001);
  assert.equal(depOld.accumulatedDepreciation, 20000);
  assert.equal(depOld.netBookValue, 1);
  assert.equal(depOld.isFullyDepreciated, true);

  const midPc = { quantity: 1, unitPrice: 10001, acquiredDate: '2025-10-01', usefulLifeYears: 5, salvageValue: 1, status: 'active' };
  const depMid = calculateAssetDepreciation(midPc, '2570');
  assert.equal(depMid.yearlyDepreciation, 2000);
  assert.equal(depMid.accumulatedDepreciation, 4000);
  assert.equal(depMid.netBookValue, 6001);
  assert.equal(depMid.isFullyDepreciated, false);

  // 6. Borrow overdue detection
  assert.equal(isBorrowOverdue({ status: 'borrowed', dueDate: '2026-12-20' }, '2026-12-26'), true);
  assert.equal(isBorrowOverdue({ status: 'returned', dueDate: '2026-12-20' }, '2026-12-26'), false);
  assert.equal(isBorrowOverdue({ status: 'borrowed', dueDate: '2026-12-30' }, '2026-12-26'), false);

  // 7. 5-step annual audit progress (3 of 5 = 60%) & FY rollover snapshot
  const inv = buildSampleInventory('2570', 'ครูทดสอบ');
  const audit3of5 = {
    id: 'audit_2570',
    fiscalYear: '2570',
    auditDate: '2027-09-25',
    orderNo: '125/2570',
    orderDate: '2027-09-10',
    committee: [{ name: 'ครู ก', position: 'ครู', role: 'ประธานกรรมการ' }],
    assetChecks: Object.fromEntries(inv.assets.map((a) => [a.id, { condition: 'good' }])),
    materialChecks: Object.fromEntries(inv.materials.map((m) => [m.id, { countedQty: m.quantityOnHand }])),
    summaryNote: '',
    status: 'in_progress',
    updatedAt: '',
  };
  const prog = computeAuditProgress(audit3of5, inv.assets, inv.materials);
  assert.equal(prog.completedSteps, 3);
  assert.equal(prog.totalSteps, 5);
  assert.equal(prog.percent, 60);

  const rollover = buildFiscalYearRolloverSnapshots([paper], paperLogs, '2570');
  assert.equal(rollover.snapshots.length, 1);
  assert.equal(rollover.snapshots[0].closingQty, 11);
  assert.equal(rollover.totalCarriedValue, 1760);
});

// -------------------------------------------------------------
// Test Suite 32: Regression Guard for Full-System Bug Hunt (2026-12-30)
// -------------------------------------------------------------
test('Suite 32: Bug-hunt regressions (P0 PII scrub, Excel blank-col1 shift, promoted studentKey, audit closingQty, empty date)', async () => {
  // 1. P0-1: No real PII (13-digit personal taxId, personal teacher mobile phones, or DMC student names in defaultStudents)
  const sampleSrc = fs.readFileSync(path.join(rootDir, 'src', 'procurement', 'sampleData.ts'), 'utf-8');
  assert.ok(!sampleSrc.includes('ฐานันดร'), 'sampleData must not contain real individual PII');
  assert.ok(!sampleSrc.includes('1-6201-'), 'sampleData must not contain real 13-digit citizen ID');

  const defaultStudentsSrc = fs.readFileSync(path.join(rootDir, 'src', 'data', 'defaultStudents.ts'), 'utf-8');
  assert.ok(!defaultStudentsSrc.includes('dmcStudentMaster'), 'public defaultStudents must not import dmcStudentMaster');

  const contentPageSrc = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'ContentPage.tsx'), 'utf-8');
  assert.ok(!contentPageSrc.includes('useSchoolRoster'), 'public ContentPage must not pull DMC student names into public bundle');

  // 2. P0-5: Excel Smart Match does NOT shift final exam into coursework when col1 is blank / "-" / "ขาด"
  const { matchPastedRowsToStudents } = await import('../src/utils/excelPaste.ts');
  const students = [
    { id: 's1', code: '3201', name: 'เด็กชายก ข' },
    { id: 's2', code: '3202', name: 'เด็กหญิงค ง' },
    { id: 's3', code: '3203', name: 'เด็กชายจ ฉ' },
  ];
  const matched = matchPastedRowsToStudents(
    [
      ['3201', '60', '25'],
      ['3202', '-', '22'],
      ['3203', '', '18'],
    ],
    students,
    [{ key: 'cw', max: 70 }, { key: 'fin', max: 30 }],
  );
  assert.equal(matched.length, 3);
  assert.deepEqual(matched[0].values, { cw: 60, fin: 25 });
  assert.deepEqual(matched[1].values, { cw: null, fin: 22 }, 'blank/dash in col1 must NOT shift col2 into col1');
  assert.deepEqual(matched[2].values, { cw: null, fin: 18 }, 'empty col1 must NOT shift col2 into col1');

  // 3. P2-10: sameStudent matches promoted class-scoped IDs by studentCode while rejecting different canonical student_<id>
  const { sameStudent } = await import('../src/utils/studentKey.ts');
  const promoted = { id: 'p2_3206', code: '3206', name: 'เด็กชายสมชาย ใจดี' };
  assert.equal(sameStudent({ studentId: 'p1_3206', studentCode: '3206' }, promoted), true);
  assert.equal(sameStudent({ studentId: 'student_3206', studentCode: '3206' }, promoted), true);
  assert.equal(sameStudent({ studentId: 'student_9999', studentCode: '3206' }, promoted), false);

  // 4. P1-22: summarizeAudit compares material countedQty against closingQty of selected fiscalYear
  const { summarizeAudit } = await import('../src/procurement/inventory/inventoryUtils.ts');
  const mat = {
    id: 'm1', code: 'V01', name: 'กระดาษ', category: 'วัสดุสำนักงาน', unit: 'รีม', unitPrice: 100,
    quantityOnHand: 50, minStock: 5, openingBalances: { '2569': 20 }, location: '', notes: '', createdAt: '', updatedAt: '',
  };
  const fyLogs = [
    { id: 'l1', materialId: 'm1', materialCode: 'V01', materialName: 'กระดาษ', unit: 'รีม', type: 'issue', date: '2026-08-01', fiscalYear: '2569', docNo: 'จ.1/2569', referenceText: '', quantity: 5, unitPrice: 100, totalPrice: 500, balanceAfter: 15, actorName: '', notes: '', createdAt: '' },
  ];
  const audit2569 = {
    id: 'audit_2569', fiscalYear: '2569', auditDate: '2026-09-30', orderNo: '1/2569', orderDate: '2026-09-01',
    committee: [], assetChecks: {}, materialChecks: { m1: { countedQty: 15 } }, summaryNote: '', status: 'in_progress', updatedAt: '',
  };
  const summary = summarizeAudit([], [mat], audit2569, fyLogs, '2569');
  assert.equal(summary.materialsDiscrepancy, 0, 'closingQty=15 in FY 2569 should match countedQty=15 even when current quantityOnHand=50');

  // 5. P3-3: resolveSchoolDay rejects empty / malformed date instead of returning open: true
  const { resolveSchoolDay } = await import('../src/data/schoolCalendar.ts');
  assert.equal(resolveSchoolDay('', {}, {}).open, false);
  assert.equal(resolveSchoolDay('invalid-date', {}, {}).open, false);
});
