/*!
 * 서버 시험 — 가짜 시트 위에서 진짜 Code.gs 를 돌린다.
 * © 2026 티쳐무 · 모든 권리 보유
 */
import { createRequire } from 'module';
import { describe, test, ok, eq, deepEq } from './harness.mjs';
const require = createRequire(import.meta.url);
const { loadServer, freshServer, at, teacher, student, plan, TEST_PW } = require('../tools/gas-load.js');

const rows = (gas, name) => gas.sheets[name].dump();
const dropCaches = (gas) => Object.keys(gas.cache).forEach((k) => { if (!k.startsWith('ss:')) delete gas.cache[k]; });
const ALL = plan([3, 3, 3, 3, 3]), AM = plan([1, 1, 1, 1, 1]), PM = plan([2, 2, 2, 2, 2]);
const cellOf = (api, tk, id, date) => { const r = api.apiTSheet(tk); return r.cells[id][r.dates.indexOf(date)]; };
const inBoard = (api, tk, id, date) => api.apiTBoard(tk, date).list.find((s) => s.id === id);

describe('운영 기간 · 시트', () => {
  test('가정통신문대로 2027-01-11(월)~01-29(금) 평일 15일', () => {
    const { api } = freshServer();
    const d = api.courseDays_();
    eq(d.length, 15); eq(d[0], '2027-01-11'); eq(d[14], '2027-01-29');
    eq(api.dayName_(d[0]), '월'); eq(api.dayName_(d[14]), '금');
    ok(!d.includes('2027-01-16'));
  });
  test('교시 시각이 가정통신문과 같다', () => {
    const { api } = freshServer();
    eq(api.PERIODS.map((p) => p.s + '~' + p.e).join(), '09:00~10:30,10:40~12:10,13:20~14:50,15:00~16:30');
  });
  test('시트 네 장 · 머리글 · 칸 번호가 맞는다', () => {
    const { api, gas } = freshServer();
    deepEq(rows(gas, '명단')[0], api.HEAD_ROSTER);
    deepEq(rows(gas, '기록')[0], api.HEAD_REC);
    eq(api.HEAD_ROSTER[api.COL_D - 1], '월 오전'); eq(api.HEAD_ROSTER[api.COL_D + api.SLOTS - 2], '금 오후');
    eq(api.HEAD_ROSTER[api.COL_PIN - 1], 'PIN 해시'); eq(api.HEAD_ROSTER[api.COL_AT - 1], '고친 때'); eq(api.HEAD_ROSTER[api.COL_FIXED - 1], '지정석');
    api.setupSheets(); eq(rows(gas, '명단').length, 1);
  });
  test('신청을 글로', () => {
    const { api } = freshServer();
    eq(api.applyText_(ALL), '월~금 종일');
    eq(api.applyText_(plan([3, 3, 1, 3, 3])), '종일 월·화·목·금 / 오전 수');
    eq(api.applyText_(plan([0, 2, 0, 0, 0])), '오후 화');
  });
});

