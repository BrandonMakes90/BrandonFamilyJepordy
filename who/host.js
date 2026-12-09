// Who Said It? host screen: runs on the TV; phones connect through Firebase.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getDatabase, ref, set, remove, get, onValue, onChildAdded, serverTimestamp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js';
let firebaseConfig = null;
try { ({ firebaseConfig } = await import('../firebase-config.js')); } catch (e) { firebaseConfig = null; }

const P = window.WHO_PROMPTS;
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const ANSWER_MS = 90000, GUESS_MS = 25000, REVEAL_MS = 7500, FAV_MS = 30000, RESULTS_MS = 10000;
const POINTS = {guess: 100, fool: 100, fav: 50};

// ---------- sound and speech ----------
let ac = null;
function snd(kind) { try { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); const t = ac.currentTime;
  const seq = {join:[[784,.08,'triangle'],[1047,.12,'triangle']],tick:[[660,.06,'sine']],reveal:[[523,.1,'triangle'],[659,.1,'triangle'],[784,.25,'triangle']],fooled:[[300,.12,'square'],[200,.3,'square']],win:[[523,.1,'triangle'],[659,.1,'triangle'],[784,.1,'triangle'],[1047,.35,'triangle']]}[kind] || [];
  let at = t; for (const [f, d, w] of seq) { const o = ac.createOscillator(), g = ac.createGain(); o.type = w; o.frequency.value = f; g.gain.setValueAtTime(.16, at); g.gain.exponentialRampToValueAtTime(.001, at + d); o.connect(g).connect(ac.destination); o.start(at); o.stop(at + d + .02); at += d + .04; } } catch (e) {} }
function say(text) { if (!S.read || !('speechSynthesis' in window)) return; try { const u = new SpeechSynthesisUtterance(text); u.rate = 1.02; speechSynthesis.cancel(); speechSynthesis.speak(u); } catch (e) {} }

// ---------- state ----------
const S = {phase:'lobby', players:{}, order:[], scores:{}, rounds:6, round:0, spice:'mixed', read:true, custom:[], deck:[], prompt:'', answers:{}, reveal:[], idx:0, votes:{}, favs:{}, last:null, favResult:null, tid:0, auto:0, seq:0, timerMs:0};
let db = null, code = null, unsub = [];
const path = p => ref(db, `rooms/${code}/${p}`);
const name = pid => (S.players[pid] && S.players[pid].name) || 'Someone';

// prompts used in recent games
let SEEN = new Set(); try { SEEN = new Set(JSON.parse(localStorage.getItem('who-seen') || '[]')); } catch (e) {}
function markSeen(t) { SEEN.delete(t); SEEN.add(t); const arr = [...SEEN].slice(-400); SEEN = new Set(arr); try { localStorage.setItem('who-seen', JSON.stringify(arr)); } catch (e) {} }
const freshFirst = arr => shuffle(arr.filter(t => !SEEN.has(t))).concat(shuffle(arr.filter(t => SEEN.has(t))));

