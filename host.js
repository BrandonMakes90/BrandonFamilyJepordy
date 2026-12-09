// Clue Board host screen: runs the game on the big screen; phones connect through Firebase.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getDatabase, ref, set, update, remove, get, onValue, onChildAdded, serverTimestamp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js';
let firebaseConfig = null;
try { ({ firebaseConfig } = await import('./firebase-config.js')); } catch (e) { firebaseConfig = null; }

const CATS = window.CATS, FINALS = window.FINALS;
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money = n => (n < 0 ? '-' : '') + '$' + Math.abs(n).toLocaleString();
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

// ---------- answer matching ----------
const LEAD = /^(um+ |uh+ |so |i think |i believe |is it |its |it is |whats |what is |what are |what was |what were |who is |who are |who was |who were |wheres |where is |where are |when is |when was )+/;
function norm(s) { return String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/&/g, ' and ').replace(/['’]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim().replace(LEAD, '').split(' ').filter(w => !['the','a','an'].includes(w)).join(' '); }
function lev(a, b) { const m = a.length, n = b.length; let p = Array.from({length: n + 1}, (_, i) => i); for (let i = 1; i <= m; i++) { const c = [i]; for (let j = 1; j <= n; j++) c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = c; } return p[n]; }
function matches(said, ans, alts) {
  const s = norm(said); if (!s) return false; const S = ' ' + s + ' ', sq = s.replace(/ /g, '');
  return [ans, ...(alts || [])].map(norm).filter(Boolean).some(c => {
    const cq = c.replace(/ /g, '');
    if (s === c || sq === cq || S.includes(' ' + c + ' ')) return true;
    if (c.length >= 6 && (' ' + c + ' ').includes(S) && s.length >= c.length * .5) return true;
    return cq.length >= 4 && 1 - lev(sq, cq) / Math.max(sq.length, cq.length) >= .78;
  });
}

// ---------- spoken category picks ----------
const NUMW = {zero:0,one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,eleven:11,twelve:12,thirteen:13,fourteen:14,fifteen:15,sixteen:16,seventeen:17,eighteen:18,nineteen:19,twenty:20};
const PSTOP = new Set('and of by the a an for in at to on'.split(' '));
const FILL = new Set('i ill im ive take lets let us do go with please give me pick choose want would like dollars dollar bucks category ok okay um uh how about try same next'.split(' '));
function parsePick(said) {
  const t = said.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/(\d),(\d)/g, '$1$2').replace(/&/g, ' and ').replace(/['’]/g, '').replace(/[^a-z0-9 ]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  const vals = new Set(S.board.flatMap(c => c.clues.map(k => k.val))); const num = w => /^\d+$/.test(w) ? +w : (NUMW[w] ?? null);
  let val = null; const skip = new Set();
  for (let i = 0; i < t.length; i++) {
    let n = num(t[i]), j = i + 1;
    if (n === null) { if (t[i] !== 'thousand' || (i > 0 && num(t[i - 1]) !== null)) continue; n = 1; j = i; }
    if (t[j] === 'thousand') { n *= 1000; j++; if (t[j] === 'and') j++; const m = num(t[j] || ''); if (m !== null && t[j + 1] === 'hundred') { n += m * 100; j += 2; } }
    else if (t[j] === 'hundred') { n *= 100; j++; }
    if (vals.has(n)) { val = n; for (let x = i; x < j; x++) skip.add(x); i = j - 1; }
  }
  const same = t.includes('same');
  const rest = t.filter((w, i) => !skip.has(i) && !FILL.has(w) && !PSTOP.has(w));
  let best = null;
  S.board.forEach((c, ci) => {
    if (c.clues.every(k => k.used)) return; const nt = norm(c.name).split(' ').filter(w => w && !PSTOP.has(w));
    const hit = nt.filter(a => rest.some(b => b === a || (a.length >= 4 && b.length >= 3 && (a.startsWith(b) || b.startsWith(a) || 1 - lev(a, b) / Math.max(a.length, b.length) >= .75)))).length;
    if (!hit) return; const sc = hit / nt.length + hit * .01; if (!best || sc > best.sc) best = {ci, sc};
  });
  let ci = best ? best.ci : null;
  if (ci === null && same && S.lastCat != null && !S.board[S.lastCat].clues.every(k => k.used)) ci = S.lastCat;
  if (ci === null) return {err: val !== null ? 'which category?' : 'didn\'t catch a category. Try "Science for 400".'};
  const cl = S.board[ci].clues;
  if (val !== null) { const ri = cl.findIndex(k => k.val === val); if (ri < 0 || cl[ri].used) return {err: S.board[ci].name + ' for $' + val + ' is already gone.'}; return {ci, ri}; }
  return {ci, ri: cl.findIndex(k => !k.used)};
}

// ---------- sound and speech ----------
let ac = null;
function snd(kind) { try { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); const t = ac.currentTime;
  const seq = {buzz:[[523,.18,'square']],right:[[660,.12,'triangle'],[880,.22,'triangle']],wrong:[[160,.45,'sawtooth']],time:[[440,.12,'sine'],[440,.12,'sine'],[440,.12,'sine']],dd:[[523,.1,'triangle'],[659,.1,'triangle'],[784,.1,'triangle'],[1047,.3,'triangle']],join:[[784,.08,'triangle'],[1047,.12,'triangle']]}[kind] || [];
  let at = t; for (const [f, d, w] of seq) { const o = ac.createOscillator(), g = ac.createGain(); o.type = w; o.frequency.value = f; g.gain.setValueAtTime(.18, at); g.gain.exponentialRampToValueAtTime(.001, at + d); o.connect(g).connect(ac.destination); o.start(at); o.stop(at + d + .02); at += d + .04; } } catch (e) {} }
function hush() { try { speechSynthesis.cancel(); } catch (e) {} }
const wait = ms => new Promise(r => setTimeout(r, ms));
let speakId = 0, speakDone = null;
// Narration: on the TV (Web Speech), on a narrator phone, or off. The returned promise resolves when reading is done.
function say(text) {
  if (S.narr === 'off') return wait(900);
  const est = Math.max(3500, text.length * 80) + 1200;
  if (S.narr === 'phone') {
    speakId++; S.speak = {id: speakId, text}; pub();
    return new Promise(r => { const done = () => { if (speakDone && speakDone.id === speakId) speakDone = null; r(); }; speakDone = {id: speakId, r: done}; setTimeout(done, est + 3000); });
  }
  if (!('speechSynthesis' in window)) return wait(est);
  const cap = new Promise(r => setTimeout(r, est));
  const p = new Promise(r => { try { const u = new SpeechSynthesisUtterance(text); u.rate = 1.05; u.onend = r; u.onerror = r; speechSynthesis.cancel(); speechSynthesis.speak(u); } catch (e) { r(); } });
  return Promise.race([p, cap]);
}

// ---------- state ----------
const S = {phase:'lobby', players:{}, scores:{}, order:[], rounds:3, round:0, board:[], control:null, cur:null, tried:new Set(), lock:{}, ans:null, dd:false, wager:0, verdict:null, last:null, read:true, tid:0, auto:0, token:0, f:null, gameUsed:new Set(), pending:[], lastCat:null, live:{}, msg:'', seq:0, timerMs:0, log:[], logId:0, diff:'medium', adult:false, narr:'tv', speak:null};
let db = null, code = null, R = null, unsub = [];

// ---------- Firebase room ----------
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const newCode = () => Array.from({length: 4}, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join('');
function path(p) { return ref(db, `rooms/${code}/${p}`); }
async function openRoom(fresh) {
  unsub.forEach(u => u()); unsub = [];
  let c = null; try { c = localStorage.getItem('clueboard-room'); } catch (e) {}
  if (fresh || !c) { c = newCode(); try { localStorage.setItem('clueboard-room', c); } catch (e) {} }
  code = c;
  const snap = await get(ref(db, `rooms/${code}`));
  if (fresh || !snap.exists()) { await set(ref(db, `rooms/${code}`), {meta: {created: serverTimestamp()}}); S.scores = {}; }
  else { S.scores = (snap.val().scores) || {}; }
  S.players = {}; S.order = [];
  const joinUrl = new URL('play.html?room=' + code, location.href).href;
  $('#code').textContent = code; $('#codeTop').textContent = code; $('#joinUrl').textContent = joinUrl;
  try { const qr = qrcode(0, 'M'); qr.addData(joinUrl); qr.make(); $('#qr').innerHTML = qr.createSvgTag(6, 2); } catch (e) { $('#qr').textContent = 'QR unavailable: use the link below.'; }
  unsub.push(onValue(path('players'), s => {
    const v = s.val() || {}; const before = new Set(Object.keys(S.players));
    S.players = {}; for (const [pid, p] of Object.entries(v)) if (p && p.name) S.players[pid] = {name: String(p.name).slice(0, 18), joined: p.joined || 0};
    S.order = Object.keys(S.players).sort((a, b) => S.players[a].joined - S.players[b].joined);
    for (const pid of S.order) { if (S.scores[pid] == null) S.scores[pid] = 0; if (!before.has(pid)) snd('join'); }
    if (S.control && !S.players[S.control]) S.control = S.order[0] || null;
    renderLobby(); renderPods(); pub();
  }));
  unsub.push(onChildAdded(path('events'), s => { const e = s.val(); remove(s.ref).catch(() => {}); try { handle(e || {}); } catch (err) { console.error(err); } }));
  unsub.push(onValue(path('live'), s => { S.live = s.val() || {}; showLive(); }));
  pub(); renderLobby();
}
const name = pid => (S.players[pid] && S.players[pid].name) || 'Someone';
function pushScores() { if (db) set(path('scores'), S.scores).catch(() => {}); }
function pub() {
  if (!db || !code) return;
  const showClue = ['reading','buzz','answer','judging','result','reveal','wager'].includes(S.phase) && S.cur && S.board[S.cur[0]];
  const k = S.cur && S.board[S.cur[0]] ? curClue() : null;
  const st = {
    seq: ++S.seq, phase: S.phase, round: S.round, speak: S.narr === 'phone' ? S.speak : null, scoresOpen: !$('#scorePanel').hidden, control: S.control || null, answerer: S.ans || null,
    canBuzz: S.phase === 'buzz', tried: [...S.tried], msg: S.msg || '', timerMs: S.timerMs || 0,
    names: Object.fromEntries(S.order.map(p => [p, name(p)])),
    clue: showClue && S.phase !== 'wager' ? k.q : null, cat: showClue ? S.board[S.cur[0]].name : null,
    val: showClue ? (S.dd ? S.wager : k.val) : null, dd: !!S.dd,
    answer: S.phase === 'reveal' && k ? k.a : (S.phase === 'freveal' ? S.f.a : null),
    verdict: S.phase === 'result' ? {pid: S.last.p, ok: S.verdict, said: S.last.said || ''} : null,
    board: S.board.length && ['board','pre'].includes(S.phase) ? S.board.map(c => ({n: c.name, v: c.clues.map(x => x.used ? 0 : x.val)})) : null,
    wagerMax: S.phase === 'wager' ? wagerMax() : null,
    fin: S.f ? {cat: S.f.cat, q: ['fanswer','freveal'].includes(S.phase) ? S.f.q : null, wagered: [...S.f.wdone], answered: [...S.f.done], max: Object.fromEntries(S.order.map(p => [p, Math.max(0, S.scores[p] || 0)]))} : null
  };
  set(path('state'), st).catch(() => {});
  pushScores();
}

// ---------- rendering ----------
function renderLobby() {
  const pl = $('#plist');
  pl.innerHTML = S.order.length ? S.order.map(p => `<span class="chip">${esc(name(p))}</span>`).join('') : '<span style="color:var(--mute)">Waiting for players…</span>';
  $('#startBtn').disabled = !S.order.length;
  $('#resumeBtn').hidden = !(S.round > 0 && S.phase !== 'over' && S.phase !== 'lobby');
}
function renderBoard() {
  $('#board').innerHTML = S.board.map(c => `<div class="cat">${esc(c.name)}</div>`).join('') +
    [0,1,2,3,4].map(ri => S.board.map((c, ci) => { const k = c.clues[ri]; return `<button class="tile" type="button" data-ci="${ci}" data-ri="${ri}" ${k.used || S.phase !== 'board' ? 'disabled' : ''}>${k.used ? '' : '$' + k.val}</button>`; }).join('')).join('');
  $('#rnd').textContent = (S.round === 3 ? 'Final round' : S.round === 2 ? 'Double round' : S.round === 1 ? 'Round one' : 'Lobby') + (S.round ? ' · ' + DIFF_NAME[S.diff] : '');
  $('#msg').textContent = S.phase === 'board' && S.control ? (S.msg || `${name(S.control)}, pick a clue on your phone: tap it or say "Category for 400"`) : '';
  $('#joinpill').hidden = !code;
}
function podHTML(pid) {
  const sc = S.scores[pid] || 0, lit = S.ans === pid && ['answer','judging','result'].includes(S.phase);
  const tag = lit ? 'Answering' : S.control === pid && S.phase === 'board' ? 'Picks next' : S.tried.has(pid) && ['buzz','answer','result'].includes(S.phase) ? 'Locked out' : '';
  return `<div class="pod${lit ? ' lit' : ''}${tag === 'Locked out' ? ' out' : ''}">${S.phase === 'lobby' ? `<button class="kick" data-kick="${esc(pid)}" aria-label="Remove ${esc(name(pid))}">✕</button>` : ''}<div class="nm">${esc(name(pid))}</div><div class="sc${sc < 0 ? ' neg' : ''}">${money(sc)}</div><div class="tag">${tag}</div></div>`;
}
function renderPods() { const h = S.order.map(podHTML).join(''); $('#pods').innerHTML = h; $('#ovpods').innerHTML = h; }
function timer(ms, cb) {
  clearTimeout(S.tid); S.timerMs = ms || 0; const b = $('#bar'); b.style.transition = 'none'; b.style.width = ms ? '100%' : '0'; void b.offsetWidth;
  if (ms) { b.style.transition = `width ${ms}ms linear`; b.style.width = '0%'; S.tid = setTimeout(cb, ms); }
}
function ov(meta, q, st, ctrls, opt = {}) {
  $('#ov').classList.add('on'); $('#meta').innerHTML = meta; $('#q').textContent = q; $('#st').textContent = st; $('#st').className = 'st' + (opt.hot ? ' hot' : '');
  $('#ctrls').innerHTML = ctrls || ''; const a = $('#ans'); a.hidden = !opt.ans; a.textContent = opt.ans || '';
  if (!opt.keepHeard) $('#heard').innerHTML = opt.heard || '';
  renderPods(); pub();
}
function closeOv() { $('#ov').classList.remove('on'); timer(0); }
function showLive() { if (S.phase === 'answer' && S.ans) { const t = S.live[S.ans]; $('#heard').innerHTML = t ? '<span class="mic"></span>“' + esc(t) + '”' : '<span class="mic"></span>Listening…'; } }
const curClue = () => S.board[S.cur[0]].clues[S.cur[1]];
const metaFor = () => { const c = S.board[S.cur[0]], k = curClue(); return `${esc(c.name)} · <b>${S.dd ? 'Daily Double · ' + money(S.wager) : '$' + k.val}</b>`; };
const wagerMax = () => Math.max(S.scores[S.control] || 0, S.round === 1 ? 1000 : 2000);

// ---------- categories before each round ----------
const ALL = CATS.map((_, i) => i);
const isAdult = i => !!(CATS[i][2] && CATS[i][2].adult);
const allowed = i => S.adult || !isAdult(i);
const TIERS = {easy: [0, 0, 1, 1, 2], medium: [0, 1, 2, 3, 4], hard: [2, 3, 3, 4, 4]};
const DIFF_NAME = {easy: 'Easy', medium: 'Medium', hard: 'Hard'};
function loadUsed() { try { return JSON.parse(localStorage.getItem('clueboard-used') || '[]'); } catch (e) { return []; } }
function saveUsed(u) { try { localStorage.setItem('clueboard-used', JSON.stringify(u)); } catch (e) {} }
// clues shown in recent games, so they aren't repeated
const clueKey = q => { let h = 5381; for (let i = 0; i < q.length; i++) h = ((h << 5) + h + q.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };
let SEEN = new Set(); try { SEEN = new Set(JSON.parse(localStorage.getItem('clueboard-seen') || '[]')); } catch (e) {}
function markSeen(q) { const k = clueKey(q); SEEN.delete(k); SEEN.add(k); const arr = [...SEEN].slice(-2500); SEEN = new Set(arr); try { localStorage.setItem('clueboard-seen', JSON.stringify(arr)); } catch (e) {} }
const pickFresh = list => { if (!list.length) return null; const fresh = list.filter(c => !SEEN.has(clueKey(c[0]))); const from = fresh.length ? fresh : list; return from[Math.floor(Math.random() * from.length)]; };
function freshPool(ex) { const used = loadUsed(); const ok = ALL.filter(i => allowed(i) && !ex.has(i) && !S.gameUsed.has(i)); const fresh = ok.filter(i => !used.includes(CATS[i][0])); return fresh.length ? fresh : ok; }
function suggestCats(n) { const used = loadUsed(); let pool = ALL.filter(i => allowed(i) && !S.gameUsed.has(i) && !used.includes(CATS[i][0])); if (pool.length < n) { saveUsed([]); pool = ALL.filter(i => allowed(i) && !S.gameUsed.has(i)); } return shuffle(pool).slice(0, n); }
function showPre() {
  S.phase = 'pre'; S.pending = suggestCats(6); closeOv();
  $('#preT').textContent = (S.round === 2 ? 'Double round categories' : 'Round one categories') + ' · ' + DIFF_NAME[S.diff];
  const count = ALL.filter(allowed).length;
  $('#preP').textContent = (S.round === 2 ? 'Values are doubled and there are two Daily Doubles. ' + name(S.control) + ' picks first. ' : '') + 'Swap any category, or choose one from the list (' + count + ' in the library' + (S.adult ? ', 18+ included' : '') + ').';
  renderPre(); $('#pre').hidden = false; renderBoard(); renderPods(); pub();
}
function renderPre() {
  const sorted = ALL.filter(i => allowed(i)).sort((a, b) => CATS[a][0].localeCompare(CATS[b][0]));
  $('#preList').innerHTML = S.pending.map((ci, k) => `<div class="prow"><span class="pn">${k + 1}</span><select data-slot="${k}" aria-label="Category ${k + 1}">${sorted.map(i => `<option value="${i}"${i === ci ? ' selected' : ''}${i !== ci && (S.pending.includes(i) || S.gameUsed.has(i)) ? ' disabled' : ''}>${esc(CATS[i][0])}${isAdult(i) ? ' (18+)' : ''}</option>`).join('')}</select><button class="ghost" type="button" data-swap="${k}">Swap</button></div>`).join('');
}
function buildRound(r) {
  S.lastCat = null; const base = r === 1 ? 200 : 400; const tiers = TIERS[S.diff] || TIERS.medium;
  const names = S.pending.map(i => CATS[i][0]); saveUsed(loadUsed().filter(n => !names.includes(n)).concat(names)); S.pending.forEach(i => S.gameUsed.add(i));
  S.board = S.pending.map(i => {
    const [nm, cl] = CATS[i]; const taken = new Set();
    return {name: nm, clues: tiers.map((t, row) => {
      let opts = cl.filter((c, k) => k % 5 === t && !taken.has(c));
      if (!opts.length) opts = cl.filter(c => !taken.has(c)); // safety net for small categories
      const c = pickFresh(opts); taken.add(c); const [q, a, alts] = c;
      return {q, a, alts, val: base * (row + 1), used: false, dd: false};
    })};
  });
  const spots = shuffle(S.board.flatMap((c, ci) => c.clues.map((_, ri) => [ci, ri])).filter(([, ri]) => ri > 0));
  const used = new Set(); let n = r === 1 ? 1 : 2; for (const [ci, ri] of spots) { if (n && !used.has(ci)) { S.board[ci].clues[ri].dd = true; used.add(ci); n--; } }
}
function startRound() { $('#pre').hidden = true; buildRound(S.round); S.phase = 'board'; S.msg = ''; renderBoard(); renderPods(); pub(); }

// ---------- game flow ----------
function startGame() {
  S.rounds = +$('#len').value; S.narr = $('#narr').value; S.read = S.narr !== 'off'; S.diff = $('#diff').value; S.adult = $('#optAdult').checked;
  try { localStorage.setItem('clueboard-settings', JSON.stringify({len: S.rounds, narr: S.narr, diff: S.diff, adult: S.adult})); } catch (e) {}
  for (const p of S.order) S.scores[p] = 0; S.round = 1; S.gameUsed = new Set(); S.control = S.order[Math.floor(Math.random() * S.order.length)];
  $('#lobby').hidden = true; showPre();
}
function pick(ci, ri) {
  if (S.phase !== 'board') return; S.lastCat = ci; S.cur = [ci, ri]; markSeen(curClue().q); S.tried = new Set(); S.ans = null; S.dd = curClue().dd; S.verdict = null; S.msg = '';
  if (S.dd) { S.phase = 'wager'; snd('dd'); ov(metaFor(), 'Daily Double!', `${name(S.control)}, enter your wager on your phone ($5 to ${money(wagerMax())})`, `<input id="wag" type="number" min="5" max="${wagerMax()}" value="${Math.min(wagerMax(), 1000)}" aria-label="Wager" style="width:140px"><button class="ghost" data-act="lockwager" type="button">Enter wager here instead</button>`, {hot: true}); return; }
  readClue();
}
function readClue() {
  S.phase = 'reading'; const tok = ++S.token; const k = curClue();
  ov(metaFor(), k.q, S.dd ? 'Reading the clue…' : 'Reading… buzzers open when the clue has been read', `<button class="ghost" data-act="skipread" type="button">Open buzzers now</button>`);
  say(k.q).then(() => { if (S.token === tok && S.phase === 'reading') openBuzz(); });
}
function openBuzz() {
  hush(); ++S.token; const k = curClue();
  if (S.dd) { startAnswer(S.control, 15000); return; }
  if (S.order.every(p => S.tried.has(p))) { reveal(); return; }
  S.phase = 'buzz'; S.ans = null;
  ov(metaFor(), k.q, 'Buzzers open! Hit BUZZ on your phone', `<button class="ghost" data-act="reveal" type="button">Nobody knows: reveal</button>`, {hot: true});
  timer(8000, () => { snd('time'); reveal("Time's up!"); }); pub();
}
function buzz(p) {
  if (S.phase === 'reading') { S.lock[p] = Date.now() + 600; return; }
  if (S.phase !== 'buzz' || S.tried.has(p) || Date.now() < (S.lock[p] || 0)) return;
  startAnswer(p, 10000);
}
function startAnswer(p, ms) {
  S.phase = 'answer'; S.ans = p; snd('buzz'); const k = curClue();
  set(path('live/' + p), '').catch(() => {});
  ov(metaFor(), k.q, `${name(p)}, answer now!`, `<button class="ok" data-act="right" type="button">✓ Right</button><button class="no" data-act="wrong" type="button">✗ Wrong</button>`, {hot: true});
  showLive(); timer(ms, () => finishAnswer(S.live[p] || '', undefined, true));
}
function finishAnswer(said, forced, timedOut) {
  if (S.phase !== 'answer') return; timer(0); const p = S.ans, k = curClue();
  const ok = forced !== undefined ? forced : matches(said, k.a, k.alts);
  const v = S.dd ? S.wager : k.val, d = ok ? v : -v;
  S.scores[p] = (S.scores[p] || 0) + d; S.last = logEntry(p, d, ok, said || '', S.board[S.cur[0]].name + ' · ' + (S.dd ? 'Daily Double' : '$' + k.val), k.a); S.verdict = ok; if (ok) S.control = p;
  snd(ok ? 'right' : 'wrong'); S.phase = 'result'; showResult();
}
function showResult() {
  const {p, said, d} = S.last, ok = S.verdict, k = curClue();
  const heard = `${esc(name(p))}: ${said ? '“' + esc(said) + '”' : '<i>no answer</i>'} → <span class="v ${ok ? 'y' : 'n'}">${ok ? 'Correct' : 'Incorrect'} (${d > 0 ? '+' : ''}${money(d)})</span>`;
  ov(metaFor(), k.q, ok ? 'Nice!' : 'Not quite.', `<button class="ghost" data-act="overrule" type="button">Overrule: count it ${ok ? 'wrong' : 'right'}</button><button class="gold" data-act="cont" type="button">Continue</button>`, {heard});
  clearTimeout(S.auto); if ($('#scorePanel').hidden) S.auto = setTimeout(cont, 3500);
}
function overrule() { flip(S.last); }
function logEntry(p, d, ok, said, label, ans, manual) { const e = {id: ++S.logId, p, d, ok, said, label, ans, manual: !!manual}; S.log.unshift(e); if (S.log.length > 60) S.log.length = 60; return e; }
function flip(e) {
  if (!e || e.manual) return; S.scores[e.p] = (S.scores[e.p] || 0) - 2 * e.d; e.d = -e.d; e.ok = !e.ok;
  if (e === S.last && S.phase === 'result') { S.verdict = e.ok; if (e.ok) S.control = e.p; showResult(); }
  if (e.final && S.phase === 'over') { gameOver(); }
  renderPods(); pub(); if (!$('#scorePanel').hidden) renderScores();
}
function adjust(p, sign) {
  const amt = Math.abs(Math.round(+$('#adjAmt').value || 0)); if (!amt) return;
  S.scores[p] = (S.scores[p] || 0) + sign * amt; logEntry(p, sign * amt, sign > 0, '', 'Manual adjustment', '', true);
  renderPods(); pub(); renderScores();
}
function renderScores() {
  $('#srows').innerHTML = S.order.length ? S.order.map(p => { const sc = S.scores[p] || 0; return `<div class="srow"><div class="n">${esc(name(p))}</div><div class="s${sc < 0 ? ' neg' : ''}">${money(sc)}</div><button class="no" type="button" data-adj="-1" data-p="${esc(p)}" aria-label="Subtract from ${esc(name(p))}">−</button><button class="ok" type="button" data-adj="1" data-p="${esc(p)}" aria-label="Add to ${esc(name(p))}">+</button></div>`; }).join('') : '<p>No players yet.</p>';
  $('#slog').innerHTML = S.log.length ? S.log.map(e => `<div class="lrow"><div class="t"><small>${esc(e.label)}</small><br><b>${esc(name(e.p))}</b> ${e.manual ? '' : (e.said ? '“' + esc(e.said) + '”' : '<i>no answer</i>') + ' '}→ <span class="v ${e.d >= 0 ? 'y' : 'n'}">${e.manual ? '' : (e.ok ? 'Correct ' : 'Incorrect ')}(${e.d > 0 ? '+' : ''}${money(e.d)})</span>${e.ans ? `<br><small>Answer: ${esc(e.ans)}</small>` : ''}</div>${e.manual ? '' : `<button class="ghost" type="button" data-flip="${e.id}">Flip</button>`}</div>`).join('') : '<p>No answers yet.</p>';
}
function openScores() { clearTimeout(S.auto); renderScores(); $('#scorePanel').hidden = false; pub(); }
function closeScores() {
  $('#scorePanel').hidden = true; pub();
  if (S.phase === 'result') S.auto = setTimeout(cont, 2500); else if (S.phase === 'reveal') S.auto = setTimeout(backToBoard, 2500);
}
function cont() {
  clearTimeout(S.auto); if (S.phase !== 'result') return; const p = S.last.p;
  if (S.verdict || S.dd) { reveal(); return; }
  S.tried.add(p); S.ans = null; openBuzz();
}
function reveal(note) {
  hush(); ++S.token; clearTimeout(S.auto); timer(0); S.phase = 'reveal'; S.ans = null; const k = curClue(); k.used = true;
  ov(metaFor(), k.q, note || '', `<button class="ghost" data-act="scores" type="button">Fix a score</button><button class="gold" data-act="board" type="button">Back to board</button>`, {ans: 'Answer: ' + k.a, keepHeard: S.verdict !== null});
  if ($('#scorePanel').hidden) S.auto = setTimeout(backToBoard, 4500);
}
function backToBoard() {
  clearTimeout(S.auto); if (S.phase !== 'reveal') return; closeOv();
  if (S.board.every(c => c.clues.every(k => k.used))) return nextRound();
  S.phase = 'board'; S.msg = ''; renderBoard(); renderPods(); pub();
}
function nextRound() {
  const total = S.rounds === 3 ? 2 : 1;
  if (S.round < total) { S.round = 2; S.control = S.order.slice().sort((a, b) => (S.scores[a] || 0) - (S.scores[b] || 0))[0]; showPre(); return; }
  if (S.rounds >= 2) return startFinal(); gameOver();
}

// ---------- final round ----------
function startFinal() {
  S.round = 3; S.board = []; S.cur = null; S.ans = null; S.tried = new Set(); renderBoard(); const f = pickFresh(FINALS); markSeen(f[1]);
  S.f = {cat: f[0], q: f[1], a: f[2], alts: f[3], wag: {}, wdone: new Set(), text: {}, done: new Set(), ok: {}};
  S.phase = 'fwager'; finalWagerScreen();
}
function finalWagerScreen() {
  const left = S.order.filter(p => !S.f.wdone.has(p));
  ov('Final round · category', '“' + S.f.cat + '”', left.length ? 'Lock in your wager on your phone. Waiting for: ' + left.map(name).join(', ') : 'All wagers are in!', `<button class="ghost" data-act="fshow" type="button">${left.length ? 'Skip waiting & show clue' : 'Show the clue'}</button>`, {hot: true});
  if (!left.length) setTimeout(() => { if (S.phase === 'fwager') fshow(); }, 1200);
}
function fshow() {
  for (const p of S.order) if (!S.f.wdone.has(p)) S.f.wag[p] = 0;
  S.phase = 'fread'; const tok = ++S.token;
  ov('Final round · ' + esc(S.f.cat), S.f.q, 'Reading the final clue…', '<button class="ghost" data-act="fskip" type="button">Skip reading</button>');
  say(S.f.q).then(() => { if (S.token === tok && S.phase === 'fread') fanswer(); });
}
function fanswer() {
  hush(); ++S.token; S.phase = 'fanswer'; finalAnswerScreen(); timer(30000, finalReveal);
}
function finalAnswerScreen() {
  const left = S.order.filter(p => !S.f.done.has(p));
  ov('Final round · ' + esc(S.f.cat), S.f.q, left.length ? 'Answer on your phone. Waiting for: ' + left.map(name).join(', ') : 'All answers are in!', `<button class="ghost" data-act="freveal" type="button">Reveal now</button>`, {hot: true});
  if (!left.length) setTimeout(finalReveal, 800);
}
function finalReveal() {
  if (!['fanswer','freveal'].includes(S.phase)) return; timer(0); S.phase = 'freveal';
  for (const p of S.order) if (S.f.ok[p] === undefined) S.f.ok[p] = matches(S.f.text[p] || '', S.f.a, S.f.alts);
  const rows = S.order.map(p => `<div style="margin:6px 0">${esc(name(p))} wagered ${money(S.f.wag[p] || 0)}: ${S.f.text[p] ? '“' + esc(S.f.text[p]) + '”' : '<i>no answer</i>'} → <span class="v ${S.f.ok[p] ? 'y' : 'n'}">${S.f.ok[p] ? 'Correct' : 'Incorrect'}</span> <button class="ghost" data-act="fflip" data-p="${esc(p)}" type="button" style="min-height:34px;padding:2px 10px">Flip</button></div>`).join('');
  ov('Final round · ' + esc(S.f.cat), S.f.q, '', `<button class="gold" data-act="fdone" type="button">Final scores</button>`, {ans: 'Answer: ' + S.f.a, heard: rows});
}
function gameOver() {
  S.phase = 'over'; const rank = S.order.slice().sort((a, b) => (S.scores[b] || 0) - (S.scores[a] || 0));
  const top = rank.length ? S.scores[rank[0]] || 0 : 0; const winners = rank.filter(p => (S.scores[p] || 0) === top);
  ov('Game over', winners.length > 1 ? 'It\'s a tie!' : name(winners[0]) + ' wins!', rank.map((p, i) => `${i + 1}. ${name(p)} ${money(S.scores[p] || 0)}`).join('   ·   '), `<button class="ghost" data-act="scores" type="button">Fix a score</button><button class="gold" data-act="again" type="button">Play again (new categories)</button><button class="ghost" data-act="lobby" type="button">Back to lobby</button>`, {hot: true});
  snd('dd');
}

// ---------- phone events ----------
function handle(e) {
  const p = e.pid; if (!p || !S.players[p]) return;
  switch (e.type) {
    case 'readDone': if (speakDone && e.id === speakDone.id) speakDone.r(); break;
    case 'ctl': phoneCtl(String(e.a || '')); break;
    case 'buzz': buzz(p); break;
    case 'answer': {
      const text = String(e.text || '').slice(0, 200);
      if (S.phase === 'answer' && p === S.ans) finishAnswer(text);
      else if (['fanswer','fread'].includes(S.phase) && !S.f.done.has(p)) { S.f.text[p] = text; S.f.done.add(p); if (S.phase === 'fanswer') finalAnswerScreen(); else pub(); }
      break;
    }
    case 'pick': {
      if (S.phase !== 'board' || p !== S.control) return;
      if (Number.isInteger(e.ci) && Number.isInteger(e.ri)) { const k = S.board[e.ci] && S.board[e.ci].clues[e.ri]; if (k && !k.used) flashPick(e.ci, e.ri); }
      else if (e.text) { const r = parsePick(String(e.text)); if (r.err) { S.msg = `${name(p)} said “${String(e.text).slice(0, 80)}”: ${r.err}`; renderBoard(); pub(); } else flashPick(r.ci, r.ri); }
      break;
    }
    case 'wager': {
      const v = Math.round(+e.value || 0);
      if (S.phase === 'wager' && p === S.control) { S.wager = Math.max(5, Math.min(wagerMax(), v)); readClue(); }
      else if (S.phase === 'fwager' && !S.f.wdone.has(p)) { S.f.wag[p] = Math.max(0, Math.min(Math.max(0, S.scores[p] || 0), v)); S.f.wdone.add(p); finalWagerScreen(); }
      break;
    }
  }
}
// TV controls sent from any phone, so nobody needs the TV remote
function phoneCtl(a) {
  const ph = S.phase;
  if (a === 'closeScores') { if (!$('#scorePanel').hidden) closeScores(); return; }
  if (a === 'startGame' && ph === 'lobby' && S.order.length) { snd('join'); startGame(); }
  else if (a === 'startRound' && ph === 'pre') startRound();
  else if (a === 'shuffleCats' && ph === 'pre') $('#preShuf').click();
  else if (a === 'skipread' && ph === 'reading') openBuzz();
  else if (a === 'skipread' && ph === 'fread') fanswer();
  else if (a === 'reveal' && (ph === 'buzz' || ph === 'reading')) reveal();
  else if (a === 'board' && ph === 'result') cont();
  else if (a === 'board' && ph === 'reveal') backToBoard();
  else if (a === 'overrule' && ph === 'result') overrule();
  else if (a === 'fshow' && ph === 'fwager') fshow();
  else if (a === 'freveal' && ph === 'fanswer') finalReveal();
  else if (a === 'fdone' && ph === 'freveal') act('fdone');
  else if (a === 'again' && ph === 'over') act('again');
  else if (a === 'lobby' && ph === 'over') act('lobby');
}
function flashPick(ci, ri) {
  const b = document.querySelector(`.tile[data-ci="${ci}"][data-ri="${ri}"]`); if (b) b.classList.add('sel');
  S.msg = `${name(S.control)}: ${S.board[ci].name} for $${S.board[ci].clues[ri].val}`; $('#msg').textContent = S.msg;
  setTimeout(() => { if (S.phase === 'board') pick(ci, ri); }, 700);
}

// ---------- host controls ----------
$('#board').addEventListener('click', e => { const t = e.target.closest('.tile'); if (t && !t.disabled) flashPick(+t.dataset.ci, +t.dataset.ri); });
$('#pods').addEventListener('click', e => { const b = e.target.closest('[data-kick]'); if (b) remove(path('players/' + b.dataset.kick)).catch(() => {}); });
$('#ctrls').addEventListener('click', e => { const b = e.target.closest('button[data-act]'); if (b) act(b.dataset.act, b.dataset.p); });
$('#preList').addEventListener('change', e => { const s = e.target.closest('select[data-slot]'); if (s) { S.pending[+s.dataset.slot] = +s.value; renderPre(); } });
$('#preList').addEventListener('click', e => { const b = e.target.closest('[data-swap]'); if (!b) return; const k = +b.dataset.swap; const pool = freshPool(new Set(S.pending)); if (pool.length) { S.pending[k] = pool[Math.floor(Math.random() * pool.length)]; renderPre(); } });
$('#preShuf').addEventListener('click', () => { S.pending = []; for (let k = 0; k < 6; k++) { const p = freshPool(new Set(S.pending)); S.pending.push(p[Math.floor(Math.random() * p.length)]); } renderPre(); });
$('#preGo').addEventListener('click', startRound);
$('#startBtn').addEventListener('click', () => { snd('join'); startGame(); });
$('#resumeBtn').addEventListener('click', () => { $('#lobby').hidden = true; });
$('#scoresBtn').addEventListener('click', openScores);
$('#testVoice').addEventListener('click', () => {
  const m = $('#voiceMsg');
  if (!('speechSynthesis' in window)) { m.textContent = 'This TV browser can\'t speak. Choose "On a phone".'; return; }
  try {
    let started = false; const u = new SpeechSynthesisUtterance('Testing, one, two, three. Welcome to Clue Board.');
    u.onstart = () => { started = true; m.textContent = 'Speaking…'; };
    u.onend = () => { m.textContent = 'Did you hear it? If not, choose "On a phone".'; };
    u.onerror = () => { m.textContent = 'The voice failed on this TV. Choose "On a phone".'; };
    speechSynthesis.cancel(); speechSynthesis.speak(u);
    setTimeout(() => { if (!started) m.textContent = 'No voice on this TV. Choose "On a phone".'; }, 3000);
  } catch (e) { m.textContent = 'The voice failed on this TV. Choose "On a phone".'; }
});
$('#scoresDone').addEventListener('click', closeScores);
$('#srows').addEventListener('click', e => { const b = e.target.closest('[data-adj]'); if (b) adjust(b.dataset.p, +b.dataset.adj); });
$('#slog').addEventListener('click', e => { const b = e.target.closest('[data-flip]'); if (b) flip(S.log.find(x => x.id === +b.dataset.flip)); });
$('#pods').addEventListener('dblclick', openScores);
$('#lobbyBtn').addEventListener('click', () => { renderLobby(); $('#lobby').hidden = false; });
$('#newRoomBtn').addEventListener('click', () => { if (db) { S.round = 0; S.phase = 'lobby'; S.board = []; closeOv(); renderBoard(); openRoom(true); } });
function act(a, p) {
  switch (a) {
    case 'lockwager': { const el = $('#wag'); S.wager = Math.max(5, Math.min(wagerMax(), Math.round(+el.value || 0))); readClue(); break; }
    case 'skipread': openBuzz(); break;
    case 'reveal': reveal(); break;
    case 'right': finishAnswer(S.live[S.ans] || '', true); break;
    case 'wrong': finishAnswer(S.live[S.ans] || '', false); break;
    case 'overrule': overrule(); break;
    case 'scores': openScores(); break;
    case 'cont': cont(); break;
    case 'board': backToBoard(); break;
    case 'fshow': fshow(); break;
    case 'fskip': fanswer(); break;
    case 'freveal': finalReveal(); break;
    case 'fflip': S.f.ok[p] = !S.f.ok[p]; finalReveal(); break;
    case 'fdone': for (const q of S.order) { const d = S.f.ok[q] ? (S.f.wag[q] || 0) : -(S.f.wag[q] || 0); S.scores[q] = (S.scores[q] || 0) + d; const e = logEntry(q, d, !!S.f.ok[q], S.f.text[q] || '', 'Final · ' + S.f.cat + ' · wager ' + money(S.f.wag[q] || 0), S.f.a); e.final = true; } gameOver(); break;
    case 'again': for (const q of S.order) S.scores[q] = 0; S.log = []; S.round = 1; S.gameUsed = new Set(); S.f = null; showPre(); break;
    case 'lobby': closeOv(); S.phase = 'lobby'; S.round = 0; S.board = []; S.f = null; renderBoard(); renderPods(); renderLobby(); $('#lobby').hidden = false; pub(); break;
  }
}
document.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.target.matches('input,select,textarea')) { if (S.phase === 'result') cont(); else if (S.phase === 'reveal') backToBoard(); } });

// ---------- start ----------
try { const st = JSON.parse(localStorage.getItem('clueboard-settings') || 'null'); if (st) { $('#len').value = String(st.len || 3); $('#narr').value = st.narr || (st.read === false ? 'off' : 'tv'); $('#diff').value = st.diff || 'medium'; $('#optAdult').checked = !!st.adult; } } catch (e) {}
renderBoard(); renderPods();
if (!firebaseConfig) { $('#lobby').hidden = true; $('#nocfg').hidden = false; }
else {
  try { db = getDatabase(initializeApp(firebaseConfig)); openRoom(false); }
  catch (err) { $('#lobby').hidden = true; $('#nocfg').hidden = false; $('#nocfg p').textContent = 'Could not connect to Firebase: ' + err.message; }
}
