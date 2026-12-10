/* Rhythm helpers shared in spirit with RhythmMath.swift (RhymeKit): syllable counts against a bar, tap tempo. Pure functions; no DOM. */
(function (root) {
'use strict';
const Rhythm = {
  /** Syllables that count toward a line (ad-libs are left out). */
  count(sylls) { return (sylls || []).filter((s) => !s.adlib).length; },
  /** Stress dots for a line: ● stressed, · unstressed. */
  dots(sylls) { return (sylls || []).filter((s) => !s.adlib).map((s) => (s.stress >= 1 ? '●' : '·')).join(' '); },
  /** How many bars a line of `n` syllables takes, given beats per bar and syllables per beat. */
  bars(n, beats, spb) { const cap = beats * spb; return cap > 0 ? n / cap : 0; },
  /** Seconds in one bar at a tempo. */
  barSeconds(bpm, beats) { return bpm > 0 ? (60 / bpm) * beats : 0; },
  /** Tempo from tap times (ms). Uses the last 5 taps; a gap over 2 s starts a new count. Returns null until two taps. */
  tapTempo(times) {
    let t = times.slice(-5);
    for (let i = t.length - 1; i > 0; i--) if (t[i] - t[i - 1] > 2000) { t = t.slice(i); break; }
    if (t.length < 2) return null;
    const avg = (t[t.length - 1] - t[0]) / (t.length - 1);
    return Math.round(60000 / avg);
  },
  clampBpm(v) { v = Math.round(+v || 0); return Math.min(240, Math.max(40, v || 90)); },
};
if (typeof module !== 'undefined' && module.exports) module.exports = Rhythm; else root.Rhythm = Rhythm;
})(typeof globalThis !== 'undefined' ? globalThis : this);