// ---------- room ----------
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const newCode = () => Array.from({length: 4}, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join('');
async function openRoom(fresh) {
  unsub.forEach(u => u()); unsub = [];
  let c = null; try { c = localStorage.getItem('who-room'); } catch (e) {}
  let snap = null;
  if (!fresh && c) { snap = await get(ref(db, `rooms/${c}`)); if (!snap.exists() || (snap.val().meta || {}).game !== 'who') c = null; }
  if (fresh || !c) {
    for (let i = 0; i < 8; i++) { c = newCode(); const s = await get(ref(db, `rooms/${c}`)); if (!s.exists()) break; }
    await set(ref(db, `rooms/${c}`), {meta: {created: serverTimestamp(), game: 'who'}}); S.scores = {};
    try { localStorage.setItem('who-room', c); } catch (e) {}
  } else S.scores = (snap.val().scores) || {};
  code = c; S.players = {}; S.order = [];
  const joinUrl = new URL('play.html?room=' + code, location.href).href;
  $('#code').textContent = code; $('#codeTop').textContent = code; $('#joinUrl').textContent = joinUrl; $('#joinpill').hidden = false;
  try { const qr = qrcode(0, 'M'); qr.addData(joinUrl); qr.make(); $('#qr').innerHTML = qr.createSvgTag(6, 2); } catch (e) { $('#qr').textContent = 'Open the link below on your phone.'; }
  unsub.push(onValue(path('players'), s => {
    const v = s.val() || {}; const before = new Set(Object.keys(S.players));
    S.players = {}; for (const [pid, p] of Object.entries(v)) if (p && p.name) S.players[pid] = {name: String(p.name).slice(0, 18), joined: p.joined || 0};
    S.order = Object.keys(S.players).sort((a, b) => S.players[a].joined - S.players[b].joined);
    for (const pid of S.order) { if (S.scores[pid] == null) S.scores[pid] = 0; if (!before.has(pid)) snd('join'); }
    renderLobby(); render();
  }));
  unsub.push(onChildAdded(path('events'), s => { const e = s.val(); remove(s.ref).catch(() => {}); try { handle(e || {}); } catch (err) { console.error(err); } }));
  render(); renderLobby();
}
function pub() {
  if (!db || !code) return;
  const cur = S.reveal[S.idx];
  const st = {
    seq: ++S.seq, phase: S.phase, round: S.round, rounds: S.rounds, prompt: S.prompt || '', timerMs: S.timerMs || 0,
    names: Object.fromEntries(S.order.map(p => [p, name(p)])),
    answered: S.phase === 'answer' ? Object.keys(S.answers) : [],
    idx: S.idx, total: S.reveal.length,
    answer: ['guess', 'reveal'].includes(S.phase) && cur ? cur.text : null,
    voted: S.phase === 'guess' ? Object.keys(S.votes) : [],
    reveal: S.phase === 'reveal' && S.last ? S.last : null,
    favs: S.phase === 'fav' ? S.reveal.map((a, i) => ({i, text: a.text})) : null,
    favVoted: S.phase === 'fav' ? Object.keys(S.favs) : [],
    results: S.phase === 'results' && S.favResult ? S.favResult : null
  };
  set(path('state'), st).catch(() => {});
  set(path('scores'), S.scores).catch(() => {});
}

// ---------- rendering ----------
function timer(ms, cb) {
  clearTimeout(S.tid); S.timerMs = ms || 0; const b = $('#bar'); $('#barWrap').style.visibility = ms ? 'visible' : 'hidden';
  b.style.transition = 'none'; b.style.width = ms ? '100%' : '0'; void b.offsetWidth;
  if (ms) { b.style.transition = `width ${ms}ms linear`; b.style.width = '0%'; S.tid = setTimeout(cb, ms); }
}
function renderLobby() {
  $('#plist').innerHTML = S.order.length ? S.order.map(p => `<span class="chip">${esc(name(p))}</span>`).join('') : '<span class="hint">Waiting for players… (3 or more)</span>';
  $('#startBtn').disabled = S.order.length < 3;
  $('#startBtn').textContent = S.order.length < 3 ? `Start game (need ${3 - S.order.length} more)` : 'Start game';
  $('#resumeBtn').hidden = !(S.round > 0 && S.phase !== 'over' && S.phase !== 'lobby');
}
function renderPods() {
  const done = p => (S.phase === 'answer' && S.answers[p] != null) || (S.phase === 'guess' && S.votes[p] != null) || (S.phase === 'fav' && S.favs[p] != null);
  const ranked = S.phase === 'over' || S.phase === 'results' ? S.order.slice().sort((a, b) => (S.scores[b] || 0) - (S.scores[a] || 0)) : S.order;
  $('#pods').innerHTML = ranked.map(p => `<div class="pod${done(p) ? ' done' : ''}">${S.phase === 'lobby' ? `<button class="kick2" data-kick="${esc(p)}" aria-label="Remove ${esc(name(p))}">✕</button>` : ''}<div class="nm">${esc(name(p))}</div><div class="sc">${(S.scores[p] || 0).toLocaleString()}</div><div class="tag">${done(p) ? (S.phase === 'answer' ? '✓ Answered' : '✓ Voted') : ''}</div></div>`).join('');
}
function stage(html) { $('#sbody').innerHTML = html; }
function render() {
  const roundLabel = `Round ${S.round} of ${S.rounds}`;
  $('#rnd').textContent = S.phase === 'lobby' ? 'Lobby' : S.phase === 'over' ? 'Final scores' : roundLabel;
  $('#skipBtn').hidden = !['answer', 'guess', 'reveal', 'fav', 'results', 'skipped'].includes(S.phase);
  const n = S.order.length, cur = S.reveal[S.idx];
  if (S.phase === 'lobby') stage(`<div class="big">Who Said It?</div><div class="st">Scan the code to join. Need at least 3 players.</div>`);
  else if (S.phase === 'answer') stage(`<div class="kick">${roundLabel} · Answer on your phone</div><div class="prompt">${esc(S.prompt)}</div><div class="st">${Object.keys(S.answers).length} of ${n} answers in</div>`);
  else if (S.phase === 'guess') stage(`<div class="kick">Answer ${S.idx + 1} of ${S.reveal.length} · Who said it?</div><div class="prompt small">${esc(S.prompt)}</div><div class="quote">${esc(cur.text)}</div><div class="st">${Object.keys(S.votes).length} of ${n} voted</div>`);
  else if (S.phase === 'reveal') {
    const L = S.last; const chips = Object.entries(L.votes).filter(([v]) => v !== L.author).map(([v, t]) => `<span class="vchip ${t === L.author ? 'y' : 'n'}">${esc(name(v))} guessed <b>${esc(name(t))}</b></span>`).join('') || '<span class="vchip">Nobody voted</span>';
    stage(`<div class="kick">Answer ${S.idx + 1} of ${S.reveal.length}</div><div class="quote">${esc(L.text)}</div><div class="kick">It was…</div><div class="big">${esc(name(L.author))}</div><div class="votes">${chips}</div><div class="st hot">${L.fooled ? `Fooled ${L.fooled}: +${L.fooled * POINTS.fool} to ${esc(name(L.author))}` : 'Nobody was fooled!'}${L.correct.length ? ` · +${POINTS.guess} each to ${L.correct.map(c => esc(name(c))).join(', ')}` : ''}</div>`);
  }
  else if (S.phase === 'fav') stage(`<div class="kick">${roundLabel} · Vote for the funniest answer</div><div class="prompt small">${esc(S.prompt)}</div><div class="alist">${S.reveal.map((a, i) => `<div class="aitem"><span class="n">${i + 1}</span><span>${esc(a.text)}</span></div>`).join('')}</div><div class="st">${Object.keys(S.favs).length} of ${n} voted</div>`);
  else if (S.phase === 'results') {
    const R = S.favResult;
    stage(`<div class="kick">${roundLabel} · Funniest answer</div><div class="prompt small">${esc(S.prompt)}</div><div class="alist">${S.reveal.map((a, i) => ({a, i, c: R.counts[i] || 0})).sort((x, y) => y.c - x.c).map(({a, i, c}) => `<div class="aitem${R.winners.includes(i) && c ? ' win' : ''}"><span class="n">${c}</span><span>${esc(a.text)}<small>${esc(name(a.pid))}${c ? ` · +${c * POINTS.fav}` : ''}</small></span></div>`).join('')}</div><div class="st">${S.round < S.rounds ? 'Next prompt coming up…' : 'Final scores coming up…'}</div>`);
  }
  else if (S.phase === 'skipped') stage(`<div class="prompt small">${esc(S.prompt)}</div><div class="st hot">Not enough answers for that one. Next prompt…</div>`);
  else if (S.phase === 'over') {
    const rank = S.order.slice().sort((a, b) => (S.scores[b] || 0) - (S.scores[a] || 0)); const top = S.scores[rank[0]] || 0; const winners = rank.filter(p => (S.scores[p] || 0) === top);
    stage(`<div class="kick">Game over</div><div class="big">${winners.length > 1 ? 'It\'s a tie!' : esc(name(winners[0])) + ' wins!'}</div><div class="votes">${rank.map((p, i) => `<span class="vchip">${i + 1}. ${esc(name(p))} <b>${(S.scores[p] || 0).toLocaleString()}</b></span>`).join('')}</div><div class="ctrls"><button class="gold" type="button" data-act="again">Play again</button><button class="ghost" type="button" data-act="lobby">Back to lobby</button></div>`);
  }
  renderPods();
}

// ---------- game flow ----------
function buildDeck() {
  const n = S.rounds; const custom = shuffle(S.custom.slice()).slice(0, n); const left = n - custom.length;
  const spicyN = S.spice === 'mild' ? 0 : Math.round(left * (S.spice === 'spicy' ? 0.7 : 0.5));
  const mild = freshFirst(P.mild).slice(0, left - spicyN), spicy = freshFirst(P.spicy).slice(0, spicyN);
  const deck = S.spice === 'spicy' ? shuffle(mild.concat(spicy)) : mild.concat(spicy); // mixed warms up, then gets spicier
  for (const c of custom) deck.splice(Math.floor(Math.random() * (deck.length + 1)), 0, c);
  S.deck = deck;
}
function startGame() {
  S.rounds = +$('#rounds').value; S.spice = $('#spice').value; S.read = $('#optRead').checked;
  S.custom = $('#custom').value.split('\n').map(s => s.trim()).filter(Boolean).slice(0, 30);
  try { localStorage.setItem('who-settings', JSON.stringify({rounds: S.rounds, spice: S.spice, read: S.read, custom: $('#custom').value})); } catch (e) {}
  for (const p of S.order) S.scores[p] = 0; S.round = 0; buildDeck();
  $('#lobby').hidden = true; nextRound();
}
function nextRound() {
  clearTimeout(S.auto); timer(0);
  if (S.round >= S.rounds || S.round >= S.deck.length) { S.phase = 'over'; snd('win'); render(); pub(); return; }
  S.round++; S.prompt = S.deck[S.round - 1]; markSeen(S.prompt);
  S.answers = {}; S.reveal = []; S.idx = 0; S.votes = {}; S.favs = {}; S.last = null; S.favResult = null;
  S.phase = 'answer'; render(); timer(ANSWER_MS, endAnswers); pub(); say(S.prompt);
}
function endAnswers() {
  if (S.phase !== 'answer') return; timer(0);
  S.reveal = shuffle(Object.entries(S.answers).filter(([p, t]) => t && S.players[p]).map(([pid, text]) => ({pid, text})));
  if (S.reveal.length < 2) { S.phase = 'skipped'; render(); pub(); S.auto = setTimeout(nextRound, 3500); return; }
  S.idx = 0; startGuess();
}
function startGuess() { S.phase = 'guess'; S.votes = {}; snd('tick'); render(); timer(GUESS_MS, endGuess); pub(); }
function endGuess() {
  if (S.phase !== 'guess') return; timer(0);
  const cur = S.reveal[S.idx], author = cur.pid; const correct = []; let fooled = 0;
  for (const [v, t] of Object.entries(S.votes)) { if (v === author || !S.players[v]) continue; if (t === author) { correct.push(v); S.scores[v] = (S.scores[v] || 0) + POINTS.guess; } else fooled++; }
  S.scores[author] = (S.scores[author] || 0) + fooled * POINTS.fool;
  S.last = {author, text: cur.text, votes: {...S.votes}, correct, fooled};
  S.phase = 'reveal'; snd(fooled > correct.length ? 'fooled' : 'reveal'); render(); timer(REVEAL_MS, nextAnswer); pub(); say('It was ' + name(author));
}
function nextAnswer() { if (S.phase !== 'reveal') return; timer(0); S.idx++; if (S.idx < S.reveal.length) startGuess(); else startFav(); }
function startFav() { S.phase = 'fav'; S.favs = {}; render(); timer(FAV_MS, endFav); pub(); }
function endFav() {
  if (S.phase !== 'fav') return; timer(0);
  const counts = {}; for (const i of Object.values(S.favs)) counts[i] = (counts[i] || 0) + 1;
  for (const [i, c] of Object.entries(counts)) { const a = S.reveal[i]; if (a) S.scores[a.pid] = (S.scores[a.pid] || 0) + c * POINTS.fav; }
  const max = Math.max(0, ...Object.values(counts)); const winners = Object.keys(counts).filter(i => counts[i] === max).map(Number);
  S.favResult = {counts, winners, list: S.reveal.map(a => ({text: a.text, author: a.pid}))};
  S.phase = 'results'; snd('win'); render(); timer(RESULTS_MS, nextRound); pub();
}
const allIn = obj => S.order.every(p => obj[p] != null);

// ---------- phone events ----------
function handle(e) {
  const p = e.pid; if (!p || !S.players[p]) return;
  if (e.type === 'answer' && S.phase === 'answer') {
    const t = String(e.text || '').replace(/\s+/g, ' ').trim().slice(0, 140); if (!t) return;
    S.answers[p] = t; render(); pub(); if (allIn(S.answers)) { clearTimeout(S.auto); S.auto = setTimeout(endAnswers, 900); }
  } else if (e.type === 'vote' && S.phase === 'guess' && e.idx === S.idx) {
    if (!S.players[e.target] || e.target === p) return; S.votes[p] = e.target; render(); pub();
    if (allIn(S.votes)) { clearTimeout(S.auto); S.auto = setTimeout(endGuess, 700); }
  } else if (e.type === 'fav' && S.phase === 'fav') {
    const i = +e.i; const a = S.reveal[i]; if (!a || a.pid === p) return; S.favs[p] = i; render(); pub();
    const voters = S.order.filter(q => S.reveal.some(x => x.pid !== q)); if (voters.every(q => S.favs[q] != null)) { clearTimeout(S.auto); S.auto = setTimeout(endFav, 700); }
  }
}

// ---------- controls ----------
function skip() { clearTimeout(S.auto); ({answer: endAnswers, guess: endGuess, reveal: nextAnswer, fav: endFav, results: nextRound, skipped: nextRound}[S.phase] || (() => {}))(); }
$('#skipBtn').addEventListener('click', skip);
$('#lobbyBtn').addEventListener('click', () => { renderLobby(); $('#lobby').hidden = false; });
$('#resumeBtn').addEventListener('click', () => { $('#lobby').hidden = true; });
$('#startBtn').addEventListener('click', () => { snd('join'); startGame(); });
$('#newRoomBtn').addEventListener('click', () => { if (!db) return; clearTimeout(S.auto); timer(0); S.phase = 'lobby'; S.round = 0; render(); openRoom(true); });
$('#pods').addEventListener('click', e => { const b = e.target.closest('[data-kick]'); if (b) remove(path('players/' + b.dataset.kick)).catch(() => {}); });
$('#sbody').addEventListener('click', e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  if (b.dataset.act === 'again') startGame();
  if (b.dataset.act === 'lobby') { S.phase = 'lobby'; S.round = 0; render(); pub(); renderLobby(); $('#lobby').hidden = false; }
});
document.addEventListener('keydown', e => { if (e.key === 'ArrowRight' && !e.target.matches('input,textarea,select')) skip(); });

// ---------- start ----------
try { const st = JSON.parse(localStorage.getItem('who-settings') || 'null'); if (st) { $('#rounds').value = String(st.rounds || 6); $('#spice').value = st.spice || 'mixed'; $('#optRead').checked = st.read !== false; $('#custom').value = st.custom || ''; } } catch (e) {}
render();
if (!firebaseConfig) { $('#lobby').hidden = true; $('#nocfg').hidden = false; }
else {
  try { db = getDatabase(initializeApp(firebaseConfig)); openRoom(false); }
  catch (err) { $('#lobby').hidden = true; $('#nocfg').hidden = false; }
}
