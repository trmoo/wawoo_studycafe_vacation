/*!
 * 겨울방학 자습실 좌석배치도 — 서버 (Google Apps Script)
 * © 2026 티쳐무 · 모든 권리 보유
 *
 * 2026학년도 동계방학 자기주도학습 (2027. 1. 11. 월 ~ 1. 29. 금, 평일 15일)
 *   오전 1교시 09:00~10:30 · 2교시 10:40~12:10   /   오후 3교시 13:20~14:50 · 4교시 15:00~16:30
 *   학생은 요일마다 오전 · 오후를 따로 신청했다 (월~금 × 오전/오후 = 열 칸).
 *
 * 시트 네 장
 *   명단      — 신청한 학생 (교사 화면 「명단」 탭에서 고친다)
 *   기록      — 날짜마다 학생 한 명 = 한 줄 (좌석 · 1~4교시 · 메모 · 처음 자리 고른 때 · 그날 신청)
 *   감독      — 날짜 · 오전/오후마다 출결을 기록한 교사
 *   변경 기록 — 누가 언제 무엇을 바꿨는지
 *
 * 빠르기 — 여러 명이 동시에 열어도 버티도록
 *   · 「그날 기록」 과 「명단」 을 CacheService 에 두고 읽는다. 시트는 쓸 때만 한 줄씩 고친다.
 *   · 쓰기는 LockService 로 한 번에 하나씩. 자물쇠를 8초 안에 못 잡으면 busy 를 돌려주고
 *     화면이 「잠시 기다려 주세요」 를 띄운 채 저절로 다시 보낸다.
 *   · 캐시를 다시 만드는 일은 자물쇠 안에서만 한다(읽는 쪽이 낡은 값을 덮어쓰지 못하게).
 *
 * 보안
 *   · 화면이 보낸 학번·날짜를 믿지 않는다. 학생은 접속표로 누구인지 가리고, 날짜는 서버 시계로 정한다.
 *   · 학번(숫자 5자리) · 이름(한글 2~5자) · PIN(숫자 4자리) · 메모(100자) 모양을 서버가 검사한다.
 *   · PIN · 교사 비밀번호는 솔트 + SHA-256 해시로만 둔다. 여러 번 틀리면 10분 동안 잠근다.
 *   · 학생 화면에는 다른 학생의 학번 · 학년 · 실명을 보내지 않는다 (홍*동 처럼 가린 이름만).
 */

/* ── 설정 ─────────────────────────────────────────────── */
var APP_NAME = '겨울방학 자습실 좌석배치도';
var TZ = 'Asia/Seoul';
var DATE_FROM = '2027-01-11';              // 운영 기간 (가정통신문) — 이 사이의 평일만 연다
var DATE_TO = '2027-01-29';
var DAYS = ['월', '화', '수', '목', '금'];
var HALVES = ['오전', '오후'];
/* 교시마다 시작 · 끝. 1·2교시 = 오전, 3·4교시 = 오후 */
var PERIODS = [
  { s: '09:00', e: '10:30' }, { s: '10:40', e: '12:10' },
  { s: '13:20', e: '14:50' }, { s: '15:00', e: '16:30' }
];
var OPEN_AM = '08:30';                     // 그날 오전을 신청한 학생이 자리를 고르기 시작하는 시각
var OPEN_PM = '12:10';                     // 그날 오후만 신청한 학생
var CLOSE_AM = '12:10';                    // 오전만 신청한 날은 오전이 끝나면 닫는다
var CLOSE_PM = '16:30';
var SEAT_MAX = 114;
var MAX_CHANGES = 1;                       // 하루에 자리를 바꿀 수 있는 횟수 (처음 고르기는 세지 않는다)
var STATUSES = ['출석', '결석', '사유'];    // 지각 · 조퇴 같은 일은 사유 + 메모
var CLASS_MAX = 12;
var NUM_MAX = 40;
var MEMO_MAX = 100;
var SESSION_SEC = 21600;                   // 접속표 6시간 (CacheService 의 최대)
var CACHE_SEC = 600;                       // 그날 기록 · 명단 캐시 10분 (지나면 시트에서 다시 만든다)
var LOCK_MS = 8000;

var SID_RE = /^[12](0[1-9]|1[0-2])(0[1-9]|[1-3][0-9]|40)$/;   // 학년 1자리 + 반 2자리 + 번호 2자리
var NAME_RE = /^[가-힣]{2,5}$/;
var TNAME_RE = /^[가-힣]{2,6}$/;
var PIN_RE = /^[0-9]{4}$/;
var DATE_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
var TOKEN_RE = /^[0-9a-f]{64}$/;
var ID_RE = /^S[0-9a-f]{10}$/;

var SH_ROSTER = '명단';
var SH_REC = '기록';
var SH_SUP = '감독';
var SH_LOG = '변경 기록';
var HEAD_ROSTER = ['아이디', '학년', '반', '번호', '학번', '이름',
  '월 오전', '월 오후', '화 오전', '화 오후', '수 오전', '수 오후', '목 오전', '목 오후', '금 오전', '금 오후',
  'PIN 해시', 'PIN 솔트', '고친 때', '고친 사람', '지정석'];
/* 명단 시트의 칸 번호 (1부터) */
var COL_D = 7;
var SLOTS = 10;
var COL_PIN = 17;
var COL_AT = 19;
var COL_FIXED = 21;
/* 「처음 고른 때」 — 그 시각 전에 끝난 교시는 자리가 있어도 출석으로 보지 않는다 (종일 신청 학생이 오후에야 온 경우).
   「그날 신청」 — 종일 · 오전 · 오후. 지난 날은 이것으로 셈하므로 나중에 명단을 고쳐도 그날 사실이 남는다 */
var HEAD_REC = ['날짜', '아이디', '학번', '이름', '학년', '좌석', '1교시', '2교시', '3교시', '4교시', '메모',
  '처음 고른 때', '자리 고른 때', '자리 바꾼 횟수', '고친 때', '고친 사람', '그날 신청'];
var HEAD_SUP = ['날짜', '오전/오후', '교사', '처음 기록', '마지막 기록'];
var HEAD_LOG = ['시각', '누가', '무엇을', '내용'];

/* 교사 비밀번호 — 코드에는 원문도 해시도 두지 않는다.
   「① 시트 준비하기」 나 「② 교사 비밀번호 정하기 · 바꾸기」 에서 선생님이 정하면 스크립트 속성 TPW 에 솔트 + 해시만 남는다. */

/* 시계 — 시험 · 미리보기가 시각을 바꿔 끼울 수 있게 한곳에 둔다 */
var CLOCK = { now: function () { return new Date(); } };

/* ── 화면 ─────────────────────────────────────────────── */
function include(name) {
  if (!name) {
    throw new Error('include 는 화면을 만들 때 쓰는 함수입니다. 편집기에서 실행할 함수는 setupSheets 입니다 ' +
      '(위쪽 「실행할 함수」 고르기에서 setupSheets 로 바꾼 뒤 ▶ 를 누르세요).');
  }
  return HtmlService.createHtmlOutputFromFile(name).getContent();
}

