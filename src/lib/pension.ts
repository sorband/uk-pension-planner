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
//
// Tax is per person: either UK income tax bands (see tax.ts) on the State
// Pension plus the taxable part of the withdrawal, or a flat rate on the
// taxable part of the withdrawal. The 25% tax-free cash is taken either as a
// slice of every withdrawal or as one lump sum at access age, capped by the
// Lump Sum Allowance.
//
// Withdrawals are either a fixed % of the pot each year ('percent'), or just
// enough that the person's take-home income (drawdown + State Pension, after
// tax) reaches a target ('target'), until the pot is empty.

import { TAX, grossForNet, incomeTax, thresholdFactor, type TaxBands } from './tax';

/** How a person takes their 25% tax-free cash. */
export type TaxFreeCash =
  /** 25% of every withdrawal is tax-free (UFPLS-style) until the allowance is used. */
  | 'ufpls'
  /** 25% of the pot as one tax-free lump sum at access age; later withdrawals fully taxed. */
  | 'lump'
  /** No tax-free cash (e.g. already taken). */
  | 'none';

/** Assumptions shared by everyone in the plan. */
export interface Assumptions {
  /** Nominal annual growth, e.g. 0.05 for 5%. */
  nominalGrowth: number;
  /** Annual inflation, e.g. 0.025 for 2.5%. */
  inflation: number;
  /** Annual drawdown as a fraction of the pot, e.g. 0.04 for 4% ('percent' mode). */
  drawdown: number;
  /**
   * 'percent' (default): withdraw `drawdown` of the pot each year.
   * 'target': withdraw just enough to reach each person's `targetNet`.
   */
  drawdownMode?: 'percent' | 'target';
  /** UK income tax bands, or a flat rate on the taxable part of each withdrawal. */
  taxMode: 'bands' | 'flat';
  /** Flat tax rate for `taxMode: 'flat'`, e.g. 0.2 for 20%. */
  flatTax: number;
  /** Income tax thresholds for `taxMode: 'bands'`. */
  bands: TaxBands;
  /** Age at which the private pension can be accessed (UK: 57 from April 2028); a person's own `accessAge` wins. */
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
  taxFreeCash: TaxFreeCash;
  /** This person's private pension access age, overriding `Assumptions.accessAge`. */
  accessAge?: number;
  /**
   * Target take-home income per year in today's £ (drawdown + State Pension,
   * after tax), for 'target' mode. A function of years-from-now `t` lets the
   * target change over time. Missing means 0.
   */
  targetNet?: number | ((t: number) => number);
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
  /** Annual drawdown income, net of the tax it adds (0 during accumulation). */
  drawdown: number;
  /** Annual State Pension, net of any tax on it alone (0 before State Pension age, or if none). */
  statePension: number;
  /** drawdown + statePension: what's received after tax. */
  totalIncome: number;
  /** Gross withdrawal from the pot this year (excluding a lump sum). */
  grossDrawdown: number;
  /** Gross income before tax: grossDrawdown + gross State Pension. */
  grossIncome: number;
  /** Income tax for the year. */
  tax: number;
  /** Tax-free lump sum taken this year (only in the access year, for 'lump'). */
  lumpSum: number;
  /** Tax-free part of this year's withdrawal (ufpls). */
  taxFree: number;
  /** Income the tax was charged on: State Pension + taxable drawdown (bands), or taxable drawdown (flat). */
  taxableIncome: number;
  /** Real value of this year's thresholds relative to today (see thresholdFactor). */
  factor: number;
  /** Target mode: take-home income the target asked for but the pot couldn't provide. */
  shortfall: number;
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
  /**
   * Drawdown income in the last year before State Pension age (equal to
   * incomePreSP if there's no such year). A fixed % of a shrinking pot falls
   * over the gap, so this is often well below incomePreSP.
   */
  incomePreSPEnd: number;
  /** Total income and drawdown income in the plan's final year. */
  incomeAtEnd: number;
  drawdownAtEnd: number;
  /** The points those two incomes come from, for tax breakdowns. */
  pointPreSP?: ProjectionPoint;
  pointPostSP?: ProjectionPoint;
  /** Tax-free lump sum taken at access age (0 unless 'lump'). */
  lumpSum: number;
  /** Target mode: first age at which the pot can no longer meet the target, or null. */
  potEmptyAge: number | null;
  /** Income tax over the whole plan, and the gross income it was charged against. */
  lifetimeTax: number;
  lifetimeGross: number;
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
  const accessAge = p.accessAge ?? a.accessAge;
  const real = realRate(a.nominalGrowth, a.inflation);
  const monthlyReal = Math.pow(1 + real, 1 / 12) - 1;
  const points: ProjectionPoint[] = [];

