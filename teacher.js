// Teacher app: a phone-first portal for teachers (اليوم · حصصي · طلابي · المزيد + الرسايل).
// Flow: start the session from «اليوم» (opens 10 minutes early) → the session room with a countdown → «أنهِ»
// → the session report (attendance, recitation, video, activities, a word for parents) → «ابعت» to the supervisor,
// who approves it or returns it with a reason. Live session state lives on the attendance doc (startedAt/endedAt),
// the report on the reports doc (status: submitted | approved | returned). Unsent drafts stay on this device only,
// so parents never see half-written reports.
import * as U from './util.js';
const { esc, fmtN, fmtDate, fmtDay, fmtTime, ST, RATINGS } = U;

const TZ = 'Africa/Cairo';
const OPEN_EARLY = 10 * 60000;   // «ابدأ» opens 10 minutes before the start
const LATE_AFTER = 10 * 60000;   // starting more than 10 minutes late needs a reason
const UNDO_FOR = 10 * 60000;     // «رجوع عن ابدأ» is allowed for the first 10 minutes
const NEEDS_DAYS = 14;           // how far back «محتاج منك» looks
export const REP_ST = { submitted: ['بانتظار المشرفة', 'late'], approved: ['اتوافق عليه', 'ok'], returned: ['رجع للتعديل', 'miss'] };
const STEPS = ['الحضور', 'التسميع', 'الفيديو', 'الأنشطة', 'كلمة للأهل'];

let X; // context from app.js
const T = { tab: 'today', room: null, ses: 'need', kid: null, more: '', rw: null, timer: null };
export function initTeacher(ctx) { X = ctx; }
export const teacherTabs = [['t-today', 'اليوم'], ['t-ses', 'حصصي'], ['t-kids', 'طلابي'], ['t-more', 'المزيد']];

const D = () => X.D();
const now = () => Date.now();
const cairoToday = () => U.localDate(now(), TZ);
const durMs = s => X.durOf(s) * 60000;
const chip = (t, c) => X.chip(t, c);
const repStatus = r => r ? (r.status || 'approved') : '';  // reports written before this flow count as approved
const mine = () => D().students;
const tid = () => X.S.prof.teacherId || '';
const myT = () => D().teachers[tid()] || {};
const dayKey = o => U.localDate(o.ms, TZ);
const viewT = ms => fmtTime(U.localTime(ms, U.VIEW_TZ));
const minsLeft = ms => Math.max(0, Math.ceil((ms - now()) / 60000));

/* ---------- session state ---------- */
function stateOf(o) {
  const date = dayKey(o), s = o.s, a = X.rec(date, s.id), r = X.repOf(date, s.id);
  const start = o.ms, end = o.ms + durMs(s), t = now();
  const started = !!(a && a.startedAt), ended = !!(a && (a.endedAt || (a.startedAt && t >= end)));
  let k;
  if (a && !a.startedAt) k = 'marked';                 // attendance recorded by hand (old flow or supervisor)
  else if (started && !ended) k = 'live';
  else if (started) k = 'done';
  else if (t >= end) k = 'missed';
  else if (t >= start - OPEN_EARLY) k = 'open';
  else k = 'soon';
  return { o, s, date, a, r, start, end, k, late: t > start + LATE_AFTER, canUndo: started && !ended && t < a.startedAt + UNDO_FOR && !r };
}
const todayList = () => X.sessionsOn(cairoToday(), mine()).map(stateOf);
function nextSession() {
  const L = todayList();
  return L.find(x => x.k === 'live') || L.find(x => x.k === 'open') || L.find(x => x.k === 'soon') || null;
}
/** Sessions of the last NEEDS_DAYS days that still need something from the teacher. */
function needs() {
  const out = [], t0 = cairoToday();
  for (let i = NEEDS_DAYS; i >= 0; i--) {
    const d = U.addDays(t0, -i);
    for (const o of X.sessionsOn(d, mine())) {
      const x = stateOf(o);
      if (['soon', 'open', 'live'].includes(x.k)) continue;
      const st = x.a && x.a.status;
      if (st && ['absent', 'excused', 'tabsent', 'resched'].includes(st)) continue;
      const rs = repStatus(x.r);
      if (rs === 'submitted' || rs === 'approved') continue;
      out.push(x);
    }
  }
  return out.sort((a, b) => b.start - a.start);
}

/* ---------- shell ---------- */
export function teacherView(tab) {
  clearInterval(T.timer); T.timer = null;
  if (T.room && tab === 't-today') return roomView();
  const v = { 't-today': todayView, 't-ses': sesView, 't-kids': kidsView, 't-more': moreView, 't-msg': msgView }[tab];
  // the clock moves: re-render the live screens every 20 seconds while nothing is open on top
  if (tab === 't-today') T.timer = setInterval(() => { if (X.S.tab === 't-today' && document.getElementById('overlay').hidden) X.render(); }, 20000);
  return `<div class="tapp">${topBar(tab)}${v ? v() : ''}</div>`;
}
function topBar(tab) {
  const unread = D().msgs.filter(m => m.from !== 'teacher' && !m.read).length;
  const alerts = notifications().length;
  const ttl = { 't-today': 'اليوم', 't-ses': 'حصصي', 't-kids': T.kid ? '' : 'طلابي', 't-more': T.more ? '' : 'المزيد', 't-msg': 'الرسايل' }[tab];
  return `<div class="tbar">${ttl ? `<h1>${ttl}</h1>` : '<span></span>'}<div class="tbar-a">
    <button class="tico" type="button" data-act="t-go" data-tab="t-msg" aria-label="الرسايل">${ICON.msg}<span>الرسايل</span>${unread ? `<i class="badge">${unread}</i>` : ''}</button>
    <button class="tico round" type="button" data-act="t-more" data-k="notif" aria-label="الإشعارات">${ICON.bell}${alerts ? `<i class="badge">${alerts}</i>` : ''}</button>
  </div></div>
  <p class="tsub">${fmtDay(cairoToday())} · المواعيد بتوقيتك (${esc(U.zoneName(U.VIEW_TZ))})</p>`;
}
export function bottomNav(tab) {
  if (tab === 't-today' && T.room) return '';
  const n = needs().length;
  const items = [['t-today', 'اليوم', ICON.home], ['t-ses', 'حصصي', ICON.cam], ['t-kids', 'طلابي', ICON.kids], ['t-more', 'المزيد', ICON.grid]];
  return `<nav class="bnav" aria-label="التنقل">${items.map(([k, l, ic]) => `<button type="button" data-act="t-go" data-tab="${k}" aria-current="${tab === k ? 'page' : 'false'}">${ic}${k === 't-ses' && n ? `<i class="badge">${n}</i>` : ''}<span>${l}</span></button>`).join('')}</nav>`;
}

