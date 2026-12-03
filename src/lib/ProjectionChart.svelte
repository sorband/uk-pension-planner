<!-- Copyright (C) 2026 sorband · SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts" module>
  import type { Stage } from './pension';

  export const STAGES: { stage: Stage; label: string; colour: string }[] = [
    { stage: 'contributing', label: 'Contributing', colour: '#10b981' },
    { stage: 'coasting', label: 'Coasting', colour: '#6ee7b7' },
    { stage: 'drawdown', label: 'Drawdown', colour: '#f59e0b' },
    { stage: 'drawdownSP', label: 'Drawdown + State Pension', colour: '#6366f1' },
  ];

  /** Colour of the combined household pot, which has no single stage. */
  export const HOUSEHOLD_COLOUR = '#0ea5e9';
</script>

<script lang="ts">
  import { Chart } from './chart';
  import type { ChartDataset, Plugin } from 'chart.js';
  import type { HouseholdPoint, PersonProjection } from './pension';
  import { fmtGbp, fmtGbpShort } from './format';
  import { theme } from './theme.svelte';

  let {
    years,
    household,
    person,
    yMax,
    y1Max,
    height = 340,
    showTax = true,
  }: {
    /** Calendar years for the x axis (shared across charts so they line up). */
    years: number[];
    /** Combined view: one pot series in a single colour, no milestones. */
    household?: HouseholdPoint[];
    /** Per-person view: pot coloured by stage, with access / State Pension markers. */
    person?: PersonProjection;
    /** Fixed axis maxima so several per-person charts share a scale. */
    yMax?: number;
    y1Max?: number;
    height?: number;
    /** Draw the tax line (hidden outside advanced mode). */
    showTax?: boolean;
  } = $props();

  let canvas = $state<HTMLCanvasElement | null>(null);

  $effect(() => {
    if (!canvas || !years.length) return;
    const dark = theme.dark;
    const colours = {
      legend: dark ? '#cbd5e1' : '#334155',
      ticks: dark ? '#94a3b8' : '#64748b',
      grid: dark ? '#1e293b' : '#e2e8f0',
      halo: dark ? 'rgba(15,23,42,0.85)' : 'rgba(255,255,255,0.9)',
      income: dark ? '#f8fafc' : '#0f172a',
      tax: dark ? '#f87171' : '#dc2626',
    };
    const labels = years.map(String);
    const at = <T extends { year: number }>(pts: T[], year: number) => pts.find((p) => p.year === year);

    // ── Pot bars ──────────────────────────────────────────────────────────────
    const potDatasets: ChartDataset<'bar', (number | null)[]>[] = [];
    if (person) {
      // One dataset per stage, each carrying the pot only in that stage's years,
      // so the bars share one axis and the legend explains the colours.
      for (const { stage, label, colour } of STAGES) {
        const data = years.map((y) => {
          const pt = at(person.points, y);
          return pt && pt.stage === stage ? pt.pot : null;
        });
        if (!data.some((v) => v !== null)) continue;
        potDatasets.push({ type: 'bar', label, data, backgroundColor: colour, borderWidth: 0, stack: 'pot', order: 1 });
      }
    } else if (household) {
      potDatasets.push({
        type: 'bar',
        label: 'Combined pot',
        data: years.map((y) => at(household, y)?.pot ?? null),
        backgroundColor: HOUSEHOLD_COLOUR,
        borderWidth: 0,
        stack: 'pot',
        order: 1, // drawn before (under) the income line, which is order 0
      });
    }

    const pts = person?.points ?? household ?? [];
    const incomeDataset = {
      type: 'line' as const,
      label: 'Income /yr',
      yAxisID: 'y1',
      data: years.map((y) => at(pts, y)?.totalIncome ?? null),
      // Neutral ink rather than a hue: it has to read over every bar colour.
      borderColor: colours.income,
      backgroundColor: colours.income,
      tension: 0.3,
      pointRadius: 0,
      pointHoverRadius: 4,
      borderWidth: 2.5,
      fill: false,
      order: 0, // Chart.js draws lower `order` last, i.e. on top
    };

    // Tax on the income axis: dashed red, drawn over the bars like income.
    const taxData = years.map((y) => at(pts, y)?.tax ?? null);
    const taxDataset = {
      type: 'line' as const,
      label: 'Tax /yr',
      yAxisID: 'y1',
      data: taxData,
      borderColor: colours.tax,
      backgroundColor: colours.tax,
      borderDash: [6, 4],
      tension: 0.3,
      pointRadius: 0,
      pointHoverRadius: 4,
      borderWidth: 2,
      fill: false,
      order: 0,
    };
    const lines = showTax && taxData.some((v) => (v ?? 0) > 0.5) ? [incomeDataset, taxDataset] : [incomeDataset];

    // ── Markers (per-person view only) ────────────────────────────────────────
    const markers: { year: number; label: string; colour: string }[] = [];
    if (person) {
      const access = person.points.find((p) => p.stage === 'drawdown' || p.stage === 'drawdownSP');
      const sp = person.points.find((p) => p.statePension > 0);
      if (access) markers.push({ year: access.year, label: 'Access', colour: '#16a34a' });
      if (sp) markers.push({ year: sp.year, label: 'State Pension', colour: '#dc2626' });
    }

    const markerPlugin: Plugin<'bar' | 'line'> = {
      id: 'pensionMarkers',
      afterDatasetsDraw(chart) {
        const { ctx: c, chartArea: ca, scales } = chart;
        c.save();
        c.font = 'bold 12px system-ui,sans-serif';
        const h = 19;
        const padX = 7;
        let prevRight = -Infinity;
        let row = 0;
        for (const { year, label, colour } of markers) {
          const x = scales.x.getPixelForValue(labels.indexOf(String(year)));
          if (x < ca.left || x > ca.right) continue;

          // Dashed line over a contrasting casing, visible whatever is behind it.
          c.setLineDash([5, 4]);
          for (const [w, s] of [[5, colours.halo], [3, colour]] as const) {
            c.lineWidth = w;
            c.strokeStyle = s;
            c.beginPath();
            c.moveTo(x, ca.top);
            c.lineTo(x, ca.bottom);
            c.stroke();
          }
          c.setLineDash([]);

          // Label pill; drops a row if it would overlap the previous one.
          const text = `${label} ’${String(year).slice(2)}`;
          const w = c.measureText(text).width + padX * 2;
          const bx = Math.min(Math.max(x + 5, ca.left), ca.right - w);
          row = bx < prevRight + 4 ? row + 1 : 0;
          prevRight = bx + w;
          const by = ca.top + 4 + row * (h + 4);
          c.beginPath();
          c.roundRect(bx, by, w, h, 5);
          c.fillStyle = colour;
          c.fill();
          c.fillStyle = '#ffffff';
          c.textAlign = 'left';
          c.textBaseline = 'middle';
          c.fillText(text, bx + padX, by + h / 2 + 0.5);
        }
        c.restore();
      },
    };

    const money = (v: string | number) => fmtGbpShort(Number(v));
    const chart = new Chart(canvas, {
      type: 'bar',
      data: { labels, datasets: [...potDatasets, ...lines] as never },
      plugins: [markerPlugin],
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { labels: { color: colours.legend, font: { size: 11 }, boxWidth: 12 } },
          tooltip: {
            filter: (item) => item.raw != null,
            callbacks: { label: (ctx) => ` ${ctx.dataset.label}: ${fmtGbp(ctx.raw as number)}` },
          },
        },
        scales: {
          x: {
            stacked: true,
            grid: { display: false },
            ticks: { color: colours.ticks, maxRotation: 45, autoSkipPadding: 16 },
          },
          y: {
            stacked: true,
            position: 'left',
            suggestedMax: yMax,
            grid: { color: colours.grid },
            ticks: { color: colours.ticks, callback: money },
            title: { display: true, text: 'Pot value', color: colours.ticks },
          },
          y1: {
            position: 'right',
            min: 0,
            suggestedMax: y1Max,
            grid: { display: false },
            ticks: { color: colours.ticks, callback: money },
            title: { display: true, text: 'Income /yr', color: colours.ticks },
          },
        },
      },
    });
    return () => chart.destroy();
  });
</script>

<div class="chart-box" style="height:{height}px" role="img" aria-label="Projected pension pot and income by year">
  <canvas bind:this={canvas}></canvas>
</div>

<style>
  .chart-box { position: relative; }
  @media (max-width: 600px) { .chart-box { max-height: 280px; } }
</style>
