// Illiquidity Trap Score (0-100). Deterministic; every component is derived from live data.
import { clamp, round } from '../util.js';

export const WEIGHTS = { haircut: 45, volume: 20, whale: 20, depth: 15 };
export const BANDS = [
  { min: 75, id: 'trap', label: 'Illiquidity trap' },
  { min: 50, id: 'high', label: 'High exit risk' },
  { min: 25, id: 'caution', label: 'Caution' },
  { min: 0, id: 'liquid', label: 'Liquid' },
];

// inputs: { paperUsd, realizableUsd, volume24hUsd, whaleTop10DropFrac, exitReserveUsd }
// Any input may be null => that component is "unavailable" and the score is rescaled
// over the components that are available (flagged partial).
export function trapScore(inp) {
  const comps = [];
  const add = (id, label, formula, value, frac, unit) => {
    const weight = WEIGHTS[id];
    const available = frac !== null && Number.isFinite(frac);
    comps.push({
      id, label, weight, formula, unit,
      value: available ? round(value, 4) : null,
      points: available ? round(weight * clamp(frac, 0, 1), 2) : null,
      available,
    });
  };

  const hasExit = inp.paperUsd > 0 && inp.realizableUsd !== null && inp.realizableUsd !== undefined;
  const haircut = hasExit ? Math.max(0, 1 - inp.realizableUsd / inp.paperUsd) : null;
  add('haircut', 'Exit haircut', '45 x min(1, haircut / 0.40)', haircut === null ? null : haircut * 100, haircut === null ? null : haircut / 0.4, '% of paper value lost on exit');

  const hasVol = inp.paperUsd > 0 && inp.volume24hUsd !== null && inp.volume24hUsd !== undefined;
  const volShare = hasVol ? (inp.volume24hUsd > 0 ? inp.paperUsd / inp.volume24hUsd : Infinity) : null;
  add('volume', 'Position vs 24h volume', '20 x min(1, share / 0.25)', volShare === null ? null : (Number.isFinite(volShare) ? volShare * 100 : 1e9), volShare === null ? null : (Number.isFinite(volShare) ? volShare / 0.25 : 1), '% of 24h volume');

  const drop = inp.whaleTop10DropFrac;
  add('whale', 'Whale overhang (top-10 holders dump)', '20 x price drop', drop === null || drop === undefined ? null : drop * 100, drop === null || drop === undefined ? null : drop, '% modelled price drop');

  const r = inp.exitReserveUsd;
  const depthFrac = r === null || r === undefined ? null : (r > 0 ? (6 - Math.log10(r)) / 2 : 1);
  add('depth', 'Thin exit liquidity', '15 x clamp((6 - log10(reserve)) / 2, 0, 1)', r ?? null, depthFrac, 'USD in exit-grade pools');

  const avail = comps.filter((c) => c.available);
  const wSum = avail.reduce((s, c) => s + c.weight, 0);
  const pSum = avail.reduce((s, c) => s + c.points, 0);
  const score = wSum > 0 ? Math.round((pSum / wSum) * 100) : null;
  const band = score === null ? null : BANDS.find((b) => score >= b.min);
  return {
    score,
    band: band ? band.id : null,
    band_label: band ? band.label : 'unavailable',
    partial: avail.length < comps.length,
    components: comps,
  };
}