/* ---------- 1. اليوم ---------- */
function heroCard(x) {
  const s = x.s, end = x.end;
  const lbl = x.k === 'live' ? 'شغّالة' : 'الحصة الجاية';
  const when = x.date === cairoToday() ? 'اليوم' : fmtDay(x.date);
  let body = '';
  if (x.k === 'live') {
    body = `<button class="hbtn" type="button" data-act="t-room" data-sid="${s.id}" data-d="${x.date}">ارجع للحصة</button>
      ${x.canUndo ? `<button class="hbtn ghost" type="button" data-act="t-undo" data-sid="${s.id}" data-d="${x.date}">رجوع عن ابدأ</button>` : ''}`;
  } else if (x.k === 'open') {
    body = `<button class="hbtn" type="button" data-act="t-start" data-sid="${s.id}" data-d="${x.date}">ابدأ</button>`;
  } else {
    body = `<button class="hbtn" type="button" disabled>ابدأ</button>`;
  }
  return `<section class="hero">
    <span class="tape" aria-hidden="true"></span>
    <span class="hl">${lbl}</span>
    <b class="ht">${x.k === 'live' ? 'من ' + viewT(x.start) + ' لحد ' + viewT(end) : when + ' · ' + viewT(x.start)}</b>
    <span class="hn">${esc(s.name)}${x.o.slot.makeup ? ' · حصة تعويضية' : x.o.slot.review ? ' · مراجعة' : ''}</span>
    <span class="hm">${X.durOf(s)} دقيقة · الطالب في ${esc(U.zoneName(U.kTz(s)))} (${fmtTime(U.localTime(x.start, U.kTz(s)))} عنده)</span>
    <span class="hm">${ICON.clock} ${x.k === 'soon' ? 'الدخول يفتح من ' + viewT(x.start - OPEN_EARLY) : x.k === 'open' ? (x.late ? 'اتأخرت ' + Math.floor((now() - x.start) / 60000) + ' دقيقة · هتكتب السبب' : 'الدخول مفتوح دلوقتي') : 'باقي ' + minsLeft(end) + ' دقيقة'}</span>
    ${body}
  </section>`;
}
/* weekly schedule strip at the top of «اليوم»: the 7 days starting today, Cairo time, today highlighted */
function weekStrip() {
  const today = U.parse(cairoToday()).getDay(), act = mine().filter(s => !U.isPaused(s));
  const days = [0, 1, 2, 3, 4, 5, 6].map(i => (today + i) % 7).map(d => { const L = []; act.forEach(s => U.slotsOf(s).filter(sl => sl.day === d).forEach(sl => L.push({ s, sl }))); L.sort((a, b) => a.sl.time.localeCompare(b.sl.time)); return [d, L]; });
  const total = days.reduce((n, [, L]) => n + L.length, 0);
  if (!total) return '';
  return `<section class="wk" aria-label="جدولي الأسبوعي">
    <div class="wkh"><h2 class="th2">جدولي الأسبوعي</h2><small>${total === 1 ? 'حصة واحدة' : total === 2 ? 'حصتين' : total + (total <= 10 ? ' حصص' : ' حصة')} في الأسبوع · بتوقيت مصر</small></div>
    <div class="wks">${days.map(([d, L]) => `<div class="wkd${d === today ? ' now' : ''}${L.length ? '' : ' off'}"><b>${U.DAYS[d]}${d === today ? ' <i>النهارده</i>' : ''}</b>
      ${L.length ? L.map(x => `<button class="wki" type="button" data-act="t-kid" data-sid="${x.s.id}"><span>${fmtTime(x.sl.time)}</span><em>${esc(x.s.name)}</em><small>${X.durOf(x.s)} د${x.sl.review ? ' · مراجعة' : ''}</small></button>`).join('') : '<span class="wkn">إجازة</span>'}</div>`).join('')}</div>
  </section>`;
}
function todayView() {
  const L = todayList(), nx = nextSession(), x = X.duesOf(tid(), U.thisMonth()), n = needs().length;
  return `${weekStrip()}
  ${nx ? heroCard(nx) : `<section class="hero quiet"><span class="tape" aria-hidden="true"></span><span class="hl">الحصة الجاية</span><b class="ht">مفيش حصص تانية النهارده</b><span class="hm">ربنا يبارك في وقتك.</span></section>`}
  ${n ? `<button class="tnote warn" type="button" data-act="t-go" data-tab="t-ses">${n === 1 ? 'حصة واحدة محتاجة' : n + ' حصص محتاجة'} تقرير منك ${ICON.chev}</button>` : ''}
  <h2 class="th2">حصص اليوم</h2>
  ${L.length ? `<div class="tlist">${L.map(x => `<button class="trow" type="button" data-act="t-sess" data-sid="${x.s.id}" data-d="${x.date}">
      <span class="tt">${viewT(x.start)}</span>
      <span class="tw"><b>${esc(x.s.name)}</b><small>${X.durOf(x.s)} دقيقة${x.o.slot.makeup ? ' · تعويضية' : ''}</small></span>
      ${rowChip(x)}${ICON.chev}</button>`).join('')}</div>` : '<div class="empty">مفيش حصص ليك النهارده.</div>'}
  <button class="trow money" type="button" data-act="t-more" data-k="pay"><span class="tw"><b>مرتبي لحد دلوقتي</b><small>${U.monthLabel(U.thisMonth())}</small></span><b class="amt">${fmtN(x.due)} ج.م</b>${ICON.chev}</button>`;
}
function rowChip(x) {
  const rs = repStatus(x.r);
  if (rs) return chip(REP_ST[rs][0], REP_ST[rs][1]);
  if (x.k === 'live') return chip('شغّالة', 'ok');
  if (x.k === 'open') return chip('افتح دلوقتي', 'tab');
  if (x.a && ST[x.a.status]) return chip(ST[x.a.status].l, ST[x.a.status].c);
  if (x.k === 'done' || x.k === 'missed') return chip(x.k === 'missed' ? 'فاتت' : 'محتاجة تقرير', 'warn');
  return '';
}
function sessSheet(sid, date) {
  const o = X.sessionsOn(date, mine()).find(o => o.s.id === sid); if (!o) return;
  const x = stateOf(o), s = x.s, prev = X.lastReport(s.id), link = U.safeLink(s.link || myT().room);
  X.openSheet(`<h2>${esc(s.name)}</h2><p class="note" style="margin:-6px 0 12px">${fmtDay(date)} · ${viewT(x.start)} – ${viewT(x.end)}</p>
    ${prev && prev.homework ? `<div class="alert"><span>الواجب من آخر حصة: <b>${esc(prev.homework)}</b></span></div>` : ''}
    ${s.goal ? `<div class="alert"><span>هدف المرحلة: <b>${esc(s.goal)}</b></span></div>` : ''}
    <div class="actions" style="margin-top:12px">
      ${x.k === 'open' ? `<button class="btn red" type="button" data-act="t-start" data-sid="${sid}" data-d="${date}">ابدأ الحصة</button>` : ''}
      ${x.k === 'live' ? `<button class="btn red" type="button" data-act="t-room" data-sid="${sid}" data-d="${date}">ارجع للحصة</button>` : ''}
      ${['done', 'missed', 'marked'].includes(x.k) && repStatus(x.r) !== 'approved' && repStatus(x.r) !== 'submitted' ? `<button class="btn red" type="button" data-act="t-rep" data-sid="${sid}" data-d="${date}">${x.r ? 'صلّح التقرير' : 'اكتب التقرير'}</button>` : ''}
      ${link ? `<a class="btn ghost" href="${esc(link)}" target="_blank" rel="noopener">غرفة الاتصال</a>` : ''}
      <button class="btn ghost" type="button" data-act="t-kid" data-sid="${sid}">كارت الطالب</button>
      <button class="btn ghost" type="button" data-act="close">إغلاق</button>
    </div>`);
}

