// Copyright (C) 2026 sorband
// SPDX-License-Identifier: AGPL-3.0-or-later

// Pure, client-side pension projection maths.
//
// Everything is modelled in **real terms** (today's pounds): we convert the
// nominal growth rate to a real rate using inflation, and assume contributions
// and the State Pension rise with inflation so they stay constant in today's money.
//
// Two phases per person:
//   1. Accumulation — from the person's current age until private-pension
//      access age: monthly contributions (until their retirement age) +
//      compound growth.
//   2. Drawdown — from access age to end-of-plan age: each year we withdraw
//      `drawdown` of the pot; the remainder keeps growing. If the person gets a
//      State Pension, it adds a fixed real amount from their State Pension age.

/** Assumptions shared by everyone in the plan. */
export interface Assumptions {
  /** Nominal annual growth, e.g. 0.05 for 5%. */
  nominalGrowth: number;
  /** Annual inflation, e.g. 0.025 for 2.5%. */
  inflation: number;
  /** Annual drawdown as a fraction of the pot, e.g. 0.04 for 4%. */
  drawdown: number;
  /**
   * Flat tax rate on pension drawdown income, e.g. 0.2 for 20%. The pot still
   * depletes by the gross withdrawal; reported income is net.
   */
  tax: number;
  /** Age at which the private pension can be accessed (UK: 57 from April 2028). */
  accessAge: number;
  /** Age the projection runs to. */
  endAge: number;
  /**
   * Worst-case shock: fraction of the pot wiped out in a single hit (e.g. 0.3
   * for a 30% crash). Applied once, at the start of `shockAge`, before that
   * year's snapshot and any drawdown. 0 disables it.
   */
  shockPct: number;
  /** Age at which the one-off shock lands (typically retirement). */
  shockAge: number;
}

export interface PersonInput {
  name: string;
  currentAge: number;
  /** Current pension pot, in today's pounds. */
  startingPot: number;
  /** Monthly contribution until retirement age, in today's pounds. */
  monthlyContribution: number;
  /**
   * Age at which the person stops working and contributing. Between this age
   * and the access age the pot keeps growing contribution-free.
   */
  retirementAge: number;
  /** Annual State Pension in today's pounds; 0 if the person doesn't get one. */
  statePensionAnnual: number;
  /** Age at which the State Pension starts. */
  statePensionAge: number;
}

/**
 * Life stage of one person's pot in a given year:
 * - `contributing`: before access age, still paying in
 * - `coasting`: before access age, no longer paying in (growth only)
 * - `drawdown`: drawing from the pot, no State Pension yet (or none at all)
 * - `drawdownSP`: drawing from the pot and receiving the State Pension
 */
export type Stage = 'contributing' | 'coasting' | 'drawdown' | 'drawdownSP';

export interface ProjectionPoint {
  stage: Stage;
  /** Years from now (0 = today). */
  t: number;
  /** Person's age at this point. */
  age: number;
  /** Calendar year. */
  year: number;
  /** Pot value at the start of the year. */
  pot: number;
  /** Annual drawdown income, net of tax (0 during accumulation). */
  drawdown: number;
  /** Annual State Pension (0 before State Pension age, or if none). */
  statePension: number;
  /** drawdown + statePension. */
  totalIncome: number;
}

export interface PersonProjection {
  name: string;
  points: ProjectionPoint[];
  /** Pot at the moment the pension becomes accessible. */
  potAtAccess: number;
  /** Pot when the State Pension starts (or would, for someone without one). */
  potAtStatePension: number;
  /** Annual drawdown income in the first accessible year. */
  incomePreSP: number;
  /** Annual total income from State Pension age. */
  incomePostSP: number;
  /** Pot remaining at the end of the plan — what's left to pass on. */
  potAtEnd: number;
}

/** Convert a nominal annual rate to a real annual rate given inflation. */
export function realRate(nominalGrowth: number, inflation: number): number {
  return (1 + nominalGrowth) / (1 + inflation) - 1;
}

/**
 * Project one person's pension from now to end-of-plan age.
 * Snapshots are taken at the start of each year (age = currentAge + t).
 */
