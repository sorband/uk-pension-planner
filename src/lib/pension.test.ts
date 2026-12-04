// Copyright (C) 2026 sorband
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';
import { projectHousehold, projectPerson, realRate, type Assumptions, type PersonInput } from './pension';
import { DEFAULT_BANDS, incomeTax } from './tax';

const A: Assumptions = {
  nominalGrowth: 0.05,
  inflation: 0.025,
  drawdown: 0.04,
  taxMode: 'flat',
  flatTax: 0.2,
  bands: DEFAULT_BANDS,
  accessAge: 57,
  endAge: 95,
  shockPct: 0,
  shockAge: 57,
};

const P: PersonInput = {
  name: 'You',
  currentAge: 40,
  startingPot: 100_000,
  monthlyContribution: 0,
  retirementAge: 57,
  statePensionAnnual: 12_000,
  statePensionAge: 68,
  taxFreeCash: 'none',
};

describe('realRate', () => {
  it('deflates nominal growth by inflation', () => {
    expect(realRate(0.05, 0.025)).toBeCloseTo(0.0243902, 6);
    expect(realRate(0.03, 0.03)).toBe(0);
  });
});

describe('projectPerson', () => {
  it('runs from current age to end age inclusive', () => {
    const r = projectPerson(P, A, 2026);
    expect(r.points[0]).toMatchObject({ t: 0, age: 40, year: 2026, pot: 100_000 });
    expect(r.points.at(-1)?.age).toBe(95);
    expect(r.points).toHaveLength(56);
  });

  it('compounds at the real rate with no contributions', () => {
    const r = projectPerson(P, A, 2026);
    expect(r.potAtAccess).toBeCloseTo(100_000 * (1 + realRate(0.05, 0.025)) ** 17, 2);
  });

  it('stops contributions at retirement age', () => {
    const zeroGrowth = { ...A, nominalGrowth: 0.025 }; // real rate 0
    const r = projectPerson({ ...P, startingPot: 0, monthlyContribution: 100, retirementAge: 50 }, zeroGrowth, 2026);
    expect(r.potAtAccess).toBeCloseTo(10 * 12 * 100, 6); // ages 40–49
  });

  it('draws down net of tax and adds the State Pension from its age', () => {
    const r = projectPerson(P, A, 2026);
    const atAccess = r.points.find((p) => p.age === 57)!;
    expect(atAccess.drawdown).toBeCloseTo(atAccess.pot * 0.04 * 0.8, 6);
    expect(atAccess.statePension).toBe(0);
    const atSP = r.points.find((p) => p.age === 68)!;
    expect(atSP.statePension).toBe(12_000);
    expect(r.incomePostSP).toBeCloseTo(atSP.drawdown + 12_000, 6);
  });

  it('gives no State Pension income to someone without one', () => {
    const r = projectPerson({ ...P, statePensionAnnual: 0 }, A, 2026);
    expect(r.points.every((p) => p.statePension === 0)).toBe(true);
  });

  it('labels each year with its life stage', () => {
    const r = projectPerson({ ...P, monthlyContribution: 200, retirementAge: 50 }, A, 2026);
    const stageAt = (age: number) => r.points.find((p) => p.age === age)!.stage;
    expect(stageAt(49)).toBe('contributing');
    expect(stageAt(50)).toBe('coasting');
    expect(stageAt(57)).toBe('drawdown');
    expect(stageAt(68)).toBe('drawdownSP');
    // No contribution at all is coasting; no State Pension stays in plain drawdown.
    const idle = projectPerson({ ...P, statePensionAnnual: 0 }, A, 2026);
    expect(idle.points[0].stage).toBe('coasting');
    expect(idle.points.at(-1)!.stage).toBe('drawdown');
  });

  it('reports income at the end of each range', () => {
    // 4% drawdown vs 2.44% real growth: the pot, and the drawdown, shrink each year.
    const r = projectPerson(P, A, 2026);
    const at = (age: number) => r.points.find((p) => p.age === age)!;
    expect(r.incomePreSPEnd).toBeCloseTo(at(67).drawdown, 6);
    expect(r.incomePreSPEnd).toBeLessThan(r.incomePreSP);
    expect(r.incomeAtEnd).toBeCloseTo(at(95).totalIncome, 6);
    expect(r.drawdownAtEnd).toBeCloseTo(at(95).drawdown, 6);
    // State Pension at or before access: no pre-SP range, so the end is the start.
    const early = projectPerson({ ...P, statePensionAge: 57 }, A, 2026);
    expect(early.incomePreSPEnd).toBe(early.incomePreSP);
  });

  it('lets a person override the shared access age', () => {
    const r = projectPerson({ ...P, accessAge: 60 }, A, 2026);
    expect(r.points.find((p) => p.age === 59)!.grossDrawdown).toBe(0);
    expect(r.points.find((p) => p.age === 60)!.grossDrawdown).toBeGreaterThan(0);
    expect(r.pointPreSP?.age).toBe(60);
  });

  it('applies a one-off crash at the shock age', () => {
    const base = projectPerson(P, A, 2026);
    const shocked = projectPerson(P, { ...A, shockPct: 0.3, shockAge: 57 }, 2026);
    expect(shocked.potAtAccess).toBeCloseTo(base.potAtAccess * 0.7, 6);
  });
});