describe('로그인', () => {
  test('교사 — 맞는 비밀번호만, 5번 틀리면 잠김, 비밀번호 전에는 안내', () => {
    const { api } = freshServer();
    ok(api.apiTLogin('김감독', TEST_PW).ok);
    for (let i = 0; i < 5; i++) ok(!api.apiTLogin('박감독', 'x' + i).ok);
    ok(/잠겼/.test(api.apiTLogin('박감독', TEST_PW).msg));
    const b = loadServer(); at(b.api, '2027-01-11 09:00'); b.api.setupSheets();
    ok(/비밀번호 정하기/.test(b.api.apiTLogin('김감독', 'anything').msg));
    ok(b.api.apiTSheet('a'.repeat(64)).relogin);
  });
  test('명단에 없는 학번은 들어오지도 등록하지도 못한다', () => {
    const { api, gas } = freshServer();
    const a = api.apiLogin('10105', '김하늘', '');
    ok(!a.ok && !a.setup && /명단에 없는/.test(a.msg), a.msg);
    ok(!api.apiSetPin('10105', '김하늘', '3141', '3141').ok);
    eq(rows(gas, '명단').length, 1);
  });
  test('PIN 정하기 → 로그인 → 초기화하면 접속이 끊긴다. 이름이 다르면 막는다', () => {
    const { api, gas } = freshServer();
    const tk = teacher(api), s = student(api, tk);
    ok(!api.apiLogin(s.sid, '이하늘', '3141').ok);
    ok(!api.apiLogin(s.sid, '김하늘', '9999').ok);
    ok(api.apiLogin(s.sid, '김하늘', '3141').ok);
    ok(JSON.stringify(rows(gas, '명단')).indexOf('3141') < 0, 'PIN 원문이 시트에 없다');
    ok(api.apiTResetPin(tk, s.id).ok);
    ok(api.apiBoard(s.token).relogin);
    ok(api.apiLogin(s.sid, '김하늘', '').setup);
    deepEq(rows(gas, '명단')[1].slice(6, 16), Array(10).fill('O'), 'PIN 을 지워도 신청은 그대로');
  });
  test('쉬운 PIN 을 막는다', () => {
    const { api } = freshServer();
    const tk = teacher(api);
    const r = api.apiTSaveStudent(tk, { g: 1, c: 1, n: 5, name: '김하늘', d: ALL });
    ['0000', '1234', '9876'].forEach((p) => ok(!api.apiSetPin(r.sid, '김하늘', p, p).ok, p));
  });
});

describe('자리 고르는 시각', () => {
  const tryAt = (d, when) => {
    const { api } = freshServer();
    const s = student(api, teacher(api), { d });
    at(api, when);
    return { b: api.apiBoard(s.token), p: api.apiPick(s.token, 30) };
  };
  [
    ['종일', ALL, '2027-01-11 08:29', false], ['종일', ALL, '2027-01-11 08:30', true], ['종일', ALL, '2027-01-11 16:30', true], ['종일', ALL, '2027-01-11 16:31', false],
    ['오전', AM, '2027-01-11 08:30', true], ['오전', AM, '2027-01-11 12:10', true], ['오전', AM, '2027-01-11 12:11', false],
    ['오후', PM, '2027-01-11 12:09', false], ['오후', PM, '2027-01-11 12:10', true], ['오후', PM, '2027-01-11 16:30', true],
    ['종일', ALL, '2027-01-08 10:00', false], ['종일', ALL, '2027-01-16 10:00', false], ['종일', ALL, '2027-02-01 10:00', false],
    ['종일', ALL, '2027-01-29 10:00', true], ['종일', ALL, '2027-01-13 10:00', true]
  ].forEach(([name, d, when, open]) => test(name + ' 신청 · ' + when + ' → ' + (open ? '열림' : '닫힘'), () => {
    const r = tryAt(d, when);
    eq(r.b.open, open, r.b.why); eq(r.p.ok, open, r.p.msg);
    if (!open) ok(r.b.why.length > 5 && r.p.msg === r.b.why);
  }));
  test('신청하지 않은 요일은 닫힌다', () => {
    const r = tryAt(plan([3, 3, 0, 3, 3]), '2027-01-13 10:00');
    ok(!r.p.ok && /신청하지 않은 날/.test(r.p.msg), r.p.msg);
  });
  test('시간 제한을 풀면 방학 전 평일에도 시험할 수 있고, 시간이 지나면 다시 잠긴다', () => {
    const { api } = freshServer();
    const tk = teacher(api), s = student(api, tk);
    at(api, '2026-12-29 20:00');
    ok(!api.apiPick(s.token, 30).ok);
    api.setFree_(1);
    const p = api.apiPick(s.token, 30); ok(p.ok, p.msg);
    ok(inBoard(api, tk, s.id, '2026-12-29').seat === 30);
    ok(api.apiTUpdate(tk, '2026-12-29', s.id, { p1: '결석' }).ok);
    at(api, '2026-12-29 21:01');
    ok(!api.apiBoard(s.token).open);
    ok(!api.apiTUpdate(tk, '2026-12-29', s.id, { p1: '' }).ok);
    deepEq(cellOf(api, tk, s.id, '2027-01-11').st, ['예정', '예정', '예정', '예정'], '시험 기록은 출석부에 섞이지 않는다');
  });
});