/* ---------- 2-4. start, room, undo ---------- */
function findState(sid, date) { const o = X.sessionsOn(date, mine()).find(o => o.s.id === sid); return o ? stateOf(o) : null; }
function startSession(sid, date) {
  const x = findState(sid, date); if (!x) return;
  if (x.k === 'live') { T.room = { sid, date }; return go('t-today'); }
  if (now() >= x.end) return X.toast('ميعاد الحصة خلص. ما ينفعش تبدأها دلوقتي');
  if (now() < x.start - OPEN_EARLY) return X.toast('الدخول يفتح من ' + viewT(x.start - OPEN_EARLY));
  if (x.late) {
    const m = Math.floor((now() - x.start) / 60000);
    X.openSheet(`<h2>اتأخرت ${m} دقيقة</h2><p class="note" style="margin:-6px 0 12px">أكتر من 10 دقايق: اكتب السبب. هيوصل للمشرفة، والأهل بيتبلّغوا، والحصة ممكن تتلغي لو التأخير كبير.</p>
      <form id="lateF" novalidate><div class="field"><label for="lateR">سبب التأخير</label><textarea id="lateR" rows="2" required></textarea></div><p class="err" id="lateE" hidden>اكتب السبب.</p>
      <div class="foot"><span></span><div class="actions"><button class="btn ghost" type="button" data-act="close">إلغاء</button><button class="btn red" type="submit">ابدأ الحصة</button></div></div></form>`);
    document.getElementById('lateF').onsubmit = e => { e.preventDefault(); const r = document.getElementById('lateR').value.trim(); if (!r) { document.getElementById('lateE').hidden = false; return; } X.closeSheet(); doStart(x, { lateMin: m, lateReason: r }); };
    return;
  }
  doStart(x, {});
}
async function doStart(x, extra) {
  const s = x.s, id = x.date + '_' + s.id, t = now();
  const body = { studentId: s.id, teacherId: s.teacherId || tid(), date: x.date, month: x.date.slice(0, 7), status: extra.lateMin ? 'late' : 'present', startedAt: t, via: 'app', at: t, by: X.S.user.uid, ...extra };
  try { await X.S.api.set('attendance', id, body); T.room = { sid: s.id, date: x.date }; X.toast('بدأت الحصة. ربنا يبارك'); await X.reload(); }
  catch (e) { X.fail(e); }
  const link = U.safeLink(s.link || myT().room); if (link) window.open(link, '_blank', 'noopener');
}
function undoStart(sid, date) {
  const x = findState(sid, date); if (!x || !x.canUndo) return X.toast('الرجوع متاح في أول 10 دقايق بس');
  X.openSheet(`<h2>ضغطت ابدأ بالغلط؟</h2><p>لو رجعت، الحصة هتكون لسه ما بدأتش، كأنك ما ضغطتش على ابدأ. مش هنحسب من باقة أي طفل، ومش هيتسجل حضور.</p>
    <div class="foot"><span class="note">متاح لحد ${viewT(x.a.startedAt + UNDO_FOR)}</span><div class="actions"><button class="btn ghost" type="button" data-act="close">لا، أكمل الحصة</button><button class="btn blue" type="button" data-act="t-undo-ok" data-sid="${sid}" data-d="${date}">أيوه، ارجع عن ابدأ</button></div></div>`);
}
async function undoOk(sid, date) {
  try { await X.S.api.del('attendance', date + '_' + sid); T.room = null; X.closeSheet(); X.toast('رجعنا عن ابدأ. كأن مفيش حاجة حصلت'); await X.reload(); } catch (e) { X.fail(e); }
}
function roomView() {
  const x = findState(T.room.sid, T.room.date);
  if (!x || x.k !== 'live') { T.room = null; return `<div class="tapp">${topBar('t-today')}${todayView()}</div>`; }
  T.timer = setInterval(() => { if (X.S.tab === 't-today' && T.room && document.getElementById('overlay').hidden) X.render(); }, 15000);
  const s = x.s, prev = X.lastReport(s.id), link = U.safeLink(s.link || myT().room), left = minsLeft(x.end);
  let notes = ''; try { notes = localStorage.getItem('silah-room-' + x.date + '_' + s.id) || ''; } catch (e) { /* private mode */ }
  return `<div class="tapp room">
    <div class="rbar"><button class="tico" type="button" data-act="t-leave" aria-label="خروج من الأوضة">${ICON.back}</button><h1>${esc(s.name)}</h1></div>
    <div class="rtime"><span>لحد ${viewT(x.end)}</span><b class="${left <= 5 ? 'hot' : ''}">باقي ${left} دقيقة</b></div>
    <section class="rstage">
      <div class="rppl"><span class="pp self">${ICON.mic} إنت (المعلم)</span><span class="pp">${ICON.mic} ${esc(s.name)}</span></div>
      <h2>خطة الحصة</h2>
      <div class="rplan">
        <div><small>الواجب من آخر حصة</small><b>${esc((prev && prev.homework) || '—')}</b></div>
        <div><small>آخر حفظ</small><b>${esc((prev && prev.newMem) || '—')}</b></div>
        <div><small>هدف المرحلة</small><b>${esc(s.goal || '—')}</b></div>
      </div>
      <div class="field"><label for="rNotes">ملاحظاتك أثناء الحصة (بتتحفظ على جهازك وتظهر لك في التقرير)</label><textarea id="rNotes" rows="3" data-roomnote="${x.date}_${s.id}">${esc(notes)}</textarea></div>
    </section>
    <div class="rtools">
      ${link ? `<a class="rtool" href="${esc(link)}" target="_blank" rel="noopener">${ICON.screen}<span>غرفة الاتصال</span></a>` : ''}
      ${U.waLink(s.contact) ? `<a class="rtool" href="${U.waLink(s.contact)}" target="_blank" rel="noopener">${ICON.msg}<span>واتساب الأهل</span></a>` : ''}
      <button class="rtool" type="button" data-act="t-kid" data-sid="${s.id}">${ICON.kids}<span>كارت الطالب</span></button>
    </div>
    <button class="rend" type="button" data-act="t-end" data-sid="${s.id}" data-d="${x.date}">أنهِ الحصة</button>
    <p class="note" style="text-align:center">خرجت؟ الحصة بتكمّل، وترجعلها من كارت «اليوم».</p>
  </div>`;
}
async function endSession(sid, date) {
  try { await X.S.api.set('attendance', date + '_' + sid, { endedAt: now() }, true); T.room = null; X.toast('خلصت الحصة. فاضل التقرير'); await X.reload(); openReport(sid, date); }
  catch (e) { X.fail(e); }
}