function doGet(e) {
  var page = e && e.parameter && e.parameter.page === 'teacher' ? 'teacher' : 'index';
  var t = HtmlService.createTemplateFromFile(page);
  t.BOOT = bootJson_(page);
  return t.evaluate()
    .setTitle(page === 'teacher' ? APP_NAME + ' (교사용)' : APP_NAME)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function boot_(page) {
  return {
    page: page, app: APP_NAME, days: DAYS, halves: HALVES, periods: PERIODS, dates: courseDays_(),
    openAm: OPEN_AM, openPm: OPEN_PM, closeAm: CLOSE_AM, closePm: CLOSE_PM, statuses: STATUSES,
    maxChanges: MAX_CHANGES, seatMax: SEAT_MAX, classMax: CLASS_MAX,
    numMax: NUM_MAX, memoMax: MEMO_MAX, preview: false
  };
}
function bootJson_(page) { return JSON.stringify(boot_(page)).replace(/</g, '\\u003c'); }

/* ── 깃허브 화면에서 오는 요청 ─────────────────────────
   폰에 구글 계정이 여러 개 로그인되어 있으면 이 웹 앱 주소가 …/u/4/… 처럼 바뀌며 열리지 않는다(구글 쪽 버그).
   그래서 같은 화면을 깃허브 Pages 에서도 띄우고, 그 화면은 구글 로그인 정보(쿠키)를 보내지 않은 채 여기로 요청한다.
   로그인 정보가 없으니 구글이 계정을 고를 일이 없다.
   부를 수 있는 것은 화면이 google.script.run 으로 부르던 api 함수뿐이다 — 아래 목록에 없는 이름은 거절한다.
   보내는 꼴: 본문 = {"fn":"apiBoard","args":[…]} (text/plain)   받는 꼴: {"ok":true,"r":결과} 또는 {"ok":false,"err":"…"} */
var REMOTE_API = {
  apiLogin: apiLogin, apiSetPin: apiSetPin, apiLogout: apiLogout, apiBoard: apiBoard, apiPick: apiPick,
  apiTLogin: apiTLogin, apiTBoard: apiTBoard, apiTRoster: apiTRoster, apiTUpdate: apiTUpdate, apiTResetPin: apiTResetPin,
  apiTSetFixed: apiTSetFixed, apiTSheet: apiTSheet, apiTSaveStudent: apiTSaveStudent,
  apiTDeleteStudent: apiTDeleteStudent, apiTBulk: apiTBulk
};
var REMOTE_MAX_BODY = 200000;      // 붙여 넣는 명단(apiTBulk)도 이 안에 든다

function doPost(e) {
  var out;
  try {
    var body = (e && e.postData && e.postData.contents) || '';
    if (body.length > REMOTE_MAX_BODY) throw new Error('보낸 내용이 너무 깁니다.');
    var req = JSON.parse(body);
    var fn = req && req.fn;
    if (typeof fn !== 'string' || !Object.prototype.hasOwnProperty.call(REMOTE_API, fn)) throw new Error('부를 수 없는 함수입니다: ' + String(fn).slice(0, 40));
    var args = Array.isArray(req.args) ? req.args : [];
    out = { ok: true, r: REMOTE_API[fn].apply(null, args) };
  } catch (err) {
    out = { ok: false, err: String((err && err.message) || err).slice(0, 300) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

/* ── 시트 메뉴 ────────────────────────────────────────── */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('자습실')
    .addItem('① 시트 준비하기', 'setupSheets')
    .addItem('② 교사 비밀번호 정하기 · 바꾸기', 'menuChangePw')
    .addItem('③ 시트에 붙여 넣은 명단 정리하기', 'menuNormalize')
    .addSeparator()
    .addItem('화면이 시트와 다를 때 — 캐시 비우기', 'menuClearCache')
    .addItem('웹앱 주소 보기', 'menuUrl')
    .addSeparator()
    .addItem('⏱ 시간 제한 잠시 풀기 (시험해 볼 때)', 'menuFreeOn')
    .addItem('⏱ 시간 제한 다시 켜기', 'menuFreeOff')
    .addToUi();
}

function setupSheets() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  [[SH_ROSTER, HEAD_ROSTER], [SH_REC, HEAD_REC], [SH_SUP, HEAD_SUP], [SH_LOG, HEAD_LOG]].forEach(function (p) {
    var sh = ss.getSheetByName(p[0]) || ss.insertSheet(p[0]);
    if (sh.getLastRow() === 0) {
      sh.getRange(1, 1, 1, p[1].length).setValues([p[1]]).setFontWeight('bold').setBackground('#eef2f8');
      sh.setFrozenRows(1);
    } else {
      ensureHead_(sh, p[1]);                  // 이미 쓰던 시트 — 빈 머리글만 채운다
    }
  });
  /* 날짜 칸이 날짜 값으로 바뀌지 않게 글자 서식으로 둔다 (읽을 때도 dateStr_ 로 한 번 더 다듬는다) */
  ss.getSheetByName(SH_REC).getRange('A:A').setNumberFormat('@');
  ss.getSheetByName(SH_SUP).getRange('A:A').setNumberFormat('@');
  clearCaches_();
  var ui = null;
  try { ui = SpreadsheetApp.getUi(); } catch (e) { /* 편집기에서 ▶ 로 실행하면 창을 띄울 수 없다 — 괜찮다 */ }
  if (ui) {
    if (!teacherPw_()) askPw_(ui, '교사용 비밀번호 정하기');
    ui.alert('시트를 준비했습니다. 이제 편집기에서 배포 → 새 배포 → 웹 앱 으로 배포하세요.' +
      (teacherPw_() ? '' : ' ⚠ 아직 교사용 비밀번호가 없습니다. 메뉴 「② 교사 비밀번호 정하기 · 바꾸기」 로 정해야 교사 화면에 들어갈 수 있습니다.'));
  }
  return true;
}

/** 교사 비밀번호를 솔트 + 해시로 남긴다 (원문은 어디에도 남지 않는다) */
function setTeacherPw_(pw) {
  pw = String(pw || '');
  if (pw.length < 6 || pw.length > 30) return false;
  var salt = token_().slice(0, 16) + ':';
  PropertiesService.getScriptProperties().setProperty('TPW', JSON.stringify({ salt: salt, hash: sha_(salt + pw) }));
  return true;
}

function askPw_(ui, title) {
  var a = ui.prompt(title, '교사 화면에 들어갈 때 쓸 비밀번호 (6~30자). 학생에게 알려 주지 마세요.', ui.ButtonSet.OK_CANCEL);
  if (a.getSelectedButton() !== ui.Button.OK) return false;
  var pw = String(a.getResponseText() || '');
  if (pw.length < 6 || pw.length > 30) { ui.alert('6~30자로 정해 주세요. 정하지 않았습니다.'); return false; }
  var b = ui.prompt(title, '한 번 더 넣어 주세요', ui.ButtonSet.OK_CANCEL);
  if (b.getSelectedButton() !== ui.Button.OK) return false;
  if (String(b.getResponseText() || '') !== pw) { ui.alert('두 번 넣은 비밀번호가 다릅니다. 정하지 않았습니다.'); return false; }
  setTeacherPw_(pw);
  log_('시트 메뉴', title, '');
  return true;
}

function menuChangePw() {
  var ui = SpreadsheetApp.getUi();
  if (askPw_(ui, '교사 비밀번호 정하기 · 바꾸기')) {
    ui.alert('정했습니다. 이미 들어와 있는 선생님은 그대로 쓰고, 새로 들어올 때부터 새 비밀번호를 씁니다.');
  }
}

function menuNormalize() {
  var r = withLock_(function () { return normalizeRoster_('시트 메뉴'); });
  var msg = r.busy ? r.msg : '명단을 정리했습니다. 아이디 ' + r.newIds + '명 · 학번 ' + r.fixed + '명을 채웠고, 잘못된 줄은 ' + r.bad.length + '개입니다.' +
    (r.bad.length ? '\n\n' + r.bad.slice(0, 15).join('\n') : '');
  try { SpreadsheetApp.getUi().alert(msg); } catch (e) { /* 편집기 실행 */ }
  return r;
}

function menuClearCache() {
  clearCaches_();
  try { SpreadsheetApp.getUi().alert('캐시를 비웠습니다. 화면이 다음 갱신 때 시트에서 다시 읽습니다.'); } catch (e) { /* 편집기 실행 */ }
}

/* ── 기간 · 시간 제한 잠시 풀기 (시험해 볼 때) ──────────────────
   방학이 시작되기 전에 시험해 볼 수 있게, 정한 시간 동안 운영 기간(1. 11. ~ 1. 29.)과 시각을 따지지 않는다.
   그 시각이 지나면 저절로 다시 잠긴다. 신청한 요일 · 하루 자리 하나 · 바꾸기 횟수는 그대로다 (토 · 일은 신청이 없으므로 안 된다).
   ⚠ 시트 메뉴로만 켠다 — 교사 화면에 단추를 두면 교사 비밀번호를 아는 누구나 풀 수 있게 된다.
   학생이 20초마다 읽으므로 스크립트 속성을 매번 읽지 않고 캐시에 둔다(속성 읽기는 하루 한도가 있다). */
var FREE_MAX_H = 12;

/** 풀린 동안이면 끝나는 시각(밀리초), 아니면 0 */
function freeUntil_() {
  var c = cache_().get('free');
  var v;
  if (c) v = Number(c) || 0;
  else {
    v = Number(PropertiesService.getScriptProperties().getProperty('FREE_UNTIL')) || 0;
    try { cache_().put('free', String(v), CACHE_SEC); } catch (e) { /* 캐시 없이 간다 */ }
  }
  return v > CLOCK.now().getTime() ? v : 0;
}
/** 화면에 보일 끝나는 시각 — 풀려 있지 않으면 '' */
function freeText_() {
  var v = freeUntil_();
  if (!v) return '';
  var d = new Date(v);
  if (fmt_(d, 'yyyy-MM-dd') === today_()) return fmt_(d, 'HH:mm');
  return Number(fmt_(d, 'MM')) + '월 ' + Number(fmt_(d, 'dd')) + '일 ' + fmt_(d, 'HH:mm');   // 자정을 넘기면 날짜까지
}
/** hours 시간 동안 푼다. 0 이면 다시 잠근다. 끝나는 시각(밀리초)을 돌려준다 */
function setFree_(hours) {
  var p = PropertiesService.getScriptProperties();
  var until = hours > 0 ? CLOCK.now().getTime() + hours * 3600000 : 0;
  if (until) p.setProperty('FREE_UNTIL', String(until)); else p.deleteProperty('FREE_UNTIL');
  try { cache_().put('free', String(until), CACHE_SEC); } catch (e) { cache_().remove('free'); }
  return until;
}

function menuFreeOn() {
  var ui = SpreadsheetApp.getUi();
  var a = ui.prompt('⏱ 시간 제한 잠시 풀기',
    '몇 시간 동안 풀까요? (1~' + FREE_MAX_H + ', 비워 두면 1시간)\n' +
    '그동안은 운영 기간 전이나 자리 고르는 시각이 아닐 때도 학생이 자리를 고를 수 있습니다. 시간이 지나면 저절로 다시 잠깁니다.\n' +
    '신청한 요일 제한은 그대로입니다 (토 · 일에는 시험할 수 없습니다).', ui.ButtonSet.OK_CANCEL);
  if (a.getSelectedButton() !== ui.Button.OK) return false;
  var t = str_(a.getResponseText());
  var h = t === '' ? 1 : Number(t);
  if (!(h >= 1 && h <= FREE_MAX_H) || Math.floor(h) !== h) {
    ui.alert('1~' + FREE_MAX_H + ' 사이의 정수로 적어 주세요. 풀지 않았습니다.');
    return false;
  }
  setFree_(h);
  log_('시트 메뉴', '시간 제한 풀기', h + '시간 (' + freeText_() + '까지)');
  ui.alert('⏱ ' + freeText_() + '까지 시간 제한을 풀었습니다. 학생 · 교사 화면에 「시간 제한 해제 중」 이 보입니다.\n' +
    '시험해 보며 고른 자리는 시트 「기록」 에 남으니, 끝나면 그 줄을 지우고 메뉴 「화면이 시트와 다를 때 — 캐시 비우기」 를 눌러 주세요.\n' +
    '일찍 끝내려면 메뉴 「⏱ 시간 제한 다시 켜기」.');
  return true;
}

function menuFreeOff() {
  setFree_(0);
  log_('시트 메뉴', '시간 제한 다시 켜기', '');
  try { SpreadsheetApp.getUi().alert('시간 제한을 다시 켰습니다.'); } catch (e) { /* 편집기 실행 */ }
  return true;
}

function menuUrl() {
  var u = ScriptApp.getService().getUrl();
  var msg = u ? '학생: ' + u + '\n교사: ' + u + '?page=teacher' : '아직 웹 앱으로 배포하지 않았습니다.';
  try { SpreadsheetApp.getUi().alert(msg); } catch (e) { /* 편집기 실행 */ }
  return msg;
}

/* ── 작은 도구 ────────────────────────────────────────── */
function cache_() { return CacheService.getScriptCache(); }
function sheet_(name) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sh) throw new Error('「' + name + '」 시트가 없습니다. 시트 메뉴 「자습실 → ① 시트 준비하기」 를 먼저 실행하세요.');
  return sh;
}
function hex_(bytes) {
  return bytes.map(function (b) { var v = (b < 0 ? b + 256 : b).toString(16); return v.length < 2 ? '0' + v : v; }).join('');
}
function sha_(s) { return hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(s), Utilities.Charset.UTF_8)); }
function token_() { return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').toLowerCase(); }
function newId_() { return 'S' + token_().slice(0, 10); }
function fmt_(d, f) { return Utilities.formatDate(d, TZ, f); }
function today_() { return fmt_(CLOCK.now(), 'yyyy-MM-dd'); }
function hm_() { return fmt_(CLOCK.now(), 'HH:mm'); }
function stamp_() { return fmt_(CLOCK.now(), 'yyyy-MM-dd HH:mm:ss'); }
function fail_(msg, extra) {
  var r = { ok: false, msg: msg };
  if (extra) for (var k in extra) r[k] = extra[k];
  return r;
}
function str_(v) { return v === null || v === undefined ? '' : String(v).trim(); }

/** 시트가 날짜 글자를 날짜 값으로 바꿔 놓았어도 'yyyy-MM-dd' 로 되돌린다 */
function dateStr_(v) {
  if (v instanceof Date) return fmt_(v, 'yyyy-MM-dd');
  var s = str_(v);
  if (/^'/.test(s)) s = s.slice(1);
  return s;
}
function stampStr_(v) { return v instanceof Date ? fmt_(v, 'yyyy-MM-dd HH:mm:ss') : str_(v); }

function isDate_(s) {
  if (!DATE_RE.test(s)) return false;
  var p = s.split('-');
  var d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]));
  return d.getUTCFullYear() === +p[0] && d.getUTCMonth() === +p[1] - 1 && d.getUTCDate() === +p[2];
}
/** 운영하는 날인가 — 기간 안의 평일. 기간 제한을 잠시 풀었으면 평일이면 된다 */
function isOpenDay_(date) {
  if (DAYS.indexOf(dayName_(date)) < 0) return false;
  return (date >= DATE_FROM && date <= DATE_TO) || !!freeUntil_();
}
/** 운영하는 날 15일 */
function courseDays_() {
  var out = [];
  for (var d = DATE_FROM; d <= DATE_TO; d = addDays_(d, 1)) if (DAYS.indexOf(dayName_(d)) >= 0) out.push(d);
  return out;
}
function dateText_(date) {
  var p = date.split('-');
  return Number(p[1]) + '월 ' + Number(p[2]) + '일(' + dayName_(date) + ')';
}
/** '2026-11-16' → '월' (시간대와 상관없이 달력으로만 셈한다) */
function dayName_(date) {
  var p = date.split('-');
  return '일월화수목금토'.charAt(new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])).getUTCDay());
}
function addDays_(date, n) {
  var p = date.split('-');
  var d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2] + n));
  var mm = d.getUTCMonth() + 1, dd = d.getUTCDate();
  return d.getUTCFullYear() + '-' + (mm < 10 ? '0' : '') + mm + '-' + (dd < 10 ? '0' : '') + dd;
}