export function projectPerson(
  p: PersonInput,
  a: Assumptions,
  thisYear = new Date().getFullYear(),
): PersonProjection {
  const real = realRate(a.nominalGrowth, a.inflation);
  const monthlyReal = Math.pow(1 + real, 1 / 12) - 1;
  const points: ProjectionPoint[] = [];

  let pot = Math.max(0, p.startingPot);
  const lastT = Math.max(0, a.endAge - p.currentAge);

  for (let t = 0; t <= lastT; t++) {
    const age = p.currentAge + t;

    // One-off worst-case shock: wipe a slice off the pot the moment we reach
    // the shock age, before this year's snapshot/drawdown.
    if (a.shockPct > 0 && age === a.shockAge) {
      pot = Math.max(0, pot * (1 - a.shockPct));
    }

    const inDrawdown = age >= a.accessAge;
    const grossDrawdown = inDrawdown ? pot * a.drawdown : 0;
    const drawdown = grossDrawdown * (1 - a.tax); // net of tax — what's actually received
    const statePension = age >= p.statePensionAge ? p.statePensionAnnual : 0;
    const contributing = age < p.retirementAge && p.monthlyContribution > 0;
    const stage: Stage = inDrawdown
      ? statePension > 0
        ? 'drawdownSP'
        : 'drawdown'
      : contributing
        ? 'contributing'
        : 'coasting';

    points.push({
      stage,
      t,
      age,
      year: thisYear + t,
      pot,
      drawdown,
      statePension,
      totalIncome: drawdown + statePension,
    });

    if (!inDrawdown) {
      // Accumulation: 12 months of compound growth. Contributions only continue
      // while the person is still working (before their retirement age).
      const contribution = contributing ? p.monthlyContribution : 0;
      for (let m = 0; m < 12; m++) {
        pot = pot * (1 + monthlyReal) + contribution;
      }
    } else {
      // Drawdown: withdraw the gross amount at the start of the year (tax is
      // paid out of it), then grow the remainder.
      pot = Math.max(0, (pot - grossDrawdown) * (1 + real));
    }
  }

  const atAccess = points.find((pt) => pt.age >= a.accessAge);
  const atSP = points.find((pt) => pt.age >= p.statePensionAge);

  return {
    name: p.name,
    points,
    potAtAccess: atAccess?.pot ?? pot,
    potAtStatePension: atSP?.pot ?? pot,
    incomePreSP: atAccess?.drawdown ?? 0,
    incomePostSP: atSP?.totalIncome ?? 0,
    potAtEnd: points[points.length - 1]?.pot ?? pot,
  };
}

export interface HouseholdPoint {
  t: number;
  year: number;
  /** Total pot across everyone at this year. */
  pot: number;
  /** Total annual income across everyone at this year. */
  totalIncome: number;
}

export interface Household {
  perPerson: PersonProjection[];
  points: HouseholdPoint[];
  potAtAccess: number;
  potAtStatePension: number;
  incomePreSP: number;
  incomePostSP: number;
  potAtEnd: number;
}

/**
 * Project everyone and aggregate into a household view. Milestone figures are
 * summed at each person's own milestone ages; the calendar timeline aligns by
 * years-from-now `t`.
 */
export function projectHousehold(
  people: PersonInput[],
  a: Assumptions,
  thisYear = new Date().getFullYear(),
): Household {
  const perPerson = people.map((p) => projectPerson(p, a, thisYear));
  const horizon = Math.max(0, ...perPerson.map((p) => p.points.length - 1));

  const points: HouseholdPoint[] = [];
  for (let t = 0; t <= horizon; t++) {
    let pot = 0;
    let totalIncome = 0;
    for (const p of perPerson) {
      const pt = p.points[t];
      if (pt) {
        pot += pt.pot;
        totalIncome += pt.totalIncome;
      }
    }
    points.push({ t, year: thisYear + t, pot, totalIncome });
  }

  const sum = (f: (p: PersonProjection) => number) => perPerson.reduce((s, p) => s + f(p), 0);
  return {
    perPerson,
    points,
    potAtAccess: sum((p) => p.potAtAccess),
    potAtStatePension: sum((p) => p.potAtStatePension),
    incomePreSP: sum((p) => p.incomePreSP),
    incomePostSP: sum((p) => p.incomePostSP),
    potAtEnd: sum((p) => p.potAtEnd),
  };
}