/* ---------- 5-7. the report ---------- */
const draftKey = (sid, date) => 'silah-rep-' + date + '_' + sid;
function loadDraft(sid, date) {
  const r = X.repOf(date, sid) || {}, a = X.rec(date, sid) || {};
  let d = null; try { d = JSON.parse(localStorage.getItem(draftKey(sid, date)) || 'null'); } catch (e) { d = null; }
  let roomNote = ''; try { roomNote = localStorage.getItem('silah-room-' + date + '_' + sid) || ''; } catch (e) { /* ignore */ }
  return d || { att: a.status && ['present', 'late', 'absent'].includes(a.status) ? a.status : '', lateMin: a.lateMin || '', newMem: r.newMem || '', review: r.review || '', rating: r.rating || '', homework: r.homework || '', video: r.video || '', noVideo: !!r.noVideo, activities: r.activities || [], notes: r.notes || roomNote, supNote: r.supNote || '' };
}
function saveDraft() { const w = T.rw; try { localStorage.setItem(draftKey(w.sid, w.date), JSON.stringify(w.d)); } catch (e) { /* ignore */ } }
export function openReport(sid, date) {
  const s = X.sById(sid); if (!s) return;
  T.rw = { sid, date, step: 0, d: loadDraft(sid, date) };
  drawReport();
}
function drawReport() {
  const w = T.rw, s = X.sById(w.sid), d = w.d, r = X.repOf(w.date, w.sid), a = X.rec(w.date, w.sid);
  const done = [!!d.att, d.att === 'absent' || !!(d.newMem || d.review), d.att === 'absent' || !!(d.video || d.noVideo), true, true];
  const stepper = `<ol class="steps">${STEPS.map((l, i) => `<li><button type="button" data-act="t-rstep" data-i="${i}" aria-current="${i === w.step ? 'step' : 'false'}" class="${done[i] && i !== w.step ? 'ok' : ''}"><i></i><span>${l}</span><small>${done[i] ? 'تم' : 'ناقص'}</small></button></li>`).join('')}</ol>`;
  let body = '';
  if (w.step === 0) body = `${a && a.via === 'app' ? `<div class="alert"><span>دخل من التطبيق = السجل لوحده: بدأت الساعة ${viewT(a.startedAt)}${a.lateMin ? ' · اتأخرت ' + a.lateMin + ' دقيقة' : ''}</span></div>` : ''}
    <div class="seg">${[['present', 'حاضر'], ['late', 'متأخر'], ['absent', 'غايب']].map(([k, l]) => `<button type="button" data-act="t-ratt" data-k="${k}" aria-pressed="${d.att === k}" class="${ST[k].c}">${l}</button>`).join('')}</div>
    ${d.att === 'late' ? `<div class="field"><label for="w-lm">دقايق التأخير</label><input id="w-lm" type="number" min="1" inputmode="numeric" value="${esc(d.lateMin)}" data-w="lateMin"></div>` : ''}
    ${d.att === 'absent' ? '<p class="note">غياب الطالب بيتسجل، وتقدر تكتب كلمة للأهل في آخر خطوة.</p>' : ''}`;
  if (w.step === 1) body = `<div class="field"><label for="w-new">الحفظ الجديد (التسميع)</label><input id="w-new" data-w="newMem" value="${esc(d.newMem)}" placeholder="مثلًا: سورة النبأ ١–١٠"></div>
    <div class="field"><label for="w-rev">المراجعة</label><input id="w-rev" data-w="review" value="${esc(d.review)}" placeholder="مثلًا: سورة النازعات كاملة"></div>
    <div class="field"><span class="lab">التقييم</span><div class="pills">${RATINGS.map((x, i) => `<label><input type="radio" name="w-rate" value="${x}" data-w="rating" ${d.rating === x ? 'checked' : ''}><span>${x}</span></label>`).join('')}</div></div>
    <div class="field"><label for="w-hw">الواجب للحصة الجاية</label><input id="w-hw" data-w="homework" value="${esc(d.homework)}"></div>`;
  if (w.step === 2) body = `<p class="note" style="margin-bottom:10px">لو الحصة اتسجلت، حط رابط التسجيل (Google Drive أو Zoom أو Meet). المشرفة بتراجع أول 10 دقايق.</p>
    <div class="field"><label for="w-vid">رابط فيديو الحصة</label><input id="w-vid" dir="ltr" data-w="video" value="${esc(d.video)}" placeholder="https://" ${d.noVideo ? 'disabled' : ''}></div>
    <label class="tcheck"><input type="checkbox" data-w="noVideo" ${d.noVideo ? 'checked' : ''}> كمّل من غير فيديو</label>`;
  if (w.step === 3) body = `<div class="assist"><div><b>مساعد الأنشطة</b><small>بيجهّز نشاطين للبيت من الحفظ والمراجعة في ثواني، وتقدر تعدّل عليهم.</small></div><button class="btn red sm" type="button" data-act="t-assist">${ICON.spark} جهّز أنشطة</button></div>
    ${d.activities.length ? d.activities.map((x, i) => `<div class="act"><div class="row"><b>${i + 1}. ${esc(x.title)}</b><button class="linkbtn" type="button" data-act="t-adel" data-i="${i}">حذف</button></div><small>${esc(x.kind)}</small>
      <div class="actions"><button class="btn ghost sm" type="button" data-act="t-aprev" data-i="${i}">جرّبها زي الطالب</button><button class="btn ghost sm" type="button" data-act="t-aedit" data-i="${i}">مراجعة وتعديل</button></div></div>`).join('') : '<p class="note">مفيش أنشطة لسه. النشاط اختياري.</p>'}
    <div class="actions"><button class="btn ghost sm" type="button" data-act="t-aedit" data-i="-1">+ أضف نشاط</button></div>`;
  if (w.step === 4) body = `<div class="field"><label for="w-notes">كلمة للأهل عن الحصة</label><textarea id="w-notes" rows="3" data-w="notes" placeholder="اشتغلنا النهارده على…">${esc(d.notes)}</textarea><small>بتوصل للأهل بعد موافقة المشرفة.</small></div>
    <div class="field"><label for="w-sup">ملاحظة للمشرفة (اختياري)</label><textarea id="w-sup" rows="2" data-w="supNote">${esc(d.supNote)}</textarea></div>`;
  const last = w.step === STEPS.length - 1;
  X.openSheet(`<h2>تقرير الحصة: ${esc(s.name)}</h2><p class="note" style="margin:-6px 0 10px">${fmtDay(w.date)}</p>
    ${r && r.status === 'returned' ? `<div class="alert red"><span><b>رجعتلك:</b> ${esc(r.returnReason || '')}<br><span class="note">صلّح وابعت تاني.</span></span></div>` : ''}
    ${stepper}<div class="wbody">${body}</div>
    <p class="err" id="w-err" hidden></p>
    <div class="foot"><button class="btn ghost" type="button" data-act="${w.step ? 't-rprev' : 'close'}">${w.step ? 'السابق' : 'إغلاق'}</button>
      ${last ? `<button class="btn blue" type="button" data-act="t-rsend">${ICON.send} ابعت للمشرفة</button>` : `<button class="btn blue" type="button" data-act="t-rnext">التالي</button>`}</div>`);
  document.querySelectorAll('.wbody [data-w]').forEach(el => {
    const ev = el.type === 'radio' || el.type === 'checkbox' ? 'change' : 'input';
    el.addEventListener(ev, () => { const k = el.dataset.w; w.d[k] = el.type === 'checkbox' ? el.checked : el.value; saveDraft(); if (k === 'noVideo') drawReport(); });
  });
}
function reportErr() {
  const d = T.rw.d;
  if (!d.att) return [0, 'اختار الحضور: حاضر أو متأخر أو غايب.'];
  if (d.att !== 'absent' && !d.newMem && !d.review) return [1, 'اكتب الحفظ الجديد أو المراجعة.'];
  if (d.att !== 'absent' && !d.video && !d.noVideo) return [2, 'حط رابط الفيديو أو اختار «كمّل من غير فيديو».'];
  if (d.video && !U.safeLink(d.video)) return [2, 'رابط الفيديو لازم يبدأ بـ https://'];
  return null;
}
function confirmSend() {
  const e = reportErr(); if (e) { T.rw.step = e[0]; drawReport(); const el = document.getElementById('w-err'); el.textContent = e[1]; el.hidden = false; return; }
  X.openSheet(`<h2>تبعت؟</h2><p>التقرير هيروح للمشرفة تراجعه. بعد موافقتها يوصل للأهل. لو رجع، هتلاقي السبب مكتوب في «حصصي».</p>
    <div class="foot"><button class="btn ghost" type="button" data-act="t-rback">رجوع</button><button class="btn red" type="button" data-act="t-rsend-ok">${ICON.send} ابعت</button></div>`);
}
async function sendReport() {
  const w = T.rw, s = X.sById(w.sid), d = w.d, id = w.date + '_' + w.sid, t = now(), a = X.rec(w.date, w.sid) || {};
  const base = { studentId: w.sid, teacherId: s.teacherId || tid(), date: w.date, month: w.date.slice(0, 7) };
  try {
    await X.S.api.set('attendance', id, { ...a, ...base, status: d.att, lateMin: d.att === 'late' ? Number(d.lateMin) || a.lateMin || 0 : 0, at: a.at || t, by: a.by || X.S.user.uid, id: undefined });
    if (d.att !== 'absent' || d.notes) {
      await X.S.api.set('reports', id, { ...base, newMem: d.newMem.trim(), review: d.review.trim(), rating: d.rating, homework: d.homework.trim(), notes: d.notes.trim(), supNote: d.supNote.trim(),
        video: U.safeLink(d.video) || '', noVideo: !!d.noVideo, activities: d.activities, status: 'submitted', sentAt: t, at: t, by: X.S.user.uid, returnReason: '' }, true);  // merge: the supervisor's review fields stay
    }
    try { localStorage.removeItem(draftKey(w.sid, w.date)); localStorage.removeItem('silah-room-' + id); } catch (e) { /* ignore */ }
    T.rw = null; X.closeSheet(); X.toast(d.att === 'absent' && !d.notes ? 'اتسجل الغياب' : 'اتبعت للمشرفة'); await X.reload();
  } catch (e) { X.fail(e); }
}
/* activities: a small helper that turns today's recitation into two home activities (no AI service, no data leaves the portal) */
function assist() {
  const d = T.rw.d, nm = d.newMem.trim() || 'حفظ النهارده', rv = d.review.trim();
  const out = [{ kind: 'أسئلة سريعة', title: 'أسئلة سريعة عن ' + nm, items: ['اقرأ أول آية حفظتها النهارده من غير ما تبص.', 'إيه الكلمة اللي بتبدأ بيها الآية التالتة؟', 'سمّع ' + nm + ' لبابا أو ماما مرة كاملة.'] },
    { kind: 'كروت الذاكرة', title: 'دوّر على الآية وأختها', items: ['اقلب الكروت ولاقي أول الآية مع آخرها.', 'كل ما تلاقي زوج، اقراه بصوت عالي.', 'حاول تخلص في أقل من دقيقتين.'] }];
  if (rv) out.push({ kind: 'تحدي المراجعة', title: 'تحدي مراجعة ' + rv, items: ['اقرأ ' + rv + ' مرتين قبل النوم.', 'علّم الآيات اللي غلطت فيها بنجمة.', 'سمّعها في الحصة الجاية من غير غلط.'] });
  d.activities = d.activities.concat(out.slice(0, 3 - Math.min(d.activities.length, 3)) ); saveDraft(); drawReport(); X.toast('اتجهّزت الأنشطة. راجعها قبل ما تبعت');
}
function actPreview(i) {
  const a = T.rw.d.activities[i];
  X.openSheet(`<div class="kidview"><small>${esc(a.kind)}</small><h2>${esc(a.title)}</h2><ol>${a.items.map(x => `<li>${esc(x)}</li>`).join('')}</ol><button class="btn red" type="button" data-act="t-rback">رجوع للتقرير</button></div>`);
}
function actEdit(i) {
  const a = i >= 0 ? T.rw.d.activities[i] : { kind: 'نشاط', title: '', items: [] };
  X.openSheet(`<h2>${i >= 0 ? 'مراجعة النشاط' : 'نشاط جديد'}</h2><form id="aF" novalidate>
    <div class="field"><label for="a-t">العنوان</label><input id="a-t" value="${esc(a.title)}" required></div>
    <div class="field"><label for="a-k">النوع</label><input id="a-k" value="${esc(a.kind)}"></div>
    <div class="field"><label for="a-i">الخطوات (كل خطوة في سطر)</label><textarea id="a-i" rows="4">${esc(a.items.join('\n'))}</textarea></div>
    <div class="foot"><button class="btn ghost" type="button" data-act="t-rback">رجوع</button><button class="btn blue" type="submit">حفظ النشاط</button></div></form>`);
  document.getElementById('aF').onsubmit = e => {
    e.preventDefault(); const t = document.getElementById('a-t').value.trim(); if (!t) return;
    const n = { title: t, kind: document.getElementById('a-k').value.trim() || 'نشاط', items: document.getElementById('a-i').value.split('\n').map(x => x.trim()).filter(Boolean) };
    if (i >= 0) T.rw.d.activities[i] = n; else T.rw.d.activities.push(n); saveDraft(); drawReport();
  };
}