/** 시트에 쓰는 글자 다듬기 — 제어 문자를 없애고 길이를 자르고, 수식으로 읽히지 않게 한다 */
function safeCell_(s, max) {
  s = String(s === null || s === undefined ? '' : s).replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  if (max) s = s.slice(0, max);
  if (/^[=+\-@]/.test(s)) s = "'" + s;
  return s;
}
/** 시트에서 읽은 글자에서 수식 막이(') 를 걷어 낸다 */
function unsafeCell_(s) { s = str_(s); return /^'[=+\-@]/.test(s) ? s.slice(1) : s; }

/** 학생 화면에 보이는 가린 이름 — 홍길동 → 홍*동, 김수 → 김*, 남궁민수 → 남**수 */
function mask_(name) {
  name = String(name || '');
  if (name.length <= 1) return '*';
  if (name.length === 2) return name.charAt(0) + '*';
  return name.charAt(0) + new Array(name.length - 1).join('*') + name.charAt(name.length - 1);
}

function truthy_(v) { return v === true || /^(o|O|○|◯|1|y|Y|v|V|✓|✔|TRUE|true)$/.test(str_(v)); }

/** 머리글 줄에서 빈 칸만 채운다 (선생님이 고친 머리글은 건드리지 않는다) */
function ensureHead_(sh, head) {
  var cur = sh.getRange(1, 1, 1, head.length).getValues()[0];
  for (var i = 0; i < head.length; i++) {
    if (!str_(cur[i])) sh.getRange(1, i + 1).setValue(head[i]).setFontWeight('bold').setBackground('#eef2f8');
  }
}

/* 여러 번 틀림 · 너무 잦은 요청을 세는 칸 (CacheService — 10분 · 1분 지나면 저절로 사라진다) */
/** 캐시에 넣기 — 값이 100KB 를 넘는 등으로 실패해도 앱은 시트에서 읽어 계속 돈다 */
function putJ_(key, obj) {
  try { cache_().put(key, JSON.stringify(obj), CACHE_SEC); } catch (e) { /* 캐시 없이 간다 */ }
}
function cnt_(k) { return Number(cache_().get(k) || 0); }
function bump_(k, sec) { cache_().put(k, String(cnt_(k) + 1), sec || 600); }
/** 1분 동안 limit 번까지만 받는다 */
function rate_(key, limit) {
  var k = 'rl:' + key + ':' + Math.floor(CLOCK.now().getTime() / 60000);
  var n = cnt_(k);
  if (n >= limit) return false;
  cache_().put(k, String(n + 1), 120);
  return true;
}

/** 쓰기는 한 번에 하나씩 — 자물쇠를 못 잡으면 busy 로 돌려주어 화면이 기다렸다 다시 보낸다 */
function withLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_MS)) {
    return { ok: false, busy: true, msg: '지금 접속한 사람이 많아 차례를 기다리는 중입니다. 새로고침하지 말고 잠시 기다려 주세요.' };
  }
  try { return fn(); } finally { lock.releaseLock(); }
}

/** api 함수를 감싸 오류가 나도 화면에 한국어로 알린다 */
function guard_(fn) {
  try { return fn(); } catch (e) {
    return { ok: false, msg: '서버에서 문제가 생겼습니다: ' + (e && e.message ? e.message : e) };
  }
}

function log_(who, what, detail) {
  try { sheet_(SH_LOG).appendRow([stamp_(), safeCell_(who, 30), safeCell_(what, 40), safeCell_(detail, 300)]); } catch (e) { /* 기록 실패로 본 작업을 막지 않는다 */ }
}

function clearCaches_() {
  var c = cache_();
  c.remove('roster');
  c.remove('sup');
  c.remove('free');
  var t = today_();
  for (var i = -7; i <= 7; i++) c.remove('day:' + addDays_(t, i));
}

/* ── 접속표 ───────────────────────────────────────────── */
function newSession_(obj) {
  var t = token_();
  cache_().put('ss:' + t, JSON.stringify(obj), SESSION_SEC);
  return t;
}
function getSession_(token, kind) {
  if (typeof token !== 'string' || !TOKEN_RE.test(token)) return null;
  var raw = cache_().get('ss:' + token);
  if (!raw) return null;
  var s;
  try { s = JSON.parse(raw); } catch (e) { return null; }
  return s && s.k === kind ? s : null;
}
/** 학생 접속표 → 명단의 학생. PIN 을 초기화했거나 명단에서 빠졌으면 null (다시 들어오게 한다) */
function studentOf_(token) {
  var s = getSession_(token, 's');
  if (!s) return null;
  var st = rosterById_(s.id);
  if (!st || !st.ph || st.ph.slice(-10) !== s.st) return null;
  return st;
}
function teacherOf_(token) { return getSession_(token, 't'); }

/* ── 명단 ─────────────────────────────────────────────── */
/**
 * 명단 = { v: 판 번호, list: [ {id,g,c,n,sid,name,d,ph,ps,fx,r} ] }   fx = 지정석 번호(없으면 0)
 *   d = 신청 열 칸 [월 오전, 월 오후, 화 오전, … 금 오후] — 자리 = 요일 차례 × 2 + (오후면 1)
 * 캐시에 두고 쓴다. 고칠 때마다 캐시를 지운다.
 */
function roster_(inLock) {
  var raw = cache_().get('roster');
  if (raw) { try { return JSON.parse(raw); } catch (e) { /* 다시 만든다 */ } }
  if (inLock) return buildRoster_();
  var lock = LockService.getScriptLock();
  if (lock.tryLock(3000)) {
    try {
      raw = cache_().get('roster');          // 기다리는 동안 다른 요청이 만들어 두었을 수 있다
      if (raw) return JSON.parse(raw);
      return buildRoster_();
    } finally { lock.releaseLock(); }
  }
  return readRoster_();                      // 자물쇠를 못 잡으면 읽기만 하고 캐시에는 넣지 않는다
}

/** 시트에서 명단을 읽어 캐시에 둔다 (자물쇠 안에서). 손으로 붙여 넣은 줄이 있으면 먼저 다듬는다 */
function buildRoster_() {
  var ro = readRoster_();
  if (ro.needFix) {
    normalizeRoster_('자동 정리');
    ro = readRoster_();
  }
  putJ_('roster', ro);
  return ro;
}

function readRoster_() {
  var sh = sheet_(SH_ROSTER);
  var last = sh.getLastRow();
  var out = { v: stamp_() + '#' + Math.floor(Math.random() * 1e6), list: [], needFix: false };
  if (last < 2) return out;
  var vals = sh.getRange(2, 1, last - 1, HEAD_ROSTER.length).getValues();
  for (var i = 0; i < vals.length; i++) {
    var row = vals[i];
    var name = str_(row[5]);
    if (!name) continue;
    var id = str_(row[0]);
    var g = Number(row[1]), c = Number(row[2]), n = Number(row[3]);
    var sid = str_(row[4]);
    if (!ID_RE.test(id) || sid !== sidOf_(g, c, n)) out.needFix = true;
    if (!ID_RE.test(id) || !SID_RE.test(sid) || !NAME_RE.test(name)) continue;
    var fx = Number(row[COL_FIXED - 1]) || 0;
    out.list.push({
      id: id, g: g, c: c, n: n, sid: sid, name: name,
      d: row.slice(COL_D - 1, COL_D - 1 + SLOTS).map(truthy_),
      ph: str_(row[COL_PIN - 1]), ps: str_(row[COL_PIN]),
      fx: fx >= 1 && fx <= SEAT_MAX && Math.floor(fx) === fx ? fx : 0,
      r: i + 2
    });
  }
  return out;
}

function sidOf_(g, c, n) {
  if (!(g === 1 || g === 2) || !(c >= 1 && c <= CLASS_MAX) || !(n >= 1 && n <= NUM_MAX)) return '';
  if (Math.floor(c) !== c || Math.floor(n) !== n) return '';
  return String(g) + (c < 10 ? '0' : '') + c + (n < 10 ? '0' : '') + n;
}

function rosterById_(id) {
  var list = roster_().list;
  for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
  return null;
}
function rosterBySid_(sid) {
  var list = roster_().list;
  for (var i = 0; i < list.length; i++) if (list[i].sid === sid) return list[i];
  return null;
}
function rosterMap_(ro) {
  var m = {};
  ro.list.forEach(function (s) { m[s.id] = s; });
  return m;
}

