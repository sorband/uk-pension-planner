<!-- Copyright (C) 2026 sorband · SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import type { PersonProjection, ProjectionPoint } from './pension';
  import { taxBreakdown, type TaxBands } from './tax';
  import { fmtGbp, PERSON_PALETTE } from './format';

  let {
    people,
    taxMode,
    flatTax,
    bands,
  }: {
    people: PersonProjection[];
    taxMode: 'bands' | 'flat';
    /** Fraction, e.g. 0.2. */
    flatTax: number;
    bands: TaxBands;
  } = $props();

  type Row = { label: string; values: (string | null)[]; strong?: boolean; muted?: boolean };

  const pct = (v: number) => `${Math.round(v * 100)}%`;

  /** The years worth explaining: first drawdown year, and first State Pension year if later. */
  function columnsFor(pp: PersonProjection): { title: string; pt: ProjectionPoint }[] {
    const cols: { title: string; pt: ProjectionPoint }[] = [];
    if (pp.pointPreSP && pp.pointPreSP.grossDrawdown > 0) {
      cols.push({ title: `Age ${pp.pointPreSP.age} · ${pp.pointPreSP.year}`, pt: pp.pointPreSP });
    }
    const sp = pp.points.find((p) => p.statePension > 0 && p.grossDrawdown > 0);
    if (sp && sp !== pp.pointPreSP) cols.push({ title: `Age ${sp.age} · ${sp.year}`, pt: sp });
    return cols;
  }

  function hint(pt: ProjectionPoint): string {
    if (taxMode === 'flat') return '';
    const b = taxBreakdown(pt.taxableIncome, pt.factor, bands);
    const inc = pt.taxableIncome;
    if (inc < b.allowance) return `${fmtGbp(b.allowance - inc)} of tax-free allowance unused`;
    if (b.inHigher === 0 && b.inAdditional === 0) return `${fmtGbp(b.higherStart - inc)} of room before 40% tax`;
    if (b.marginal > 0.59) return 'Losing the allowance: 60% on the next £1';
    if (b.inAdditional > 0) return 'In the 45% band';
    if (inc < b.taperStart) return `In the 40% band · ${fmtGbp(b.taperStart - inc)} before the allowance tapers`;
    return 'In the 40% band';
  }

  function rowsFor(cols: { pt: ProjectionPoint }[]): Row[] {
    const b = cols.map((c) => taxBreakdown(c.pt.taxableIncome, c.pt.factor, bands));
    const money = (f: (pt: ProjectionPoint, i: number) => number) => cols.map((c, i) => fmtGbp(f(c.pt, i)));
    const any = (f: (pt: ProjectionPoint, i: number) => number) => cols.some((c, i) => f(c.pt, i) > 0.5);
    const rows: Row[] = [{ label: 'Withdrawal from pot', values: money((pt) => pt.grossDrawdown) }];
    if (any((pt) => pt.taxFree)) rows.push({ label: '…of which tax-free', values: money((pt) => -pt.taxFree), muted: true });
    const grossSP = (pt: ProjectionPoint) => pt.grossIncome - pt.grossDrawdown;
    if (any(grossSP)) rows.push({ label: taxMode === 'flat' ? 'State Pension (untaxed)' : 'State Pension', values: money(grossSP) });
    rows.push({ label: 'Taxable income', values: money((pt) => pt.taxableIncome), strong: true });

    if (taxMode === 'bands') {
      rows.push({
        label: 'Personal allowance · 0%',
        values: cols.map((_, i) => `${fmtGbp(b[i].inAllowance)} of ${fmtGbp(b[i].allowance)}`),
        muted: true,
      });
      rows.push({ label: 'Basic rate · 20%', values: cols.map((_, i) => (b[i].inBasic > 0.5 ? fmtGbp(b[i].basicTax) : '—')) });
      if (b.some((x) => x.inHigher > 0.5)) rows.push({ label: 'Higher rate · 40%', values: cols.map((_, i) => (b[i].inHigher > 0.5 ? fmtGbp(b[i].higherTax) : '—')) });
      if (b.some((x) => x.inAdditional > 0.5)) rows.push({ label: 'Additional rate · 45%', values: cols.map((_, i) => (b[i].inAdditional > 0.5 ? fmtGbp(b[i].additionalTax) : '—')) });
    }
    rows.push({ label: taxMode === 'flat' ? `Income tax · flat ${pct(flatTax)}` : 'Income tax', values: money((pt) => pt.tax), strong: true });
    rows.push({ label: 'Take-home', values: money((pt) => pt.totalIncome), strong: true });
    rows.push({
      label: taxMode === 'flat' ? 'Effective rate' : 'Effective · marginal rate',
      values: cols.map((c, i) => {
        const eff = c.pt.grossIncome > 0 ? pct(c.pt.tax / c.pt.grossIncome) : '0%';
        return taxMode === 'flat' ? eff : `${eff} · ${pct(b[i].marginal)}`;
      }),
      muted: true,
    });
    return rows;
  }
</script>

<div class="tax-grid" class:multi={people.length > 1}>
  {#each people as pp, i (i)}
    {@const cols = columnsFor(pp)}
    <div class="tax-person" style="--accent:{PERSON_PALETTE[i % PERSON_PALETTE.length]}">
      {#if people.length > 1}
        <div class="tax-name"><span class="dot"></span>{pp.name}</div>
      {/if}
      {#if !cols.length}
        <p class="empty">No withdrawals in this plan.</p>
      {:else}
        <table>
          <thead>
            <tr>
              <th></th>
              {#each cols as c (c.title)}<th>{c.title}</th>{/each}
            </tr>
          </thead>
          <tbody>
            {#each rowsFor(cols) as r (r.label)}
              <tr class:strong={r.strong} class:muted={r.muted}>
                <td>{r.label}</td>
                {#each r.values as v, j (j)}<td class="num">{v}</td>{/each}
              </tr>
            {/each}
          </tbody>
          {#if taxMode === 'bands'}
            <tfoot>
              <tr>
                <td></td>
                {#each cols as c (c.title)}<td class="hint-cell">{hint(c.pt)}</td>{/each}
              </tr>
            </tfoot>
          {/if}
        </table>
      {/if}
    </div>
  {/each}
</div>

<style>
  .tax-grid { display: grid; gap: 1.25rem; }
  .tax-grid.multi { grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); }
  .tax-person { min-width: 0; overflow-x: auto; }
  .tax-name { display: flex; align-items: center; gap: .5rem; font-weight: 600; font-size: .85rem; color: var(--text-2); margin-bottom: .4rem; }
  .dot { width: 10px; height: 10px; border-radius: 50%; background: var(--accent); flex: none; }
  .empty { font-size: .82rem; color: var(--text-muted); }

  table { width: 100%; border-collapse: collapse; font-size: .82rem; font-variant-numeric: tabular-nums; }
  th { text-align: right; font-size: .72rem; font-weight: 600; text-transform: uppercase; letter-spacing: .04em; color: var(--text-3); padding: 0 0 .4rem .75rem; white-space: nowrap; }
  td { padding: .32rem 0; border-top: 1px solid var(--border); color: var(--text-2); }
  td.num { text-align: right; padding-left: .75rem; white-space: nowrap; color: var(--text); }
  tr.strong td { font-weight: 600; color: var(--text); }
  tr.muted td { color: var(--text-muted); }
  tr.muted td.num { color: var(--text-3); }
  tfoot td { border-top: none; }
  .hint-cell { text-align: right; font-size: .74rem; color: var(--primary); padding-left: .75rem; }
</style>
