// Fishbowl host screen: runs on the TV; phones connect through Firebase.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getDatabase, ref, set, remove, get, onValue, onChildAdded, serverTimestamp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js';
let firebaseConfig = null;
try { ({ firebaseConfig } = await import('../firebase-config.js')); } catch (e) { firebaseConfig = null; }

const IDEAS = window.FISH_IDEAS || [];
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const TEAM = {A: 'Team Nice', B: 'Team Naughty'};
const other = t => t === 'A' ? 'B' : 'A';
const ROUNDS = {
  describe: {name: 'Describe it', rule: 'Say anything except the words on the slip. No spelling, rhymes or "sounds like".'},
  oneword: {name: 'One word', rule: 'Just ONE word as your clue. You can repeat it, but nothing else.'},
  charades: {name: 'Act it out', rule: 'Charades! No words, no sounds. Mime, point and perform.'},
  sounds: {name: 'Sounds only', rule: 'Noises and sound effects only. No real words, no acting.'}
};
const TURN_END_MS = 7000;

let ac = null;
function snd(kind) { try { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); const t = ac.currentTime;
  const seq = {join:[[784,.08,'triangle'],[1047,.12,'triangle']],got:[[880,.07,'triangle'],[1320,.12,'triangle']],skip:[[330,.1,'square']],tick:[[1200,.04,'square']],buzz:[[180,.6,'sawtooth']],go:[[523,.1,'triangle'],[659,.1,'triangle'],[784,.18,'triangle']],win:[[523,.12,'triangle'],[659,.12,'triangle'],[784,.12,'triangle'],[1047,.5,'triangle']]}[kind] || [];
  let at = t; for (const [f, d, w] of seq) { const o = ac.createOscillator(), g = ac.createGain(); o.type = w; o.frequency.value = f; g.gain.setValueAtTime(.16, at); g.gain.exponentialRampToValueAtTime(.001, at + d); o.connect(g).connect(ac.destination); o.start(at); o.stop(at + d + .02); at += d + .04; } } catch (e) {} }

// ---------- state ----------
const S = {phase: 'lobby', per: 4, secs: 60, bonus: 0, rounds: ['describe', 'oneword', 'charades'], allowSkip: true,
  players: {}, order: [], teams: {A: [], B: []}, written: {}, slips: [], bowl: [], roundIdx: 0,
  turnTeam: 'A', giverIdx: {A: 0, B: 0}, giver: null, cur: null, endsAt: 0, remain: 0, paused: false, turnDur: 60000,
  gotTurn: [], skips: 0, lastTurn: null, carry: null, teamScore: {A: 0, B: 0}, roundScores: [], giverStats: {}, seq: 0, auto: 0, tickT: 0, lastBeep: -1};
let db = null, code = null, unsub = [];
const path = p => ref(db, `rooms/${code}/${p}`);
const name = pid => (S.players[pid] && S.players[pid].name) || 'Someone';
const teamOf = pid => S.teams.A.includes(pid) ? 'A' : S.teams.B.includes(pid) ? 'B' : null;
const slipText = id => (S.slips.find(s => s.id === id) || {}).text || '';
const roundKey = () => S.rounds[S.roundIdx];
const timeLeft = () => S.phase === 'turn' ? Math.max(0, S.paused ? S.remain : S.endsAt - Date.now()) : 0;