/**
 * 시트에 손으로 붙여 넣은 명단을 다듬는다 — 아이디를 붙이고, 학년 · 반 · 번호로 학번을 채우고,
 * 요일 칸을 O 로 맞춘다. (반드시 자물쇠 안에서 부를 것)
 */
function normalizeRoster_(who) {
  var sh = sheet_(SH_ROSTER);
  var last = sh.getLastRow();
  var res = { ok: true, newIds: 0, fixed: 0, bad: [] };
  if (last < 2) return res;
  var range = sh.getRange(2, 1, last - 1, HEAD_ROSTER.length);
  var vals = range.getValues();
  var seen = {};
  var changed = false;
  for (var i = 0; i < vals.length; i++) {
    var row = vals[i];
    var name = str_(row[5]);
    if (!name) continue;
    var g = Number(row[1]), c = Number(row[2]), n = Number(row[3]);
    var sid = sidOf_(g, c, n);
    if (!sid || !NAME_RE.test(name)) { res.bad.push((i + 2) + '번째 줄: 학년 1~2 · 반 1~' + CLASS_MAX + ' · 번호 1~' + NUM_MAX + ' · 이름 한글 2~5자를 확인하세요.'); continue; }
    if (seen[sid]) { res.bad.push((i + 2) + '번째 줄: 학번 ' + sid + ' 이(가) ' + seen[sid] + '번째 줄과 겹칩니다.'); continue; }
    seen[sid] = i + 2;
    if (!ID_RE.test(str_(row[0]))) { row[0] = newId_(); res.newIds++; changed = true; }
    if (str_(row[4]) !== sid) { row[4] = sid; res.fixed++; changed = true; }
    for (var k = COL_D - 1; k < COL_D - 1 + SLOTS; k++) {
      var want = truthy_(row[k]) ? 'O' : '';
      if (str_(row[k]) !== want) { row[k] = want; changed = true; }
    }
  }
  if (changed) {
    range.setValues(vals);
    log_(who, '명단 정리', '아이디 ' + res.newIds + ' · 학번 ' + res.fixed);
  }
  cache_().remove('roster');
  return res;
}

/* ── 그날 기록 ────────────────────────────────────────── */
/**
 * 그날 기록 = { v: 판 번호, rows: { 아이디: {r,seat,p,memo,fa,at,ch,ap} } }
 *   r 은 시트의 줄 번호. 캐시를 다시 만드는 일은 자물쇠 안에서만 한다.
 */
function loadDay_(date, inLock) {
  var key = 'day:' + date;
  var raw = cache_().get(key);
  if (raw) { try { return JSON.parse(raw); } catch (e) { /* 다시 만든다 */ } }
  if (inLock) {
    var d = readDay_(date);
    putJ_(key, d);
    return d;
  }
  var lock = LockService.getScriptLock();
  if (lock.tryLock(3000)) {
    try {
      raw = cache_().get(key);              // 기다리는 동안 다른 요청이 만들어 두었을 수 있다
      if (raw) return JSON.parse(raw);
      var d2 = readDay_(date);
      putJ_(key, d2);
      return d2;
    } finally { lock.releaseLock(); }
  }
  return readDay_(date);                   // 자물쇠를 못 잡으면 읽기만 하고 캐시에는 넣지 않는다
}

function readDay_(date) {
  var sh = sheet_(SH_REC);
  var last = sh.getLastRow();
  var day = { v: stamp_() + '#' + Math.floor(Math.random() * 1e6), rows: {} };
  if (last < 2) return day;
  /* 날짜 칸만 먼저 읽어 그날 줄이 있는 구간만 통째로 읽는다 */
  var col = sh.getRange(2, 1, last - 1, 1).getValues();
  var lo = -1, hi = -1;
  for (var i = 0; i < col.length; i++) {
    if (dateStr_(col[i][0]) === date) { if (lo < 0) lo = i; hi = i; }
  }
  if (lo < 0) return day;
  var vals = sh.getRange(lo + 2, 1, hi - lo + 1, HEAD_REC.length).getValues();
  for (var j = 0; j < vals.length; j++) {
    var row = vals[j];
    if (dateStr_(row[0]) !== date) continue;
    var id = str_(row[1]);
    if (!ID_RE.test(id)) continue;
    day.rows[id] = recOf_(row, lo + 2 + j);
  }
  return day;
}

/** 시트 한 줄 → 기록 { r, seat, p: [1~4교시 표시], memo, fa: 처음 고른 때, at: 고른 때, ch, ap: 그날 신청 } */
function recOf_(row, r) {
  var seat = Number(row[5]) || 0;
  return {
    r: r, seat: seat >= 1 && seat <= SEAT_MAX ? seat : 0,
    p: row.slice(6, 10).map(function (v) { return STATUSES.indexOf(str_(v)) >= 0 ? str_(v) : ''; }),
    memo: unsafeCell_(row[10]), fa: stampStr_(row[11]), at: stampStr_(row[12]), ch: Number(row[13]) || 0,
    ap: str_(row[16])
  };
}
function newRec_() { return { r: 0, seat: 0, p: ['', '', '', ''], memo: '', fa: '', at: '', ch: 0, ap: '' }; }

/** 횟수를 읽기 좋게 — 1 → 「한 번」, 3 → 「3번」 (화면 student.html 의 timesText 와 같은 규칙) */
function timesText_(n) { return n === 1 ? '한 번' : n + '번'; }

/* ── 신청 — 요일마다 오전 · 오후 ─────────────────────────── */
/** [오전, 오후] → 종일 · 오전 · 오후 · '' */
function halfText_(hv) { return hv[0] && hv[1] ? '종일' : (hv[0] ? '오전' : (hv[1] ? '오후' : '')); }
/** 그 요일에 신청한 [오전, 오후] — 지금 명단 기준 */
function halvesNow_(st, date) {
  var i = DAYS.indexOf(dayName_(date));
  return i < 0 || !st ? [false, false] : [!!st.d[2 * i], !!st.d[2 * i + 1]];
}
/** 그날 신청한 [오전, 오후] — 지난 날은 기록에 남긴 「그날 신청」 을 먼저 본다 (명단을 나중에 고쳐도 그날 사실이 남게) */
function halvesOn_(st, rec, date) {
  if (rec && rec.ap && (!st || date < today_())) return [rec.ap !== '오후', rec.ap !== '오전'];
  return halvesNow_(st, date);
}
function anyDay_(d) { return d.some(function (x) { return x; }); }
/** 신청 열 칸 → 글 — 「월~금 종일」 · 「종일 월·화·목·금 / 오전 수」 */
function applyText_(d) {
  var groups = { '종일': [], '오전': [], '오후': [] };
  DAYS.forEach(function (n, i) {
    var t = halfText_([d[2 * i], d[2 * i + 1]]);
    if (t) groups[t].push(n);
  });
  return Object.keys(groups).filter(function (k) { return groups[k].length; }).map(function (k) {
    return groups[k].length === DAYS.length ? '월~금 ' + k : k + ' ' + groups[k].join('·');
  }).join(' / ');
}

/**
 * 선생님이 표시하지 않은 교시를 어떻게 볼까 — [1~4교시] 마다
 *   '' 신청 안 함 · '출석' 자리에 앉아 있었음 · '미' 끝났는데 자리도 표시도 없음 · '예정' 아직
 *   자리를 고른 때가 그 교시가 끝난 뒤면 출석이 아니다 (종일 신청 학생이 오후에야 온 경우 오전은 「미」).
 */
function defaults_(rec, hv, date) {
  var today = today_(), hm = hm_();
  return PERIODS.map(function (p, k) {
    if (!hv[k < 2 ? 0 : 1]) return '';
    var ended = date < today || (date === today && hm >= p.e);
    var began = date < today || (date === today && hm >= p.s);
    var came = !!rec && !!rec.seat && rec.fa.slice(11, 16) < p.e;
    if (came) return began ? '출석' : '예정';
    return ended ? '미' : '예정';
  });
}
/** 교시마다 마지막 값 — 선생님 표시가 있으면 그것, 없으면 defaults_ */
function finals_(rec, hv, date) {
  return defaults_(rec, hv, date).map(function (v, k) { return (rec && rec.p[k]) || v; });
}
/** 지금이 하루의 몇 번째 토막인가 — 시각이 지나 출석 · 미 가 바뀌면 화면이 다시 받게 판 번호에 넣는다 */
function clockSlot_() {
  var hm = hm_(), n = 0;
  PERIODS.forEach(function (p) { if (hm >= p.s) n++; if (hm >= p.e) n++; });
  return today_() + '/' + n;
}

/**
 * 여러 날의 기록을 시트에서 바로 읽는다 (출석부 — 시트가 언제나 최신이다).
 * 날짜 칸만 먼저 읽어 그 기간 줄이 있는 구간만 통째로 읽는다.
 */
function readRecs_(from, to) {
  var sh = sheet_(SH_REC);
  var last = sh.getLastRow();
  var out = [];
  if (last < 2) return out;
  var col = sh.getRange(2, 1, last - 1, 1).getValues();
  var lo = -1, hi = -1;
  for (var i = 0; i < col.length; i++) {
    var d = dateStr_(col[i][0]);
    if (d >= from && d <= to) { if (lo < 0) lo = i; hi = i; }
  }
  if (lo < 0) return out;
  var vals = sh.getRange(lo + 2, 1, hi - lo + 1, HEAD_REC.length).getValues();
  for (var j = 0; j < vals.length; j++) {
    var row = vals[j];
    var date = dateStr_(row[0]);
    if (!(date >= from && date <= to) || !isDate_(date)) continue;
    var id = str_(row[1]);
    if (!ID_RE.test(id)) continue;
    out.push({ date: date, id: id, sid: str_(row[2]), name: unsafeCell_(row[3]), rec: recOf_(row, lo + 2 + j) });
  }
  return out;
}

function saveDay_(date, day) {
  day.v = stamp_() + '#' + Math.floor(Math.random() * 1e6);
  putJ_('day:' + date, day);
}

/**
 * 그날 좌석 → 앉은(또는 맡아 둔) 학생 { 좌석번호: { id, held } }
 *   ① 기록에 적힌 좌석이 먼저다 (명단에 없는 기록은 셈하지 않는다).
 *   ② 지정석이 있는 학생이 그날을 신청했고 아직 기록에 좌석이 없으면 지정석을 맡아 둔다 (held: true).
 *      그 학생이 오지 않아도 다른 학생은 앉을 수 없다. 신청하지 않은 요일에는 맡아 두지 않는다.
 *   지정석을 주기 전에 다른 학생이 오늘 이미 그 자리를 골랐으면 오늘은 그 기록이 이긴다.
 */
