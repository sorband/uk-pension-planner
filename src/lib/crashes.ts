// Copyright (C) 2026 sorband
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Historical market crashes, as peak-to-trough falls in a headline equity
 * price index (nominal, dividends excluded). The UK FTSE 100 is used where it
 * existed; earlier crashes use the closest broad index of the time.
 *
 * These are equity-only falls: a diversified pension fund (bonds, cash,
 * property) usually falls less.
 */
export interface Crash {
  id: string;
  name: string;
  period: string;
  index: string;
  /** Peak-to-trough fall, in percent. */
  pct: number;
}

export const CRASHES: Crash[] = [
  // Dow Jones: 381.17 (3 Sep 1929) → 41.22 (8 Jul 1932).
  { id: '1929', name: 'Great Crash', period: '1929–32', index: 'Dow Jones', pct: 89 },
  // FT 30: May 1972 → Dec 1974 / Jan 1975 (closing low 146 on 6 Jan 1975).
  { id: '1973', name: 'UK crash', period: '1973–74', index: 'FT 30', pct: 73 },
  // FTSE 100: 2,443 (16 Jul 1987) → low on 9 Nov 1987 (Bank of England QB 1988);
  // contemporary reports put the fall from the July peak at about 35–36%.
  { id: '1987', name: 'Black Monday', period: '1987', index: 'FTSE 100', pct: 36 },
  // FTSE 100: 6,930 (30 Dec 1999) → 3,287 (12 Mar 2003).
  { id: '2000', name: 'Dot-com bust', period: '2000–03', index: 'FTSE 100', pct: 53 },
  // FTSE 100: 6,732 (15 Jun 2007) → 3,512 (3 Mar 2009).
  { id: '2008', name: 'Financial crisis', period: '2007–09', index: 'FTSE 100', pct: 48 },
  // FTSE 100: January 2020 high → 23 Mar 2020 close, down 35% (Reuters).
  { id: '2020', name: 'COVID crash', period: '2020', index: 'FTSE 100', pct: 35 },
];

/** The historical crash a shock percentage corresponds to, if any. */
export const crashFor = (pct: number) => CRASHES.find((c) => c.pct === pct);
