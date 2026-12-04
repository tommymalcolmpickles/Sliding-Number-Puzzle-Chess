// The two clocks of an online game, in the players' rows. They only show time: the server
// keeps the real clocks and ends the game when one runs out (devvit/DESIGN.md, "The
// referee"), so nothing here decides anything.
//
// Each snapshot of the game says how much time each side had at a moment of the server's
// (clock, clockAt) and whose clock was running then. The page counts down from there,
// corrected by the server's own time (now) so a device whose clock is wrong still shows the
// right time. Between snapshots one timer runs, set for the moment the text next changes, and
// the page is only written to when it does.
//
// Live games show minutes and seconds (tenths in the last ten seconds); correspondence games
// show days and hours ("2 days 4 hours") on the clock of the player to move, and the time
// allowed per move on the other.

const SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const LOW = { live: 20 * SECOND, corr: 12 * HOUR }; // from here on a clock looks urgent

const pad = n => String(n).padStart(2, '0');
// "2 days": a no-break space keeps each number with its word, so a narrow clock wraps between
// the two parts ("2 days" over "4 hours"), never inside one
const NBSP = '\u00a0';
const plural = (n, word) => `${n}${NBSP}${word}${n === 1 ? '' : 's'}`;

/** A live clock: "4:05", "1:02:09", and "9.4" in the last ten seconds. */
export function formatLive(ms) {
  if (!(ms > 0)) return '0:00';
  if (ms < 10 * SECOND) return (Math.floor(ms / 100) / 10).toFixed(1);
  const s = Math.ceil(ms / SECOND);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return h ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}

/** A correspondence clock: "2 days 4 hours", "5 hours 12 minutes", "35 minutes". */
export function formatDays(ms) {
  if (!(ms > 0)) return 'no time left';
  if (ms < MINUTE) return `under a${NBSP}minute`;
  ms = Math.ceil(ms / MINUTE) * MINUTE; // like a live clock's seconds: "3 days" until a minute has gone
  const d = Math.floor(ms / DAY), h = Math.floor((ms % DAY) / HOUR), m = Math.floor((ms % HOUR) / MINUTE);
  if (d) return h ? `${plural(d, 'day')} ${plural(h, 'hour')}` : plural(d, 'day');
  if (h) return m ? `${plural(h, 'hour')} ${plural(m, 'minute')}` : plural(h, 'hour');
  return m ? plural(m, 'minute') : `under a${NBSP}minute`;
}

/** The time a correspondence control allows per move: 'd3' → "3 days a move". */
export function perMove(tc) {
  const days = Number(String(tc).replace(/^d/, ''));
  return days > 0 ? `${plural(days, 'day')} a${NBSP}move` : '';
}

export default class ClockView {
  /** elements: { white, black }, the clock elements of the players' rows. now: the device's time in ms. */
  constructor(elements, { now = () => Date.now() } = {}) {
    this.el = { w: elements.white, b: elements.black };
    this.now = now;
    this.state = null;   // { mode, tc, clock, clockAt, running, offset }
    this.shown = { w: null, b: null }; // what each clock shows now: text and classes, so unchanged ones aren't rewritten
    this.timer = null;
    this.visible = null;
  }

  /** Shows the clocks of a snapshot (received now, at the device's time `at`). */
  show(snap, at = this.now()) {
    if (!snap || !snap.clock) { this.hide(); return; }
    const over = snap.status === 'over';
    this.state = {
      mode: snap.mode === 'corr' ? 'corr' : 'live',
      tc: snap.tc,
      clock: { w: snap.clock.w, b: snap.clock.b },
      clockAt: snap.clockAt,
      running: over ? null : snap.running || null,
      // The server's time minus the device's: added to the device's time to get the server's
      offset: typeof snap.now === 'number' ? snap.now - at : 0,
    };
    this.setVisible(true);
    this.render();
  }

  hide() {
    this.state = null;
    this.stop();
    this.setVisible(false);
  }

  stop() { clearTimeout(this.timer); this.timer = null; }

  setVisible(on) {
    if (this.visible === on) return;
    this.visible = on;
    for (const el of Object.values(this.el)) if (el) el.hidden = !on;
    if (!on) this.shown = { w: null, b: null };
  }

  /** Milliseconds left for `side` at the device's time `at`, never below zero. */
  remaining(side, at = this.now()) {
    const s = this.state;
    if (!s) return null;
    let left = s.clock[side];
    if (s.running === side) left -= Math.max(0, at + s.offset - s.clockAt);
    return Math.max(0, left);
  }

  /** What one clock says now: { text, running, low, idle, corr }. */
  face(side, at = this.now()) {
    const s = this.state, left = this.remaining(side, at), running = s.running === side;
    if (s.mode === 'corr') {
      // Only the player to move has a deadline; the other is shown what each move allows
      if (!running) return { text: perMove(s.tc), running: false, low: false, idle: true, corr: true };
      return { text: formatDays(left), running: true, low: left < LOW.corr, idle: false, corr: true };
    }
    return { text: formatLive(left), running, low: left < LOW.live, idle: false, corr: false };
  }

  /** Brings both clocks up to date, writing only what changed, and sets the next update. */
  render(at = this.now()) {
    this.stop();
    if (!this.state) return;
    for (const side of ['w', 'b']) {
      const el = this.el[side];
      if (!el) continue;
      const f = this.face(side, at), was = this.shown[side];
      if (was && ['text', 'running', 'low', 'idle', 'corr'].every(k => was[k] === f[k])) continue;
      this.shown[side] = f;
      el.textContent = f.text;
      if (el.classList) for (const k of ['running', 'low', 'idle', 'corr']) el.classList.toggle(k, f[k]);
    }
    this.schedule(at);
  }

  // One timer, for the moment the running clock's text next changes
  schedule(at) {
    const s = this.state;
    if (!s || !s.running) return;
    const left = this.remaining(s.running, at);
    if (left <= 0) return; // the server will say what happens now
    const step = s.mode === 'corr' ? MINUTE : left <= 10 * SECOND ? 100 : SECOND;
    const wait = (left % step) || step;
    this.timer = setTimeout(() => this.render(), wait + 5);
    if (this.timer && this.timer.unref) this.timer.unref();
  }
}