describe('projectHousehold', () => {
  it('sums people by years-from-now and keeps per-person State Pensions', () => {
    const partner: PersonInput = { ...P, name: 'Partner', currentAge: 35, statePensionAnnual: 0 };
    const hh = projectHousehold([P, partner], A, 2026);
    expect(hh.points).toHaveLength(61); // partner runs 35→95
    expect(hh.points[0].pot).toBe(200_000);
    // Year when P is 68: only P contributes State Pension.
    const t = 28;
    const [pp, pq] = hh.perPerson;
    expect(pp.points[t].statePension).toBe(12_000);
    expect(pq.points[t].statePension).toBe(0);
    expect(hh.points[t].totalIncome).toBeCloseTo(pp.points[t].totalIncome + pq.points[t].totalIncome, 6);
    // Past P's end age only the partner remains.
    expect(hh.points[60].pot).toBeCloseTo(pq.points[60].pot, 6);
  });
});

describe('tax bands and tax-free cash', () => {
  // 2031: thresholds no longer frozen, so they're exactly today's figures in real terms.
  const Y = 2031;
  const bands: Assumptions = { ...A, taxMode: 'bands', nominalGrowth: 0.025 }; // 0% real growth
  const retiree: PersonInput = {
    ...P,
    currentAge: 60,
    startingPot: 1_000_000,
    statePensionAnnual: 0,
    taxFreeCash: 'none',
  };
  const first = (p: PersonInput, a = bands) => projectPerson(p, a, Y).points[0];

  it('taxes drawdown through the bands', () => {
    const pt = first(retiree); // 4% of £1m = £40k, all taxable
    expect(pt.grossDrawdown).toBeCloseTo(40_000, 6);
    expect(pt.tax).toBeCloseTo((40_000 - 12_570) * 0.2, 6);
    expect(pt.drawdown).toBeCloseTo(40_000 - pt.tax, 6);
  });

  it('makes a quarter of each withdrawal tax-free with ufpls', () => {
    const pt = first({ ...retiree, taxFreeCash: 'ufpls' });
    expect(pt.tax).toBeCloseTo((30_000 - 12_570) * 0.2, 6);
  });

  it('stops ufpls tax-free cash once the Lump Sum Allowance is used', () => {
    const big = projectPerson({ ...retiree, startingPot: 10_000_000, taxFreeCash: 'ufpls' }, bands, Y);
    // ~£400k/yr withdrawals: ~£100k tax-free a year, so the £268,275 runs out in year 3.
    const taxOn = (pt: { grossDrawdown: number }, taxFree: number) => incomeTax(pt.grossDrawdown - taxFree);
    const [y0, y1, y2, y3] = big.points;
    expect(y0.tax).toBeCloseTo(taxOn(y0, y0.grossDrawdown * 0.25), 6);
    expect(y1.tax).toBeCloseTo(taxOn(y1, y1.grossDrawdown * 0.25), 6);
    const leftover = 268_275 - (y0.grossDrawdown + y1.grossDrawdown) * 0.25;
    expect(y2.tax).toBeCloseTo(taxOn(y2, leftover), 6);
    expect(y3.tax).toBeCloseTo(taxOn(y3, 0), 6);
  });

  it('takes a capped lump sum at access with lump, then taxes all drawdown', () => {
    const r = projectPerson({ ...retiree, taxFreeCash: 'lump' }, bands, Y);
    expect(r.lumpSum).toBeCloseTo(250_000, 6);
    const pt = r.points[0];
    expect(pt.pot).toBe(1_000_000); // snapshot before the lump sum
    expect(pt.grossDrawdown).toBeCloseTo(750_000 * 0.04, 6);
    expect(pt.tax).toBeCloseTo((30_000 - 12_570) * 0.2, 6);
    const huge = projectPerson({ ...retiree, startingPot: 2_000_000, taxFreeCash: 'lump' }, bands, Y);
    expect(huge.lumpSum).toBeCloseTo(268_275, 6);
  });

  it('lets the State Pension use the personal allowance first', () => {
    const pt = first({ ...retiree, startingPot: 500_000, currentAge: 68, statePensionAnnual: 12_548 });
    expect(pt.statePension).toBeCloseTo(12_548, 6); // under the allowance: untaxed alone
    // Only £22 of allowance is left for the £20k drawdown.
    expect(pt.tax).toBeCloseTo((20_000 + 12_548 - 12_570) * 0.2, 6);
    expect(pt.drawdown).toBeCloseTo(20_000 - pt.tax, 6);
    expect(pt.totalIncome).toBeCloseTo(20_000 + 12_548 - pt.tax, 6);
  });

  it('totals lifetime tax across the plan', () => {
    const r = projectPerson(retiree, bands, Y);
    expect(r.lifetimeTax).toBeCloseTo(r.points.reduce((s, p) => s + p.tax, 0), 6);
    expect(r.points[0].taxableIncome).toBeCloseTo(40_000, 6);
    const hh = projectHousehold([retiree, retiree], bands, Y);
    expect(hh.lifetimeTax).toBeCloseTo(2 * r.lifetimeTax, 6);
    expect(hh.points[0].tax).toBeCloseTo(2 * r.points[0].tax, 6);
  });

  it('shrinks thresholds in real terms during the freeze', () => {
    const frozen = projectPerson(retiree, bands, 2026).points;
    const indexed = projectPerson(retiree, bands, 2031).points;
    expect(frozen[0].tax).toBeCloseTo(indexed[0].tax, 6); // year 0 is today in both
    // Four years into the freeze the allowance is worth 1.025^-4 of today's.
    const allowance = 12_570 * 1.025 ** -4;
    expect(frozen[4].tax).toBeCloseTo((frozen[4].grossDrawdown - allowance) * 0.2, 6);
    expect(frozen[4].tax).toBeGreaterThan(indexed[4].tax);
  });
});

