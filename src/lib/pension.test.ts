// Copyright (C) 2026 sorband
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';
import { projectHousehold, projectPerson, realRate, type Assumptions, type PersonInput } from './pension';

const A: Assumptions = {
  nominalGrowth: 0.05,
  inflation: 0.025,
  drawdown: 0.04,
  tax: 0.2,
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
