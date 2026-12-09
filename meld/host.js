// Mind Meld host screen: runs on the TV; phones connect through Firebase.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getDatabase, ref, set, remove, get, onValue, onChildAdded, serverTimestamp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js';
let firebaseConfig = null;
try { ({ firebaseConfig } = await import('../firebase-config.js')); } catch (e) { firebaseConfig = null; }

const M = window.MELD, CARDS = window.MELD_CARDS;
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const TEAM = {A: 'Team Nice', B: 'Team Naughty'};
const other = t => t === 'A' ? 'B' : 'A';
const REVEAL_MS = 12000;

let ac = null;
function snd(kind) { try { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); const t = ac.currentTime;
  const seq = {join:[[784,.08,'triangle'],[1047,.12,'triangle']],lock:[[440,.08,'square'],[660,.12,'square']],bull:[[523,.1,'triangle'],[659,.1,'triangle'],[784,.1,'triangle'],[1047,.4,'triangle']],good:[[523,.12,'triangle'],[784,.25,'triangle']],miss:[[220,.35,'sawtooth']]}[kind] || [];
  let at = t; for (const [f, d, w] of seq) { const o = ac.createOscillator(), g = ac.createGain(); o.type = w; o.frequency.value = f; g.gain.setValueAtTime(.16, at); g.gain.exponentialRampToValueAtTime(.001, at + d); o.connect(g).connect(ac.destination); o.start(at); o.stop(at + d + .02); at += d + .04; } } catch (e) {} }

// ---------- state ----------
const S = {phase:'lobby', mode:'teams', winScore:10, laps:1, adult:false, players:{}, order:[], teams:{A:[], B:[]}, teamScore:{A:0, B:0}, scores:{},
  turn:'A', psyIdx:{A:0, B:0}, turnCount:0, psychic:null, card:null, target:50, clue:'', dial:50, counter:null, guesses:{}, result:null, deck:[], seq:0, auto:0, pubT:0};
let db = null, code = null, unsub = [];
const path = p => ref(db, `rooms/${code}/${p}`);
const name = pid => (S.players[pid] && S.players[pid].name) || 'Someone';
const teamOf = pid => S.teams.A.includes(pid) ? 'A' : S.teams.B.includes(pid) ? 'B' : null;

let SEEN = new Set(); try { SEEN = new Set(JSON.parse(localStorage.getItem('meld-seen') || '[]')); } catch (e) {}
function markSeen(c) { SEEN.delete(c); SEEN.add(c); const arr = [...SEEN].slice(-300); SEEN = new Set(arr); try { localStorage.setItem('meld-seen', JSON.stringify(arr)); } catch (e) {} }