describe('target income drawdown', () => {
  const Y = 2031; // thresholds unfrozen: today's figures exactly
  const target: Assumptions = { ...A, taxMode: 'bands', drawdownMode: 'target', nominalGrowth: 0.025 }; // 0% real
  const base: PersonInput = {
    ...P,
    currentAge: 60,
    startingPot: 500_000,
    statePensionAnnual: 12_000,
    statePensionAge: 66,
    taxFreeCash: 'none',
    targetNet: 30_000,
  };

  it('withdraws just enough for the target take-home', () => {
    const r = projectPerson(base, target, Y);
    for (const pt of r.points.slice(0, 15)) {
      expect(pt.totalIncome).toBeCloseTo(30_000, 1);
      expect(pt.shortfall).toBe(0);
    }
    // Before the State Pension, the whole £30k comes from the pot, grossed up for tax.
    const first = r.points[0];
    expect(first.grossDrawdown).toBeCloseTo(12_570 + (30_000 - 12_570) / 0.8, 0);
    // With the State Pension, the pot only tops it up.
    const withSP = r.points.find((p) => p.age === 66)!;
    expect(withSP.grossDrawdown).toBeLessThan(first.grossDrawdown);
  });

  it('honours tax-free cash when grossing up', () => {
    const ufpls = projectPerson({ ...base, taxFreeCash: 'ufpls' }, target, Y).points[0];
    const none = projectPerson(base, target, Y).points[0];
    expect(ufpls.totalIncome).toBeCloseTo(30_000, 1);
    expect(ufpls.grossDrawdown).toBeLessThan(none.grossDrawdown);
  });

  it('reports a shortfall and the age the pot empties', () => {
    const r = projectPerson({ ...base, startingPot: 100_000 }, target, Y);
    expect(r.potEmptyAge).not.toBeNull();
    const empty = r.points.find((p) => p.age === r.potEmptyAge)!;
    expect(empty.shortfall).toBeGreaterThan(0);
    expect(empty.totalIncome).toBeLessThan(30_000);
    // Once empty, income is the State Pension alone.
    const later = r.points.find((p) => p.age === 90)!;
    expect(later.pot).toBe(0);
    expect(later.totalIncome).toBeCloseTo(12_000, 6);
  });

  it('accepts a target that changes over time', () => {
    const r = projectPerson({ ...base, targetNet: (t) => (t < 5 ? 40_000 : 20_000) }, target, Y);
    expect(r.points[0].totalIncome).toBeCloseTo(40_000, 1);
    expect(r.points[6].totalIncome).toBeCloseTo(20_000, 1);
  });

  it('never draws below the State Pension or before access', () => {
    const r = projectPerson({ ...base, currentAge: 50, targetNet: 5_000 }, target, Y);
    expect(r.points.find((p) => p.age === 55)!.grossDrawdown).toBe(0); // before access
    expect(r.points.find((p) => p.age === 70)!.grossDrawdown).toBe(0); // State Pension alone beats the target
  });

  it('leaves percent mode unchanged without a mode', () => {
    const { drawdownMode: _m, ...percent } = target;
    const a = projectPerson(base, percent, Y).points[0];
    expect(a.grossDrawdown).toBeCloseTo(500_000 * 0.04, 6);
    expect(projectPerson(base, percent, Y).potEmptyAge).toBeNull();
  });
});

