// Copyright (C) 2026 sorband
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';
import { DEFAULT_BANDS, TAX, grossForNet, incomeTax, taxBreakdown, thresholdFactor } from './tax';

describe('incomeTax (rUK 2026/27)', () => {
  it.each([
    [0, 0],
    [12_570, 0],
    [20_000, 1_486],
    [50_270, 7_540],
    [60_000, 11_432],
    [100_000, 27_432],
    // Allowance fully tapered at £125,140: everything taxable.
    [125_140, 42_516],
    [150_000, 53_703],
  ])('£%i → £%i', (income, tax) => {
    expect(incomeTax(income)).toBeCloseTo(tax, 6);
  });

  it('tapers the personal allowance by £1 per £2 over £100k', () => {
    // £110k: allowance 12,570 − 5,000 = 7,570.
    const taxable = 110_000 - 7_570;
    expect(incomeTax(110_000)).toBeCloseTo(37_700 * 0.2 + (taxable - 37_700) * 0.4, 6);
  });

  it('uses edited bands', () => {
    const bands = { ...DEFAULT_BANDS, personalAllowance: 15_000, higherFrom: 55_000, additionalFrom: 150_000 };
    expect(incomeTax(15_000, 1, bands)).toBe(0);
    expect(incomeTax(60_000, 1, bands)).toBeCloseTo(40_000 * 0.2 + 5_000 * 0.4, 6);
    expect(incomeTax(200_000, 1, bands)).toBeCloseTo(40_000 * 0.2 + 110_000 * 0.4 + 50_000 * 0.45, 6);
  });

  it('scales every threshold by the factor', () => {
    expect(incomeTax(20_000 * 0.9, 0.9)).toBeCloseTo(1_486 * 0.9, 6);
  });
});

describe('thresholdFactor', () => {
  it('erodes thresholds by inflation until the freeze ends, then holds', () => {
    expect(thresholdFactor(2026, 2026, 0.025)).toBe(1);
    expect(thresholdFactor(2028, 2026, 0.025)).toBeCloseTo(1.025 ** -2, 10);
    const atEnd = thresholdFactor(DEFAULT_BANDS.freezeLastYear, 2026, 0.025);
    expect(thresholdFactor(2050, 2026, 0.025)).toBe(atEnd);
  });

  it('is 1 once the freeze is over', () => {
    expect(thresholdFactor(2040, 2031, 0.025)).toBe(1);
  });

  it('honours a different freeze end', () => {
    expect(thresholdFactor(2035, 2026, 0.025, 2033)).toBeCloseTo(1.025 ** -7, 10);
  });

  it('keeps the allowance constants in one place', () => {
    expect(TAX.lumpSumAllowance).toBe(268_275);
  });
});

describe('taxBreakdown', () => {
  it('splits income across bands and sums to the tax', () => {
    const b = taxBreakdown(60_000);
    expect(b.inAllowance).toBe(12_570);
    expect(b.inBasic).toBe(37_700);
    expect(b.inHigher).toBeCloseTo(9_730, 6);
    expect(b.basicTax + b.higherTax + b.additionalTax).toBeCloseTo(b.tax, 6);
    expect(b.marginal).toBeCloseTo(0.4, 6);
  });

  it('reports the 60% marginal rate inside the allowance taper', () => {
    expect(taxBreakdown(110_000).marginal).toBeCloseTo(0.6, 6);
    expect(taxBreakdown(10_000).marginal).toBe(0);
    expect(taxBreakdown(20_000).marginal).toBeCloseTo(0.2, 6);
  });
});

describe('grossForNet', () => {
  const netAfterBands = (g: number) => g - incomeTax(g);

  it.each([5_000, 20_000, 45_000, 80_000, 120_000, 200_000])('finds the gross for £%i take-home', (need) => {
    const g = grossForNet(need, netAfterBands, 1e7);
    expect(netAfterBands(g)).toBeCloseTo(need, 1);
    expect(g).toBeGreaterThanOrEqual(need);
  });

  it('is exact inside the personal allowance', () => {
    expect(grossForNet(10_000, netAfterBands, 1e7)).toBeCloseTo(10_000, 1);
  });

  it('caps at the maximum and returns 0 for no need', () => {
    expect(grossForNet(50_000, netAfterBands, 30_000)).toBe(30_000);
    expect(grossForNet(0, netAfterBands, 30_000)).toBe(0);
    expect(grossForNet(10_000, netAfterBands, 0)).toBe(0);
  });
});
