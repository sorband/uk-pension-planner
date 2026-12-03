# UK Pension Planner

A small, private-by-design calculator for projecting a UK pension: pot growth,
drawdown income and the State Pension, in today's pounds. Plan for yourself, or
add a partner (or more) to see a household view. Everything runs in your
browser; nothing is sent to a server.

## Features

- **Real-terms projection**: nominal growth is deflated by inflation, so every
  figure is in today's money.
- **Per-person inputs**: age, current pot, monthly contribution, the age you
  stop contributing, and whether you get a UK State Pension (with its own
  amount and start age).
- **Shared assumptions**: growth, inflation, drawdown rate, flat tax on
  drawdown, private-pension access age, plan end age.
- **Worst case**: a one-off market crash at a chosen age, either a custom
  size or one-click historical crashes (1929, 1973–74, 1987, dot-com, 2008,
  COVID) using their peak-to-trough index falls.
- **Chart**: pot coloured by life stage (contributing / coasting / drawdown /
  drawdown + State Pension) with income overlaid and markers for access and
  State Pension. With more than one person, a toggle switches between the
  combined household pot and one chart per person on a shared scale.
- **Share link**: the whole plan is encoded in the URL fragment (`#plan=…`),
  which browsers never send to a server. Opening a link shows the shared plan
  without overwriting your own saved one, until you choose to keep it.
- Saves automatically to `localStorage`; light, dark and system themes.

## The model

1. **Accumulation**: until the access age, the pot grows monthly at the real
   rate and receives the monthly contribution until the person's
   "stop contributing" age.
2. **Drawdown**: from the access age, a fixed percentage of the pot is withdrawn
   at the start of each year, taxed at a flat rate; the remainder keeps growing.
3. **State Pension**: a fixed real amount from each person's State Pension age.
   The default is the full new State Pension for 2026/27 (£241.30/week,
   £12,548/year).

Deliberately left out: the 25% tax-free lump sum, the personal allowance and tax
bands, annuities, fund charges, and sequence-of-returns risk beyond the single
crash. **It's an illustration, not financial advice.**

## Development

```bash
npm install
npm run dev      # http://localhost:5173
npm test         # vitest: projection maths + plan validation / share links
npm run check    # svelte-check (types)
npm run build    # static site in dist/
npm run preview  # serve dist/ locally
```

Svelte 5 + Vite (no SvelteKit), Chart.js with only the pieces in use registered.

- `src/lib/pension.ts`: the projection maths (pure functions)
- `src/lib/plan.ts`: plan shape, defaults, validation, share-link encoding, persistence
- `src/App.svelte`: the page; `src/lib/ProjectionChart.svelte`: the chart

## Deployment

`.github/workflows/deploy.yml` type-checks, tests and builds on every push. It
deploys `dist/` to GitHub Pages from `main` only once the repository is public.
After making it public, set **Settings → Pages → Source** to **GitHub Actions**.

## Licence

Copyright (C) 2026 sorband. Licensed under the
[GNU Affero General Public License v3.0 or later](LICENSE).

In short: you can use, study, modify and share it, but if you distribute a
modified version, or host one for others to use over a network, you must
release your source under the same licence, keep the copyright and licence
notices (including the page footer), and mark what you changed.
