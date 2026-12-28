/*!
 * 미리보기 씨앗 — 지어낸 학생 명단과 지난 날 · 오늘 기록을 가짜 시트에 깐다.
 * © 2026 티쳐무 · 모든 권리 보유
 *
 * ⚠ 실제 신청 학생의 이름을 여기에 넣지 말 것. 이름은 성 + 이름 조각을 무작위로 이은 것이다.
 * ⚠ node 와 브라우저 양쪽에서 돌아야 하므로 ES5 문법으로만 쓴다.
 */
(function (root) {
  'use strict';
  var SUR = '김이박최정강조윤장임한오서신권황안송류홍'.split('');
  var GIV = ['하랑', '서온', '도담', '라온', '이솔', '다올', '해솔', '가람', '나래', '시온', '여울', '보람', '새봄', '단비',
             '한결', '푸름', '은솔', '초롱', '별하', '윤슬', '아름', '소담', '하늬', '마루', '온유', '나린', '다온', '로아'];

  function rng(seed) {
    var s = seed;
    return function () { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  }
  function hex(r, n) { var o = ''; for (var i = 0; i < n; i++) o += '0123456789abcdef'.charAt(Math.floor(r() * 16)); return o; }
  /** 요일마다 0 없음 · 1 오전 · 2 오후 · 3 종일 → 열 칸 */
  function plan(a) { var d = []; a.forEach(function (v) { d.push(!!(v & 1), !!(v & 2)); }); return d; }

  /** 보여 줄 계정 — 종일(PIN 있음) · 처음 들어옴 · 오후만 · 지정석 */
  var DEMO = [
    { g: 1, c: 1, n: 5, name: '김하랑', d: plan([3, 3, 3, 3, 3]), pin: '3141' },
    { g: 2, c: 3, n: 7, name: '이서온', d: plan([1, 1, 1, 1, 1]), pin: '' },
    { g: 1, c: 3, n: 36, name: '박도담', d: plan([2, 2, 2, 2, 2]), pin: '2718' },
    { g: 1, c: 2, n: 37, name: '최다온', d: plan([3, 3, 1, 3, 3]), pin: '1618', fx: 40 }
  ];
  var FIX = [1, 2, 13];

  function plant(api, fake) {
    var r = rng(20270111);
    var ss = fake.SpreadsheetApp.getActiveSpreadsheet();
    var shR = ss.getSheetByName('명단'), shC = ss.getSheetByName('기록'), shS = ss.getSheetByName('감독');
    var list = DEMO.map(function (d) { return Object.assign({}, d); }), used = {};
    DEMO.forEach(function (d) { used[api.sidOf_(d.g, d.c, d.n)] = 1; });
    while (list.length < 36) {
      var g = r() < 0.4 ? 1 : 2, c = 1 + Math.floor(r() * 12), n = 1 + Math.floor(r() * 30);
      var sid = api.sidOf_(g, c, n);
      if (used[sid]) continue;
      used[sid] = 1;
      var x = r(), base = x < 0.5 ? 1 : (x < 0.9 ? 3 : 2), p = [];
      for (var i = 0; i < 5; i++) p.push(r() < 0.06 ? (base === 3 ? 1 : 3) : base);
      list.push({ g: g, c: c, n: n, name: SUR[Math.floor(r() * SUR.length)] + GIV[Math.floor(r() * GIV.length)], d: plan(p), pin: r() < 0.8 ? '2580' : '' });
    }
    FIX.forEach(function (no, k) { list[6 + k * 7].fx = no; });
    var fixed = {};
    list.forEach(function (s) { if (s.fx) fixed[s.fx] = 1; });
    list.forEach(function (s) {
      s.id = 'S' + hex(r, 10);
      s.sid = api.sidOf_(s.g, s.c, s.n);
      var salt = 'seed' + hex(r, 6) + ':';
      shR.appendRow([s.id, s.g, s.c, s.n, s.sid, s.name].concat(s.d.map(function (b) { return b ? 'O' : ''; }))
        .concat([s.pin ? api.sha_(salt + s.pin) : '', s.pin ? salt : '', '2026-12-28 09:00:00', '씨앗', s.fx || '']));
    });

    var today = api.today_(), hm = api.hm_();
    var SUPS = ['박정진', '최감독', '정바름', '한마음', '윤슬기', '강바다'];
    api.courseDays_().forEach(function (date, di) {
      if (date > today) return;
      var free = [];
      for (var no = 1; no <= 114; no++) if (!fixed[no]) free.push(no);
      list.forEach(function (s, idx) {
        if (date === today && idx < DEMO.length) return;                 // 보여 줄 계정은 오늘 아직 고르지 않았다
        var hv = api.halvesNow_(s, date), half = api.halfText_(hv);
        if (!half || (date === today && half === '오후')) return;
        function row(seat, p, memo, at) {
          shC.appendRow([date, s.id, s.sid, s.name, s.g, seat || ''].concat(p.map(function (v, k) { return hv[k < 2 ? 0 : 1] ? v : ''; }))
            .concat([memo, at, at, 0, at || date + ' 09:10:00', memo ? SUPS[di % 6] : '학생', half]));
        }
        var x = r();
        if (x < 0.05) return;                                            // 미입실
        if (x < 0.09) { row(0, ['결석', '결석', '결석', '결석'], '', ''); return; }
        if (x < 0.13) { row(0, ['사유', '사유', '사유', '사유'], '병원(사전 연락)', ''); return; }
        var seat = s.fx || free.splice(Math.floor(r() * free.length), 1)[0];
        var late = x < 0.17 && half !== '오후';                           // 1교시가 끝난 뒤에 온 학생
        var at = date + (half === '오후' ? ' 13:0' : (late ? ' 10:3' : ' 08:4')) + (1 + Math.floor(r() * 8)) + ':00';
        var early = x > 0.96 && half === '종일' && date < today;
        row(seat, early ? ['', '', '', '사유'] : ['', '', '', ''], early ? '보호자 연락 후 조기 귀가' : '', at);
      });
      shS.appendRow([date, '오전', SUPS[di % 6], date + ' 09:10:00', date + ' 12:00:00']);
      if (date < today || hm >= '13:20') shS.appendRow([date, '오후', SUPS[(di + 3) % 6], date + ' 13:30:00', date + ' 16:20:00']);
    });
    api.clearCaches_();
    return { count: list.length };
  }

  var SEED = { plant: plant, DEMO: DEMO, plan: plan };
  if (typeof module !== 'undefined' && module.exports) module.exports = SEED;
  root.SEED = SEED;
})(typeof globalThis !== 'undefined' ? globalThis : this);
