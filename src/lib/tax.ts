// Copyright (C) 2026 sorband
// SPDX-License-Identifier: AGPL-3.0-or-later

// UK income tax (England, Wales and Northern Ireland) on pension income, in
// today's pounds.
//
// Thresholds are frozen in cash terms until 5 April 2031 (Autumn Budget 2025)
// and by default rise with CPI after that. In a real-terms model, a cash freeze
// means the thresholds shrink by inflation each year until the freeze ends
// ("fiscal drag"), then hold their real value. The same rule is applied to the
// Lump Sum Allowance and the personal allowance taper threshold.

/**
 * The thresholds people can edit, in today's pounds. Defaults are 2026/27 rUK.
 * `higherFrom` is the income at which 40% starts with a full personal
 * allowance; the 20% band is the gap between it and the allowance.
 */
export interface TaxBands {
  personalAllowance: number;
  higherFrom: number;
  additionalFrom: number;
  /** Last calendar year whose tax year has cash-frozen thresholds (2030 = 2030/31). */
  freezeLastYear: number;
}

export const DEFAULT_BANDS: TaxBands = {
  personalAllowance: 12_570,
  higherFrom: 50_270,
  additionalFrom: 125_140,
  freezeLastYear: 2030,
};

/** Fixed 2026/27 figures, £. */
export const TAX = {
  /** Income above which the personal allowance tapers by £1 per £2. */
  taperThreshold: 100_000,
  basicRate: 0.2,
  higherRate: 0.4,
  additionalRate: 0.45,
  /** Lifetime cap on tax-free pension lump sums. */
  lumpSumAllowance: 268_275,
  /** Usual tax-free share of a pension withdrawal / crystallised pot. */
  taxFreeShare: 0.25,
};

/**
 * Real value of a cash-frozen threshold in `year`, relative to today: it loses
 * value to inflation until the freeze ends, then keeps pace with inflation.
 */
export function thresholdFactor(
  year: number,
  thisYear: number,
  inflation: number,
  freezeLastYear = DEFAULT_BANDS.freezeLastYear,
): number {
  const frozenYears = Math.max(0, Math.min(year, freezeLastYear) - thisYear);
  return Math.pow(1 + inflation, -frozenYears);
}

export interface TaxBreakdown {
  /** Personal allowance after any taper. */
  allowance: number;
  /** Income falling in each band. */
  inAllowance: number;
  inBasic: number;
  inHigher: number;
  inAdditional: number;
  basicTax: number;
  higherTax: number;
  additionalTax: number;
  tax: number;
  /** Tax on the next £1, e.g. 0.2; 0.6 inside the allowance taper. */
  marginal: number;
  /** Income at which 40% starts (with a full allowance), for "room left" hints. */
  higherStart: number;
  /** Income at which the allowance starts to taper. */
  taperStart: number;
}

function bandsFor(income: number, factor: number, bands: TaxBands) {
  const t = TAX;
  let allowance = bands.personalAllowance * factor;
  const taperFrom = t.taperThreshold * factor;
  if (income > taperFrom) allowance = Math.max(0, allowance - (income - taperFrom) / 2);

  // The 20% band is a fixed width of taxable income, so once the allowance
  // tapers, 40% starts at a lower gross income (the "60% trap").
  const taxable = Math.max(0, income - allowance);
  const basicTop = Math.max(0, bands.higherFrom - bands.personalAllowance) * factor;
  const additionalFrom = bands.additionalFrom * factor;

  const inBasic = Math.min(taxable, basicTop);
  const inHigher = Math.max(0, Math.min(taxable, additionalFrom) - basicTop);
  const inAdditional = Math.max(0, taxable - additionalFrom);
  return { allowance, taperFrom, inBasic, inHigher, inAdditional };
}

/** Income tax on a year's taxable income, with thresholds scaled by `factor`. */
export function incomeTax(income: number, factor = 1, bands: TaxBands = DEFAULT_BANDS): number {
  if (income <= 0) return 0;
  const b = bandsFor(income, factor, bands);
  return b.inBasic * TAX.basicRate + b.inHigher * TAX.higherRate + b.inAdditional * TAX.additionalRate;
}

/** How a year's taxable income splits across the bands, for display. */
export function taxBreakdown(income: number, factor = 1, bands: TaxBands = DEFAULT_BANDS): TaxBreakdown {
  const inc = Math.max(0, income);
  const b = bandsFor(inc, factor, bands);
  const tax = incomeTax(inc, factor, bands);
  return {
    allowance: b.allowance,
    inAllowance: Math.min(inc, b.allowance),
    inBasic: b.inBasic,
    inHigher: b.inHigher,
    inAdditional: b.inAdditional,
    basicTax: b.inBasic * TAX.basicRate,
    higherTax: b.inHigher * TAX.higherRate,
    additionalTax: b.inAdditional * TAX.additionalRate,
    tax,
    marginal: (incomeTax(inc + 100, factor, bands) - tax) / 100,
    higherStart: bands.higherFrom * factor,
    taperStart: b.taperFrom,
  };
}

/**
 * The gross withdrawal, between 0 and `maxGross`, whose take-home `netOf(gross)`
 * equals `need`. `netOf` must be increasing (it is: marginal tax is below 100%),
 * so bisection converges. Returns `maxGross` when even that falls short.
 */
export function grossForNet(need: number, netOf: (gross: number) => number, maxGross: number): number {
  if (need <= 0 || maxGross <= 0) return 0;
  if (netOf(maxGross) <= need) return maxGross;
  let lo = 0;
  let hi = maxGross;
  for (let i = 0; i < 60 && hi - lo > 0.005; i++) {
    const mid = (lo + hi) / 2;
    if (netOf(mid) < need) lo = mid;
    else hi = mid;
  }
  return hi;
}