function occupy_(day, ro, date) {
  var occ = {};
  var rmap = rosterMap_(ro);
  for (var id in day.rows) {
    var r = day.rows[id];
    if (r.seat && rmap[id]) occ[r.seat] = { id: id, held: false };
  }
  if (!isOpenDay_(date)) return occ;
  ro.list.forEach(function (s) {
    if (!s.fx || !halfText_(halvesNow_(s, date))) return;
    var mine = day.rows[s.id];
    if (mine && mine.seat) return;                 // 오늘 이미 앉았다 (지정석이든 그 전에 고른 다른 자리든)
    if (!occ[s.fx]) occ[s.fx] = { id: s.id, held: true };
  });
  return occ;
}

/** 지정석 학생이 오늘 지정석에만 앉아야 하는가 — 그날 신청했고, 지정석이 비어 있거나 자기 몫일 때 */
function fixedOnly_(st, win, occ) {
  if (!st.fx || !win.half) return false;
  var o = occ[st.fx];
  return !o || o.id === st.id;
}

/** 기록 한 줄을 시트에 쓴다 (자물쇠 안에서). 캐시의 줄 번호가 어긋났으면 찾아서 고친다 */
function writeRec_(date, id, rec, st, who) {
  var sh = sheet_(SH_REC);
  /* 오늘 · 앞날은 지금 명단의 신청을 남기고, 지난 날은 이미 남긴 것을 지킨다 */
  if (!rec.ap || date >= today_()) rec.ap = halfText_(halvesNow_(st, date));
  var vals = [date, id, st.sid, st.name, st.g, rec.seat || ''].concat(rec.p).concat([
    safeCell_(rec.memo, MEMO_MAX), rec.fa || '', rec.at || '', rec.ch || 0, stamp_(), safeCell_(who, 30), rec.ap]);
  if (rec.r) {
    var chk = sh.getRange(rec.r, 1, 1, 2).getValues()[0];
    if (dateStr_(chk[0]) === date && str_(chk[1]) === id) {
      sh.getRange(rec.r, 1, 1, vals.length).setValues([vals]);
      return;
    }
  }
  var found = findRecRow_(sh, date, id);
  if (found) { rec.r = found; sh.getRange(found, 1, 1, vals.length).setValues([vals]); return; }
  sh.appendRow(vals);
  rec.r = sh.getLastRow();
}

function findRecRow_(sh, date, id) {
  var last = sh.getLastRow();
  if (last < 2) return 0;
  var vals = sh.getRange(2, 1, last - 1, 2).getValues();
  for (var i = vals.length - 1; i >= 0; i--) {
    if (dateStr_(vals[i][0]) === date && str_(vals[i][1]) === id) return i + 2;
  }
  return 0;
}

/* ── 감독 교사 (오전 · 오후 따로) ─────────────────────────── */
function sups_() {
  var raw = cache_().get('sup');
  if (raw) { try { return JSON.parse(raw); } catch (e) { /* 다시 만든다 */ } }
  var sh = sheet_(SH_SUP);
  var last = sh.getLastRow();
  var list = [];
  if (last >= 2) {
    sh.getRange(2, 1, last - 1, 3).getValues().forEach(function (r, i) {
      if (str_(r[2])) list.push({ date: dateStr_(r[0]), half: str_(r[1]), name: str_(r[2]), r: i + 2 });
    });
  }
  putJ_('sup', list);
  return list;
}
/** 그날 감독 교사 — [오전 이름들, 오후 이름들] */
function supsOn_(date) {
  return HALVES.map(function (hf) {
    var out = [];
    sups_().forEach(function (s) { if (s.date === date && s.half === hf && out.indexOf(s.name) < 0) out.push(s.name); });
    return out;
  });
}
/** 출결을 기록한 교사를 그날 오전 · 오후 감독 교사로 남긴다 (자물쇠 안에서) */
function addSup_(date, half, name) {
  var list = sups_();
  var sh = sheet_(SH_SUP);
  for (var i = 0; i < list.length; i++) {
    if (list[i].date === date && list[i].half === half && list[i].name === name) {
      sh.getRange(list[i].r, 5).setValue(stamp_());
      return;
    }
  }
  sh.appendRow([date, half, name, stamp_(), stamp_()]);
  list.push({ date: date, half: half, name: name, r: sh.getLastRow() });
  putJ_('sup', list);
}

/* ── 학생이 오늘 자리를 고를 수 있나 ────────────────────── */
/**
 * 신청한 날에만 고른다. half = 그날 신청한 시간(종일 · 오전 · 오후 · ''), from~to = 자리를 고를 수 있는 시각.
 *   오전이 들어 있으면 08:30부터, 오후만이면 12:10부터. 오전만이면 12:10에 닫고, 오후가 들어 있으면 16:30에 닫는다.
 */
function window_(st, date) {
  var half = isOpenDay_(date) ? halfText_(halvesNow_(st, date)) : '';
  var out = { open: false, half: half, from: half === '오후' ? OPEN_PM : OPEN_AM, to: half === '오전' ? CLOSE_AM : CLOSE_PM, why: '' };
  var free = freeUntil_();                     // 시트 메뉴로 제한을 잠시 풀었으면 기간 · 시각은 따지지 않는다
  var term = dateText_(DATE_FROM) + '부터 ' + dateText_(DATE_TO) + '까지';
  if (!free && date < DATE_FROM) out.why = '아직 시작 전입니다. 겨울방학 자기주도학습은 ' + term + '입니다.';
  else if (!free && date > DATE_TO) out.why = '겨울방학 자기주도학습이 끝났습니다 (' + term + ').';
  else if (DAYS.indexOf(dayName_(date)) < 0) out.why = '오늘(' + dayName_(date) + '요일)은 자기주도학습이 없는 날입니다.';
  else if (!half) out.why = '오늘(' + dayName_(date) + '요일)은 신청하지 않은 날입니다 (내 신청: ' + (applyText_(st.d) || '없음') + ').';
  else if (!free && hm_() < out.from) out.why = '오늘은 ' + half + ' 신청 — 자리는 ' + out.from + '부터 고를 수 있습니다.';
  else if (!free && hm_() > out.to) out.why = '오늘 자리 고르기가 끝났습니다 (' + out.to + '까지).';
  else out.open = true;
  return out;
}

/* ═══════════════ 학생 api ═══════════════ */

function apiLogin(sid, name, pin) {
  return guard_(function () {
    sid = str_(sid); name = str_(name); pin = str_(pin);
    if (sid.length > 5 || !SID_RE.test(sid)) return fail_('학번은 숫자 5자리로 적어 주세요. (예: 1학년 1반 5번 → 10105)');
    if (name.length > 5 || !NAME_RE.test(name)) return fail_('이름은 한글 2~5자로 적어 주세요.');
    if (pin && !PIN_RE.test(pin)) return fail_('PIN 은 숫자 4자리입니다.');
    if (cnt_('slf:' + sid) >= 5) return fail_('여러 번 틀려 10분 동안 들어갈 수 없습니다. 기다리거나 감독 선생님께 PIN 초기화를 부탁하세요.');
    if (!rate_('login', 400)) return fail_('지금 들어오는 사람이 많습니다. 잠시 뒤 다시 해 주세요.', { busy: true });
    var st = rosterBySid_(sid);
    if (!st) return fail_('겨울방학 자기주도학습 신청 명단에 없는 학번입니다. 학번을 다시 확인하고, 신청했는데도 이렇게 나오면 담임 선생님께 말씀드리세요.');
    if (st.name !== name) {
      bump_('slf:' + sid);
      return fail_('학번과 이름이 맞지 않습니다. 학번과 이름을 확인하고, 그래도 안 되면 담임 선생님께 말씀드리세요.');
    }
    if (!st.ph) return { ok: false, setup: true, msg: '처음 들어왔네요. 앞으로 쓸 PIN(숫자 4자리)을 정해 주세요.' };
    if (!pin) return fail_('PIN 4자리를 넣어 주세요.');
    if (sha_(st.ps + pin) !== st.ph) {
      bump_('slf:' + sid);
      return fail_('PIN 이 맞지 않습니다. 잊었으면 감독 선생님이나 담임 선생님께 초기화를 부탁하세요.');
    }
    cache_().remove('slf:' + sid);
    return { ok: true, token: newSession_({ k: 's', id: st.id, st: st.ph.slice(-10) }), name: st.name };
  });
}

/** 너무 쉬운 PIN 을 막는다 — 0000 · 1111 · 1234 · 9876 같은 것 */
function weakPin_(pin) {
  if (/^(\d)\1{3}$/.test(pin)) return true;
  var up = '0123456789', down = '9876543210';
  return up.indexOf(pin) >= 0 || down.indexOf(pin) >= 0;
}

function apiSetPin(sid, name, pin, pin2) {
  return guard_(function () {
    sid = str_(sid); name = str_(name); pin = str_(pin); pin2 = str_(pin2);
    if (!SID_RE.test(sid) || !NAME_RE.test(name)) return fail_('학번 · 이름을 다시 확인해 주세요.');
    if (!PIN_RE.test(pin)) return fail_('PIN 은 숫자 4자리로 정해 주세요.');
    if (pin !== pin2) return fail_('두 번 넣은 PIN 이 다릅니다.');
    if (weakPin_(pin)) return fail_('너무 쉬운 PIN 입니다 (같은 숫자 · 이어지는 숫자). 다른 숫자로 정해 주세요.');
    if (cnt_('slf:' + sid) >= 5) return fail_('여러 번 틀려 10분 동안 들어갈 수 없습니다.');
    return withLock_(function () {
      cache_().remove('roster');
      var st = null;
      roster_(true).list.forEach(function (s) { if (s.sid === sid) st = s; });
      var salt = token_().slice(0, 12) + ':';
      var hash = sha_(salt + pin);
      if (!st) return fail_('신청 명단에 없는 학번입니다. 담임 선생님께 말씀드리세요.');
      if (st.name !== name) { bump_('slf:' + sid); return fail_('학번과 이름이 맞지 않습니다.'); }
      if (st.ph) return fail_('이미 PIN 을 정했습니다. PIN 으로 들어오세요. 잊었으면 선생님께 초기화를 부탁하세요.');
      sheet_(SH_ROSTER).getRange(st.r, COL_PIN, 1, 4).setValues([[hash, salt, stamp_(), '학생(PIN 정하기)']]);
      cache_().remove('roster');
      log_(st.sid + ' ' + st.name, 'PIN 정하기', '');
      return { ok: true, token: newSession_({ k: 's', id: st.id, st: hash.slice(-10) }), name: st.name };
    });
  });
}