describe('자리', () => {
  test('찬 자리는 못 고르고, 바꾸기는 한 번. 다른 학생은 가린 이름만 보인다', () => {
    const { api } = freshServer();
    const tk = teacher(api);
    const a = student(api, tk, { n: 1, name: '김먼저' }), b = student(api, tk, { n: 2, name: '이나중' });
    ok(api.apiPick(a.token, 10).ok);
    ok(/방금 다른 학생/.test(api.apiPick(b.token, 10).msg));
    ok(api.apiPick(a.token, 11).ok);
    ok(/더 바꿀 수 없/.test(api.apiPick(a.token, 12).msg));
    ok(api.apiPick(b.token, 10).ok, '비워 준 자리는 고를 수 있다');
    const txt = JSON.stringify(api.apiBoard(b.token));
    ok(txt.indexOf(a.sid) < 0 && txt.indexOf('김먼저') < 0 && txt.indexOf('김*저') >= 0);
  });
  test('없는 좌석 번호를 거절한다', () => {
    const { api } = freshServer();
    const s = student(api, teacher(api));
    [0, 115, 1.5, 'x'].forEach((n) => ok(!api.apiPick(s.token, n).ok));
  });
  test('지정석 — 신청한 날만 맡아 두고, 학생은 거기에만 앉는다', () => {
    const { api } = freshServer();
    const tk = teacher(api);
    const a = student(api, tk, { n: 1, name: '김지정', d: plan([2, 0, 2, 2, 2]) }), b = student(api, tk, { n: 2, name: '이보통' });
    ok(api.apiTSetFixed(tk, a.id, 40).ok);
    ok(/지정석/.test(api.apiPick(b.token, 40).msg), '오후만 신청해도 하루 내내 맡아 둔다');
    ok(inBoard(api, tk, a.id, '2027-01-11').held);
    at(api, '2027-01-11 13:00');
    ok(!api.apiPick(a.token, 41).ok);
    ok(api.apiPick(a.token, 40).ok);
    ok(!inBoard(api, tk, a.id, '2027-01-11').held);
    at(api, '2027-01-12 09:00');
    ok(api.apiPick(b.token, 40).ok, '신청하지 않은 화요일에는 다른 학생이 앉는다');
    ok(api.apiTSetFixed(tk, b.id, 40).taken);
    ok(api.apiTSetFixed(tk, b.id, 40, true).ok);
    eq(api.apiTRoster(tk).list.find((x) => x.id === a.id).fx, 0);
  });
});

