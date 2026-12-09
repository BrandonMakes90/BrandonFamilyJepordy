// Mind Meld dial drawing, shared by the TV and phones.
// Values run 0 (left end) to 100 (right end). Scoring bands: within 2.5 = 4 pts, 7.5 = 3, 12.5 = 2.
window.MELD = {
  BANDS: [[12.5, 2], [7.5, 3], [2.5, 4]],
  points(dial, target) { const d = Math.abs(dial - target); return d <= 2.5 ? 4 : d <= 7.5 ? 3 : d <= 12.5 ? 2 : 0; },
  svg({target = null, needle = null, needles = [], left = '', right = '', compact = false} = {}) {
    const W = 600, H = 330, cx = 300, cy = 305, r = 270;
    const pt = (v, rad = r) => { const a = Math.PI * (1 - v / 100); return [cx + rad * Math.cos(a), cy - rad * Math.sin(a)]; };
    const clamp = v => Math.max(0, Math.min(100, v));
    const wedge = (a, b) => { const [x1, y1] = pt(clamp(a)), [x2, y2] = pt(clamp(b)); return `M${cx},${cy} L${x1.toFixed(1)},${y1.toFixed(1)} A${r},${r} 0 0 1 ${x2.toFixed(1)},${y2.toFixed(1)} Z`; };
    const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    let out = `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Dial from ${esc(left)} to ${esc(right)}">`;
    out += `<defs><linearGradient id="mmface" x1="0" x2="1"><stop offset="0" stop-color="#2b1d6b"/><stop offset=".5" stop-color="#3b2a8f"/><stop offset="1" stop-color="#2b1d6b"/></linearGradient></defs>`;
    out += `<path d="${wedge(0, 100)}" fill="url(#mmface)" stroke="#ffffff33" stroke-width="3"/>`;
    for (let v = 10; v < 100; v += 10) { const [a, b] = pt(v, r), [c, d] = pt(v, r - 16); out += `<line x1="${a.toFixed(1)}" y1="${b.toFixed(1)}" x2="${c.toFixed(1)}" y2="${d.toFixed(1)}" stroke="#ffffff40" stroke-width="2"/>`; }
    if (target != null) {
      const colors = {2: '#ffb347', 3: '#ff7a59', 4: '#ff3d71'};
      for (const [w, p] of window.MELD.BANDS) out += `<path d="${wedge(target - w, target + w)}" fill="${colors[p]}" opacity=".95"/>`;
      for (const p of [2, 3, 4]) { const off = p === 4 ? 0 : p === 3 ? 5 : 10; for (const s of p === 4 ? [0] : [-1, 1]) { const v = target + s * off; if (v < 0 || v > 100) continue; const [x, y] = pt(v, r - 30); out += `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="middle" dominant-baseline="middle" font-family="Oswald,sans-serif" font-weight="700" font-size="22" fill="#1a0b14">${p}</text>`; } }
    }
    for (const n of needles) { const [x, y] = pt(clamp(n.v), r - 8); out += `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="${n.color || '#9ad7ff'}" stroke-width="4" stroke-linecap="round" opacity=".9"/>`; if (n.label) { const [lx, ly] = pt(clamp(n.v), r + 14); out += `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle" font-family="Inter,sans-serif" font-weight="700" font-size="16" fill="#fff">${esc(n.label)}</text>`; } }
    if (needle != null) { const [x, y] = pt(clamp(needle), r - 6); out += `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="#ff3d71" stroke-width="9" stroke-linecap="round"/>`; }
    out += `<circle cx="${cx}" cy="${cy}" r="26" fill="#ff3d71" stroke="#fff" stroke-width="4"/>`;
    out += `</svg>`;
    return out;
  }
};