function apiLogout(token) {
  if (typeof token === 'string' && TOKEN_RE.test(token)) cache_().remove('ss:' + token);
  return { ok: true };
}

/** 학생 화면의 좌석 — 다른 학생은 가린 이름만, 학번 · 학년은 보내지 않는다 */
function apiBoard(token, ver) {
  return guard_(function () {
    var me = studentOf_(token);
    if (!me) return fail_('다시 들어와 주세요.', { relogin: true });
    if (!rate_('s:' + me.id, 30)) return fail_('요청이 너무 잦습니다. 잠시 뒤 저절로 다시 불러옵니다.', { busy: true });
    var date = today_();
    var win = window_(me, date);
    var day = loadDay_(date);
    var ro = roster_();
    var v = day.v + '|' + ro.v;
    var rec = day.rows[me.id];
    var occ = occupy_(day, ro, date);
    var only = fixedOnly_(me, win, occ);
    var base = {
      ok: true, ver: v, date: date, dayName: dayName_(date), hm: hm_(), open: win.open, why: win.why,
      from: win.from, to: win.to, half: win.half,  // 나는 오늘 언제 고르나 · 오늘 신청한 시간(종일 · 오전 · 오후 · '')
      myDays: applyText_(me.d),
      mine: rec && rec.seat ? rec.seat : 0,
      changesLeft: MAX_CHANGES - (rec ? rec.ch : 0),
      /* 지정석 — fixed: 오늘 내 몫으로 맡아 둔 지정석 번호(없으면 0) · fixedOnly: 오늘은 지정석에만 앉는다 */
      fixed: only ? me.fx : 0, fixedOnly: only,
      free: freeText_()                           // 시간 제한을 잠시 풀었으면 끝나는 시각('HH:mm'), 아니면 ''
    };
    if (ver && ver === v) { base.same = true; return base; }
    var rmap = rosterMap_(ro);
    var seats = {};
    for (var no in occ) {
      var o = occ[no];
      var st = rmap[o.id];
      var it = o.id === me.id ? { me: 1, n: me.name } : { n: mask_(st.name) };
      if (st.fx && st.fx === Number(no)) it.fx = 1;   // 📌 지정석
      if (o.held) it.held = 1;                       // 지정석을 맡아 두었고 아직 앉았다고 알리지 않음
      seats[no] = it;
    }
    base.seats = seats;
    return base;
  });
}

/** 자리 고르기. 날짜를 받는 칸은 없다 — 날짜는 서버 시계로 정한다 */
function apiPick(token, seat) {
  return guard_(function () {
    var me = studentOf_(token);
    if (!me) return fail_('다시 들어와 주세요.', { relogin: true });
    seat = Number(seat);
    if (!(seat >= 1 && seat <= SEAT_MAX) || Math.floor(seat) !== seat) return fail_('없는 좌석입니다.');
    if (!rate_('pick:' + me.id, 6)) return fail_('너무 빨리 누르고 있습니다. 잠시 뒤 다시 해 주세요.');
    return withLock_(function () {
      var date = today_();                         // 날짜는 언제나 서버 시계로 — 다른 날 자리를 잡을 수 없다
      var ro = roster_(true);
      var rmap = rosterMap_(ro);
      var st = rmap[me.id];
      if (!st) return fail_('다시 들어와 주세요.', { relogin: true });
      var win = window_(st, date);
      if (!win.open) return fail_(win.why);
      var day = loadDay_(date, true);
      var occ = occupy_(day, ro, date);
      var owner = occ[seat];
      if (owner && owner.id !== st.id) {
        return fail_(owner.held
          ? seat + '번은 다른 학생의 지정석입니다. 다른 자리를 골라 주세요.'
          : seat + '번은 방금 다른 학생이 고른 자리입니다. 다른 자리를 골라 주세요.', { refresh: true });
      }
      /* 지정석이 있는 학생은 신청한 날 지정석에만 앉는다 (지정석을 받기 전에 다른 학생이 오늘 그 자리를 먼저 골랐으면 예외) */
      if (fixedOnly_(st, win, occ) && seat !== st.fx) {
        return fail_('지정석이 있어 오늘은 ' + st.fx + '번에만 앉을 수 있습니다. 자리를 바꿔야 하면 선생님께 말씀드리세요.', { refresh: true });
      }
      var rec = day.rows[st.id] || newRec_();
      if (rec.seat === seat) return { ok: true, seat: seat, changesLeft: MAX_CHANGES - rec.ch };
      /* 지금 앉아 있는 자리에서 옮길 때만 바꾸기로 센다 — 선생님이 [자리 빼기] 한 뒤 다시 고르는 것은 세지 않는다
         (세면 바꾸기를 이미 쓴 학생은 자리를 빼앗긴 뒤 어디에도 앉지 못한다) */
      if (rec.at && rec.seat) {
        if (rec.ch >= MAX_CHANGES) return fail_('오늘은 자리를 ' + timesText_(MAX_CHANGES) + '만 바꿀 수 있어 더 바꿀 수 없습니다. 바꿔야 하면 감독 선생님께 말씀드리세요.');
        rec.ch += 1;
      }
      var before = rec.seat;
      rec.seat = seat;
      rec.at = stamp_();
      if (!rec.fa) rec.fa = rec.at;
      day.rows[st.id] = rec;
      writeRec_(date, st.id, rec, st, '학생');
      saveDay_(date, day);
      log_(st.sid + ' ' + st.name, before ? '자리 바꾸기' : '자리 고르기',
        date + ' ' + (before ? before + '번 → ' : '') + seat + '번' + (seat === st.fx ? ' (지정석)' : ''));
      return { ok: true, seat: seat, changesLeft: MAX_CHANGES - rec.ch };
    });
  });
}

/* ═══════════════ 교사 api ═══════════════ */

function teacherPw_() {
  var raw = PropertiesService.getScriptProperties().getProperty('TPW');
  if (raw) { try { var c = JSON.parse(raw); if (c && c.salt && c.hash) return c; } catch (e) { /* 없는 것으로 본다 */ } }
  return null;
}

function apiTLogin(name, pw) {
  return guard_(function () {
    name = str_(name); pw = String(pw === null || pw === undefined ? '' : pw);
    if (name.length > 6 || !TNAME_RE.test(name)) return fail_('이름은 한글 2~6자로 적어 주세요.');
    if (!pw || pw.length > 30) return fail_('비밀번호를 확인해 주세요.');
    if (cnt_('tlf:' + name) >= 5 || cnt_('tlf*') >= 40) return fail_('비밀번호를 여러 번 틀려 10분 동안 잠겼습니다.');
    var conf = teacherPw_();
    if (!conf) return fail_('아직 교사용 비밀번호를 정하지 않았습니다. 스프레드시트 메뉴 「자습실 → ② 교사 비밀번호 정하기 · 바꾸기」 로 먼저 정해 주세요.');
    if (sha_(conf.salt + pw) !== conf.hash) {
      bump_('tlf:' + name); bump_('tlf*');
      return fail_('이름 또는 비밀번호가 맞지 않습니다.');
    }
    cache_().remove('tlf:' + name);
    return { ok: true, token: newSession_({ k: 't', name: name }), name: name, today: today_() };
  });
}

function tGuard_(token, fn) {
  return guard_(function () {
    var t = teacherOf_(token);
    if (!t) return fail_('다시 들어와 주세요.', { relogin: true });
    if (!rate_('t:' + token.slice(0, 16), 150)) return fail_('요청이 너무 잦습니다. 잠시 뒤 다시 해 주세요.', { busy: true });
    return fn(t);
  });
}

function pubStudent_(s) {
  return { id: s.id, g: s.g, c: s.c, n: s.n, sid: s.sid, name: s.name, d: s.d, dt: applyText_(s.d), pin: !!s.ph, fx: s.fx || 0 };
}

/** 감독 화면 — 그날 신청한 학생 + 기록이 있는 학생 */
function apiTBoard(token, date, ver) {
  return tGuard_(token, function () {
    date = str_(date) || today_();
    if (!isDate_(date)) return fail_('날짜가 잘못되었습니다.');
    var day = loadDay_(date);
    var ro = roster_();
    var sup = supsOn_(date);
    var open = isOpenDay_(date);
    var v = [day.v, ro.v, sup.join('/'), clockSlot_(), open].join('|');
    var base = { ok: true, ver: v, date: date, dayName: dayName_(date), today: today_(), hm: hm_(), free: freeText_(), openDay: open };
    if (ver && ver === v) { base.same = true; return base; }
    var occ = occupy_(day, ro, date);
    var list = [];
    ro.list.forEach(function (s) {
      var rec = day.rows[s.id] || null;
      var hv = open || rec ? halvesOn_(s, rec, date) : [false, false];
      if (!halfText_(hv) && !rec) return;
      var o = pubStudent_(s);
      o.hv = hv;                                   // 그날 신청한 [오전, 오후]
      o.half = halfText_(hv);
      o.seat = rec ? rec.seat : 0;
      /* 지정석을 맡아 두었고 아직 앉았다고 알리지 않은 학생 — 배치도에는 그 자리에 보이게 한다 */
      o.held = !o.seat && !!s.fx && !!occ[s.fx] && occ[s.fx].id === s.id && occ[s.fx].held;
      if (o.held) o.seat = s.fx;
      o.p = rec ? rec.p : ['', '', '', ''];        // 선생님이 한 표시
      o.df = defaults_(rec, hv, date);             // 표시가 없을 때의 값
      o.memo = rec ? rec.memo : ''; o.ch = rec ? rec.ch : 0; o.at = rec ? rec.at : ''; o.fa = rec ? rec.fa : '';
      list.push(o);
    });
    base.list = list;
    base.sups = sup;
    return base;
  });
}

/** 전체 명단 (PIN 해시는 빼고) — 학생 찾기 · 명단 탭 */
function apiTRoster(token) {
  return tGuard_(token, function () {
    return { ok: true, list: roster_().list.map(pubStudent_) };
  });
}

/**
 * 출결 · 메모 · 자리 빼기
 *   patch = { p1?~p4?: 상태|'', memo?: 글, clearSeat?: true }   — 신청하지 않은 교시에는 표시할 수 없다(지우기는 된다)
 */