// ---------- room ----------
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const newCode = () => Array.from({length: 4}, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join('');
async function openRoom(fresh) {
  unsub.forEach(u => u()); unsub = [];
  let c = null; try { c = localStorage.getItem('fish-room'); } catch (e) {}
  if (!fresh && c) { const snap = await get(ref(db, `rooms/${c}/meta`)); if (!snap.exists() || (snap.val() || {}).game !== 'fish') c = null; }
  if (fresh || !c) {
    for (let i = 0; i < 8; i++) { c = newCode(); const s = await get(ref(db, `rooms/${c}`)); if (!s.exists()) break; }
    await set(ref(db, `rooms/${c}`), {meta: {created: serverTimestamp(), game: 'fish'}});
    try { localStorage.setItem('fish-room', c); } catch (e) {}
  }
  code = c; S.players = {}; S.order = [];
  const joinUrl = new URL('play.html?room=' + code, location.href).href;
  $('#code').textContent = code; $('#codeTop').textContent = code; $('#joinUrl').textContent = joinUrl; $('#joinpill').hidden = false;
  try { const qr = qrcode(0, 'M'); qr.addData(joinUrl); qr.make(); $('#qr').innerHTML = qr.createSvgTag(6, 2); } catch (e) { $('#qr').textContent = 'Open the link below on your phone.'; }
  unsub.push(onValue(path('players'), s => {
    const v = s.val() || {}; const before = new Set(Object.keys(S.players));
    S.players = {}; for (const [pid, p] of Object.entries(v)) if (p && p.name) S.players[pid] = {name: String(p.name).slice(0, 18), joined: p.joined || 0};
    S.order = Object.keys(S.players).sort((a, b) => S.players[a].joined - S.players[b].joined);
    for (const t of ['A', 'B']) S.teams[t] = S.teams[t].filter(p => S.players[p]);
    for (const pid of S.order) { if (!teamOf(pid)) S.teams[S.teams.A.length <= S.teams.B.length ? 'A' : 'B'].push(pid); if (!before.has(pid)) snd('join'); }
    renderLobby(); render(); pub();
  }));
  unsub.push(onValue(path('slips'), s => {
    const v = s.val() || {}; S.written = {};
    for (const [pid, list] of Object.entries(v)) S.written[pid] = (Array.isArray(list) ? list : Object.values(list || {})).map(x => String(x || '').replace(/\s+/g, ' ').trim().slice(0, 60)).filter(Boolean);
    if (S.phase === 'write') { render(); pub(); }
  }));
  unsub.push(onChildAdded(path('events'), s => { const e = s.val(); remove(s.ref).catch(() => {}); try { handle(e || {}); } catch (err) { console.error(err); } }));
  render(); renderLobby(); pub();
}
function pub() {
  if (!db || !code) return;
  const k = roundKey();
  const st = {
    seq: ++S.seq, phase: S.phase, names: Object.fromEntries(S.order.map(p => [p, name(p)])), teams: S.teams, teamScore: S.teamScore,
    per: S.per, allowSkip: S.allowSkip, written: Object.fromEntries(Object.entries(S.written).map(([p, l]) => [p, l.length])),
    round: k ? {idx: S.roundIdx, of: S.rounds.length, key: k, name: ROUNDS[k].name, rule: ROUNDS[k].rule} : null,
    turnTeam: S.turnTeam, giver: S.giver, remain: timeLeft(), dur: S.turnDur, paused: S.paused,
    bowlLeft: S.bowl.length + (S.cur ? 1 : 0), total: S.slips.length,
    got: S.gotTurn.map(slipText), lastTurn: S.lastTurn, roundScores: S.roundScores, carry: S.carry ? {pid: S.carry.pid, ms: S.carry.ms} : null,
    mvp: S.phase === 'over' ? mvp() : null
  };
  set(path('state'), st).catch(() => {});
}
function pubSecret() { set(path('secret'), S.phase === 'turn' && S.cur ? {pid: S.giver, id: S.cur, text: slipText(S.cur)} : null).catch(() => {}); }

// ---------- rendering ----------
function renderLobby() {
  const chip = p => `<span class="chip" data-swap="${esc(p)}">${esc(name(p))}</span>`;
  $('#tA').innerHTML = S.teams.A.map(chip).join('') || '<span class="hint">Nobody yet</span>';
  $('#tB').innerHTML = S.teams.B.map(chip).join('') || '<span class="hint">Nobody yet</span>';
  const rounds = [...document.querySelectorAll('[data-round]')].filter(x => x.checked).length;
  const ok = S.teams.A.length >= 2 && S.teams.B.length >= 2 && rounds > 0;
  $('#startBtn').disabled = !ok; $('#startBtn').textContent = !rounds ? 'Pick a round' : ok ? 'Start game' : 'Need 2+ per team';
  $('#resumeBtn').hidden = S.phase === 'lobby' || S.phase === 'over';
}
const roundsBar = () => `<div class="rounds">${S.rounds.map((k, i) => `<span class="${S.phase === 'over' || i < S.roundIdx ? 'done' : i === S.roundIdx ? 'on' : ''}">${i + 1}. ${esc(ROUNDS[k].name)}</span>`).join('')}</div>`;
const fmt = ms => String(Math.ceil(ms / 1000));
function render() {
  const st = $('#stage'), k = roundKey(), R = k ? ROUNDS[k] : null, g = name(S.giver);
  $('#rnd').textContent = {lobby: 'Lobby', write: 'Filling the bowl', over: 'Game over'}[S.phase] || `Round ${S.roundIdx + 1} of ${S.rounds.length}: ${R ? R.name : ''}`;
  if (S.phase === 'lobby') st.innerHTML = `<div class="big" style="color:var(--fish)">🐟 Fishbowl</div><div class="st">Scan the code to join.</div>`;
  else if (S.phase === 'write') {
    const done = S.order.filter(p => (S.written[p] || []).length >= S.per).length;
    st.innerHTML = `<div class="kick">Fill the bowl</div><div class="big">Write ${S.per} slips on your phone</div><div class="rule">People, characters, places, things: anything your family could act out. Keep them secret!</div>
      <div class="wgrid">${S.order.map(p => { const n = (S.written[p] || []).length; return `<div class="${n >= S.per ? 'done' : ''}">${esc(name(p))}<small>${n >= S.per ? '✓ In the bowl' : n ? `${n} of ${S.per}` : 'Writing…'}</small></div>`; }).join('')}</div>
      <div class="ctrls"><button class="gold" type="button" data-act="play" ${done ? '' : 'disabled'}>${done === S.order.length ? 'Start playing' : `Start with ${done} of ${S.order.length} ready`}</button></div>`;
  }
  else if (S.phase === 'ready') {
    const carry = S.carry && S.carry.pid === S.giver;
    st.innerHTML = `${roundsBar()}<div class="kick">Round ${S.roundIdx + 1}: ${esc(R.name)}</div><div class="rule">${esc(R.rule)}</div>
      <div class="big">${esc(g)}, you're up!</div><div class="st">${TEAM[S.turnTeam]} guesses. ${carry ? `${esc(g)} keeps the ${fmt(S.carry.ms)} seconds left from last round.` : `${S.turnDur / 1000} seconds on the clock.`}</div>
      <div class="bowl">Slips in the bowl: <b>${S.bowl.length}</b></div>
      <div class="ctrls"><button class="gold" type="button" data-act="go">Start turn</button></div><div class="hint">${esc(g)} can also start the turn from their phone.</div>`;
  }
  else if (S.phase === 'turn') {
    st.innerHTML = `<div class="kick">${TEAM[S.turnTeam]} · ${esc(g)} is giving clues · ${esc(R.name)}</div><div class="timer" id="timer">${fmt(timeLeft())}</div>
      <div class="bowl">Got this turn: <b id="gotN">${S.gotTurn.length}</b> · Left in the bowl: <b id="leftN">${S.bowl.length + (S.cur ? 1 : 0)}</b></div>
      <div class="gotlist" id="gotList">${S.gotTurn.map(id => `<span>${esc(slipText(id))}</span>`).join('')}</div>
      <div class="st hot">${S.paused ? 'Paused' : esc(R.rule)}</div>
      <div class="ctrls"><button class="ghost" type="button" data-act="pause">${S.paused ? 'Resume' : 'Pause'}</button><button class="ghost" type="button" data-act="endturn">End turn now</button></div>`;
  }
  else if (S.phase === 'turnEnd') {
    const L = S.lastTurn || {got: []};
    st.innerHTML = `<div class="kick">Time's up!</div><div class="big">${esc(name(L.giver))} got ${L.got.length}</div>
      <div class="gotlist">${L.got.map(t => `<span>${esc(t)}</span>`).join('') || '<span>Nothing this time</span>'}</div>
      <div class="bowl">Left in the bowl: <b>${S.bowl.length}</b></div>
      <div class="ctrls"><button class="gold" type="button" data-act="next">Next turn</button></div>`;
  }
  else if (S.phase === 'roundEnd') {
    const rs = S.roundScores[S.roundIdx] || {A: 0, B: 0}, nextK = S.rounds[S.roundIdx + 1];
    st.innerHTML = `${roundsBar()}<div class="kick">The bowl is empty!</div><div class="big">End of round ${S.roundIdx + 1}</div>
      <div class="st">This round: ${TEAM.A} ${rs.A}, ${TEAM.B} ${rs.B}</div>
      ${S.lastTurn && S.lastTurn.got.length ? `<div class="gotlist">${S.lastTurn.got.map(t => `<span>${esc(t)}</span>`).join('')}</div>` : ''}
      <div class="rule">Next: <b style="color:var(--gold)">${esc(ROUNDS[nextK].name)}</b>. ${esc(ROUNDS[nextK].rule)} All ${S.slips.length} slips go back in the bowl.</div>
      ${S.carry ? `<div class="st hot">${esc(name(S.carry.pid))} starts next round with the ${fmt(S.carry.ms)} seconds they had left.</div>` : ''}
      <div class="ctrls"><button class="gold" type="button" data-act="nextround">Start round ${S.roundIdx + 2}</button></div>`;
  }
  else if (S.phase === 'over') {
    const a = S.teamScore.A, b = S.teamScore.B, m = mvp();
    st.innerHTML = `${roundsBar()}<div class="kick">Game over</div><div class="big">${a === b ? 'It\'s a tie!' : `${TEAM[a > b ? 'A' : 'B']} wins!`}</div>
      <div class="st">${TEAM.A} ${a} · ${TEAM.B} ${b}</div>
      <div class="st">${S.roundScores.map((r, i) => `${esc(ROUNDS[S.rounds[i]].name)}: ${r.A}–${r.B}`).join(' · ')}</div>
      ${m ? `<div class="st hot">Best clue-giver: ${esc(m.name)} with ${m.n} slips</div>` : ''}
      <div class="ctrls"><button class="gold" type="button" data-act="again">Play again (new slips)</button><button class="ghost" type="button" data-act="replay">Replay these slips</button><button class="ghost" type="button" data-act="lobby">Back to lobby</button></div>`;
  }
  renderBoard();
}
function renderBoard() {
  if (S.phase === 'lobby') { $('#board').innerHTML = ''; return; }
  const live = ['ready', 'turn', 'turnEnd'].includes(S.phase);
  $('#board').innerHTML = `<div class="teamsbar">${['A', 'B'].map(t => `<div class="team ${t}${live && S.turnTeam === t ? ' on' : ''}"><h3><span>${TEAM[t]}</span><b>${S.teamScore[t]}</b></h3><div class="who">${S.teams[t].map(p => p === S.giver && live ? `<span class="g">${esc(name(p))} (clues)</span>` : esc(name(p))).join(' · ')}</div></div>`).join('')}</div>`;
}
function liveTick() {
  if (S.phase !== 'turn') return;
  const ms = timeLeft(), el = $('#timer');
  if (el) { el.textContent = fmt(ms); el.classList.toggle('low', ms <= 10000 && !S.paused); }
  const s = Math.ceil(ms / 1000);
  if (!S.paused && s <= 5 && s > 0 && s !== S.lastBeep) { S.lastBeep = s; snd('tick'); }
  if (!S.paused && ms <= 0) endTurn();
}
function mvp() { const e = Object.entries(S.giverStats).sort((a, b) => b[1] - a[1]); return e.length && e[0][1] ? {pid: e[0][0], name: name(e[0][0]), n: e[0][1]} : null; }

// ---------- game flow ----------
function readSettings() {
  S.per = +$('#per').value; S.secs = +$('#secs').value; S.bonus = +$('#bonus').value; S.allowSkip = $('#optSkip').checked;
  S.rounds = [...document.querySelectorAll('[data-round]')].filter(x => x.checked).map(x => x.dataset.round);
  try { localStorage.setItem('fish-settings', JSON.stringify({per: S.per, secs: S.secs, bonus: S.bonus, skip: S.allowSkip, rounds: S.rounds})); } catch (e) {}
}
function startGame() { // new slips
  readSettings(); S.written = {}; remove(path('slips')).catch(() => {}); set(path('secret'), null).catch(() => {});
  S.phase = 'write'; S.giver = null; $('#lobby').hidden = true; render(); pub();
}
function fillBowl() {
  const seen = new Set(), slips = []; let n = 0;
  for (const p of S.order) for (const t of (S.written[p] || []).slice(0, S.per)) { const k = t.toLowerCase(); if (seen.has(k)) continue; seen.add(k); slips.push({id: 's' + (n++), text: t, by: p}); }
  for (const t of shuffle(IDEAS.slice())) { if (slips.filter(s => s.by === '*').length >= S.bonus) break; if (!seen.has(t.toLowerCase())) { seen.add(t.toLowerCase()); slips.push({id: 's' + (n++), text: t, by: '*'}); } }
  S.slips = slips;
}
function beginPlay(reuse) {
  if (!reuse) fillBowl();
  if (!S.slips.length) return;
  S.teamScore = {A: 0, B: 0}; S.roundScores = S.rounds.map(() => ({A: 0, B: 0})); S.giverStats = {}; S.roundIdx = 0; S.carry = null; S.lastTurn = null;
  S.giverIdx = {A: Math.floor(Math.random() * 9), B: Math.floor(Math.random() * 9)};
  S.bowl = shuffle(S.slips.map(s => s.id)); S.turnTeam = Math.random() < .5 ? 'A' : 'B';
  $('#lobby').hidden = true; pickGiver(true);
}
function pickGiver(first) {
  clearTimeout(S.auto);
  if (S.carry) { S.giver = S.carry.pid; S.turnTeam = S.carry.team; S.turnDur = S.carry.ms; if (!S.players[S.giver]) { S.carry = null; return pickGiver(first); } }
  else {
    if (!first) S.turnTeam = other(S.turnTeam);
    if (!S.teams[S.turnTeam].length) S.turnTeam = other(S.turnTeam);
    const list = S.teams[S.turnTeam]; S.giver = list[S.giverIdx[S.turnTeam] % list.length]; S.giverIdx[S.turnTeam]++;
    S.turnDur = S.secs * 1000;
  }
  S.gotTurn = []; S.skips = 0; S.cur = null; S.paused = false; S.phase = 'ready'; pubSecret(); render(); pub();
}
function draw(exclude) {
  if (!S.bowl.length) return null;
  const opts = S.bowl.length > 1 ? S.bowl.filter(id => id !== exclude) : S.bowl;
  const id = opts[Math.floor(Math.random() * opts.length)]; S.bowl = S.bowl.filter(x => x !== id); return id;
}
function startTurn() {
  if (S.phase !== 'ready') return;
  S.carry = null; S.cur = draw(); S.endsAt = Date.now() + S.turnDur; S.paused = false; S.lastBeep = -1; S.phase = 'turn';
  snd('go'); render(); pubSecret(); pub();
}
function gotIt(id) {
  if (S.phase !== 'turn' || !S.cur || id !== S.cur || S.paused) return;
  S.gotTurn.push(S.cur); S.teamScore[S.turnTeam]++; S.roundScores[S.roundIdx][S.turnTeam]++; S.giverStats[S.giver] = (S.giverStats[S.giver] || 0) + 1;
  snd('got'); S.cur = draw();
  if (!S.cur) return endRound();
  render(); pubSecret(); pub();
}
function skip(id) {
  if (S.phase !== 'turn' || !S.allowSkip || !S.cur || id !== S.cur || S.paused || !S.bowl.length) return;
  const old = S.cur; S.cur = draw(old); S.bowl.push(old); S.skips++; snd('skip'); pubSecret(); pub();
}
function undo() {
  if (!['turn', 'turnEnd'].includes(S.phase) || !S.gotTurn.length) return;
  const id = S.gotTurn.pop(); S.bowl.push(id); S.teamScore[S.turnTeam]--; S.roundScores[S.roundIdx][S.turnTeam]--; S.giverStats[S.giver]--;
  if (S.lastTurn && S.phase === 'turnEnd') { S.lastTurn.got = S.gotTurn.map(slipText); clearTimeout(S.auto); S.auto = setTimeout(() => { if (S.phase === 'turnEnd') pickGiver(); }, TURN_END_MS); }
  render(); pub();
}
function togglePause() {
  if (S.phase !== 'turn') return;
  if (S.paused) { S.endsAt = Date.now() + S.remain; S.paused = false; } else { S.remain = Math.max(0, S.endsAt - Date.now()); S.paused = true; }
  render(); pub();
}
function endTurn() {
  if (S.phase !== 'turn') return;
  if (S.cur) { S.bowl.push(S.cur); S.cur = null; }
  snd('buzz'); S.lastTurn = {team: S.turnTeam, giver: S.giver, got: S.gotTurn.map(slipText)};
  S.phase = 'turnEnd'; pubSecret(); render(); pub();
  clearTimeout(S.auto); S.auto = setTimeout(() => { if (S.phase === 'turnEnd') pickGiver(); }, TURN_END_MS);
}
function endRound() {
  const left = Math.max(0, S.endsAt - Date.now());
  S.lastTurn = {team: S.turnTeam, giver: S.giver, got: S.gotTurn.map(slipText)};
  const last = S.roundIdx >= S.rounds.length - 1;
  S.carry = !last && left >= 3000 ? {pid: S.giver, team: S.turnTeam, ms: Math.ceil(left / 1000) * 1000} : null;
  S.cur = null; pubSecret();
  if (last) { S.phase = 'over'; snd('win'); render(); pub(); return; }
  S.phase = 'roundEnd'; snd('win'); render(); pub();
}
function nextRound() {
  if (S.phase !== 'roundEnd') return;
  S.roundIdx++; S.bowl = shuffle(S.slips.map(s => s.id)); pickGiver(false);
}

// ---------- phone events ----------
function handle(e) {
  const p = e.pid; if (!p || !S.players[p]) return;
  const isGiver = p === S.giver;
  switch (e.type) {
    case 'go': if (S.phase === 'ready' && isGiver) startTurn(); break;
    case 'got': if (isGiver) gotIt(e.id); break;
    case 'skip': if (isGiver) skip(e.id); break;
    case 'undo': if (isGiver || S.phase === 'turnEnd') undo(); break;
    case 'pause': if (isGiver) togglePause(); break;
    case 'next':
      if (S.phase === 'turnEnd') pickGiver();
      else if (S.phase === 'roundEnd') nextRound();
      else if (S.phase === 'write' && S.order.some(q => (S.written[q] || []).length >= S.per)) beginPlay(false);
      else if (S.phase === 'lobby' && S.teams.A.length >= 2 && S.teams.B.length >= 2) startGame();
      break;
  }
}

// ---------- controls ----------
$('#stage').addEventListener('click', e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const a = b.dataset.act;
  if (a === 'play') beginPlay(false);
  if (a === 'go') startTurn();
  if (a === 'pause') togglePause();
  if (a === 'endturn') endTurn();
  if (a === 'next') pickGiver();
  if (a === 'nextround') nextRound();
  if (a === 'again') startGame();
  if (a === 'replay') { S.phase = 'ready'; beginPlay(true); }
  if (a === 'lobby') { clearTimeout(S.auto); S.phase = 'lobby'; S.giver = null; pubSecret(); render(); renderLobby(); pub(); $('#lobby').hidden = false; }
});
$('#lobby').addEventListener('click', e => { const c = e.target.closest('[data-swap]'); if (!c) return; const p = c.dataset.swap, t = teamOf(p); if (!t) return; S.teams[t] = S.teams[t].filter(x => x !== p); S.teams[other(t)].push(p); renderLobby(); render(); pub(); });
$('#lobby').addEventListener('change', renderLobby);
$('#shuffleBtn').addEventListener('click', () => { const all = shuffle(S.order.slice()); S.teams = {A: all.filter((_, i) => i % 2 === 0), B: all.filter((_, i) => i % 2 === 1)}; renderLobby(); render(); pub(); });
$('#startBtn').addEventListener('click', () => { snd('join'); startGame(); });
$('#lobbyBtn').addEventListener('click', () => { renderLobby(); $('#lobby').hidden = false; });
$('#resumeBtn').addEventListener('click', () => { $('#lobby').hidden = true; });
$('#newRoomBtn').addEventListener('click', () => { if (!db) return; clearTimeout(S.auto); S.phase = 'lobby'; S.teams = {A: [], B: []}; render(); openRoom(true); });
document.addEventListener('keydown', e => {
  if (e.target.matches('input,select,textarea')) return;
  if (e.key === ' ' && S.phase === 'turn') { e.preventDefault(); togglePause(); }
  if (e.key === 'ArrowRight' || e.key === 'Enter') { if (S.phase === 'turnEnd') pickGiver(); else if (S.phase === 'roundEnd') nextRound(); else if (S.phase === 'ready' && e.key === 'Enter') startTurn(); }
});
setInterval(liveTick, 200);

// ---------- start ----------
try { const st = JSON.parse(localStorage.getItem('fish-settings') || 'null'); if (st) { $('#per').value = String(st.per || 4); $('#secs').value = String(st.secs || 60); $('#bonus').value = String(st.bonus || 0); $('#optSkip').checked = st.skip !== false; if (Array.isArray(st.rounds) && st.rounds.length) document.querySelectorAll('[data-round]').forEach(x => { x.checked = st.rounds.includes(x.dataset.round); }); } } catch (e) {}
render(); renderLobby();
if (!firebaseConfig) { $('#lobby').hidden = true; $('#nocfg').hidden = false; }
else {
  try { db = getDatabase(initializeApp(firebaseConfig)); openRoom(false); }
  catch (err) { $('#lobby').hidden = true; $('#nocfg').hidden = false; }
}