describe('출결 셈', () => {
  const D = '2027-01-11';
  test('종일 — 08:40에 앉으면 시작한 교시만 출석, 나머지는 예정 → 하루가 끝나면 모두 출석', () => {
    const { api } = freshServer();
    const tk = teacher(api), s = student(api, tk);
    at(api, D + ' 08:40'); api.apiPick(s.token, 5);
    deepEq(cellOf(api, tk, s.id, D).st, ['예정', '예정', '예정', '예정']);
    at(api, D + ' 11:00'); deepEq(cellOf(api, tk, s.id, D).st, ['출석', '출석', '예정', '예정']);
    at(api, D + ' 17:00'); deepEq(cellOf(api, tk, s.id, D).st, ['출석', '출석', '출석', '출석']);
  });
  test('종일 신청 학생이 오후에야 오면 오전은 미입실', () => {
    const { api } = freshServer();
    const tk = teacher(api), s = student(api, tk);
    at(api, D + ' 13:10'); api.apiPick(s.token, 5);
    at(api, D + ' 17:00'); deepEq(cellOf(api, tk, s.id, D).st, ['미', '미', '출석', '출석']);
  });
  test('자리를 바꿔도 처음 고른 때는 그대로 (오전 출석이 사라지지 않는다)', () => {
    const { api } = freshServer();
    const tk = teacher(api), s = student(api, tk);
    at(api, D + ' 08:40'); api.apiPick(s.token, 5);
    at(api, D + ' 13:10'); ok(api.apiPick(s.token, 6).ok);
    at(api, D + ' 17:00'); deepEq(cellOf(api, tk, s.id, D).st, ['출석', '출석', '출석', '출석']);
  });
  test('자리 빼기 — 지난 교시 출석은 남고, 다시 고르기는 바꾸기로 세지 않는다', () => {
    const { api } = freshServer();
    const tk = teacher(api), s = student(api, tk);
    at(api, D + ' 08:40'); api.apiPick(s.token, 5);
    at(api, D + ' 11:00'); ok(api.apiTUpdate(tk, D, s.id, { clearSeat: true }).ok);
    deepEq(cellOf(api, tk, s.id, D).st, ['출석', '출석', '예정', '예정']);
    at(api, D + ' 15:10'); const p = api.apiPick(s.token, 6); ok(p.ok); eq(p.changesLeft, 1);
    at(api, D + ' 17:00'); deepEq(cellOf(api, tk, s.id, D).st, ['출석', '출석', '미', '출석']);
  });
  test('신청하지 않은 교시는 빈칸이고 표시할 수 없다', () => {
    const { api } = freshServer();
    const tk = teacher(api), s = student(api, tk, { d: AM });
    ok(/오후을|오후를|오후/.test(api.apiTUpdate(tk, D, s.id, { p3: '결석' }).msg));
    ok(api.apiTUpdate(tk, D, s.id, { p1: '결석', p2: '사유', memo: '병원' }).ok);
    const c = cellOf(api, tk, s.id, D);
    deepEq(c.st, ['결석', '사유', '', '']); eq(c.memo, '병원');
  });
  test('기간 밖 · 주말에는 출결을 적을 수 없다', () => {
    const { api } = freshServer();
    const tk = teacher(api), s = student(api, tk);
    ['2027-01-08', '2027-01-16', '2027-02-01'].forEach((d) => ok(!api.apiTUpdate(tk, d, s.id, { p1: '결석' }).ok, d));
  });
  test('나중에 명단을 고쳐도 지난 날 기록은 그날 신청대로, 오늘 기록은 새 신청대로', () => {
    const { api } = freshServer();
    const tk = teacher(api), s = student(api, tk, { d: AM });
    at(api, D + ' 09:00'); api.apiPick(s.token, 5);
    at(api, '2027-01-12 09:00'); api.apiPick(s.token, 5);
    ok(api.apiTSaveStudent(tk, { id: s.id, g: 1, c: 1, n: 5, name: '김하늘', d: ALL }).ok);
    at(api, '2027-01-12 17:00');
    deepEq(cellOf(api, tk, s.id, D).st, ['출석', '출석', '', '']);
    deepEq(cellOf(api, tk, s.id, '2027-01-12').st, ['출석', '출석', '출석', '출석']);
  });
  test('명단에서 빠진 학생도 출석부에 기록이 남는다', () => {
    const { api } = freshServer();
    const tk = teacher(api), s = student(api, tk, { d: AM });
    api.apiPick(s.token, 5);
    ok(api.apiTDeleteStudent(tk, s.id).ok);
    at(api, '2027-01-13 17:00');
    const r = api.apiTSheet(tk);
    ok(r.students[0].gone);
    deepEq(r.cells[s.id][0].st, ['출석', '출석', '', '']);
    deepEq(r.cells[s.id][1].st, ['', '', '', '']);
  });
  test('시각이 지나 값이 바뀌면 감독 화면이 다시 받는다 (같으면 same)', () => {
    const { api } = freshServer();
    const tk = teacher(api); student(api, tk);
    at(api, D + ' 09:10'); const v = api.apiTBoard(tk, D).ver;
    at(api, D + ' 09:20'); ok(api.apiTBoard(tk, D, v).same);
    at(api, D + ' 10:31'); ok(!api.apiTBoard(tk, D, v).same);
  });
  test('감독 교사는 오전 · 오후 따로, 미리 적은 사유는 감독으로 치지 않는다', () => {
    const { api } = freshServer();
    const a = teacher(api, '김오전'), b = teacher(api, '이오후'), c = teacher(api, '박담임');
    const s = student(api, a);
    at(api, D + ' 09:10');
    api.apiTUpdate(a, D, s.id, { p1: '출석' });
    api.apiTUpdate(c, D, s.id, { p4: '사유' });
    api.apiTUpdate(c, '2027-01-12', s.id, { p1: '사유' });
    at(api, D + ' 13:30'); api.apiTUpdate(b, D, s.id, { p3: '출석' });
    deepEq(api.supsOn_(D), [['김오전'], ['이오후']]);
    deepEq(api.supsOn_('2027-01-12'), [[], []]);
  });
  test('캐시를 비워도(시트에서 다시 읽어도) 똑같다', () => {
    const { api, gas } = freshServer();
    const tk = teacher(api), s = student(api, tk);
    api.apiPick(s.token, 5); api.apiTUpdate(tk, D, s.id, { p2: '사유', memo: '=1+1' });
    const a = JSON.stringify(inBoard(api, tk, s.id, D));
    dropCaches(gas);
    eq(JSON.stringify(inBoard(api, tk, s.id, D)), a);
    eq(rows(gas, '기록').length, 2);
  });
});