/* ---------- 8. حصصي ---------- */
function sesView() {
  const N = needs(), mineR = D().reports.slice().sort((a, b) => (b.sentAt || b.at || 0) - (a.sentAt || a.at || 0));
  const sent = mineR.filter(r => repStatus(r) === 'submitted'), ok = mineR.filter(r => repStatus(r) === 'approved').slice(0, 40);
  const seg = (k, l, n) => `<button type="button" data-act="t-seg" data-k="${k}" aria-pressed="${T.ses === k}">${l}${n != null ? ` (${n})` : ''}</button>`;
  const repRow = r => { const s = X.sById(r.studentId); return `<button class="trow" type="button" data-act="t-rview" data-sid="${r.studentId}" data-d="${r.date}"><span class="tw"><b>${esc(s ? s.name : '—')} · ${fmtDay(r.date)}</b><small>${esc(r.newMem || r.review || 'تقرير الحصة')}</small></span>${chip(REP_ST[repStatus(r)][0], REP_ST[repStatus(r)][1])}${ICON.chev}</button>`; };
  let list = '';
  if (T.ses === 'need') list = N.length ? N.map(x => `<button class="trow ${x.r && x.r.status === 'returned' ? 'bad' : ''}" type="button" data-act="t-rep" data-sid="${x.s.id}" data-d="${x.date}">
      <span class="tw"><b>${esc(x.s.name)} · ${fmtDay(x.date)} ${viewT(x.start)}</b>${x.r && x.r.status === 'returned' ? `<small class="why">«${esc(x.r.returnReason || 'راجع التقرير')}» صلّح وابعت تاني</small>` : `<small>${x.a ? 'الحضور متسجل · ناقص التقرير' : 'ناقص الحضور والتقرير'}</small>`}</span>
      ${x.r && x.r.status === 'returned' ? chip('مرفوض', 'miss') : chip(x.a ? 'محتاج تقرير' : 'ما اتسجلتش', 'warn')}${ICON.chev}</button>`).join('') : '<div class="empty">مفيش حاجة محتاجاك. كل تقاريرك اتبعتت.</div>';
  if (T.ses === 'sent') list = sent.length ? sent.map(repRow).join('') : '<div class="empty">مفيش تقارير بانتظار المشرفة.</div>';
  if (T.ses === 'ok') list = ok.length ? ok.map(repRow).join('') : '<div class="empty">لسه مفيش تقارير اتوافق عليها.</div>';
  return `<div class="segs">${seg('need', 'محتاج منك', N.length)}${seg('sent', 'اتبعتت', sent.length)}${seg('ok', 'اتوافق عليها')}</div><div class="tlist">${list}</div>`;
}
function reportView(sid, date) {
  const r = X.repOf(date, sid), s = X.sById(sid), a = X.rec(date, sid); if (!r || !s) return;
  X.openSheet(`<h2>${esc(s.name)} · ${fmtDay(date)}</h2>
    <div class="chips" style="margin-bottom:10px">${chip(REP_ST[repStatus(r)][0], REP_ST[repStatus(r)][1])}${a && ST[a.status] ? chip(ST[a.status].l, ST[a.status].c) : ''}${r.video ? chip('فيه فيديو', 'tab') : r.noVideo ? chip('من غير فيديو') : ''}</div>
    <div class="rep">${r.newMem ? `<span>الحفظ الجديد: ${esc(r.newMem)}</span>` : ''}${r.review ? `<span>المراجعة: ${esc(r.review)}</span>` : ''}${r.rating ? `<span>التقييم: ${esc(r.rating)}</span>` : ''}${r.homework ? `<span>الواجب: <b>${esc(r.homework)}</b></span>` : ''}${r.notes ? `<span>كلمة للأهل: ${esc(r.notes)}</span>` : ''}${(r.activities || []).length ? `<span>الأنشطة: ${r.activities.map(x => esc(x.title)).join('، ')}</span>` : ''}${r.supComment ? `<span>تعليق المشرفة: ${esc(r.supComment)}</span>` : ''}</div>
    <div class="foot"><span></span><div class="actions">${repStatus(r) === 'approved' ? `<button class="btn ghost" type="button" data-act="copyrep2" data-sid="${sid}" data-d="${date}">نسخ رسالة الأهل</button>` : ''}<button class="btn blue" type="button" data-act="close">تم</button></div></div>`);
}

/* ---------- 9. مرتبي ---------- */
function payView() {
  const m = X.S.month, x = X.duesOf(tid(), m), rate = x.rate;
  const recs = D().att.filter(a => a.month === m && ['present', 'late', 'absent'].includes(a.status) && (a.status !== 'absent' || D().main.payAbsent !== false)).sort((a, b) => b.date.localeCompare(a.date));
  const paid = D().payouts.filter(p => p.month === m);
  return `${back('مرتبي')}<div class="bar">${X.monthNav()}</div>
  <section class="paysum"><span class="tape" aria-hidden="true"></span>
    <div><small>الساعات</small><b>${x.hours.toFixed(1)} ساعة</b></div>
    <div><small>الأجر الأساسي</small><b>${fmtN(x.base)} ج.م</b></div>
    <div><small>المكافآت والخصومات</small><b>${x.bonus ? '+' + fmtN(x.bonus) : '0'}${x.deduction ? ' / −' + fmtN(x.deduction) : ''}</b></div>
    <div class="tot"><small>الإجمالي</small><b>${fmtN(x.due)} ج.م</b></div>
    <p class="note">${x.full ? 'نوع أجرك: مبلغ الطالب كاملًا.' : rate ? 'أجر الساعة ' + fmtN(rate) + ' ج.م · ' : ''}${x.approved ? (Math.round(x.due) === Number(x.approved.total) ? 'معتمد من الحسابات' : 'اتغير بعد الاعتماد، بانتظار إعادة الاعتماد') : 'لسه ما اتعتمدش'}${x.paid ? ' · اتصرف ' + fmtN(x.paid) + ' ج.م' : ''}</p>
  </section>
  ${D().adj.filter(a => a.month === m).map(a => `<div class="alert ${a.kind === 'deduction' ? 'red' : ''}"><span><b>${a.kind === 'deduction' ? '−' : '+'} ${fmtN(a.amount)} ج.م</b> · ${esc(a.reason || '')}</span></div>`).join('')}
  <h2 class="th2">حصص الشهر</h2>
  <div class="tlist">${recs.length ? recs.map(a => { const s = X.sById(a.studentId); const mins = X.durOf(s); return `<div class="trow static"><span class="tw"><b>${esc(s ? s.name : '—')} · ${fmtDay(a.date)}</b><small>${mins} دقيقة · ${ST[a.status].l}</small></span><b class="amt">${x.full ? '' : fmtN(mins / 60 * rate) + ' ج.م'}</b></div>`; }).join('') : '<div class="empty">مفيش حصص محتسبة في الشهر ده.</div>'}</div>
  ${paid.length ? `<h2 class="th2">اللي اتصرف لك</h2>${paid.map(p => `<div class="alert"><span><b>${fmtN(p.amount)} ج.م</b> · ${fmtDate(p.date)}${p.note ? ' · ' + esc(p.note) : ''}</span></div>`).join('')}` : ''}`;
}

