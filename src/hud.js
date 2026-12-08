// DOM heads-up display drawn in "pen" style (multiplied over the paper canvas).
export class HUD {
  constructor(root) {
    this.root = root;
    root.innerHTML = `
      <div class="scope" id="scope"><div class="mask"></div><div class="ring"></div><div class="cx"></div><div class="cy"></div><div class="dot"></div></div>
      <div class="focus-meter" id="focusmeter"><div class="fm-label">Longsword</div><div class="fm-tube"><div class="fm-fill" id="fmfill"></div><i class="fm-f1"></i><i class="fm-f2"></i><i class="fm-f3"></i></div><div class="fm-ready" id="fmready">Focus ready</div></div>
      <div class="focus-mark" id="focusmark"><i></i><i></i><i></i><i></i></div>
      <div class="crosshair" id="crosshair"><i class="ch-t"></i><i class="ch-b"></i><i class="ch-l"></i><i class="ch-r"></i><i class="ch-dot"></i></div>
      <div class="grapple-ret" id="gret"></div><div class="gstam" id="gstam" hidden><i id="gstamfill"></i></div>
      <div class="hitmarker" id="hitmarker"><i></i><i></i></div>
      <div class="dmg-ind" id="dmg"></div>
      <div class="gore" id="gore"></div>
      <div class="cinema" id="cinema"><i></i><i></i></div><div class="dtitle" id="dtitle"><b></b><span></span></div>
      <div class="dbar" id="dbar" hidden><span>Domain</span><div class="dtrack"><i id="dfill"></i></div><em id="dsec"></em></div>
      <div class="hud-tl"><div class="score">Score <b id="score">0</b></div><div class="combo" id="combo"></div></div>
      <div class="hud-tr"><div class="wave">Wave <b id="wave">1</b></div><div class="modifier" id="modifier"></div><div class="left"><b id="left">0</b> enemies left</div><div class="timer" id="timer"></div><div class="pvpscore" id="pvpscore" hidden></div></div><div class="board" id="board" hidden></div>
      <div class="bossbar" id="bossbar"><div class="bossname" id="bossname"></div><div class="bar big"><div class="fill red" id="bossfill"></div></div></div>
      <div class="hud-bl">
        <div class="health"><span>Health</span><div class="bar"><div class="fill" id="hpfill"></div></div><span id="hpnum">100</span></div>
        <div class="ammo"><b id="mag">30</b><span id="reserve">/120</span><span class="reloading" id="reloading"></span><span class="nades" id="nades" title="Fireballs"></span></div>
        <div class="tally" id="tally"></div>
      </div>
      <div class="hud-br"><div class="slots" id="slots"></div><div class="weapon" id="weapon">Dragon's Breath</div><div class="hint" id="hint"></div></div>
      <div class="tip" id="tip"></div>
      <div class="message"><div class="msg-main" id="msg"></div><div class="msg-sub" id="msgsub"></div></div>
      <div class="killfeed" id="killfeed"></div>
      <div class="screen" id="screen"><div class="panel" id="panel"></div></div>`;
    const q = (id) => root.querySelector('#' + id);
    this.el = { crosshair: q('crosshair'), gret: q('gret'), hitmarker: q('hitmarker'), dmg: q('dmg'), score: q('score'), combo: q('combo'), wave: q('wave'), modifier: q('modifier'), left: q('left'), timer: q('timer'), hpfill: q('hpfill'), hpnum: q('hpnum'), mag: q('mag'), reserve: q('reserve'), reloading: q('reloading'), tally: q('tally'), weapon: q('weapon'), hint: q('hint'), slots: q('slots'), tip: q('tip'), msg: q('msg'), msgsub: q('msgsub'), killfeed: q('killfeed'), screen: q('screen'), panel: q('panel'), nades: q('nades'), scope: q('scope'), focusmark: q('focusmark'), focusmeter: q('focusmeter'), fmfill: q('fmfill'), bossbar: q('bossbar'), bossname: q('bossname'), bossfill: q('bossfill'), pvpscore: q('pvpscore'), board: q('board'), gstam: q('gstam'), gstamfill: q('gstamfill') };
    this._msgT = 0; this._scope = false; this._nades = -1; this._pad = false; this.onDevice = null; this._fmShow = false; this._fmFrac = -1; this._fmReady = false; this._lastTally = -1; this._lastSlots = ''; this._ads = false; this._mode = ''; this.onScreenClick = null; this._tipT = 0;
    this.el.screen.addEventListener('click', () => { if (this.onScreenClick) this.onScreenClick(); });
  }
  // katana charge gauge: fills with katana kills, catches fire when a focus slash is ready
  setFocusMeter(show, frac, ready, label = 'Longsword') {
    const m = this.el.focusmeter;
    if (show !== this._fmShow) { this._fmShow = show; m.classList.toggle('on', show); }
    if (!show) return;
    if (label !== this._fmLabel) { this._fmLabel = label; m.querySelector('.fm-label').textContent = label; }
    const f = Math.max(0, Math.min(1, frac));
    if (Math.abs(f - (this._fmFrac ?? -1)) > 0.005) { this._fmFrac = f; this.el.fmfill.style.height = (f * 100).toFixed(1) + '%'; }
    if (ready !== this._fmReady) { this._fmReady = ready; m.classList.toggle('ready', ready); }
  }
  setGrenades(n) { if (n === this._nades) return; this._nades = n; let h = ''; for (let i = 0; i < n; i++) h += '<i></i>'; this.el.nades.innerHTML = h; }
  // control labels follow whatever you touched last
  setDevice(pad) { if (pad === this._pad) return; this._pad = pad; this.root.classList.toggle('pad', pad); if (this.onDevice) this.onDevice(pad); }
  key(action) { return (this._pad ? PAD_KEYS : KB_KEYS)[action] || action; }
  setScope(on) { if (on === this._scope) return; this._scope = on; this.el.scope.classList.toggle('on', on); }
  setFocusMark(x, y) {
    const m = this.el.focusmark;
    if (x == null) { m.classList.remove('on'); return; }
    m.classList.add('on'); m.style.transform = `translate(${x.toFixed(0)}px, ${y.toFixed(0)}px)`;
  }
  setSpread(px) { const v = px.toFixed(1); if (v === this._spread) return; this._spread = v; this.el.crosshair.style.setProperty('--s', v + 'px'); }
  setCrosshairMode(mode) { this._mode = mode; this._applyCross(); }
  setAds(on) { if (on === this._ads) return; this._ads = on; this._applyCross(); }
  _applyCross() { this.el.crosshair.className = 'crosshair ' + this._mode + (this._ads ? ' ads' : ''); }
  setGrappleStamina(f) { const show = f < 0.995; if (this.el.gstam.hidden === show) this.el.gstam.hidden = !show; if (show) { const w = (f * 100).toFixed(0); if (w !== this._gstam) { this._gstam = w; this.el.gstamfill.style.width = w + '%'; this.el.gstam.classList.toggle('low', f < 0.2); } } }
  grappleTarget(state) { this.el.gret.className = 'grapple-ret' + (state === 1 ? ' on' : state === 2 ? ' on attached' : ''); }
  hitmarker(kill = false, crit = false) { const h = this.el.hitmarker; h.className = 'hitmarker' + (kill ? ' kill' : '') + (crit ? ' crit' : ''); void h.offsetWidth; h.classList.add('show'); }
  setAmmo(mag, reserve, magSize, reloading = false) {
    this._text('mag', mag); this._text('reserve', '/' + reserve); this._text('reloading', reloading ? ' reloading…' : '');
    if (mag !== this._lastTally) { this._lastTally = mag; let s = ''; for (let i = 0; i < Math.min(mag, 40); i++) s += '<i></i>'; this.el.tally.innerHTML = s; }
  }
  // a spell's mana: the number, and pips for how full it is
  setMana(mana, max) {
    this._text('mag', Math.floor(mana)); this._text('reserve', '/' + max); this._text('reloading', '');
    const n = Math.round(mana / max * 20); if (n !== this._lastTally) { this._lastTally = n; let s = ''; for (let i = 0; i < n; i++) s += '<i></i>'; this.el.tally.innerHTML = s; }
  }
  setKatana() { this._text('mag', '∞'); this._text('reserve', ''); this._text('reloading', ''); if (this._lastTally !== -1) { this.el.tally.innerHTML = ''; this._lastTally = -1; } }
  setSlots(slots) {
    const key = slots.map((s) => `${s.name}|${s.active ? 1 : 0}|${s.ammo}`).join(';'); if (key === this._lastSlots) return; this._lastSlots = key;
    this.el.slots.innerHTML = slots.map((s, i) => `<div class="slot${s.active ? ' active' : ''}${s.empty ? ' empty' : ''}"><span class="num">${i + 1}</span>${s.name}<span class="sammo">${s.ammo}</span></div>`).join('');
  }
  setHealth(hp, max) {
    const f = Math.max(0, hp / max), w = (f * 100).toFixed(1); if (w === this._hpW) return; this._hpW = w;
    this.el.hpfill.style.width = w + '%'; this._text('hpnum', Math.ceil(hp)); this.root.classList.toggle('low', f < 0.3);
  }
  // writes text only when it changed: the HUD is refreshed every frame and a write costs a style pass
  _text(id, v) { v = String(v); const c = this._txt || (this._txt = {}); if (c[id] === v) return; c[id] = v; this.el[id].textContent = v; }
  setBoard(html) { const on = !!html; this.el.board.hidden = !on; if (on) this.el.board.innerHTML = html; }
  setPvpScore(html) { const on = !!html; this.el.pvpscore.hidden = !on; if (on) this.el.pvpscore.innerHTML = html; this.el.wave.parentElement.hidden = on; this.el.left.parentElement.hidden = on; }
  setWave(n, left) { this._text('wave', n); this._text('left', left); }
  setModifier(text) { this.el.modifier.textContent = text || ''; }
  setTimer(text) { this.el.timer.textContent = text || ''; }
  setScore(score, combo) { this.el.score.textContent = score; this.el.combo.textContent = combo > 1 ? 'Combo x' + combo : ''; }
  setWeapon(name, hint) { this.el.weapon.textContent = name; this.el.hint.textContent = hint || ''; }
  setBoss(name, frac) { if (frac == null) { this.el.bossbar.classList.remove('show'); return; } this.el.bossbar.classList.add('show'); this.el.bossname.textContent = name; this.el.bossfill.style.width = (Math.max(0, frac) * 100).toFixed(1) + '%'; }
  tip(text, dur = 5) { this.el.tip.innerHTML = text; this.el.tip.classList.add('show'); this._tipT = dur; }
  message(main, sub = '', dur = 2.2) { const m = this.el.msg; m.textContent = main; m.classList.remove('show'); void m.offsetWidth; m.classList.add('show'); this.el.msgsub.textContent = sub; this._msgT = dur; }
  kill(text, pts) {
    const d = document.createElement('div'); d.innerHTML = pts > 0 ? `${text} <span class="pts">+${pts}</span>` : text; this.el.killfeed.appendChild(d);
    setTimeout(() => d.remove(), 1700); while (this.el.killfeed.children.length > 6) this.el.killfeed.firstChild.remove();
  }
  // blood thrown onto the screen by a close kill: a few splats with runs, which slide and fade
  screenBlood(amount = 1) {
    const box = this.root.querySelector('#gore'); if (!box) return;
    const n = Math.round(2 + amount * 5);
    for (let i = 0; i < n; i++) {
      const d = document.createElement('i'); const sz = (40 + Math.random() * 150) * (0.55 + amount * 0.5);
      const edge = Math.random() < 0.7; const x = edge ? (Math.random() < 0.5 ? Math.random() * 30 : 70 + Math.random() * 30) : 25 + Math.random() * 50;
      d.style.cssText = `left:${x}%;top:${Math.random() * 85}%;width:${sz}px;height:${sz * (0.7 + Math.random() * 0.6)}px;--run:${40 + Math.random() * 160}px;--rot:${Math.random() * 40 - 20}deg;animation-duration:${2.2 + Math.random() * 1.6}s`;
      box.appendChild(d); setTimeout(() => d.remove(), 4000);
    }
    while (box.children.length > 30) box.firstChild.remove();
  }
  // cutscene letterbox bars
  cinema(on) { const c = this.root.querySelector('#cinema'); if (c) c.classList.toggle('on', on); this.root.classList.toggle('incinema', on); }
  // a big calligraphy title card with a subtitle under it
  title(main, sub, dur = 2.5) {
    const t = this.root.querySelector('#dtitle'); if (!t) return; t.querySelector('b').textContent = main; t.querySelector('span').textContent = sub || '';
    t.classList.remove('show'); void t.offsetWidth; t.classList.add('show'); clearTimeout(this._titleT); this._titleT = setTimeout(() => t.classList.remove('show'), dur * 1000);
  }
  // the domain's remaining time (null hides it)
  setDomain(frac, secs) {
    const b = this.root.querySelector('#dbar'); if (!b) return; if (frac == null) { b.hidden = true; return; }
    b.hidden = false; b.querySelector('#dfill').style.width = (Math.max(0, frac) * 100).toFixed(1) + '%'; b.querySelector('#dsec').textContent = secs + 's';
  }
  damageFrom(angle) { const i = document.createElement('i'); i.style.transform = `rotate(${(angle * 180 / Math.PI).toFixed(1)}deg)`; this.el.dmg.appendChild(i); setTimeout(() => i.remove(), 1000); }
  showScreen(html) { this.el.panel.innerHTML = html; this.el.screen.classList.add('show'); }
  hideScreen() { this.el.screen.classList.remove('show'); }
  setGameplayVisible(v) { this.root.classList.toggle('nogame', !v); }
  update(dt) {
    if (this._msgT > 0) { this._msgT -= dt; if (this._msgT <= 0) { this.el.msg.classList.remove('show'); this.el.msgsub.textContent = ''; } }
    if (this._tipT > 0) { this._tipT -= dt; if (this._tipT <= 0) this.el.tip.classList.remove('show'); }
  }
}