/* 신청 현황 시트를 복사한 꼴 — 합친 칸은 둘째 줄이 비어 온다 (이름은 지어낸 것) */
const sheetText = (people, want) => [
  '"[신청 시 유의사항]', '1. 15일 모두 참여', '2. 오전(1, 2교시), 오후(3, 4교시) 참여는 각각 선택 가능"\t\t\t\t\t\t\t\t\t\t',
  ...(want ? ['\t\t\t\t\t인원\t월\t화\t수\t목\t금', '\t\t\t\t\t오전\t' + want[0].join('\t'), '\t\t\t\t\t오후\t' + want[1].join('\t')] : []),
  '연번\t학년\t반\t번호\t성명\t시간\t월\t화\t수\t목\t금',
  ...people.flatMap(([g, c, n, name, am, pm], i) => [
    [i + 1, g, c, n, name, '오전', ...am.split('')].join('\t').replace(/0(?=\t|$)/g, (m, o, t) => m),
    ['', '', '', '', '', '오후', ...pm.split('')].join('\t')
  ])
].join('\r\n').replace(/(오전|오후)((?:\t[.1])+)/g, (m) => m.replace(/\./g, ''));

describe('신청 현황 시트 붙여넣기', () => {
  const P = [[1, 6, 10, '김가나', '11111', '11111'], [1, 12, 25, '이다라', '11111', '.....'], [2, 9, 6, '박마바', '.....', '11111'], [2, 11, 2, '최사아', '11.11', '.1.11']];
  test('합친 칸 · 오전/오후 두 줄 · 빈 요일을 그대로 읽는다', () => {
    const { api } = freshServer();
    const tk = teacher(api);
    const r = api.apiTBulk(tk, sheetText(P, [[3, 3, 2, 3, 3], [2, 3, 2, 3, 3]]), false);
    ok(r.ok, r.msg); eq(r.rows.length, 4); eq(r.good, 4, JSON.stringify(r.rows));
    deepEq(r.rows.map((x) => x.sid), ['10610', '11225', '20906', '21102']);
    deepEq(r.rows[1].d, AM); deepEq(r.rows[2].d, PM); deepEq(r.rows[3].d, plan([1, 3, 0, 3, 3]));
    deepEq(r.counts, r.want, '시트 인원표와 같다');
  });
  test('넣고 나서 다시 붙여 넣으면 바뀐 학생만 고친다 — PIN 은 그대로, 없는 학생은 알려만 준다', () => {
    const { api, gas } = freshServer();
    const tk = teacher(api);
    const r = api.apiTBulk(tk, sheetText(P), true); eq(r.added, 4);
    ok(api.apiSetPin('10610', '김가나', '3141', '3141').ok);
    const Q = [[1, 6, 10, '김가나', '11111', '.....'], P[1], P[2]];
    const pv = api.apiTBulk(tk, sheetText(Q), false);
    eq(pv.want, null); deepEq(pv.left, ['21102 최사아']); eq(pv.rows[1].action, '그대로');
    const w = api.apiTBulk(tk, sheetText(Q), true); eq(w.updated, 1); eq(w.added, 0);
    eq(rows(gas, '명단').length, 5);
    ok(api.apiLogin('10610', '김가나', '3141').ok);
  });
  test('인원표가 다르면 다른 칸을 알 수 있다', () => {
    const { api } = freshServer();
    const r = api.apiTBulk(teacher(api), sheetText(P, [[9, 3, 2, 3, 3], [2, 3, 2, 3, 3]]), false);
    eq(r.want[0], 9); eq(r.counts[0], 3);
  });
  test('합치지 않아 두 줄 모두 이름이 있는 표도 읽는다', () => {
    const { api } = freshServer();
    const r = api.parseSheet_('1\t1\t6\t10\t김가나\t오전\t1\t\t1\t\t1\n1\t1\t6\t10\t김가나\t오후\t\t1\t\t1\t');
    eq(r.rows.length, 1); eq(r.rows[0].err, ''); deepEq(r.rows[0].d, plan([1, 2, 1, 2, 1]));
  });
  test('잘못된 줄은 까닭과 함께 빼고, 그 둘째 줄이 앞 학생에게 붙지 않는다', () => {
    const { api } = freshServer();
    const r = api.parseSheet_(sheetText([P[1], [3, 1, 1, '정삼학', '11111', '11111'], [2, 1, 1, '한영영', '.....', '.....'], [1, 12, 25, '강겹침', '11111', '.....']]));
    eq(r.rows.length, 4); eq(r.rows[0].err, ''); deepEq(r.rows[0].d, AM);
    ok(/3학년/.test(r.rows[1].err)); ok(/하나도 없/.test(r.rows[2].err)); ok(/겹칩니다/.test(r.rows[3].err));
  });
  test('읽을 수 없는 칸 · 탭이 사라진 글은 짐작하지 않고 오류로 알린다', () => {
    const { api } = freshServer();
    ok(/읽지 못/.test(api.parseSheet_('1\t1\t6\t10\t김가나\t오전\t1\t?\t1\t1\t1').rows[0].err));
    ok(/빈 요일/.test(api.parseSheet_('1 1 6 10 김가나 오전 1 1 1').rows[0].err));
    ok(!api.apiTBulk(teacher(api), '아무 글', false).ok);
  });
});