/* ---------- 10. طلابي + كارت الطالب ---------- */
function track(s) {
  const m = U.thisMonth(), c = X.monthCounts(s.id, m), n = c.present + c.late + c.absent;
  const pctV = n ? Math.round((c.present + c.late) / n * 100) : null;
  const reps = D().reports.filter(r => r.studentId === s.id).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 4);
  const low = reps.filter(r => r.rating === 'يحتاج متابعة' || r.rating === 'جيد').length;
  const color = (pctV !== null && pctV < 70) || c.absent >= 2 || low >= 3 ? 'red' : (pctV !== null && pctV < 85) || low >= 2 ? 'amber' : 'green';
  return { pct: pctV, c, color, label: { green: 'أخضر · ماشي كويس', amber: 'أصفر · محتاج متابعة', red: 'أحمر · محتاج تدخل' }[color], reps };
}
function kidsView() {
  if (T.kid) return kidCard(T.kid);
  const L = mine().slice().sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  return `<div class="tlist">${L.map(s => { const t = track(s); return `<button class="trow" type="button" data-act="t-kid" data-sid="${s.id}"><i class="tdot ${t.color}" aria-hidden="true"></i><span class="tw"><b>${esc(s.name)}</b><small>${U.slotsOf(s).map(U.slotText).join('، ') || 'بلا مواعيد'}${U.isPaused(s) ? ' · في إجازة' : ''}</small></span>${s.goal ? chip('فيه هدف', 'tab') : chip('من غير هدف', 'warn')}${ICON.chev}</button>`; }).join('') || '<div class="empty">مفيش طلاب مربوطين بيك.</div>'}</div>`;
}
function kidCard(sid) {
  const s = X.sById(sid); if (!s) { T.kid = null; return kidsView(); }
  const t = track(s), m = U.thisMonth();
  const hist = D().att.filter(a => a.studentId === sid).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 12);
  return `${back(s.name, 't-kidsback')}
  <p class="tsub">${esc(U.zoneName(U.kTz(s)))} · ${U.slotsOf(s).map(U.slotText).join('، ') || 'بلا مواعيد'} (بتوقيت مصر)</p>
  <section class="panel">
    <div class="ph"><h2>${ICON.flag} هدف المرحلة</h2><button class="btn ghost sm" type="button" data-act="t-goal" data-sid="${sid}">${ICON.pen} عدّل الهدف</button></div>
    <p style="margin:0">${s.goal ? esc(s.goal) : '<span class="note">لسه ما اتكتبش هدف للمرحلة.</span>'}</p>
  </section>
  <section class="panel" style="margin-top:12px"><h2>المتابعة</h2>
    <div class="kgrid"><div><small>اللون</small><b><i class="tdot ${t.color}"></i> ${t.label}</b></div><div><small>نسبة الحضور (${U.monthLabel(m)})</small><b>${t.pct === null ? '—' : t.pct + '%'}</b><span class="note">${t.c.present + t.c.late} من ${t.c.present + t.c.late + t.c.absent} حصص</span></div>
    <div><small>آخر تقييمات</small><b>${t.reps.map(r => esc(r.rating || '—')).join(' · ') || '—'}</b></div></div>
    ${X.legend()}${X.dotsFor(s, m)}
    <div class="actions"><button class="btn ghost sm" type="button" data-act="mrep" data-sid="${sid}">التقرير الشهري</button><button class="btn blue sm" type="button" data-act="t-msgto" data-sid="${sid}">رسالة للأهل</button>${U.waLink(s.contact) ? `<a class="btn wa sm" href="${U.waLink(s.contact)}" target="_blank" rel="noopener">واتساب</a>` : ''}</div>
  </section>
  <section class="panel" style="margin-top:12px"><h2>سجل الحصص</h2>
    <div class="tlist flat">${hist.map(a => { const r = X.repOf(a.date, sid); return `<div class="trow static"><span class="tw"><b>${fmtDay(a.date)}</b><small>${esc((r && (r.newMem || r.review)) || '')}</small></span>${chip(ST[a.status] ? ST[a.status].l : a.status, ST[a.status] ? ST[a.status].c : '')}${r ? chip(REP_ST[repStatus(r)][0], REP_ST[repStatus(r)][1]) : ''}</div>`; }).join('') || '<p class="note">لا حصص مسجلة بعد.</p>'}</div>
  </section>`;
}
function editGoal(sid) {
  const s = X.sById(sid);
  X.openSheet(`<h2>هدف المرحلة: ${esc(s.name)}</h2><form id="gF" novalidate><div class="field"><label for="g-t">الهدف</label><textarea id="g-t" rows="3" placeholder="مثلًا: إتمام جزء عمّ مع إتقان أحكام النون الساكنة">${esc(s.goal || '')}</textarea></div>
    <div class="foot"><span></span><div class="actions"><button class="btn ghost" type="button" data-act="close">إلغاء</button><button class="btn red" type="submit">حفظ</button></div></div></form>`);
  document.getElementById('gF').onsubmit = async e => { e.preventDefault(); const g = document.getElementById('g-t').value.trim(); try { await X.S.api.set('students', sid, { goal: g, goalAt: now() }, true); X.closeSheet(); X.toast('اتحفظ الهدف'); await X.reload(); } catch (x) { X.fail(x); } };
}

