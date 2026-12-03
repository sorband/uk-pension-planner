// Copyright (C) 2026 sorband
// SPDX-License-Identifier: AGPL-3.0-or-later

// The plan as the UI edits it (percentages, whole years, pounds), plus the
// plumbing around it: defaults, validation, conversion to model inputs, the
// share-link encoding and localStorage persistence.

import type { Assumptions, PersonInput } from './pension';

export interface PersonPlan {
  /** Runtime-only key for keyed lists; never saved or shared. */
  id: string;
  name: string;
  age: number;
  pot: number;
  /** Monthly contribution, £. */
  contribution: number;
  retirementAge: number;
  /** Whether this person gets a UK State Pension. */
  statePension: boolean;
  /** £ per year. */
  spAnnual: number;
  spAge: number;
}

export interface AssumptionsPlan {
  growthPct: number;
  inflationPct: number;
  drawdownPct: number;
  taxPct: number;
  accessAge: number;
  endAge: number;
  shockPct: number;
  shockAge: number;
}

export interface Plan {
  assumptions: AssumptionsPlan;
  people: PersonPlan[];
}

export const MAX_PEOPLE = 6;
export const STORAGE_KEY = 'uk-pension-planner.plan.v1';

/** Full new State Pension for 2026/27: £241.30/week × 52. */
export const FULL_STATE_PENSION = 12548;

export const DEFAULT_ASSUMPTIONS: AssumptionsPlan = {
  growthPct: 5,
  inflationPct: 2.5,
  drawdownPct: 4,
  taxPct: 20,
  accessAge: 57,
  endAge: 95,
  shockPct: 0,
  shockAge: 57,
};

let nextId = 0;
/** Not crypto.randomUUID: that's missing outside secure contexts (plain-HTTP LAN). */
export const newId = () => `p${Date.now().toString(36)}${(nextId++).toString(36)}`;

export function defaultPerson(name = 'You'): PersonPlan {
  return {
    id: newId(),
    name,
    age: 40,
    pot: 50000,
    contribution: 500,
    retirementAge: 60,
    statePension: true,
    spAnnual: FULL_STATE_PENSION,
    spAge: 68,
  };
}

export function defaultPlan(): Plan {
  return { assumptions: { ...DEFAULT_ASSUMPTIONS }, people: [defaultPerson()] };
}

// ── Validation ────────────────────────────────────────────────────────────────

function num(v: unknown, fallback: number, min: number, max: number, int = false): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n)) return fallback;
  const c = Math.min(max, Math.max(min, n));
  return int ? Math.round(c) : c;
}

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function sanitizePerson(raw: unknown, i: number): PersonPlan {
  const r = obj(raw);
  const d = defaultPerson(i === 0 ? 'You' : `Person ${i + 1}`);
  const name = typeof r.name === 'string' ? r.name.trim().slice(0, 40) : '';
  return {
    id: typeof r.id === 'string' && r.id ? r.id : d.id,
    name: name || d.name,
    age: num(r.age, d.age, 16, 100, true),
    pot: num(r.pot, d.pot, 0, 1e9),
    contribution: num(r.contribution, d.contribution, 0, 1e6),
    retirementAge: num(r.retirementAge, d.retirementAge, 16, 110, true),
    statePension: typeof r.statePension === 'boolean' ? r.statePension : d.statePension,
    spAnnual: num(r.spAnnual, d.spAnnual, 0, 1e6),
    spAge: num(r.spAge, d.spAge, 50, 100, true),
  };
}

/**
 * Coerce anything (a saved plan, a decoded share link, half-typed form state)
 * into a valid Plan: unknown fields dropped, numbers clamped, gaps defaulted.
 */
export function sanitizePlan(raw: unknown): Plan {
  const r = obj(raw);
  const a = obj(r.assumptions);
  const d = DEFAULT_ASSUMPTIONS;
  const peopleRaw = Array.isArray(r.people) ? r.people.slice(0, MAX_PEOPLE) : [];
  const people = peopleRaw.map(sanitizePerson);
  return {
    assumptions: {
      growthPct: num(a.growthPct, d.growthPct, -10, 30),
      inflationPct: num(a.inflationPct, d.inflationPct, -5, 20),
      drawdownPct: num(a.drawdownPct, d.drawdownPct, 0, 100),
      taxPct: num(a.taxPct, d.taxPct, 0, 100),
      accessAge: num(a.accessAge, d.accessAge, 40, 100, true),
      endAge: num(a.endAge, d.endAge, 50, 120, true),
      shockPct: num(a.shockPct, d.shockPct, 0, 100),
      shockAge: num(a.shockAge, d.shockAge, 16, 120, true),
    },
    people: people.length ? people : [defaultPerson()],
  };
}

// ── Model conversion ──────────────────────────────────────────────────────────

export function toAssumptions(a: AssumptionsPlan): Assumptions {
  return {
    nominalGrowth: a.growthPct / 100,
    inflation: a.inflationPct / 100,
    drawdown: a.drawdownPct / 100,
    tax: a.taxPct / 100,
    accessAge: a.accessAge,
    endAge: a.endAge,
    shockPct: a.shockPct / 100,
    shockAge: a.shockAge,
  };
}

export function toPersonInput(p: PersonPlan): PersonInput {
  return {
    name: p.name,
    currentAge: p.age,
    startingPot: p.pot,
    monthlyContribution: p.contribution,
    retirementAge: p.retirementAge,
    statePensionAnnual: p.statePension ? p.spAnnual : 0,
    statePensionAge: p.spAge,
  };
}

// ── Share links ───────────────────────────────────────────────────────────────
// The plan travels in the URL fragment (`#plan=…`), which browsers never send
// to the server, as base64url-encoded JSON without the runtime ids.

export const SHARE_PARAM = 'plan';

function stripIds(plan: Plan) {
  return { assumptions: plan.assumptions, people: plan.people.map(({ id: _id, ...rest }) => rest) };
}

function toBase64Url(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(s: string): string {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

export function encodePlan(plan: Plan): string {
  return toBase64Url(JSON.stringify(stripIds(plan)));
}

/** Decode a share token; null if it isn't one. */
export function decodePlan(token: string): Plan | null {
  try {
    const parsed = JSON.parse(fromBase64Url(token));
    if (!parsed || typeof parsed !== 'object') return null;
    return sanitizePlan(parsed);
  } catch {
    return null;
  }
}

/** The share token in a location hash like `#plan=…`, if any. */
export function planTokenFromHash(hash: string): string | null {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  return params.get(SHARE_PARAM);
}

// ── Persistence ───────────────────────────────────────────────────────────────

export function loadSaved(): Plan | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? sanitizePlan(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function save(plan: Plan): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stripIds(plan)));
  } catch {
    // Private mode / storage disabled: the plan just won't persist.
  }
}