  let pot = Math.max(0, p.startingPot);
  // Share of the Lump Sum Allowance used so far. Tracked as a fraction because
  // the allowance itself shrinks in real terms while thresholds are frozen.
  let allowanceUsed = 0;
  const lastT = Math.max(0, a.endAge - p.currentAge);

  for (let t = 0; t <= lastT; t++) {
    const age = p.currentAge + t;

    // One-off worst-case shock: wipe a slice off the pot the moment we reach
    // the shock age, before this year's snapshot/drawdown.
    if (a.shockPct > 0 && age === a.shockAge) {
      pot = Math.max(0, pot * (1 - a.shockPct));
    }

    const year = thisYear + t;
    const factor = thresholdFactor(year, thisYear, a.inflation, a.bands.freezeLastYear);
    const allowanceNow = TAX.lumpSumAllowance * factor;
    const inDrawdown = age >= accessAge;
    const potAtStart = pot;

    // Lump-sum tax-free cash: once, in the first accessible year, before drawdown.
    let lumpSum = 0;
    if (inDrawdown && p.taxFreeCash === 'lump' && allowanceUsed === 0) {
      lumpSum = Math.min(pot * TAX.taxFreeShare, allowanceNow);
      allowanceUsed = allowanceNow > 0 ? lumpSum / allowanceNow : 1;
      pot -= lumpSum;
    }

    const grossSP = age >= p.statePensionAge ? p.statePensionAnnual : 0;
    const spTax = a.taxMode === 'flat' ? 0 : incomeTax(grossSP, factor, a.bands); // the State Pension on its own
    const statePension = grossSP - spTax;

    // Tax on a gross withdrawal `g` this year. UFPLS-style tax-free cash is a
    // quarter of each withdrawal while the Lump Sum Allowance lasts.
    const taxFreeLeft = p.taxFreeCash === 'ufpls' ? Math.max(0, (1 - allowanceUsed) * allowanceNow) : 0;
    const taxOn = (g: number) => {
      const taxFree = Math.min(g * TAX.taxFreeShare, taxFreeLeft);
      const taxable = g - taxFree;
      const tax = a.taxMode === 'flat' ? taxable * a.flatTax : incomeTax(grossSP + taxable, factor, a.bands);
      return { taxFree, taxable, tax };
    };
    /** Take-home from withdrawing `g`: it bears the extra tax it causes. */
    const netOf = (g: number) => g - (taxOn(g).tax - spTax);

    let grossDrawdown = 0;
    let shortfall = 0;
    if (inDrawdown) {
      if (a.drawdownMode === 'target') {
        const target = typeof p.targetNet === 'function' ? p.targetNet(t) : (p.targetNet ?? 0);
        const need = Math.max(0, target - statePension);
        grossDrawdown = grossForNet(need, netOf, pot);
        shortfall = Math.max(0, need - netOf(grossDrawdown));
        if (shortfall < 0.01) shortfall = 0;
      } else {
        grossDrawdown = pot * a.drawdown;
      }
    }
    const { taxFree, taxable: taxableDrawdown, tax } = taxOn(grossDrawdown);
    if (taxFree > 0) allowanceUsed += allowanceNow > 0 ? taxFree / allowanceNow : 1;
    const drawdown = grossDrawdown - (tax - spTax); // drawdown bears the extra tax it causes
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
      year,
      pot: potAtStart,
      drawdown,
      statePension,
      totalIncome: drawdown + statePension,
      grossDrawdown,
      grossIncome: grossDrawdown + grossSP,
      tax,
      lumpSum,
      taxFree,
      taxableIncome: a.taxMode === 'flat' ? taxableDrawdown : grossSP + taxableDrawdown,
      factor,
      shortfall,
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

  const atAccess = points.find((pt) => pt.age >= accessAge);
  const atSP = points.find((pt) => pt.age >= p.statePensionAge);

  return {
    name: p.name,
    points,
    potAtAccess: atAccess?.pot ?? pot,
    potAtStatePension: atSP?.pot ?? pot,
    incomePreSP: atAccess?.drawdown ?? 0,
    incomePostSP: atSP?.totalIncome ?? 0,
    incomePreSPEnd:
      points.find((pt) => pt.age === p.statePensionAge - 1 && pt.age >= accessAge)?.drawdown ??
      atAccess?.drawdown ??
      0,
    incomeAtEnd: points[points.length - 1]?.totalIncome ?? 0,
    drawdownAtEnd: points[points.length - 1]?.drawdown ?? 0,
    pointPreSP: atAccess,
    potEmptyAge: points.find((pt) => pt.shortfall > 0)?.age ?? null,
    pointPostSP: atSP,
    lumpSum: points.reduce((s, pt) => s + pt.lumpSum, 0),
    lifetimeTax: points.reduce((s, pt) => s + pt.tax, 0),
    lifetimeGross: points.reduce((s, pt) => s + pt.grossIncome, 0),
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
  /** Total income tax across everyone at this year. */
  tax: number;
}

export interface Household {
  perPerson: PersonProjection[];
  points: HouseholdPoint[];
  /** First year (index into `points`) anyone draws from their pot, and anyone gets a State Pension. */
  tAccess: number | null;
  tSP: number | null;
  potAtAccess: number;
  potAtStatePension: number;
  incomePreSP: number;
  incomePostSP: number;
  incomePreSPEnd: number;
  incomeAtEnd: number;
  drawdownAtEnd: number;
  /** Tax and gross income behind incomePreSP / incomePostSP, for effective rates. */
  taxPreSP: number;
  grossPreSP: number;
  taxPostSP: number;
  grossPostSP: number;
  lumpSum: number;
  lifetimeTax: number;
  lifetimeGross: number;
  potAtEnd: number;
}

/**
 * Project everyone and aggregate into a household view, aligned by
 * years-from-now `t`. Pot milestones are summed at each person's own milestone
 * age; income figures come from household calendar years (first drawdown year,
 * the year before the first State Pension, the first State Pension year, and
 * the last year everyone is still in the plan).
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
    let tax = 0;
    for (const p of perPerson) {
      const pt = p.points[t];
      if (pt) {
        pot += pt.pot;
        totalIncome += pt.totalIncome;
        tax += pt.tax;
      }
    }
    points.push({ t, year: thisYear + t, pot, totalIncome, tax });
  }

  const sum = (f: (p: PersonProjection) => number) => perPerson.reduce((s, p) => s + f(p), 0);

  // Household income figures are read off the calendar, not summed at each
  // person's own milestone: in target mode one person's drawdown depends on
  // who else can draw that year, so adding up different years double-counts.
  const firstT = (pred: (pt: ProjectionPoint) => boolean) => {
    const ts = perPerson.map((pp) => pp.points.find(pred)?.t).filter((t): t is number => t !== undefined);
    return ts.length ? Math.min(...ts) : null;
  };
  const tAccess = firstT((pt) => pt.stage === 'drawdown' || pt.stage === 'drawdownSP');
  const tSP = firstT((pt) => pt.statePension > 0);
  // The last year everyone is still in the plan (people reach the end age in different years).
  const tEnd = Math.max(0, Math.min(...perPerson.map((pp) => pp.points.length - 1)));
  const at = (t: number | null, f: (pt: ProjectionPoint) => number) =>
    t === null ? 0 : perPerson.reduce((s, pp) => s + (pp.points[t] ? f(pp.points[t]) : 0), 0);
  const preEnd = tSP !== null && tAccess !== null && tSP - 1 > tAccess ? tSP - 1 : tAccess;

  return {
    perPerson,
    points,
    tAccess,
    tSP,
    potAtAccess: sum((p) => p.potAtAccess),
    potAtStatePension: sum((p) => p.potAtStatePension),
    incomePreSP: at(tAccess, (pt) => pt.totalIncome),
    incomePostSP: at(tSP, (pt) => pt.totalIncome),
    incomePreSPEnd: at(preEnd, (pt) => pt.totalIncome),
    incomeAtEnd: at(tEnd, (pt) => pt.totalIncome),
    drawdownAtEnd: at(tEnd, (pt) => pt.drawdown),
    // Tax behind the first drawdown year's income: the extra tax drawdown causes.
    taxPreSP: at(tAccess, (pt) => pt.grossDrawdown - pt.drawdown),
    grossPreSP: at(tAccess, (pt) => pt.grossDrawdown),
    taxPostSP: at(tSP, (pt) => pt.tax),
    grossPostSP: at(tSP, (pt) => pt.grossIncome),
    lumpSum: sum((p) => p.lumpSum),
    lifetimeTax: sum((p) => p.lifetimeTax),
    lifetimeGross: sum((p) => p.lifetimeGross),
    potAtEnd: sum((p) => p.potAtEnd),
  };
}
