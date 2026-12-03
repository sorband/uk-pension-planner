// Copyright (C) 2026 sorband
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';
import {
  MAX_PEOPLE,
  decodePlan,
  defaultPlan,
  encodePlan,
  planTokenFromHash,
  sanitizePlan,
  toPersonInput,
} from './plan';

describe('sanitizePlan', () => {
  it('falls back to a one-person default for junk', () => {
    for (const junk of [null, 42, 'x', [], {}]) {
      const p = sanitizePlan(junk);
      expect(p.people).toHaveLength(1);
      expect(p.assumptions.accessAge).toBe(57);
    }
  });

  it('clamps numbers, rounds ages and defaults blanks', () => {
    const p = sanitizePlan({
      assumptions: { growthPct: 500, accessAge: 57.6, taxPct: null },
      people: [{ name: '  Sam  ', age: '41', pot: -5, spAge: 'abc', statePension: false }],
    });
    expect(p.assumptions.growthPct).toBe(30);
    expect(p.assumptions.accessAge).toBe(58);
    expect(p.assumptions.taxPct).toBe(20);
    expect(p.people[0]).toMatchObject({ name: 'Sam', age: 41, pot: 0, spAge: 68, statePension: false });
  });

  it('keeps tax bands in order', () => {
    const a = sanitizePlan({ assumptions: { personalAllowance: 20_000, higherFrom: 10_000, additionalFrom: 5_000 } }).assumptions;
    expect(a.higherFrom).toBe(20_000);
    expect(a.additionalFrom).toBe(20_000);
    const d = sanitizePlan({}).assumptions;
    expect([d.personalAllowance, d.higherFrom, d.additionalFrom, d.freezeUntil]).toEqual([12_570, 50_270, 125_140, 2030]);
  });

  it('caps the number of people', () => {
    const p = sanitizePlan({ people: Array.from({ length: 10 }, () => ({})) });
    expect(p.people).toHaveLength(MAX_PEOPLE);
    expect(new Set(p.people.map((x) => x.id)).size).toBe(MAX_PEOPLE);
  });
});

describe('toPersonInput', () => {
  it('zeroes the State Pension for someone without one', () => {
    const [person] = defaultPlan().people;
    expect(toPersonInput({ ...person, statePension: false }).statePensionAnnual).toBe(0);
    expect(toPersonInput(person).statePensionAnnual).toBe(person.spAnnual);
  });
});

describe('share links', () => {
  it('round-trips a plan without its runtime ids', () => {
    const plan = defaultPlan();
    plan.people.push({ ...plan.people[0], id: 'x', name: 'Zoë 🙂', statePension: false });
    const token = encodePlan(plan);
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(token).not.toContain(plan.people[0].id);
    const back = decodePlan(token)!;
    const strip = (p: typeof plan) => p.people.map(({ id: _id, ...r }) => r);
    expect(back.assumptions).toEqual(plan.assumptions);
    expect(strip(back)).toEqual(strip(plan));
  });

  it('rejects tokens that are not a plan', () => {
    expect(decodePlan('not base64!!')).toBeNull();
    expect(decodePlan(btoa('"just a string"'))).toBeNull();
  });

  it('reads the token from a hash', () => {
    expect(planTokenFromHash('#plan=abc_-')).toBe('abc_-');
    expect(planTokenFromHash('')).toBeNull();
  });
});
