/*!
 * 깃허브 Pages 화면 만들기 — 첫 화면(바로가기) + 실제 앱 화면(app/)
 * © 2026 티쳐무 · 모든 권리 보유
 *
 *   node tools/site.js   →   dist/site/index.html · app/index.html(학생) · app/teacher.html(교사)
 *
 * 화면 코드는 앱스 스크립트와 똑같고, 서버를 부르는 길만 fetch(doPost) 로 바뀐다 (core.html 의 REMOTE).
 * 배포 주소는 site/index.html 맨 아래 rawStudent 링크 한 곳에서 읽는다.
 * 주소 꼴이나 안내 시각 · 바꾸기 횟수가 Code.gs 와 어긋나면 만들지 않는다.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { build, DIST } = require('./preview.js');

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
console.log('만들었습니다 → dist/site/  (바로가기 · 학생 ' + s.kb + 'KB · 교사 ' + t.kb + 'KB)');
