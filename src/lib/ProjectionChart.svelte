<script lang="ts">
  import { Chart } from './chart';
  import type { Plugin } from 'chart.js';
  import type { Household } from './pension';
  import { fmtGbp, fmtGbpShort } from './format';
  import { theme } from './theme.svelte';

  let {
    household,
    accessAge,
    /** State Pension age per person, null for people without one (same order as household.perPerson). */
    spAges,
  }: { household: Household; accessAge: number; spAges: (number | null)[] } = $props();

  let canvas = $state<HTMLCanvasElement | null>(null);

  // Life-stage colours for the pot bars.
  const STAGE = {
    growth: '#10b981', // accumulation
    drawdown: '#f59e0b', // drawing down, pre-State-Pension
    drawdownSP: '#6366f1', // drawing down + State Pension
  };

  $effect(() => {
    if (!canvas || !household.points.length) return;
    const dark = theme.dark;
    const colours = {
      legend: dark ? '#cbd5e1' : '#334155',
      ticks: dark ? '#94a3b8' : '#64748b',
      grid: dark ? '#1e293b' : '#e2e8f0',
      halo: dark ? 'rgba(15,23,42,0.85)' : 'rgba(255,255,255,0.9)',
    };
    const hh = household;
    const labels = hh.points.map((p) => String(p.year));

    // Earliest access / State Pension calendar years across people. Only people
    // who get a State Pension count towards the State Pension marker.
    const firstYear = (pred: (age: number, i: number) => boolean) =>
      Math.min(
        ...hh.perPerson.map((pp, i) => pp.points.find((p) => pred(p.age, i))?.year ?? Infinity),
      );
    const accessYear = firstYear((age) => age >= accessAge);
    const spYear = firstYear((age, i) => spAges[i] != null && age >= (spAges[i] as number));

    const markers = [
      { year: accessYear, label: 'Access', colour: '#16a34a' },
      { year: spYear, label: 'State Pension', colour: '#dc2626' },
    ].filter((m) => Number.isFinite(m.year));

    const markerPlugin: Plugin<'bar' | 'line'> = {
      id: 'pensionMarkers',
      afterDatasetsDraw(chart) {
        const { ctx: c, chartArea: ca, scales } = chart;
        c.save();
        c.font = 'bold 13px system-ui,sans-serif';
        for (const { year, label, colour } of markers) {
          const x = scales.x.getPixelForValue(labels.indexOf(String(year)));
          if (x < ca.left || x > ca.right) continue;

          // Dashed line over a contrasting casing, visible whatever bar is behind.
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

          // Label pill: solid badge in the marker colour with white text.
          const text = `${label} ’${String(year).slice(2)}`;
          const padX = 7;
          const h = 20;
          const w = c.measureText(text).width + padX * 2;
          const bx = Math.min(Math.max(x + 5, ca.left), ca.right - w);
          const by = ca.top + 4;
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

    const stageOf = (year: number): keyof typeof STAGE =>
      year < accessYear ? 'growth' : year < spYear ? 'drawdown' : 'drawdownSP';

    // One dataset per stage, each carrying the pot only for its years, so the
    // bars share one axis and the legend explains the colours. Stages that
    // never occur (e.g. no State Pension) are left out of the legend.
    const stages: [keyof typeof STAGE, string][] = [
      ['growth', 'Pot · growth'],
      ['drawdown', 'Pot · drawdown'],
      ['drawdownSP', 'Pot · drawdown + State Pension'],
    ];
    const potDatasets = stages
      .map(([stage, label]) => ({
        type: 'bar' as const,
        label,
        yAxisID: 'y',
        data: hh.points.map((hp) => (stageOf(hp.year) === stage ? hp.pot : null)),
        backgroundColor: STAGE[stage],
        borderWidth: 0,
      }))
      .filter((d) => d.data.some((v) => v !== null));

    const incomeDataset = {
      type: 'line' as const,
      label: 'Income /yr',
      yAxisID: 'y1',
      data: hh.points.map((p) => p.totalIncome),
      borderColor: '#6366f1',
      backgroundColor: '#6366f120',
      tension: 0.3,
      pointRadius: 0,
      borderWidth: 2,
      fill: true,
    };

    const chart = new Chart(canvas, {
      type: 'bar',
      data: { labels, datasets: [...potDatasets, incomeDataset] as never },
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
            grid: { color: colours.grid },
            ticks: { color: colours.ticks, callback: (v) => fmtGbpShort(Number(v)) },
            title: { display: true, text: 'Pot value', color: colours.ticks },
          },
          y1: {
            position: 'right',
            grid: { display: false },
            ticks: { color: colours.ticks, callback: (v) => fmtGbpShort(Number(v)) },
            title: { display: true, text: 'Income /yr', color: colours.ticks },
          },
        },
      },
    });
    return () => chart.destroy();
  });
</script>

<div class="chart-box" role="img" aria-label="Projected pension pot and income by year">
  <canvas bind:this={canvas}></canvas>
</div>

<style>
  .chart-box { position: relative; height: 340px; }
  @media (max-width: 600px) { .chart-box { height: 280px; } }
</style>