describe('명단 고치기 · 시트에 직접 붙여 넣기', () => {
  test('이름이 바뀌면 PIN 을 지우고, 같은 학번 · 빈 신청은 막는다', () => {
    const { api } = freshServer();
    const tk = teacher(api), s = student(api, tk);
    ok(!api.apiTSaveStudent(tk, { g: 1, c: 1, n: 5, name: '이겹침', d: ALL }).ok);
    ok(!api.apiTSaveStudent(tk, { g: 1, c: 1, n: 6, name: '이빈칸', d: plan([0, 0, 0, 0, 0]) }).ok);
    ok(api.apiTSetFixed(tk, s.id, 7).ok);
    const r = api.apiTSaveStudent(tk, { id: s.id, g: 1, c: 1, n: 5, name: '김하눌', d: AM });
    ok(r.ok && r.pinCleared);
    const x = api.apiTRoster(tk).list[0];
    ok(!x.pin && x.fx === 7); deepEq(x.d, AM);
  });
  test('시트에 1 로 적어 넣은 줄은 아이디 · 학번 · O 로 다듬는다', () => {
    const { api, gas } = freshServer();
    gas.sheets['명단'].appendRow(['', 1, 6, 10, '', '김가나', 1, '', 1, '', 1, '', 1, '', 1, '', '', '', '', '', '']);
    const r = api.menuNormalize(); eq(r.newIds, 1);
    const st = api.apiTRoster(teacher(api)).list[0];
    eq(st.sid, '10610'); deepEq(st.d, AM);
  });
});