/* ---------- 11. المزيد ---------- */
const back = (title, act = 't-moreback') => `<div class="rbar"><button class="tico" type="button" data-act="${act}" aria-label="رجوع">${ICON.back}</button><h1>${esc(title)}</h1></div>`;
function moreView() {
  if (T.more === 'pay') return payView();
  if (T.more === 'sched') return schedView();
  if (T.more === 'mk') return makeupView();
  if (T.more === 'dev') return devView();
  if (T.more === 'notif') return notifView();
  if (T.more === 'guide') return guideView();
  if (T.more === 'me') return meView();
  if (T.more === 'monthly') return monthlyView();
  const items = [['me', 'ملفي', ICON.user], ['sched', 'جدولي', ICON.cal], ['pay', 'مرتبي', ICON.money], ['mk', 'التعويضات', ICON.swap], ['monthly', 'التقارير الشهرية', ICON.doc], ['dev', 'أجهزتي', ICON.screen], ['notif', 'الإشعارات', ICON.bell], ['guide', 'إزاي أستخدم البوابة', ICON.spark]];
  return `<div class="tlist">${items.map(([k, l, ic]) => `<button class="trow" type="button" data-act="t-more" data-k="${k}"><span class="mi">${ic}</span><span class="tw"><b>${l}</b></span>${ICON.chev}</button>`).join('')}</div>`;
}
function meView() {
  const t = myT(), p = X.S.prof;
  return `${back('ملفي')}<section class="panel"><div class="kgrid"><div><small>الاسم</small><b>${esc(p.name || t.name || '')}</b></div><div><small>البريد</small><b dir="ltr">${esc(p.email || X.S.user.email || '')}</b></div><div><small>القسم</small><b>${esc(t.section || '—')}</b></div><div><small>عدد الطلاب</small><b>${mine().filter(s => !U.isPaused(s)).length}</b></div></div>
  ${U.safeLink(t.room) ? `<a class="btn blue" style="align-self:flex-start" href="${esc(U.safeLink(t.room))}" target="_blank" rel="noopener">غرفتي الثابتة</a>` : '<p class="note">غرفة الاتصال الثابتة تضيفها الإدارة.</p>'}</section>`;
}
function schedView() {
  const rows = [];
  for (const d of U.DAY_ORDER) { const L = []; mine().filter(s => !U.isPaused(s)).forEach(s => U.slotsOf(s).filter(sl => sl.day === d).forEach(sl => L.push({ s, sl }))); L.sort((a, b) => a.sl.time.localeCompare(b.sl.time)); rows.push([d, L]); }
  return `${back('جدولي')}<p class="tsub">المواعيد بتوقيت مصر</p><div class="tlist">${rows.map(([d, L]) => `<div class="trow static col"><b>${U.DAYS[d]}</b>${L.length ? `<div class="chips">${L.map(x => chip(fmtTime(x.sl.time) + ' · ' + x.s.name + (x.sl.review ? ' (مراجعة)' : ''), 'tab')).join('')}</div>` : '<span class="note">إجازة</span>'}</div>`).join('')}</div>`;
}
function makeupView() {
  const L = D().makeups.slice().sort((a, b) => b.date.localeCompare(a.date));
  return `${back('التعويضات')}<p class="tsub">الحصص التعويضية بتحددها المشرفة، وبتظهر لك في «اليوم» في ميعادها.</p><div class="tlist">${L.map(k => { const s = X.sById(k.studentId); return `<div class="trow static"><span class="tw"><b>${esc(s ? s.name : '—')} · ${fmtDay(k.date)} ${fmtTime(k.time)}</b><small>بدل حصة ${k.forDate ? fmtDay(k.forDate) : '—'}${k.note ? ' · ' + esc(k.note) : ''}</small></span>${chip(k.date >= cairoToday() ? 'جاية' : 'خلصت', k.date >= cairoToday() ? 'res' : '')}</div>`; }).join('') || '<div class="empty">مفيش حصص تعويضية.</div>'}</div>`;
}
function monthlyView() {
  const m = X.S.month;
  return `${back('التقارير الشهرية')}<div class="bar">${X.monthNav()}</div><div class="tlist">${mine().map(s => `<button class="trow" type="button" data-act="mrep" data-sid="${s.id}"><span class="tw"><b>${esc(s.name)}</b></span>${X.mrChip(X.mrOf(s.id, m))}${ICON.chev}</button>`).join('')}</div>`;
}
function devView() {
  return `${back('أجهزتي')}<section class="panel"><p style="margin:0">اختبر الكاميرا والمايك والإنترنت قبل الحصة.</p>
    <video id="devCam" class="devcam" autoplay muted playsinline hidden></video>
    <div class="actions"><button class="btn blue" type="button" data-act="t-devtest">اختبر الكاميرا والمايك</button><button class="btn ghost" type="button" data-act="t-devstop">إيقاف</button></div>
    <div id="devOut" class="chips"></div>
    <p class="note">${navigator.onLine ? 'الإنترنت متصل.' : 'مفيش اتصال بالإنترنت.'} مشاركة الشاشة محتاجة كمبيوتر.</p></section>`;
}
let devStream = null;
async function devTest() {
  const out = document.getElementById('devOut'), v = document.getElementById('devCam');
  try { devStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true }); v.srcObject = devStream; v.hidden = false;
    out.innerHTML = chip('الكاميرا شغالة', 'ok') + chip(devStream.getAudioTracks().length ? 'المايك شغال' : 'مفيش مايك', devStream.getAudioTracks().length ? 'ok' : 'miss'); }
  catch (e) { out.innerHTML = chip('ما قدرناش نوصل للكاميرا أو المايك. اسمح للمتصفح من إعداداته.', 'miss'); }
}
function devStop() { if (devStream) devStream.getTracks().forEach(t => t.stop()); devStream = null; const v = document.getElementById('devCam'); if (v) v.hidden = true; }
function notifications() {
  const out = [];
  needs().filter(x => x.r && x.r.status === 'returned').forEach(x => out.push({ cls: 'red', h: 'تقرير ' + x.s.name + ' رجعلك', b: x.r.returnReason || '' , act: `data-act="t-rep" data-sid="${x.s.id}" data-d="${x.date}"` }));
  const n = needs().filter(x => !(x.r && x.r.status === 'returned')).length;
  if (n) out.push({ cls: 'amber', h: n + ' حصة محتاجة تقرير', b: 'من «حصصي» › محتاج منك', act: 'data-act="t-go" data-tab="t-ses"' });
  const nx = nextSession(); if (nx && nx.k === 'open') out.push({ cls: '', h: 'حصة ' + nx.s.name + ' مفتوحة دلوقتي', b: 'ابدأ من «اليوم»', act: 'data-act="t-go" data-tab="t-today"' });
  D().makeups.filter(k => k.date >= cairoToday()).forEach(k => { const s = X.sById(k.studentId); if (s) out.push({ cls: '', h: 'حصة تعويضية لـ' + s.name, b: fmtDay(k.date) + ' ' + fmtTime(k.time) + ' بتوقيت مصر', act: 'data-act="t-more" data-k="mk"' }); });
  return out;
}
function notifView() {
  const L = notifications();
  return `${back('الإشعارات')}<div class="tlist">${L.map(x => `<button class="trow ${x.cls === 'red' ? 'bad' : ''}" type="button" ${x.act}><span class="tw"><b>${esc(x.h)}</b><small>${esc(x.b)}</small></span>${ICON.chev}</button>`).join('') || '<div class="empty">مفيش إشعارات جديدة.</div>'}</div>`;
}
function guideView() {
  const G = [['ابدأ الحصة بدوسة', 'قبل الميعاد بـ10 دقايق يظهر زر «ابدأ» في كارت الحصة الجاية.'], ['جوّه أوضة الحصة', 'الوقت الباقي فوق، و«أنهِ» تحت. لو خرجت الحصة بتكمّل، وترجعلها من الكارت.'], ['غلطت؟ بسيطة', 'دوست «ابدأ» بالغلط؟ «رجوع عن ابدأ» متاح أول 10 دقايق، وكأن مفيش حاجة حصلت.'],
    ['خليك على ميعادك', 'لحد 10 دقايق تأخير عادي. أكتر من كده بتكتب السبب والأهل بيتبلّغوا، وبعد نهاية الميعاد ما ينفعش تبدأ.'], ['تقرير الحصة', 'الحضور، ثم التسميع، ثم الفيديو، ثم الأنشطة، ثم كلمة للأهل. وبعدها «ابعت» والمشرفة تراجع.'], ['تابع حصصك', '«حصصي»: محتاج منك، اتبعتت، اتوافق عليها. لو التقرير رجع، السبب مكتوب: صلّح وابعت تاني.'],
    ['مرتبك بوضوح', 'ساعاتك وأجرك ومكافآتك شهر بشهر، وكل حصة بحسابها.'], ['تابع كل طالب', 'اللون وهدف المرحلة ونسبة الحضور وسجل الحصص في كارت الطالب.']];
  return `${back('إزاي أستخدم البوابة')}<div class="tlist">${G.map(([h, b], i) => `<div class="trow static"><span class="gi">${i + 1}</span><span class="tw"><b>${h}</b><small>${b}</small></span></div>`).join('')}</div>
  <section class="hero quiet" style="margin-top:14px"><span class="tape" aria-hidden="true"></span><b class="ht">ابدأ حصتك · ادّي حصتك · ابعت تقريرك</b><span class="hm">والبوابة شايلة عنك الباقي. بالتوفيق!</span></section>`;
}