describe('household income by calendar year', () => {
  // Bob 43 and Alice 40 share a £60k take-home target: Bob alone covers it for
  // the three years before Alice can draw, then they split it. Summing each
  // person at their own first drawdown year used to report £60k + £30k.
  const a: Assumptions = { ...A, taxMode: 'bands', drawdownMode: 'target' };
  const base = { ...P, startingPot: 800_000, retirementAge: 57, statePensionAnnual: 12_548, statePensionAge: 68, taxFreeCash: 'ufpls' as const };
  const bob: PersonInput = { ...base, name: 'Bob', currentAge: 43, targetNet: (t) => (t < 17 ? 60_000 : 30_000) };
  const alice: PersonInput = { ...base, name: 'Alice', currentAge: 40, targetNet: () => 30_000 };

  it('reports the household take-home of real years, not a sum across years', () => {
    const hh = projectHousehold([bob, alice], a, 2026);
    expect(hh.tAccess).toBe(14); // Bob turns 57 in 2040
    expect(hh.incomePreSP).toBeCloseTo(60_000, 0);
    expect(hh.incomePreSPEnd).toBeCloseTo(60_000, 0); // year before the first State Pension
    expect(hh.points[17].totalIncome).toBeCloseTo(60_000, 0);
  });

  it('reads State Pension and end figures from household years too', () => {
    const hh = projectHousehold([bob, alice], a, 2026);
    expect(hh.tSP).toBe(25); // Bob turns 68 in 2051
    expect(hh.incomePostSP).toBeCloseTo(hh.points[25].totalIncome, 6);
    // The end is the last year both are still in the plan (Bob reaches 95 first).
    expect(hh.incomeAtEnd).toBeCloseTo(hh.points[95 - 43].totalIncome, 6);
  });
});
