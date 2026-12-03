// Copyright (C) 2026 sorband
// SPDX-License-Identifier: AGPL-3.0-or-later

const gbp = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', maximumFractionDigits: 0 });

/** Whole pounds, e.g. "£12,548". */
export const fmtGbp = (v: number) => gbp.format(Math.round(v) || 0);

/** Compact axis label, e.g. "£250k", "£1.2m". */
export function fmtGbpShort(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e6) return `£${(v / 1e6).toFixed(a >= 1e7 ? 0 : 1)}m`;
  if (a >= 1e3) return `£${(v / 1e3).toFixed(0)}k`;
  return `£${v}`;
}

export const PERSON_PALETTE = ['#f59e0b', '#06b6d4', '#ec4899', '#10b981', '#8b5cf6', '#f97316'];