// ---------- room ----------
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const newCode = () => Array.from({length: 4}, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join('');
async function openRoom(fresh) {
  unsub.forEach(u => u()); unsub = [];
  let c = null; try { c = localStorage.getItem('meld-room'); } catch (e) {}
  let snap = null;
  if (!fresh && c) { snap = await get(ref(db, `rooms/${c}`)); if (!snap.exists() || (snap.val().meta || {}).game !== 'meld') c = null; }
  if (fresh || !c) {
    for (let i = 0; i < 8; i++) { c = newCode(); const s = await get(ref(db, `rooms/${c}`)); if (!s.exists()) break; }
    await set(ref(db, `rooms/${c}`), {meta: {created: serverTimestamp(), game: 'meld'}}); S.scores = {};
    try { localStorage.setItem('meld-room', c); } catch (e) {}
  } else S.scores = (snap.val().scores) || {};
  code = c; S.players = {}; S.order = [];
  const joinUrl = new URL('play.html?room=' + code, location.href).href;
  $('#code').textContent = code; $('#codeTop').textContent = code; $('#joinUrl').textContent = joinUrl; $('#joinpill').hidden = false;
  try { const qr = qrcode(0, 'M'); qr.addData(joinUrl); qr.make(); $('#qr').innerHTML = qr.createSvgTag(6, 2); } catch (e) { $('#qr').textContent = 'Open the link below on your phone.'; }
  unsub.push(onValue(path('players'), s => {
    const v = s.val() || {}; const before = new Set(Object.keys(S.players));
    S.players = {}; for (const [pid, p] of Object.entries(v)) if (p && p.name) S.players[pid] = {name: String(p.name).slice(0, 18), joined: p.joined || 0};
    S.order = Object.keys(S.players).sort((a, b) => S.players[a].joined - S.players[b].joined);
    for (const t of ['A', 'B']) S.teams[t] = S.teams[t].filter(p => S.players[p]);
    for (const pid of S.order) { if (S.scores[pid] == null) S.scores[pid] = 0; if (!teamOf(pid)) S.teams[S.teams.A.length <= S.teams.B.length ? 'A' : 'B'].push(pid); if (!before.has(pid)) snd('join'); }
    renderLobby(); render(); pub();
  }));
  unsub.push(onChildAdded(path('events'), s => { const e = s.val(); remove(s.ref).catch(() => {}); try { handle(e || {}); } catch (err) { console.error(err); } }));
  render(); renderLobby(); pub();
}
function pub(soon) {
  if (!db || !code) return;
  if (soon) { if (S.pubT) return; S.pubT = setTimeout(() => { S.pubT = 0; pub(); }, 120); return; }
  const st = {
    seq: ++S.seq, phase: S.phase, mode: S.mode, names: Object.fromEntries(S.order.map(p => [p, name(p)])),
    teams: S.teams, teamScore: S.teamScore, winScore: S.winScore, turn: S.turn, psychic: S.psychic,
    card: S.card, clue: S.clue, dial: Math.round(S.dial * 10) / 10, counter: S.counter,
    guessed: S.mode === 'ffa' && S.phase === 'guess' ? Object.keys(S.guesses) : [],
    result: S.phase === 'reveal' || S.phase === 'over' ? S.result : null
  };
  set(path('state'), st).catch(() => {});
  set(path('scores'), S.scores).catch(() => {});
}

// ---------- rendering ----------
function renderLobby() {
  const ffa = $('#mode').value === 'ffa';
  $('#teamsBox').hidden = ffa; $('#shuffleBtn').hidden = ffa; $('#winWrap').hidden = ffa; $('#lapsWrap').hidden = !ffa; $('#plist').hidden = !ffa;
  const chip = p => `<span class="chip" data-swap="${esc(p)}">${esc(name(p))}</span>`;
  $('#tA').innerHTML = S.teams.A.map(chip).join('') || '<span class="hint">Nobody yet</span>';
  $('#tB').innerHTML = S.teams.B.map(chip).join('') || '<span class="hint">Nobody yet</span>';
  $('#plist').innerHTML = S.order.map(p => `<span class="chip">${esc(name(p))}</span>`).join('') || '<span class="hint">Waiting for players…</span>';
  const ok = ffa ? S.order.length >= 3 : S.teams.A.length >= 2 && S.teams.B.length >= 2;
  $('#startBtn').disabled = !ok; $('#startBtn').textContent = ok ? 'Start game' : (ffa ? 'Need 3+ players' : 'Need 2+ per team');
  $('#resumeBtn').hidden = !(S.phase !== 'lobby' && S.phase !== 'over');
}
function dialBlock(opts) { const [l, r] = S.card || ['', '']; return `<div class="dialwrap"><div class="end l">${esc(l)}</div><div id="dialSvg">${M.svg(opts)}</div><div class="end r">${esc(r)}</div></div>`; }
function render() {
  const st = $('#stage'), psy = name(S.psychic);
  const tLabel = S.mode === 'teams' ? TEAM[S.turn] : '';
  $('#rnd').textContent = S.phase === 'lobby' ? 'Lobby' : S.phase === 'over' ? 'Game over' : (S.mode === 'teams' ? `${tLabel}'s turn` : `Turn ${S.turnCount} of ${S.order.length * S.laps}`);
  if (S.phase === 'lobby') st.innerHTML = `<div class="clue" style="margin-top:12vh">Mind Meld</div><div class="st">Scan the code to join.</div>`;
  else if (S.phase === 'psychic') st.innerHTML = `<div class="kick">${tLabel ? tLabel + ' · ' : ''}Psychic: ${esc(psy)}</div><div class="clue">${esc(psy)} is thinking of a clue…</div>${dialBlock({})}<div class="st">Only ${esc(psy)}'s phone shows the target. ${S.mode === 'teams' ? 'No peeking, ' + TEAM[other(S.turn)] + '!' : ''}</div>`;
  else if (S.phase === 'guess') {
    const n = S.order.filter(p => p !== S.psychic).length;
    st.innerHTML = `<div class="kick">${tLabel ? tLabel + ' · ' : ''}${esc(psy)}'s clue</div><div class="clue">${esc(S.clue || '(said out loud)')}</div>${dialBlock(S.mode === 'teams' ? {needle: S.dial} : {})}<div class="st">${S.mode === 'teams' ? `${TEAM[S.turn]}: drag the dial on your phones, then lock it in.` : `Set your own dial on your phone. ${Object.keys(S.guesses).length} of ${n} locked in.`}</div><div class="ctrls"><button class="ghost" type="button" data-act="force">${S.mode === 'teams' ? 'Lock dial now' : 'Reveal now'}</button></div>`;
  }
  else if (S.phase === 'counter') st.innerHTML = `<div class="kick">${TEAM[other(S.turn)]} · Left or right?</div><div class="clue">${esc(S.clue || '(said out loud)')}</div>${dialBlock({needle: S.dial})}<div class="st hot">${TEAM[other(S.turn)]}: is the target to the left or right of the dial? ${S.counter ? `They're leaning ${S.counter === 'L' ? 'LEFT' : 'RIGHT'}.` : ''}</div><div class="ctrls"><button class="ghost" type="button" data-act="force">Reveal now</button></div>`;
  else if (S.phase === 'reveal' || S.phase === 'over') {
    const R = S.result; let body;
    if (S.mode === 'teams') {
      const head = R.pts === 4 ? 'Bullseye! +4' : R.pts ? `+${R.pts} to ${TEAM[R.team]}` : 'Missed!';
      const ctr = R.counter ? (R.counterOk ? `${TEAM[other(R.team)]} called ${R.counter === 'L' ? 'left' : 'right'} correctly: +1` : `${TEAM[other(R.team)]} called ${R.counter === 'L' ? 'left' : 'right'}… wrong`) : '';
      body = `${dialBlock({target: R.target, needle: R.dial})}<div class="clue">${head}</div><div class="st">${R.pts === 4 ? 'No steal on a bullseye.' : esc(ctr)}</div>`;
    } else {
      const needles = Object.entries(R.guesses).map(([p, v]) => ({v, label: name(p), color: R.pts[p] ? '#3ee08f' : '#9ad7ff'}));
      const best = Object.entries(R.pts).filter(([p]) => p !== R.psychic).sort((a, b) => b[1] - a[1]);
      body = `${dialBlock({target: R.target, needles})}<div class="st">${best.map(([p, v]) => `${esc(name(p))} +${v}`).join(' · ')}</div><div class="st hot">${esc(name(R.psychic))} (psychic) +${R.pts[R.psychic] || 0}</div>`;
    }
    const over = S.phase === 'over';
    st.innerHTML = `<div class="kick">${esc(psy)}'s clue: ${esc(S.clue || '(said out loud)')}</div>${body}${over ? `<div class="clue">${esc(winnerText())}</div>` : ''}<div class="ctrls">${over ? '<button class="gold" type="button" data-act="again">Play again</button><button class="ghost" type="button" data-act="lobby">Back to lobby</button>' : '<button class="gold" type="button" data-act="next">Next turn</button>'}</div>`;
  }
  renderBoard();
}
function updateDial() { const d = $('#dialSvg'); if (d && (S.phase === 'guess' || S.phase === 'counter')) d.innerHTML = M.svg(S.mode === 'teams' ? {needle: S.dial} : {}); }
function renderBoard() {
  if (S.mode === 'teams' && S.phase !== 'lobby') {
    $('#board').innerHTML = `<div class="teamsbar">${['A', 'B'].map(t => `<div class="team ${t}${S.turn === t && S.phase !== 'over' ? ' on' : ''}"><h3><span>${TEAM[t]}</span><b>${S.teamScore[t]}</b></h3><div class="who">${S.teams[t].map(p => esc(name(p)) + (p === S.psychic ? ' (psychic)' : '')).join(' · ')}</div></div>`).join('')}</div><div class="hint" style="margin-top:8px">First to ${S.winScore} wins.</div>`;
  } else if (S.phase !== 'lobby') {
    $('#board').innerHTML = `<div class="pods">${S.order.slice().sort((a, b) => S.phase === 'over' ? (S.scores[b] || 0) - (S.scores[a] || 0) : 0).map(p => `<div class="pod${p === S.psychic ? ' on' : ''}${S.guesses[p] != null && S.phase === 'guess' ? ' done' : ''}"><div class="nm">${esc(name(p))}</div><div class="sc">${S.scores[p] || 0}</div><div class="tag">${p === S.psychic && S.phase !== 'over' ? 'Psychic' : S.guesses[p] != null && S.phase === 'guess' ? '✓ Locked' : ''}</div></div>`).join('')}</div>`;
  } else $('#board').innerHTML = '';
}
function winnerText() {
  if (S.mode === 'teams') { const a = S.teamScore.A, b = S.teamScore.B; return a === b ? 'It\'s a tie!' : `${TEAM[a > b ? 'A' : 'B']} wins!`; }
  const rank = S.order.slice().sort((x, y) => (S.scores[y] || 0) - (S.scores[x] || 0)); const top = S.scores[rank[0]] || 0; const w = rank.filter(p => (S.scores[p] || 0) === top);
  return w.length > 1 ? 'It\'s a tie!' : `${name(w[0])} wins!`;
}

// ---------- game flow ----------
function startGame() {
  S.mode = $('#mode').value; S.winScore = +$('#win').value; S.laps = +$('#laps').value; S.adult = $('#optAdult').checked;
  try { localStorage.setItem('meld-settings', JSON.stringify({mode: S.mode, win: S.winScore, laps: S.laps, adult: S.adult})); } catch (e) {}
  const pool = CARDS.general.concat(S.adult ? CARDS.adult : []);
  S.deck = shuffle(pool.filter(c => SEEN.has(c))).concat(shuffle(pool.filter(c => !SEEN.has(c)))); // pop() takes unseen cards first
  S.teamScore = {A: 0, B: 0}; for (const p of S.order) S.scores[p] = 0;
  S.psyIdx = {A: 0, B: 0}; S.turnCount = 0; S.turn = Math.random() < .5 ? 'A' : 'B';
  $('#lobby').hidden = true; nextTurn(true);
}
function nextTurn(first) {
  clearTimeout(S.auto);
  if (S.mode === 'teams') {
    if (S.teamScore.A >= S.winScore || S.teamScore.B >= S.winScore) return gameOver();
    if (!first) S.turn = other(S.turn);
    const list = S.teams[S.turn]; if (!list.length) return gameOver();
    S.psychic = list[S.psyIdx[S.turn] % list.length]; S.psyIdx[S.turn]++;
  } else {
    if (S.turnCount >= S.order.length * S.laps) return gameOver();
    S.psychic = S.order[S.turnCount % S.order.length];
  }
  S.turnCount++;
  if (!S.deck.length) S.deck = shuffle(CARDS.general.concat(S.adult ? CARDS.adult : []));
  const c = S.deck.pop(); markSeen(c); S.card = c.split('|');
  S.target = Math.round((4 + Math.random() * 92) * 10) / 10; S.clue = ''; S.dial = 50; S.counter = null; S.guesses = {}; S.result = null;
  set(path('secret'), {pid: S.psychic, target: S.target}).catch(() => {});
  S.phase = 'psychic'; render(); pub();
}
function toCounter() { if (S.phase !== 'guess') return; if (!S.teams[other(S.turn)].length) return reveal(); S.phase = 'counter'; snd('lock'); render(); pub(); }
function reveal() {
  clearTimeout(S.auto);
  if (S.mode === 'teams') {
    const pts = M.points(S.dial, S.target); S.teamScore[S.turn] += pts;
    const side = S.target < S.dial ? 'L' : S.target > S.dial ? 'R' : null; const counterOk = !!S.counter && pts !== 4 && S.counter === side;
    if (counterOk) S.teamScore[other(S.turn)] += 1;
    for (const p of S.teams[S.turn]) S.scores[p] = (S.scores[p] || 0) + pts; if (counterOk) for (const p of S.teams[other(S.turn)]) S.scores[p] = (S.scores[p] || 0) + 1;
    S.result = {target: S.target, dial: S.dial, pts, team: S.turn, counter: S.counter, counterOk};
    snd(pts === 4 ? 'bull' : pts ? 'good' : 'miss');
  } else {
    const pts = {}; let best = 0;
    for (const [p, v] of Object.entries(S.guesses)) { pts[p] = M.points(v, S.target); best = Math.max(best, pts[p]); S.scores[p] = (S.scores[p] || 0) + pts[p]; }
    pts[S.psychic] = best; S.scores[S.psychic] = (S.scores[S.psychic] || 0) + best;
    S.result = {target: S.target, guesses: {...S.guesses}, pts, psychic: S.psychic};
    snd(best === 4 ? 'bull' : best ? 'good' : 'miss');
  }
  const done = S.mode === 'teams' ? (S.teamScore.A >= S.winScore || S.teamScore.B >= S.winScore) : S.turnCount >= S.order.length * S.laps;
  S.phase = done ? 'over' : 'reveal'; render(); pub();
  if (!done) S.auto = setTimeout(() => { if (S.phase === 'reveal') nextTurn(); }, REVEAL_MS);
}
function gameOver() { S.phase = 'over'; if (!S.result) S.result = {target: S.target, dial: S.dial, pts: 0, team: S.turn, guesses: {}, psychic: S.psychic}; render(); pub(); }

// ---------- phone events ----------
function handle(e) {
  const p = e.pid; if (!p || !S.players[p]) return;
  const onTurnTeam = S.mode === 'teams' && teamOf(p) === S.turn && p !== S.psychic;
  switch (e.type) {
    case 'clue': if (S.phase === 'psychic' && p === S.psychic) { S.clue = String(e.text || '').replace(/\s+/g, ' ').trim().slice(0, 60); S.phase = 'guess'; snd('lock'); render(); pub(); } break;
    case 'dial': if (S.phase === 'guess' && onTurnTeam) { S.dial = Math.max(0, Math.min(100, +e.v || 0)); updateDial(); pub(true); } break;
    case 'lock':
      if (S.phase === 'guess' && onTurnTeam) { if (e.v != null) S.dial = Math.max(0, Math.min(100, +e.v)); toCounter(); }
      else if (S.phase === 'guess' && S.mode === 'ffa' && p !== S.psychic) { S.guesses[p] = Math.max(0, Math.min(100, +e.v || 0)); render(); pub(); if (S.order.filter(q => q !== S.psychic).every(q => S.guesses[q] != null)) { clearTimeout(S.auto); S.auto = setTimeout(reveal, 800); } }
      break;
    case 'side': if (S.phase === 'counter' && teamOf(p) === other(S.turn) && (e.side === 'L' || e.side === 'R')) { S.counter = e.side; render(); pub(); } break;
    case 'sideLock': if (S.phase === 'counter' && teamOf(p) === other(S.turn) && S.counter) reveal(); break;
  }
}

// ---------- controls ----------
$('#stage').addEventListener('click', e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const a = b.dataset.act;
  if (a === 'force') { if (S.phase === 'guess' && S.mode === 'teams') toCounter(); else reveal(); }
  if (a === 'next') nextTurn();
  if (a === 'again') startGame();
  if (a === 'lobby') { S.phase = 'lobby'; render(); renderLobby(); pub(); $('#lobby').hidden = false; }
});
$('#teamsBox').addEventListener('click', e => { const c = e.target.closest('[data-swap]'); if (!c) return; const p = c.dataset.swap, t = teamOf(p); if (!t) return; S.teams[t] = S.teams[t].filter(x => x !== p); S.teams[other(t)].push(p); renderLobby(); pub(); });
$('#shuffleBtn').addEventListener('click', () => { const all = shuffle(S.order.slice()); S.teams = {A: all.filter((_, i) => i % 2 === 0), B: all.filter((_, i) => i % 2 === 1)}; renderLobby(); pub(); });
$('#mode').addEventListener('change', renderLobby);
$('#startBtn').addEventListener('click', () => { snd('join'); startGame(); });
$('#lobbyBtn').addEventListener('click', () => { renderLobby(); $('#lobby').hidden = false; });
$('#resumeBtn').addEventListener('click', () => { $('#lobby').hidden = true; });
$('#newRoomBtn').addEventListener('click', () => { if (!db) return; clearTimeout(S.auto); S.phase = 'lobby'; S.teams = {A: [], B: []}; render(); openRoom(true); });
document.addEventListener('keydown', e => { if (e.key === 'ArrowRight' && !e.target.matches('input,select,textarea')) { if (S.phase === 'reveal') nextTurn(); } });

// ---------- start ----------
try { const st = JSON.parse(localStorage.getItem('meld-settings') || 'null'); if (st) { $('#mode').value = st.mode || 'teams'; $('#win').value = String(st.win || 10); $('#laps').value = String(st.laps || 1); $('#optAdult').checked = !!st.adult; } } catch (e) {}
render(); renderLobby();
if (!firebaseConfig) { $('#lobby').hidden = true; $('#nocfg').hidden = false; }
else {
  try { db = getDatabase(initializeApp(firebaseConfig)); openRoom(false); }
  catch (err) { $('#lobby').hidden = true; $('#nocfg').hidden = false; }
}
