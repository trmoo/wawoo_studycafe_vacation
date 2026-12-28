/*!
 * 화면 시험 — 서버가 돌려주는 말과 화면이 아는 말이 어긋나지 않는가
 * © 2026 티쳐무 · 모든 권리 보유
 */
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
import { describe, test, ok, eq } from './harness.mjs';
const require = createRequire(import.meta.url);
const { freshServer, at, teacher, SRC } = require('../tools/gas-load.js');
const SEED = require('../tools/seed.js');
const read = (f) => fs.readFileSync(path.join(SRC, f), 'utf8');

describe('화면 ↔ 서버', () => {
  test('출석부 칸 글자표(MARK)에 서버가 내는 값이 모두 있다', () => {
    const mark = new Function(read('tapp.html').match(/var MARK = \{[^\n]*\};/)[0] + ' return MARK;')();
    const { api, gas } = freshServer();
    at(api, '2027-01-20 10:50');
    SEED.plant(api, gas);
    const r = api.apiTSheet(teacher(api));
    const seen = new Set();
    Object.values(r.cells).forEach((days) => days.forEach((c) => c.st.forEach((v) => seen.add(v))));
    ok(seen.size >= 5, [...seen].join());
    seen.forEach((v) => ok(v === '' || mark[v], '모르는 값: ' + v));
    api.STATUSES.forEach((v) => ok(mark[v], v));
  });
  test('학기 중 야자 앱의 말이 남아 있지 않다', () => {
    ['Code.gs', 'index.html', 'teacher.html', 'student.html', 'tapp.html'].forEach((f) => {
      const m = read(f).match(/야자|야간|학부모|미신청|16:50|21:30/);
      ok(!m, f + ' — ' + (m && m[0]));
    });
  });
  test('화면 class 의 seat 상태 모양이 css 에 있다', () => {
    const css = read('css.html');
    ['.seat.off', '.seat .hb', '.seat.st-miss', '.seat.held', 'td.na', '.half.am'].forEach((c) => ok(css.indexOf(c) >= 0, c));
    eq((css.match(/\{/g) || []).length, (css.match(/\}/g) || []).length, '중괄호 짝');
  });
});