function apiTUpdate(token, date, id, patch) {
  return tGuard_(token, function (t) {
    date = str_(date); id = str_(id);
    if (!isDate_(date)) return fail_('날짜가 잘못되었습니다.');
    if (!isOpenDay_(date)) return fail_(dateText_(date) + '은 자기주도학습이 없는 날입니다 (' + dateText_(DATE_FROM) + ' ~ ' + dateText_(DATE_TO) + ' 평일).');
    if (!ID_RE.test(id)) return fail_('학생을 찾을 수 없습니다.');
    if (!patch || typeof patch !== 'object') return fail_('바꿀 내용이 없습니다.');
    var marks = [0, 1, 2, 3].filter(function (k) { return patch['p' + (k + 1)] !== undefined; });
    for (var i = 0; i < marks.length; i++) {
      var v = patch['p' + (marks[i] + 1)];
      if (v !== '' && STATUSES.indexOf(v) < 0) return fail_('없는 출결 상태입니다.');
    }
    if (patch.memo !== undefined && String(patch.memo).length > MEMO_MAX) return fail_('메모는 ' + MEMO_MAX + '자까지 쓸 수 있습니다.');
    return withLock_(function () {
      var st = rosterMap_(roster_(true))[id];
      if (!st) return fail_('명단에 없는 학생입니다. 명단에서 빠졌을 수 있습니다.');
      var day = loadDay_(date, true);
      var rec = day.rows[id] || newRec_();
      var hv = halvesOn_(st, rec, date);
      var what = [], halves = {};
      for (var j = 0; j < marks.length; j++) {
        var k = marks[j], nv = patch['p' + (k + 1)], half = k < 2 ? 0 : 1;
        if (nv && !hv[half]) return fail_(st.name + ' 학생은 이날 ' + HALVES[half] + '을 신청하지 않아 ' + (k + 1) + '교시에 표시할 수 없습니다.');
        if (nv === rec.p[k]) continue;
        what.push((k + 1) + '교시 ' + (rec.p[k] || '-') + '→' + (nv || '-'));
        rec.p[k] = nv;
        if (date === today_() && hm_() >= PERIODS[k].s) halves[HALVES[half]] = 1;
      }
      if (patch.memo !== undefined) {
        var m = safeCell_(patch.memo, MEMO_MAX).replace(/^'/, '');
        if (m !== rec.memo) { what.push('메모 「' + m + '」'); rec.memo = m; }
      }
      if (patch.clearSeat && rec.seat) {
        /* 자리를 빼도 이미 시작한 교시의 출석은 남긴다 — 다시 고르면 「처음 고른 때」 를 새로 센다 */
        defaults_(rec, hv, date).forEach(function (d, k) { if (d === '출석' && !rec.p[k]) rec.p[k] = '출석'; });
        what.push(rec.seat + '번 자리 빼기');
        rec.seat = 0; rec.fa = '';
      }
      if (!what.length) return { ok: true, same: true };
      day.rows[id] = rec;
      writeRec_(date, id, rec, st, t.name);
      saveDay_(date, day);
      /* 감독 교사는 그 교시가 시작된 뒤 출결을 표시한 교사만 — 담임이 미리 · 다음 날 적은 「사유」 는 감독으로 치지 않는다 */
      Object.keys(halves).forEach(function (hf) { addSup_(date, hf, t.name); });
      log_(t.name, '출결', date + ' ' + st.sid + ' ' + st.name + ' — ' + what.join(', '));
      return { ok: true };
    });
  });
}

function apiTResetPin(token, id) {
  return tGuard_(token, function (t) {
    id = str_(id);
    if (!ID_RE.test(id)) return fail_('학생을 찾을 수 없습니다.');
    return withLock_(function () {
      cache_().remove('roster');
      var st = rosterMap_(roster_(true))[id];
      if (!st) return fail_('명단에 없는 학생입니다.');
      sheet_(SH_ROSTER).getRange(st.r, COL_PIN, 1, 4).setValues([['', '', stamp_(), safeCell_(t.name, 30)]]);
      cache_().remove('roster');
      cache_().remove('slf:' + st.sid);
      log_(t.name, 'PIN 초기화', st.sid + ' ' + st.name);
      return { ok: true, msg: st.name + ' 학생의 PIN 을 지웠습니다. 다음에 들어올 때 새로 정합니다.' };
    });
  });
}

/**
 * 지정석 주기 · 풀기 (seat 가 0 이면 푼다).
 *   이미 다른 학생의 지정석이면 replace 가 true 일 때만 그 학생의 지정을 풀고 넘긴다.
 *   그 학생이 신청한 요일에만 맡아 둔다.
 */
function apiTSetFixed(token, id, seat, replace) {
  return tGuard_(token, function (t) {
    id = str_(id); seat = Number(seat);
    if (!ID_RE.test(id)) return fail_('학생을 찾을 수 없습니다.');
    if (!(seat === 0 || (seat >= 1 && seat <= SEAT_MAX && Math.floor(seat) === seat))) return fail_('없는 좌석입니다.');
    return withLock_(function () {
      cache_().remove('roster');
      var ro = roster_(true);
      var rmap = rosterMap_(ro);
      var st = rmap[id];
      if (!st) return fail_('명단에 없는 학생입니다. 화면을 새로 불러와 주세요.');
      if (seat === st.fx) return { ok: true, same: true, seat: seat };
      var other = null;
      if (seat) ro.list.forEach(function (x) { if (x.fx === seat && x.id !== id) other = x; });
      if (other && replace !== true) {
        return fail_(seat + '번은 이미 ' + other.sid + ' ' + other.name + ' 학생의 지정석입니다.',
          { taken: { id: other.id, sid: other.sid, name: other.name } });
      }
      var sh = sheet_(SH_ROSTER);
      var who = safeCell_(t.name, 30);
      if (other) sh.getRange(other.r, COL_AT, 1, 3).setValues([[stamp_(), who, '']]);
      sh.getRange(st.r, COL_AT, 1, 3).setValues([[stamp_(), who, seat || '']]);
      cache_().remove('roster');
      /* 지정석을 주기 전에 다른 학생이 오늘 그 자리를 이미 골랐으면 오늘은 그 학생 자리로 둔다 (occupy_ 가 기록을 먼저 본다) */
      var note = '';
      if (seat) {
        var day = loadDay_(today_(), true);
        for (var rid in day.rows) {
          if (rid !== id && day.rows[rid].seat === seat && rmap[rid]) {
            note = '오늘은 이미 ' + rmap[rid].name + ' 학생이 ' + seat + '번에 앉아 있어 오늘은 그대로 두고, 다음 신청일부터 맡아 둡니다.';
          }
        }
      }
      log_(t.name, seat ? '지정석 주기' : '지정석 풀기', st.sid + ' ' + st.name + ' ' +
        (seat ? (st.fx ? st.fx + '번 → ' : '') + seat + '번' : st.fx + '번 풀기') +
        (other ? ' (' + other.sid + ' ' + other.name + ' 학생의 지정을 풂)' : ''));
      return { ok: true, seat: seat, before: st.fx, freed: other ? other.name : '', note: note };
    });
  });
}

/**
 * 출석부 — 15일 전부, 모든 학생. 주차 · 학년 · 반으로 거르는 일은 화면이 한다.
 *   students: 명단의 학생 + 명단에서 빠졌지만 기록이 남은 학생(gone)
 *   cells: { 아이디: [ 날마다 { st: [1~4교시 값], seat, memo } ] }
 */
function apiTSheet(token) {
  return tGuard_(token, function () {
    var dates = courseDays_();
    var ro = roster_();
    var rmap = rosterMap_(ro);
    var students = ro.list.map(pubStudent_);
    var recs = {};
    readRecs_(DATE_FROM, DATE_TO).forEach(function (x) {
      if (dates.indexOf(x.date) < 0) return;
      if (!recs[x.id]) {
        recs[x.id] = {};
        if (!rmap[x.id]) {
          students.push({ id: x.id, g: Number(x.sid.charAt(0)), c: Number(x.sid.slice(1, 3)), n: Number(x.sid.slice(3)), sid: x.sid, name: x.name,
            d: [], dt: '', pin: false, fx: 0, gone: true });
        }
      }
      recs[x.id][x.date] = x.rec;
    });
    students.sort(function (a, b) { return a.sid < b.sid ? -1 : 1; });
    var cells = {};
    students.forEach(function (s) {
      cells[s.id] = dates.map(function (d) {
        var rec = (recs[s.id] || {})[d] || null;
        return { st: finals_(rec, halvesOn_(rmap[s.id], rec, d), d), seat: rec ? rec.seat : 0, memo: rec ? rec.memo : '' };
      });
    });
    return { ok: true, dates: dates, students: students, cells: cells, sups: dates.map(supsOn_), today: today_(), hm: hm_() };
  });
}



/** 명단 — 학생 한 명 추가 · 고치기.  s = {id?, g, c, n, name, d:[열 칸]} */
function apiTSaveStudent(token, s) {
  return tGuard_(token, function (t) {
    var v = checkStudent_(s);
    if (!v.ok) return v;
    return withLock_(function () {
      cache_().remove('roster');
      var ro = roster_(true);
      var dup = null, self = null;
      ro.list.forEach(function (x) {
        if (x.sid === v.sid && x.id !== v.id) dup = x;
        if (v.id && x.id === v.id) self = x;
      });
      if (dup) return fail_('학번 ' + v.sid + ' 은(는) 이미 ' + dup.name + ' 학생이 쓰고 있습니다.');
      if (v.id && !self) return fail_('고치려는 학생을 명단에서 찾을 수 없습니다. 화면을 새로 불러와 주세요.');
      var pinCleared = putStudent_(sheet_(SH_ROSTER), v, self, t.name);
      log_(t.name, self ? '명단 고치기' : '명단 추가', (self ? self.sid + ' ' + self.name + ' → ' : '') + v.sid + ' ' + v.name + ' ' + applyText_(v.d) +
        (pinCleared ? ' (이름이 바뀌어 PIN 초기화)' : ''));
      cache_().remove('roster');
      syncToday_();
      return { ok: true, id: v.id, sid: v.sid, pinCleared: pinCleared };
    });
  });
}

/** 명단 시트에 한 명을 쓴다 (old 가 있으면 그 줄을 고친다). 이름이 바뀌어 PIN 을 지웠으면 true */
function putStudent_(sh, v, old, who) {
  var marks = v.d.map(function (b) { return b ? 'O' : ''; });
  if (!old) {
    v.id = newId_();
    sh.appendRow([v.id, v.g, v.c, v.n, v.sid, v.name].concat(marks).concat(['', '', stamp_(), safeCell_(who, 30), '']));
    return false;
  }
  sh.getRange(old.r, 2, 1, 5 + SLOTS).setValues([[v.g, v.c, v.n, v.sid, v.name].concat(marks)]);
  sh.getRange(old.r, COL_AT, 1, 2).setValues([[stamp_(), safeCell_(who, 30)]]);
  /* 이름이 바뀌면 다른 사람일 수 있다 — PIN 을 지워 새로 정하게 한다 */
  if (old.name === v.name || !old.ph) return false;
  sh.getRange(old.r, COL_PIN, 1, 2).setValues([['', '']]);
  return true;
}

/** 명단을 고친 뒤, 오늘 이미 기록이 있는 학생의 「그날 신청」 도 새 명단에 맞춘다 (자물쇠 안에서) */
function syncToday_() {
  var date = today_();
  var day = loadDay_(date, true);
  var rmap = rosterMap_(roster_(true));
  var changed = false;
  Object.keys(day.rows).forEach(function (id) {
    var st = rmap[id], rec = day.rows[id];
    if (!st || rec.ap === halfText_(halvesNow_(st, date))) return;
    writeRec_(date, id, rec, st, '명단 고침');
    changed = true;
  });
  if (changed) saveDay_(date, day);
}


function checkStudent_(s) {
  if (!s || typeof s !== 'object') return fail_('학생 정보가 없습니다.');
  var id = str_(s.id);
  if (id && !ID_RE.test(id)) return fail_('학생을 찾을 수 없습니다.');
  var g = Number(s.g), c = Number(s.c), n = Number(s.n);
  var name = str_(s.name);
  var sid = sidOf_(g, c, n);
  if (!sid) return fail_('학년(1~2) · 반(1~' + CLASS_MAX + ') · 번호(1~' + NUM_MAX + ')를 확인해 주세요.');
  if (!NAME_RE.test(name)) return fail_('이름은 한글 2~5자로 적어 주세요.');
  if (!Array.isArray(s.d) || s.d.length !== SLOTS) return fail_('신청 시간을 골라 주세요.');
  var d = s.d.map(function (x) { return x === true; });
  if (!anyDay_(d)) return fail_('신청한 시간이 하나도 없습니다 (' + name + ').');
  return { ok: true, id: id, g: g, c: c, n: n, sid: sid, name: name, d: d };
}

function apiTDeleteStudent(token, id) {
  return tGuard_(token, function (t) {
    id = str_(id);
    if (!ID_RE.test(id)) return fail_('학생을 찾을 수 없습니다.');
    return withLock_(function () {
      cache_().remove('roster');
      var st = rosterMap_(roster_(true))[id];
      if (!st) return fail_('명단에 없는 학생입니다.');
      sheet_(SH_ROSTER).deleteRow(st.r);
      cache_().remove('roster');
      log_(t.name, '명단 지우기', st.sid + ' ' + st.name + ' (지난 출결 기록은 「기록」 시트에 남는다)');
      return { ok: true };
    });
  });
}

/**
 * 명단 — 신청 현황 시트를 복사해 그대로 붙여넣기. apply 가 false 면 미리보기만 돌려준다.
 *   붙여넣기 해석은 서버 한 곳(parseSheet_)에서만 한다.
 */
function apiTBulk(token, text, apply) {
  return tGuard_(token, function (t) {
    text = String(text || '');
    if (text.length > 30000) return fail_('한 번에 30000자까지 붙여 넣을 수 있습니다.');
    var res = parseSheet_(text);
    if (!res.rows.length) return fail_('학생을 찾지 못했습니다. 시트에서 「연번」 칸부터 「금」 칸까지 골라 복사했는지 확인해 주세요.');
    var good = res.rows.filter(function (r) { return !r.err; });
    if (apply !== true) {
      var bySid = {}, seen = {};
      roster_().list.forEach(function (x) { bySid[x.sid] = x; });
      good.forEach(function (r) {
        var old = bySid[r.sid];
        seen[r.sid] = 1;
        r.action = !old ? '추가'
          : old.name !== r.name ? '고침 (이름 ' + old.name + ' → ' + r.name + ', PIN 새로)'
          : old.d.join() !== r.d.join() ? '고침 (전: ' + applyText_(old.d) + ')' : '그대로';
      });
      /* 붙여 넣은 표에는 없는데 지금 명단에 있는 학생 — 저절로 지우지 않고 알려만 준다 */
      var left = roster_().list.filter(function (x) { return !seen[x.sid]; }).map(function (x) { return x.sid + ' ' + x.name; });
      return { ok: true, rows: res.rows, good: good.length, counts: countSlots_(good), want: res.want, left: left };
    }
    if (!good.length) return fail_('넣을 수 있는 학생이 없습니다.');
    return withLock_(function () {
      cache_().remove('roster');
      var cur = {};
      roster_(true).list.forEach(function (x) { cur[x.sid] = x; });
      var sh = sheet_(SH_ROSTER);
      var added = 0, updated = 0;
      good.forEach(function (r) {
        var old = cur[r.sid];
        if (old && old.name === r.name && old.d.join() === r.d.join()) return;
        putStudent_(sh, r, old, t.name);
        if (old) updated++; else added++;
      });
      cache_().remove('roster');
      syncToday_();
      log_(t.name, '명단 붙여넣기', '추가 ' + added + ' · 고침 ' + updated);
      return { ok: true, added: added, updated: updated };
    });
  });
}

/** 신청 열 칸마다 몇 명인가 */
function countSlots_(list) {
  var out = [];
  for (var i = 0; i < SLOTS; i++) out.push(list.filter(function (s) { return s.d[i]; }).length);
  return out;
}

/**
 * 신청 현황 시트 읽기 — 학생 한 명이 두 줄이다.
 *     연번  학년  반  번호  성명  오전  1  1  1  1  1
 *                                 오후  1  1  .  1  1      ← 합친 칸이라 앞이 비어 온다
 *   위쪽 인원표(「오전 31 32 31 32 32」)가 함께 들어 있으면 want 로 돌려주어 우리가 센 수와 견주게 한다.
 *   돌려주는 값: { rows: [{g,c,n,sid,name,d,err}], want: [열 칸] 또는 null }
 */
function parseSheet_(text) {
  var rows = [], bySid = {}, cur = null, want = null;
  text.split(/\r?\n/).forEach(function (line) {
    var tabbed = line.indexOf('\t') >= 0;
    var cells = (tabbed ? line.split('\t') : line.trim().split(/\s+/)).map(function (x) { return x.trim(); });
    var at = -1;
    for (var i = 0; i < cells.length && at < 0; i++) if (HALVES.indexOf(cells[i]) >= 0) at = i;
    var head = (at < 0 ? cells : cells.slice(0, at)).filter(function (x) { return x; });
    if (at < 0) {
      /* 머리글 · 안내 줄은 넘어가되, 학생 줄 같은데 오전 · 오후 칸이 없으면 알린다 */
      var nums0 = head.filter(function (x) { return /^\d{1,3}$/.test(x); });
      var nm0 = head.filter(function (x) { return NAME_RE.test(x); });
      if (nums0.length >= 3 && nm0.length) { cur = null; rows.push(bad_(nm0[0], '「오전」 「오후」 칸을 찾지 못했습니다.')); }
      return;
    }
    var half = HALVES.indexOf(cells[at]);
    var marks = cells.slice(at + 1, at + 1 + DAYS.length);
    if (head.length) {
      var names = head.filter(function (x) { return NAME_RE.test(x); });
      var nums = head.filter(function (x) { return /^\d{1,3}$/.test(x); }).map(Number);
      cur = null;
      if (!names.length || nums.length < 3) { rows.push(bad_(head.join(' ').slice(0, 30), '학년 · 반 · 번호 · 성명을 모두 찾지 못했습니다.')); return; }
      var g = nums[nums.length - 3], c = nums[nums.length - 2], n = nums[nums.length - 1];
      var name = names[names.length - 1];
      var sid = sidOf_(g, c, n);
      if (!sid) { rows.push(bad_(name, g + '학년 ' + c + '반 ' + n + '번 — 학년 · 반 · 번호를 확인하세요.')); return; }
      if (bySid[sid] && bySid[sid].name === name) cur = bySid[sid];           // 합치지 않은 표 — 두 줄 모두 이름이 있다
      else {
        cur = { g: g, c: c, n: n, sid: sid, name: name, d: [], got: [false, false], err: '' };
        for (var j = 0; j < SLOTS; j++) cur.d.push(false);
        if (bySid[sid]) cur.err = '학번 ' + sid + ' 이(가) ' + bySid[sid].name + ' 학생과 겹칩니다.';
        else bySid[sid] = cur;
        rows.push(cur);
      }
    } else if (!rows.length) {
      /* 아직 학생이 안 나왔는데 오전 · 오후 줄 — 위쪽 인원표 */
      if (marks.length === DAYS.length && marks.every(function (x) { return /^\d+$/.test(x); })) {
        want = want || [];
        marks.forEach(function (x, k) { want[2 * k + half] = Number(x); });
      }
      return;
    }
    if (!cur) return;                                                          // 앞줄이 잘못된 학생의 둘째 줄
    if (cur.got[half]) { cur.err = cur.err || HALVES[half] + ' 줄이 두 번 나옵니다.'; return; }
    cur.got[half] = true;
    /* 탭 없이 빈칸으로만 갈라진 글은 비어 있는 요일이 사라지므로, 다섯 칸이 다 있거나 하나도 없을 때만 믿는다 */
    if (!tabbed && marks.length && marks.length < DAYS.length) { cur.err = cur.err || HALVES[half] + ' 줄의 빈 요일을 알 수 없습니다. 시트에서 바로 복사해 주세요.'; return; }
    marks.forEach(function (x, k) {
      if (truthy_(x)) cur.d[2 * k + half] = true;
      else if (x) cur.err = cur.err || DAYS[k] + ' ' + HALVES[half] + ' 칸의 「' + x.slice(0, 10) + '」 을(를) 읽지 못했습니다.';
    });
  });
  rows.forEach(function (r) {
    delete r.got;
    if (!r.err && !anyDay_(r.d)) r.err = '신청한 시간이 하나도 없습니다.';
  });
  /* 인원표가 열 칸 모두 있을 때만 견준다 */
  if (want) for (var q = 0; q < SLOTS; q++) if (want[q] === undefined) { want = null; break; }
  return { rows: rows, want: want };

  function bad_(name, err) { return { g: 0, c: 0, n: 0, sid: '', name: name, d: [], err: err }; }
}
