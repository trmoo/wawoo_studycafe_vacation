/*!
 * 깃허브 Pages 화면 만들기 — 첫 화면(바로가기) + 실제 앱 화면(app/)
 * © 2026 티쳐무 · 모든 권리 보유
 *
 *   node tools/site.js   →   dist/site/index.html · app/index.html(학생) · app/teacher.html(교사)
 *                            · demo.html(체험판 안내) · student.html · teacher.html (가짜 시트 위에서 도는 체험판)
 *
 * 화면 코드는 앱스 스크립트와 똑같고, 서버를 부르는 길만 fetch(doPost) 로 바뀐다 (core.html 의 REMOTE).
 * 배포 주소는 site/index.html 맨 아래 rawStudent 링크 한 곳에서 읽는다.
 * 주소 꼴이나 안내 시각 · 바꾸기 횟수가 Code.gs 와 어긋나면 만들지 않는다.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { build, DIST, DEMO_PW } = require('./preview.js');

const OUT = path.join(DIST, 'site');
const launch = fs.readFileSync(path.join(__dirname, '..', 'site', 'index.html'), 'utf8');
const code = fs.readFileSync(path.join(__dirname, '..', 'src', 'Code.gs'), 'utf8');
function fail(msg) { console.error('✖ site/index.html — ' + msg); process.exit(1); }
const href = (id) => (launch.match(new RegExp('id="' + id + '" href="([^"]+)"')) || [])[1];

const raw = href('rawStudent');
if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]{20,}\/exec$/.test(raw || '')) fail('rawStudent 가 배포 주소(…/exec) 꼴이 아닙니다: ' + raw);
if (href('rawTeacher') !== raw + '?page=teacher') fail('rawTeacher 는 학생 주소 + ?page=teacher 여야 합니다.');
if (href('goStudent') !== 'app/' || href('goTeacher') !== 'app/teacher.html') fail('큰 단추는 app/ · app/teacher.html 로 가야 합니다.');
const text = launch.replace(/<[^>]+>/g, '');
['OPEN_AM', 'OPEN_PM', 'CLOSE_AM', 'CLOSE_PM'].forEach((k) => {
  const v = (code.match(new RegExp('var ' + k + " = '([0-9:]+)'")) || [])[1];
  if (!v || text.indexOf(v) < 0) fail('Code.gs 의 ' + k + ' (' + v + ') 가 안내 글에 없습니다.');
});
const max = Number((code.match(/var MAX_CHANGES = (\d+);/) || [])[1]);
if (text.indexOf('하루 ' + (max === 1 ? '한 번' : max + '번')) < 0) fail('바꾸기 횟수가 안내 글과 다릅니다: ' + max);
const foot = (launch.match(/<footer>[\s\S]*?<\/footer>/) || [''])[0];
if (!foot || /티쳐무|모든 권리 보유/.test(foot)) fail('푸터가 없거나 저작권 표시가 있습니다(교내 공용이라 뺀다).');

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, 'app'), { recursive: true });
fs.writeFileSync(path.join(OUT, 'index.html'), launch, 'utf8');
fs.writeFileSync(path.join(OUT, '.nojekyll'), '', 'utf8');
const s = build('student', { out: path.join(OUT, 'app', 'index.html'), remote: raw });
const t = build('teacher', { out: path.join(OUT, 'app', 'teacher.html'), remote: raw });

/* ── 체험판 ── 브라우저 안의 가짜 시트 위에서 진짜 Code.gs 가 돈다. 학생 이름은 모두 지어낸 것이다. */
const { loadServer } = require('./gas-load.js');
const SEED = require('./seed.js');
const people = [[1, 5, 12, '한솔비', '11111', '11111'], [1, 8, 3, '오늘찬', '11111', '     '], [2, 4, 21, '남궁솔', '     ', '11111'], [2, 10, 9, '유다솜', '11 11', ' 1 11']];
const sum = (col) => [0, 1, 2, 3, 4].map((i) => people.filter((p) => p[col][i] === '1').length);
const cells = (t) => t.split('').map((c) => c.trim()).join('\t');
const sample = [
  '\t\t\t\t\t인원\t월\t화\t수\t목\t금', '\t\t\t\t\t오전\t' + sum(4).join('\t'), '\t\t\t\t\t오후\t' + sum(5).join('\t'),
  '연번\t학년\t반\t번호\t성명\t시간\t월\t화\t수\t목\t금'
].concat(...people.map((p, i) => [[i + 1, p[0], p[1], p[2], p[3], '오전', cells(p[4])].join('\t'), '\t\t\t\t\t오후\t' + cells(p[5])])).join('\n');
const parsed = loadServer().api.parseSheet_(sample);
if (parsed.rows.length !== people.length || parsed.rows.some((r) => r.err)) fail('체험판 연습용 표를 서버가 읽지 못합니다: ' + JSON.stringify(parsed.rows));

const guide = fs.readFileSync(path.join(__dirname, '..', 'site', 'demo.html'), 'utf8');
SEED.DEMO.forEach((d) => {
  const sid = loadServer().api.sidOf_(d.g, d.c, d.n);
  if (guide.indexOf('<td>' + sid + '</td><td>' + d.name + '</td><td>' + (d.pin || '비워 두기') + '</td>') < 0) fail('demo.html 의 체험 계정이 씨앗과 다릅니다: ' + sid);
});
/* textarea 는 첫 줄바꿈 하나를 버리므로 하나 더 넣는다 */
const page = guide.replace(/<!--[\s\S]*?-->/, (m) => m.replace(/ *\{\{PW\}\}.*\n/, ''))
  .replace('{{PW}}', () => DEMO_PW).replace('{{SAMPLE}}', () => '\n' + sample);
if (page.indexOf('{{') >= 0) fail('demo.html 에 채우지 못한 자리가 있습니다.');
fs.writeFileSync(path.join(OUT, 'demo.html'), page, 'utf8');
const strip = '체험판입니다 — 여기서 고른 자리는 실제로 정해지지 않습니다. <a href="demo.html" style="color:#fff">체험 안내</a>';
const N = '<b>체험판</b> — 이 창 안의 가짜 시트에서 돌고 아무 데도 보내지 않습니다. 이름은 모두 지어낸 것입니다. 시계는 2027-01-20(수) 10:50 에서 출발합니다. ';
const ds = build('student', { out: path.join(OUT, 'student.html'), strip,
  notice: N + '종일 <b>10105 김하랑 / 3141</b> · 처음 <b>20307 이서온</b> · 오후만 <b>10336 박도담 / 2718</b> · 📌 지정석 <b>10237 최다온 / 1618</b> · <a href="teacher.html">교사 체험</a>' });
const dt = build('teacher', { out: path.join(OUT, 'teacher.html'), strip,
  notice: N + '아무 한글 이름 · 체험용 비밀번호 <b>' + DEMO_PW + '</b> · <a href="student.html">학생 체험</a>' });
console.log('만들었습니다 → dist/site/  (바로가기 · 학생 ' + s.kb + 'KB · 교사 ' + t.kb + 'KB · 체험판 ' + ds.kb + 'KB · ' + dt.kb + 'KB)');