/* ---------- 12. الرسايل ---------- */
function msgView() {
  // one pinned thread with the supervisor (no studentId) + one thread per student with the parents
  const all = D().msgs.slice().sort((a, b) => a.at - b.at);
  const sup = all.filter(m => !m.studentId);
  if (T.more === 'chat') return chatView(sup, 'المشرفة', '');
  if (T.more.startsWith('pchat:')) { const sid = T.more.slice(6), s = X.sById(sid); return chatView(all.filter(m => m.studentId === sid), 'أهل ' + (s ? s.name : ''), sid); }
  const row = (L, act, sid, av, name, empty, pin) => { const last = L[L.length - 1], un = L.filter(m => m.from !== 'teacher' && !m.read).length;
    return `<button class="trow${pin ? ' pin' : ''}" type="button" data-act="${act}"${sid ? ` data-sid="${sid}"` : ''}><span class="av${pin ? '' : ' b'}">${esc(av)}</span><span class="tw"><b>${esc(name)}${pin ? ' ' + ICON.pin : ''}</b><small>${last ? esc((last.from === 'teacher' ? 'إنت: ' : '') + last.text) : empty}</small></span>${un ? `<i class="badge static">${un}</i>` : ''}${ICON.chev}</button>`; };
  const kids = mine().slice().sort((a, b) => { const la = all.filter(m => m.studentId === a.id).pop(), lb = all.filter(m => m.studentId === b.id).pop(); return ((lb && lb.at) || 0) - ((la && la.at) || 0); });
  return `<div class="tlist">
    ${row(sup, 't-chat', '', 'م', 'المشرفة', 'ابعت أي سؤال للمشرفة من هنا', true)}
    ${kids.map(s => row(all.filter(m => m.studentId === s.id), 't-pchat', s.id, s.name.slice(0, 1), 'أهل ' + s.name, 'ابدأ المحادثة مع أهل ' + s.name, false)).join('')}
  </div>
  <p class="note" style="margin-top:10px">محادثات الأهل جوه البوابة، والمشرفة تقدر تطّلع عليها. مش محتاج رقم ولي الأمر.</p>`;
}
function chatView(M, title, sid) {
  const s = sid ? X.sById(sid) : null, wa = s && U.waLink(s.contact);
  return `${back(title, 't-chatback')}${sid ? `<p class="note" style="margin:-4px 0 8px">الرسايل هنا بتوصل لولي الأمر في بوابته، والمشرفة تقدر تشوفها.${wa ? ` <a href="${wa}" target="_blank" rel="noopener">أو كلّمهم واتساب</a>` : ''}</p>` : ''}<div class="chat" id="chatBox">${M.map(m => `<div class="bub ${m.from === 'teacher' ? 'mine' : ''}"><span>${esc(m.text)}</span><small>${esc(m.byName || '')} · ${fmtDay(U.localDate(m.at, U.VIEW_TZ))} ${viewT(m.at)}</small></div>`).join('') || '<p class="note" style="text-align:center">مفيش رسايل لسه.</p>'}</div>
  <form id="chatF" class="chatf" data-sid="${sid}" novalidate><input id="chatT" placeholder="${sid ? 'اكتب رسالتك لولي الأمر' : 'اكتب رسالتك للمشرفة'}" autocomplete="off"><button class="btn blue" type="submit">${ICON.send}</button></form>`;
}
async function markRead(sid) {
  const un = D().msgs.filter(m => m.from !== 'teacher' && !m.read && (sid ? m.studentId === sid : !m.studentId));
  for (const m of un) { try { await X.S.api.set('messages', m.id, { read: true }, true); m.read = true; } catch (e) { /* rules may not allow it yet */ } }
}
// studentId set = a thread with that student's parents; empty = the teacher's thread with the supervisor
export async function sendMsg(teacherId, text, from, studentId = '', list = D().msgs) {
  const body = { teacherId, from, text, byName: X.S.prof.name || '', at: now(), read: false, by: X.S.user.uid };
  if (studentId) body.studentId = studentId;
  try { const id = await X.S.api.add('messages', body); list.push({ id, ...body }); return true; } catch (e) { X.fail(e); return false; }
}

/* ---------- events ---------- */
function go(tab) { X.S.tab = tab; X.render(); window.scrollTo(0, 0); }
export function teacherAct(a, t) {
  const sid = t.dataset.sid, d = t.dataset.d;
  const map = {
    't-go': () => { if (t.dataset.tab === 't-more') T.more = ''; if (t.dataset.tab === 't-kids') T.kid = null; if (t.dataset.tab === 't-msg') T.more = ''; go(t.dataset.tab); },
    't-start': () => { X.closeSheet(); startSession(sid, d); }, 't-room': () => { X.closeSheet(); T.room = { sid, date: d }; go('t-today'); }, 't-leave': () => { T.room = null; go('t-today'); },
    't-undo': () => undoStart(sid, d), 't-undo-ok': () => undoOk(sid, d), 't-end': () => endSession(sid, d), 't-sess': () => sessSheet(sid, d),
    't-rep': () => openReport(sid, d), 't-rstep': () => { T.rw.step = +t.dataset.i; drawReport(); }, 't-rnext': () => { T.rw.step++; drawReport(); }, 't-rprev': () => { T.rw.step--; drawReport(); },
    't-ratt': () => { T.rw.d.att = t.dataset.k; saveDraft(); drawReport(); }, 't-rsend': confirmSend, 't-rsend-ok': sendReport, 't-rback': drawReport,
    't-assist': assist, 't-adel': () => { T.rw.d.activities.splice(+t.dataset.i, 1); saveDraft(); drawReport(); }, 't-aprev': () => actPreview(+t.dataset.i), 't-aedit': () => actEdit(+t.dataset.i),
    't-seg': () => { T.ses = t.dataset.k; X.render(); }, 't-rview': () => reportView(sid, d),
    't-kid': () => { X.closeSheet(); T.kid = sid; T.room = T.room; go('t-kids'); }, 't-kidsback': () => { T.kid = null; go('t-kids'); }, 't-goal': () => editGoal(sid),
    't-more': () => { T.more = t.dataset.k; go('t-more'); }, 't-moreback': () => { T.more = ''; X.render(); },
    't-devtest': devTest, 't-devstop': devStop,
    't-chat': () => { T.more = 'chat'; markRead(''); X.render(); }, 't-msgto': () => { X.closeSheet(); T.more = 'pchat:' + sid; markRead(sid); go('t-msg'); }, 't-pchat': () => { T.more = 'pchat:' + sid; markRead(sid); X.render(); }, 't-chatback': () => { T.more = ''; X.render(); },
    'copyrep2': () => { const s = X.sById(sid), r = X.repOf(d, sid); if (s && r) X.copyText(X.parentMsg(s, r)); },
  }[a];
  if (map) { map(); return true; }
  return false;
}
export function teacherAfterRender() {
  const n = document.querySelector('[data-roomnote]');
  if (n) n.oninput = () => { try { localStorage.setItem('silah-room-' + n.dataset.roomnote, n.value); } catch (e) { /* ignore */ } };
  const f = document.getElementById('chatF');
  if (f) { const box = document.getElementById('chatBox'); box.scrollTop = box.scrollHeight;
    f.onsubmit = async e => { e.preventDefault(); const i = document.getElementById('chatT'); const v = i.value.trim(); if (!v) return; if (await sendMsg(tid(), v, 'teacher', f.dataset.sid || '')) { X.render(); } }; }
  if (X.S.tab !== 't-more' || T.more !== 'dev') devStop();
}

/* ---------- icons (inline, stroke = currentColor) ---------- */
const sv = p => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
const ICON = {
  home: sv('<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/>'), cam: sv('<rect x="3" y="6" width="13" height="12" rx="2"/><path d="M16 10l5-3v10l-5-3"/>'),
  kids: sv('<circle cx="9" cy="8" r="3"/><circle cx="17" cy="9" r="2.5"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><path d="M15 15c3 0 6 2 6 5"/>'), grid: sv('<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>'),
  msg: sv('<path d="M4 5h16v11H8l-4 4z"/>'), bell: sv('<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 21h4"/>'), clock: sv('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  chev: sv('<path d="M15 6l-6 6 6 6" transform="rotate(180 12 12)"/>'), back: sv('<path d="M9 6l6 6-6 6"/>'), mic: sv('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>'),
  screen: sv('<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>'), send: sv('<path d="M21 3L3 11l7 3 3 7z"/>'), spark: sv('<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M6 18l2.5-2.5M15.5 8.5L18 6"/>'),
  flag: sv('<path d="M5 21V4h11l-2 4 2 4H5"/>'), pen: sv('<path d="M4 20l4-1 11-11-3-3L5 16z"/>'), user: sv('<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>'),
  cal: sv('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>'), money: sv('<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="3"/>'),
  swap: sv('<path d="M4 8h14l-3-3M20 16H6l3 3"/>'), doc: sv('<path d="M6 3h9l4 4v14H6z"/><path d="M9 12h7M9 16h7"/>'), pin: sv('<path d="M12 17v4M8 3h8l-1 6 3 4H6l3-4z"/>'),
};