export const KB_KEYS = { fire: 'LMB', aim: 'RMB', block: 'RMB', jump: 'Space', sprint: 'Shift', slide: 'C', dash: 'C', grapple: 'Q', melee: 'F', reload: 'R', grenade: 'G', focus: 'LMB + RMB (or X)', next: 'Wheel', pause: 'Esc', confirm: 'Space', score: 'Tab' };
export const PAD_KEYS = { fire: 'R2', aim: 'L2', block: 'L2', jump: '✕', sprint: 'L3', slide: '○', dash: '○', grapple: 'L1', melee: 'R1', reload: '□', grenade: 'R3', focus: 'L2 + R2', next: '△', pause: 'Options', confirm: '✕', score: 'Create' };
export const CONTROLS_HTML = `
<div class="cols">
  <div><div class="colhead">Mouse + Keyboard</div>
    <div><b>WASD</b> move &nbsp; <b>Mouse</b> look &nbsp; <b>Shift</b> sprint</div>
    <div><b>LMB</b> cast (hold) / swing &nbsp; <b>RMB</b> raise sword to block</div>
    <div><b>Space</b> jump (again on a wall = wall jump)</div>
    <div><b>Space</b> again in the air = double jump</div>
    <div><b>Z</b> or <b>Space</b> twice in the air = fly (<b>W</b> thrust · <b>Shift</b> boost · <b>S</b> brake · you fly where you look)</div>
    <div><b>C</b> slide on the ground · dash in the air</div>
    <div><b>Q / E</b> grapple: tap to swing, hold to reel in, jump to launch</div>
    <div><b>F</b> quick Runeblade swing &nbsp; <b>M</b> music &nbsp; mana refills on its own</div>
    <div>Runeblade: <b>hold LMB 5 seconds</b> for the Void Slash</div>
    <div><b>G</b> fireball · hold to throw further</div>
    <div><b>Tab</b> scoreboard (online) &nbsp; <b>Esc</b> pause</div>
    <div><b>Left Alt + Right Alt</b> Domain Expansion · every weapon awakens</div>
    <div><b>LMB + RMB</b> dash strike when Focus is full</div>
    <div><b>1-4 / Wheel</b> Dragon's Breath · Storm Rod · Void Orb · Runeblade</div>
  </div>
  <div><div class="colhead">PS5 Controller</div>
    <div><b>Left stick</b> move &nbsp; <b>Right stick</b> look &nbsp; <b>L3</b> sprint</div>
    <div><b>R2</b> cast (hold) / swing &nbsp; <b>L2</b> raise sword to block</div>
    <div><b>✕</b> jump &nbsp; <b>○</b> slide · air dash</div>
    <div><b>L1</b> grapple (hold to reel in, ✕ to launch)</div>
    <div><b>L2 + R2</b> dash strike when Focus is full</div>
    <div><b>R1</b> quick Runeblade swing, then back to your spell</div>
    <div><b>△</b> next weapon</div>
    <div><b>R3 / D-pad up</b> fireball · hold to throw further</div>
    <div><b>Create</b> scoreboard (online) &nbsp; <b>Options</b> pause</div>
    <div><b>L3 + R3</b> Domain Expansion</div>
  </div>
</div>`;
