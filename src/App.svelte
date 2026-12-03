<!-- Copyright (C) 2026 sorband · SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import { onMount } from 'svelte';
  import ProjectionChart from './lib/ProjectionChart.svelte';
  import TaxCard from './lib/TaxCard.svelte';
  import { projectHousehold, realRate } from './lib/pension';
  import {
    MAX_PEOPLE,
    FULL_STATE_PENSION,
    SHARE_PARAM,
    defaultPerson,
    defaultPlan,
    sanitizePlan,
    toAssumptions,
    toPersonInput,
    encodePlan,
    decodePlan,
    planTokenFromHash,
    loadSaved,
    save,
    type Plan,
    type PersonPlan,
  } from './lib/plan';
  import { fmtGbp, PERSON_PALETTE } from './lib/format';
  import { copyText } from './lib/clipboard';
  import { CRASHES, crashFor } from './lib/crashes';
  import { TAX, DEFAULT_BANDS } from './lib/tax';
  import { theme, type ThemePref } from './lib/theme.svelte';

  // ── Initial plan: a share link wins, then the saved plan, then defaults ────────
  const initialToken = planTokenFromHash(location.hash);
  const initialShared = initialToken ? decodePlan(initialToken) : null;

  let plan = $state<Plan>(initialShared ?? loadSaved() ?? defaultPlan());
  /** True while looking at someone's shared link: autosave is paused so it can't overwrite your own plan. */
  let viewingShared = $state(initialShared !== null);
  let notice = $state<string | null>(
    initialToken && !initialShared ? 'That share link couldn’t be read, so your own plan is shown instead.' : null,
  );
  if (initialToken && !initialShared) clearHash();

  // ── Derived ───────────────────────────────────────────────────────────────────
  // Inputs can be momentarily empty or out of range while typing, so the maths
  // always runs on a cleaned copy.
  let clean = $derived(sanitizePlan($state.snapshot(plan)));
  let assumptions = $derived(toAssumptions(clean.assumptions));
  let household = $derived(projectHousehold(clean.people.map(toPersonInput), assumptions));
  let realPct = $derived(realRate(assumptions.nominalGrowth, assumptions.inflation) * 100);

  let solo = $derived(clean.people.length === 1);
  let spAges = $derived(clean.people.map((p) => (p.statePension ? p.spAge : null)));
  let anySP = $derived(spAges.some((a) => a !== null));
  let spAgeLabel = $derived.by(() => {
    const ages = [...new Set(spAges.filter((a) => a !== null))];
    return ages.length === 1 ? ` (${ages[0]})` : '';
  });

  // ── Advanced mode ─────────────────────────────────────────────────────────────
  // Hides tax controls and breakdowns. The maths always applies tax; this is a
  // per-browser display preference, not part of the plan or share link.
  const ADVANCED_KEY = 'uk-pension-planner.advanced';
  function readAdvanced(): boolean {
    try {
      return localStorage.getItem(ADVANCED_KEY) === '1';
    } catch {
      return false;
    }
  }
  let advanced = $state(readAdvanced());
  function toggleAdvanced() {
    advanced = !advanced;
    try {
      localStorage.setItem(ADVANCED_KEY, advanced ? '1' : '0');
    } catch {
      /* storage unavailable */
    }
  }

  // ── Chart view ────────────────────────────────────────────────────────────────
  type ChartView = 'household' | 'person';
  const VIEW_KEY = 'uk-pension-planner.chartView';
  const chartViews: [ChartView, string][] = [
    ['household', 'Household'],
    ['person', 'Per person'],
  ];
  function readView(): ChartView {
    try {
      return localStorage.getItem(VIEW_KEY) === 'person' ? 'person' : 'household';
    } catch {
      return 'household';
    }
  }
  let chartView = $state<ChartView>(readView());
  function setChartView(v: ChartView) {
    chartView = v;
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* storage unavailable */
    }
  }

  // Every chart spans the household's years; per-person charts share one scale
  // so their bars are comparable at a glance.
  let years = $derived(household.points.map((p) => p.year));
  let scale = $derived({
    pot: Math.max(0, ...household.perPerson.flatMap((pp) => pp.points.map((p) => p.pot))),
    income: Math.max(0, ...household.perPerson.flatMap((pp) => pp.points.map((p) => p.totalIncome))),
  });

  let bandsEdited = $derived(
    clean.assumptions.personalAllowance !== DEFAULT_BANDS.personalAllowance ||
      clean.assumptions.higherFrom !== DEFAULT_BANDS.higherFrom ||
      clean.assumptions.additionalFrom !== DEFAULT_BANDS.additionalFrom ||
      clean.assumptions.freezeUntil !== DEFAULT_BANDS.freezeLastYear,
  );
  let customTax = $derived(
    clean.assumptions.taxMode !== 'bands' || bandsEdited || clean.people.some((p) => p.taxFree !== 'ufpls'),
  );
  function resetBands() {
    Object.assign(plan.assumptions, {
      personalAllowance: DEFAULT_BANDS.personalAllowance,
      higherFrom: DEFAULT_BANDS.higherFrom,
      additionalFrom: DEFAULT_BANDS.additionalFrom,
      freezeUntil: DEFAULT_BANDS.freezeLastYear,
    });
  }

  // Where the first income box's range ends: just before State Pension age, or
  // the end of the plan when nobody gets one.
  let preEnd = $derived(anySP ? household.incomePreSPEnd : household.drawdownAtEnd);
  let preEndLabel = $derived.by(() => {
    if (!anySP) return `by ${clean.assumptions.endAge}`;
    const ages = [...new Set(spAges.filter((a) => a !== null))];
    return ages.length === 1 ? `by ${ages[0] - 1}` : 'before State Pension';
  });
  /** Income really falls over the range (by more than £1/mo), not just rounding. */
  const falls = (start: number, end: number) => end < start - 12;

  /** " · 14% effective tax" for a stat's subtitle, or nothing when there's no income. */
  function effRate(tax: number, gross: number): string {
    return gross > 0 ? ` · ${Math.round((tax / gross) * 100)}% effective` : '';
  }

  // ── Persistence ───────────────────────────────────────────────────────────────
  $effect(() => {
    if (!viewingShared) save(clean);
  });

  function clearHash() {
    history.replaceState(null, '', location.pathname + location.search);
  }

  onMount(() => {
    // Pasting another share link into the address bar of an open tab.
    const onHash = () => {
      const token = planTokenFromHash(location.hash);
      if (!token) return;
      const shared = decodePlan(token);
      if (shared) {
        plan = shared;
        viewingShared = true;
        notice = null;
      } else {
        notice = 'That share link couldn’t be read.';
        clearHash();
      }
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  });

  function keepShared() {
    viewingShared = false; // the autosave effect now saves it
    clearHash();
  }

  function discardShared() {
    plan = loadSaved() ?? defaultPlan();
    viewingShared = false;
    clearHash();
  }

  // ── Actions ───────────────────────────────────────────────────────────────────
  let toast = $state<string | null>(null);
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  function showToast(msg: string) {
    toast = msg;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (toast = null), 2500);
  }

  async function share() {
    const url = `${location.origin}${location.pathname}${location.search}#${SHARE_PARAM}=${encodePlan(clean)}`;
    if (await copyText(url)) showToast('Share link copied');
    else window.prompt('Copy this link to share your plan:', url);
  }

  function addPerson() {
    if (plan.people.length >= MAX_PEOPLE) return;
    plan.people.push(defaultPerson(`Person ${plan.people.length + 1}`));
  }

  function removePerson(p: PersonPlan) {
    if (plan.people.length <= 1) return;
    plan.people = plan.people.filter((x) => x.id !== p.id);
  }

  function resetPlan() {
    if (confirm('Reset everything to the default example plan?')) plan = defaultPlan();
  }

  const themes: [ThemePref, string][] = [
    ['light', 'Light'],
    ['dark', 'Dark'],
    ['system', 'System'],
  ];
</script>

<header class="topbar">
  <div class="topbar-inner">
    <h1><img src="./favicon.svg" alt="" width="22" height="22" />UK Pension Planner</h1>
    <div class="topbar-actions">
      <button type="button" class="switch" role="switch" aria-checked={advanced} onclick={toggleAdvanced}>
        <span class="switch-track"><span class="switch-thumb"></span></span>
        Advanced
      </button>
      <button type="button" class="btn btn-primary" onclick={share}>Share link</button>
      <div class="seg" role="group" aria-label="Theme">
        {#each themes as [value, label] (value)}
          <button type="button" class:active={theme.pref === value} aria-pressed={theme.pref === value} onclick={() => theme.set(value)}>{label}</button>
        {/each}
      </div>
    </div>
  </div>
</header>

<main class="wrap">
  {#if viewingShared}
    <div class="banner">
      <span>You’re viewing a shared plan. Changes here won’t be saved, and your own plan hasn’t been touched.</span>
      <span class="banner-actions">
        <button type="button" class="btn btn-primary" onclick={keepShared}>Keep as my plan</button>
        <button type="button" class="btn" onclick={discardShared}>Back to my plan</button>
      </span>
    </div>
  {/if}
  {#if notice}
    <div class="banner banner-warn">
      <span>{notice}</span>
      <button type="button" class="btn" onclick={() => (notice = null)}>Dismiss</button>
    </div>
  {/if}

  <!-- Results -->
  <section class="card hero">
    <div class="card-head">
      <h2>{solo ? 'At retirement' : 'Household at retirement'}</h2>
      <span class="hint">today’s pounds · {realPct.toFixed(1)}%/yr real growth</span>
    </div>
    <div class="stat-grid">
      <div class="stat">
        <div class="stat-label">Pot at access (age {clean.assumptions.accessAge})</div>
        <div class="stat-value">{fmtGbp(household.potAtAccess)}</div>
      </div>
      {#if anySP}
        <div class="stat">
          <div class="stat-label">Pot at State Pension{spAgeLabel}</div>
          <div class="stat-value">{fmtGbp(household.potAtStatePension)}</div>
        </div>
      {/if}
      <div class="stat">
        <div class="stat-label">{anySP ? 'Income before State Pension' : `Income from age ${clean.assumptions.accessAge}`}</div>
        <div class="stat-value">{fmtGbp(household.incomePreSP / 12)}<span class="stat-unit">/mo</span></div>
        {#if falls(household.incomePreSP, preEnd)}
          <div class="stat-fall">falling to {fmtGbp(preEnd / 12)}/mo {preEndLabel}</div>
        {/if}
        <div class="stat-sub">{fmtGbp(household.incomePreSP)}/yr · drawdown after tax{advanced ? effRate(household.taxPreSP, household.grossPreSP) : ''}</div>
      </div>
      {#if anySP}
        <div class="stat stat-accent">
          <div class="stat-label">Income with State Pension</div>
          <div class="stat-value">{fmtGbp(household.incomePostSP / 12)}<span class="stat-unit">/mo</span></div>
          {#if falls(household.incomePostSP, household.incomeAtEnd)}
            <div class="stat-fall">falling to {fmtGbp(household.incomeAtEnd / 12)}/mo by {clean.assumptions.endAge}</div>
          {/if}
          <div class="stat-sub">{fmtGbp(household.incomePostSP)}/yr · drawdown + State Pension after tax{advanced ? effRate(household.taxPostSP, household.grossPostSP) : ''}</div>
        </div>
      {/if}
      {#if household.lumpSum > 0}
        <div class="stat">
          <div class="stat-label">Tax-free lump sum</div>
          <div class="stat-value">{fmtGbp(household.lumpSum)}</div>
          <div class="stat-sub">25% taken as cash at access · not in income above</div>
        </div>
      {/if}
      {#if advanced}
        <div class="stat">
          <div class="stat-label">Lifetime tax</div>
          <div class="stat-value">{fmtGbp(household.lifetimeTax)}</div>
          <div class="stat-sub">income tax to age {clean.assumptions.endAge}{effRate(household.lifetimeTax, household.lifetimeGross)}</div>
        </div>
      {/if}
      <div class="stat">
        <div class="stat-label">Inheritance (age {clean.assumptions.endAge})</div>
        <div class="stat-value">{fmtGbp(household.potAtEnd)}</div>
        <div class="stat-sub">pot remaining after drawdown</div>
      </div>
    </div>
  </section>

  <!-- Chart -->
  <section class="card">
    <div class="card-head">
      <h2>Projection</h2>
      <span class="hint">
        {#if solo}pot by stage (bars) · income (line)
        {:else if chartView === 'household'}combined pot (bars) · income (line) · switch to per person for stages
        {:else}each person’s pot by stage, on a shared scale{/if}
      </span>
      {#if !solo}
        <div class="seg seg-light head-action" role="group" aria-label="Chart view">
          {#each chartViews as [value, label] (value)}
            <button type="button" class:active={chartView === value} aria-pressed={chartView === value} onclick={() => setChartView(value)}>{label}</button>
          {/each}
        </div>
      {/if}
    </div>
    {#if solo}
      <ProjectionChart {years} person={household.perPerson[0]} showTax={advanced} />
    {:else if chartView === 'household'}
      <ProjectionChart {years} household={household.points} showTax={advanced} />
    {:else}
      <div class="person-charts">
        {#each household.perPerson as pp, i (clean.people[i].id)}
          <div>
            <div class="person-chart-name" style="--accent:{PERSON_PALETTE[i % PERSON_PALETTE.length]}">
              <span class="person-dot"></span>{pp.name}
            </div>
            <ProjectionChart {years} person={pp} yMax={scale.pot} y1Max={scale.income} height={240} showTax={advanced} />
          </div>
        {/each}
      </div>
    {/if}
  </section>

  <!-- Tax -->
  {#if advanced}
  <section class="card">
    <div class="card-head">
      <h2>Tax</h2>
      <span class="hint">
        {clean.assumptions.taxMode === 'bands'
          ? 'a typical year at access and at State Pension age · thresholds that year, in today’s pounds'
          : `flat ${clean.assumptions.taxPct}% on taxable withdrawals · switch to UK bands under Assumptions for detail`}
      </span>
    </div>
    <TaxCard
      people={household.perPerson}
      taxMode={clean.assumptions.taxMode}
      flatTax={assumptions.flatTax}
      bands={assumptions.bands}
    />
  </section>
  {/if}

  <!-- People -->
  <section class="card">
    <div class="card-head">
      <h2>{solo ? 'You' : 'People'}</h2>
      <span class="hint">add a partner to plan as a household</span>
      {#if plan.people.length < MAX_PEOPLE}
        <button type="button" class="btn btn-sm head-action" onclick={addPerson}>+ Add person</button>
      {/if}
    </div>
    <div class="person-grid">
      {#each plan.people as p, i (p.id)}
        <div class="person-card" style="--accent:{PERSON_PALETTE[i % PERSON_PALETTE.length]}">
          <div class="person-head">
            <span class="person-dot"></span>
            <input class="person-name" type="text" maxlength="40" bind:value={p.name} aria-label="Name" />
            {#if plan.people.length > 1}
              <button type="button" class="btn-icon" onclick={() => removePerson(p)} aria-label="Remove {p.name}" title="Remove">✕</button>
            {/if}
          </div>
          <div class="field-pair">
            <label class="field">
              <span>Current age</span>
              <span class="field-in"><input type="number" min="16" max="100" step="1" bind:value={p.age} /></span>
            </label>
            <label class="field">
              <span>Stop contributing</span>
              <span class="field-in"><input type="number" min="16" max="110" step="1" bind:value={p.retirementAge} /><span class="suffix">age</span></span>
            </label>
          </div>
          <label class="field">
            <span>Current pension pot</span>
            <span class="field-in"><span class="prefix">£</span><input type="number" min="0" step="1000" bind:value={p.pot} /></span>
          </label>
          <label class="field">
            <span>Contribution <em>incl. employer</em></span>
            <span class="field-in"><span class="prefix">£</span><input type="number" min="0" step="50" bind:value={p.contribution} /><span class="suffix">/mo</span></span>
          </label>
          <label class="check">
            <input type="checkbox" bind:checked={p.statePension} />
            <span>Gets a UK State Pension</span>
          </label>
          {#if p.statePension}
            <div class="field-pair">
              <label class="field">
                <span>State Pension</span>
                <span class="field-in"><span class="prefix">£</span><input type="number" min="0" step="100" bind:value={p.spAnnual} /><span class="suffix">/yr</span></span>
              </label>
              <label class="field">
                <span>From age</span>
                <span class="field-in"><input type="number" min="50" max="100" step="1" bind:value={p.spAge} /></span>
              </label>
            </div>
            {#if p.spAnnual !== FULL_STATE_PENSION}
              <button type="button" class="btn-link" onclick={() => (p.spAnnual = FULL_STATE_PENSION)}>Use full new State Pension ({fmtGbp(FULL_STATE_PENSION)}/yr)</button>
            {/if}
          {/if}
          {#if advanced}
          <label class="field">
            <span>25% tax-free cash</span>
            <span class="field-in">
              <select bind:value={p.taxFree}>
                <option value="ufpls">A quarter of each withdrawal</option>
                <option value="lump">One lump sum at access age</option>
                <option value="none">None (already taken)</option>
              </select>
            </span>
          </label>
          {/if}
        </div>
      {/each}
    </div>
  </section>

  <!-- Assumptions -->
  <section class="card">
    <div class="card-head">
      <h2>Assumptions</h2>
      <span class="hint">shared by everyone in the plan</span>
    </div>
    <div class="field-grid">
      <label class="field">
        <span>Growth <em>nominal</em></span>
        <span class="field-in"><input type="number" min="-10" max="30" step="0.25" bind:value={plan.assumptions.growthPct} /><span class="suffix">%/yr</span></span>
      </label>
      <label class="field">
        <span>Inflation</span>
        <span class="field-in"><input type="number" min="-5" max="20" step="0.25" bind:value={plan.assumptions.inflationPct} /><span class="suffix">%/yr</span></span>
      </label>
      <label class="field field-muted">
        <span>Real growth</span>
        <span class="field-in"><input type="number" value={realPct.toFixed(2)} disabled /><span class="suffix">%/yr</span></span>
      </label>
      <label class="field">
        <span>Drawdown <em>of pot</em></span>
        <span class="field-in"><input type="number" min="0" max="100" step="0.25" bind:value={plan.assumptions.drawdownPct} /><span class="suffix">%/yr</span></span>
      </label>
      {#if advanced}
      <label class="field">
        <span>Income tax</span>
        <span class="field-in">
          <select bind:value={plan.assumptions.taxMode}>
            <option value="bands">UK bands (rUK)</option>
            <option value="flat">Flat rate</option>
          </select>
        </span>
      </label>
      {#if plan.assumptions.taxMode === 'flat'}
        <label class="field">
          <span>Flat rate <em>on taxable drawdown</em></span>
          <span class="field-in"><input type="number" min="0" max="100" step="1" bind:value={plan.assumptions.taxPct} /><span class="suffix">%</span></span>
        </label>
      {/if}
      {/if}
      <label class="field">
        <span>Access age <em>private pension</em></span>
        <span class="field-in"><input type="number" min="40" max="100" step="1" bind:value={plan.assumptions.accessAge} /></span>
      </label>
      <label class="field">
        <span>Plan until age</span>
        <span class="field-in"><input type="number" min="50" max="120" step="1" bind:value={plan.assumptions.endAge} /></span>
      </label>
    </div>
    {#if !advanced}
      <p class="simple-note">
        {#if customTax}
          Tax uses your custom settings from Advanced mode.
        {:else}
          Income is taxed using 2026/27 UK bands, with a quarter of each withdrawal tax-free.
        {/if}
        <button type="button" class="btn-link" onclick={toggleAdvanced}>Show tax details</button>
      </p>
    {:else if plan.assumptions.taxMode === 'bands'}
      <div class="subhead">
        <h3>Tax bands</h3>
        <span class="hint">today’s figures · change them if the rules change</span>
        {#if bandsEdited}
          <button type="button" class="btn-link head-action" onclick={resetBands}>Reset to 2026/27</button>
        {/if}
      </div>
      <div class="field-grid">
        <label class="field">
          <span>Personal allowance <em>0%</em></span>
          <span class="field-in"><span class="prefix">£</span><input type="number" min="0" step="10" bind:value={plan.assumptions.personalAllowance} /></span>
        </label>
        <label class="field">
          <span>Higher rate from <em>40%</em></span>
          <span class="field-in"><span class="prefix">£</span><input type="number" min="0" step="10" bind:value={plan.assumptions.higherFrom} /></span>
        </label>
        <label class="field">
          <span>Additional rate from <em>45%</em></span>
          <span class="field-in"><span class="prefix">£</span><input type="number" min="0" step="10" bind:value={plan.assumptions.additionalFrom} /></span>
        </label>
        <label class="field">
          <span>Frozen until <em>tax year</em></span>
          <span class="field-in"><input type="number" min="2000" max="2200" step="1" bind:value={plan.assumptions.freezeUntil} /><span class="suffix">/{String((clean.assumptions.freezeUntil + 1) % 100).padStart(2, '0')}</span></span>
        </label>
      </div>
    {/if}
  </section>

  <!-- Worst case -->
  <section class="card">
    <div class="card-head">
      <h2>Worst case</h2>
      <span class="hint">stress-test a one-off market crash that wipes a slice off the pot</span>
    </div>
    <div class="crash-chips" role="group" aria-label="Historical crashes">
      {#each CRASHES as c (c.id)}
        {@const on = clean.assumptions.shockPct === c.pct}
        <button
          type="button"
          class="crash-chip"
          class:active={on}
          aria-pressed={on}
          title="{c.index}, peak to trough"
          onclick={() => (plan.assumptions.shockPct = on ? 0 : c.pct)}
        >
          <span class="crash-name">{c.name} <em>{c.period}</em></span>
          <span class="crash-pct">−{c.pct}%</span>
        </button>
      {/each}
    </div>
    <div class="field-grid">
      <label class="field">
        <span>Crash <em>pot wiped · or pick one above</em></span>
        <span class="field-in"><input type="number" min="0" max="100" step="5" bind:value={plan.assumptions.shockPct} /><span class="suffix">%</span></span>
      </label>
      <label class="field">
        <span>Crash at age</span>
        <span class="field-in"><input type="number" min="16" max="120" step="1" bind:value={plan.assumptions.shockAge} /></span>
      </label>
    </div>
    {#if clean.assumptions.shockPct > 0}
      {@const crash = crashFor(clean.assumptions.shockPct)}
      <p class="shock-note">
        Modelling a {clean.assumptions.shockPct}% crash{crash ? ` (${crash.name}, ${crash.period})` : ''} at age {clean.assumptions.shockAge}{solo ? '' : ' (each person’s own age)'} — all figures above include the hit.
      </p>
    {/if}
    <p class="crash-foot">
      Historical figures are peak-to-trough falls in a stock market index (FTSE 100 where it existed), applied here as a single hit. A mixed pension fund holding bonds and cash usually falls less, and real crashes unfold over months or years.
    </p>
  </section>

  <!-- How it works -->
  <section class="card about">
    <details>
      <summary>How this works</summary>
      <ul>
        <li>Everything is in <strong>today’s pounds</strong>: growth is converted to a real rate using inflation, and contributions and the State Pension are assumed to rise with inflation.</li>
        <li>Until the access age, the pot grows monthly and takes contributions until each person’s “stop contributing” age.</li>
        <li>From the access age, a fixed percentage of the pot is withdrawn at the start of each year; the rest keeps growing.</li>
        <li><strong>Tax</strong> is worked out per person using the 2026/27 bands for England, Wales and Northern Ireland: by default a {fmtGbp(DEFAULT_BANDS.personalAllowance)} personal allowance (tapered away above {fmtGbp(TAX.taperThreshold)}), 20% up to {fmtGbp(DEFAULT_BANDS.higherFrom)}, 40% up to {fmtGbp(DEFAULT_BANDS.additionalFrom)}, 45% above; you can edit these under Assumptions. The State Pension is taxable and uses up the allowance first. Thresholds are frozen in cash terms until the end of the “frozen until” tax year (currently 2030/31), so in today’s pounds they shrink with inflation until then, and are assumed to rise with inflation afterwards.</li>
        <li><strong>Tax-free cash</strong>: 25% either of every withdrawal or of the pot as one lump sum at access age, capped by the {fmtGbp(TAX.lumpSumAllowance)} Lump Sum Allowance (treated like the thresholds). A lump sum is shown separately rather than as income.</li>
        <li>The State Pension is added from each person’s State Pension age. The full new State Pension for 2026/27 is £241.30 a week ({fmtGbp(FULL_STATE_PENSION)} a year); check your own forecast at <a href="https://www.gov.uk/check-state-pension" target="_blank" rel="noopener">gov.uk/check-state-pension</a>.</li>
        <li>The model leaves out Scottish income tax, other income (salary, rental, defined-benefit pensions), the Money Purchase Annual Allowance, annuities, charges, and year-to-year market swings beyond the single crash above.</li>
      </ul>
    </details>
    <p class="privacy">
      Your figures stay in this browser — nothing is sent anywhere. A share link carries your plan inside the link itself, so only share it with people you’d show the numbers to.
    </p>
  </section>

  <footer class="footer">
    <span>For illustration only — not financial advice.</span>
    <button type="button" class="btn-link" onclick={resetPlan}>Reset to example</button>
    <!-- Appropriate Legal Notices (AGPL-3.0 §5d) and source offer (§13). -->
    <span class="legal">
      © 2026 sorband ·
      <a href="https://www.gnu.org/licenses/agpl-3.0.html" target="_blank" rel="noopener">AGPL-3.0</a> ·
      provided with no warranty ·
      <a href="https://github.com/sorband/uk-pension-planner" target="_blank" rel="noopener">Source</a>
    </span>
  </footer>
</main>

{#if toast}
  <div class="toast" role="status">{toast}</div>
{/if}

<style>
  .topbar { background: var(--nav-bg); color: var(--nav-text); }
  .topbar-inner {
    max-width: 1100px; margin: 0 auto; padding: .6rem 1rem;
    display: flex; align-items: center; justify-content: space-between; gap: .75rem; flex-wrap: wrap;
  }
  .topbar h1 { display: flex; align-items: center; gap: .55rem; font-size: 1rem; font-weight: 700; letter-spacing: .02em; }
  .topbar-actions { display: flex; align-items: center; gap: .6rem; flex-wrap: wrap; }

  .seg { display: inline-flex; background: rgba(255,255,255,.08); border-radius: 7px; padding: 2px; }
  .seg button {
    border: none; background: none; color: var(--nav-link); font: inherit; font-size: .78rem;
    padding: .3rem .6rem; border-radius: 5px; cursor: pointer;
  }
  .seg button.active { background: rgba(255,255,255,.16); color: #fff; }
  .switch {
    display: inline-flex; align-items: center; gap: .45rem; cursor: pointer;
    border: none; background: none; color: var(--nav-link); font: inherit; font-size: .8rem; font-weight: 600;
  }
  .switch[aria-checked='true'] { color: #fff; }
  .switch-track {
    position: relative; width: 30px; height: 17px; border-radius: 999px;
    background: rgba(255,255,255,.18); transition: background .15s;
  }
  .switch-thumb {
    position: absolute; top: 2px; left: 2px; width: 13px; height: 13px; border-radius: 50%;
    background: #fff; transition: transform .15s;
  }
  .switch[aria-checked='true'] .switch-track { background: var(--primary); }
  .switch[aria-checked='true'] .switch-thumb { transform: translateX(13px); }
  .simple-note { margin-top: 1rem; font-size: .8rem; color: var(--text-muted); }
  .simple-note .btn-link { margin-left: .35rem; }

  .seg-light { background: var(--surface-2); border: 1px solid var(--border); }
  .seg-light button { color: var(--text-2); }
  .seg-light button.active { background: var(--surface); color: var(--text); box-shadow: 0 1px 2px rgba(0,0,0,.12); }

  .person-charts { display: flex; flex-direction: column; gap: 1.25rem; }
  .person-chart-name { display: flex; align-items: center; gap: .5rem; font-weight: 600; font-size: .85rem; margin-bottom: .35rem; color: var(--text-2); }

  .wrap { max-width: 1100px; margin: 0 auto; padding: 1.25rem 1rem 2rem; display: flex; flex-direction: column; gap: 1.25rem; }

  .banner {
    display: flex; align-items: center; justify-content: space-between; gap: .75rem; flex-wrap: wrap;
    background: var(--primary-soft); border: 1px solid var(--primary); border-radius: 10px;
    padding: .75rem 1rem; font-size: .85rem;
  }
  .banner-warn { background: var(--warn-soft); border-color: var(--warning); }
  .banner-actions { display: flex; gap: .5rem; flex-wrap: wrap; }

  .card-head { display: flex; align-items: baseline; gap: .75rem; margin-bottom: 1rem; flex-wrap: wrap; }
  .card-head h2 { margin: 0; }
  .hint { font-size: .78rem; color: var(--text-muted); }

  .hero { padding: 1.5rem 1.75rem; }
  .stat-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 1rem; }
  .stat { background: var(--surface-2); border: 1px solid var(--border); border-radius: 10px; padding: .9rem 1.1rem; }
  .stat-accent { border-color: var(--primary); background: var(--primary-soft); }
  .stat-label { font-size: .72rem; font-weight: 600; text-transform: uppercase; letter-spacing: .05em; color: var(--text-3); margin-bottom: .4rem; }
  .stat-value { font-size: 1.7rem; font-weight: 700; line-height: 1; font-variant-numeric: tabular-nums; }
  .stat-unit { font-size: .9rem; font-weight: 500; color: var(--text-muted); margin-left: .15rem; }
  .stat-fall { font-size: .78rem; font-weight: 600; color: var(--warning-text); margin-top: .35rem; }
  .stat-sub { font-size: .74rem; color: var(--text-muted); margin-top: .4rem; }

  .field-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: .85rem; }
  .field-pair { display: grid; grid-template-columns: 1fr 1fr; gap: .6rem; }

  .person-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 1rem; }
  .person-card { border: 1.5px solid var(--border-2); border-top: 3px solid var(--accent); border-radius: 10px; padding: 1rem; display: flex; flex-direction: column; gap: .7rem; }
  .person-head { display: flex; align-items: center; gap: .5rem; }
  .person-dot { width: 10px; height: 10px; border-radius: 50%; background: var(--accent); flex: none; }
  .person-name {
    flex: 1; min-width: 0; font: inherit; font-weight: 600; font-size: .95rem; color: var(--text);
    background: transparent; border: 1.5px solid transparent; border-radius: 6px; padding: .15rem .35rem;
  }
  .person-name:hover { border-color: var(--border); }
  .person-name:focus { outline: none; border-color: var(--primary); }
  .btn-icon {
    border: none; background: none; color: var(--text-muted); cursor: pointer; font-size: .9rem;
    width: 28px; height: 28px; border-radius: 6px;
  }
  .btn-icon:hover { background: var(--surface-2); color: var(--danger); }
  .head-action { margin-left: auto; align-self: center; }
  .btn-sm { font-size: .76rem; padding: .25rem .6rem; border-radius: 6px; }

  .check { display: flex; align-items: center; gap: .5rem; font-size: .85rem; color: var(--text-2); cursor: pointer; }
  .check input { width: 16px; height: 16px; accent-color: var(--primary); }

  .subhead { display: flex; align-items: baseline; gap: .75rem; flex-wrap: wrap; margin: 1.25rem 0 .75rem; padding-top: 1rem; border-top: 1px solid var(--border); }
  .subhead h3 { font-size: .85rem; font-weight: 600; color: var(--text-2); }

  .crash-chips { display: flex; flex-wrap: wrap; gap: .5rem; margin-bottom: 1rem; }
  .crash-chip {
    display: flex; align-items: baseline; gap: .5rem; cursor: pointer;
    font: inherit; font-size: .8rem; color: var(--text-2);
    background: var(--surface-2); border: 1.5px solid var(--border-2); border-radius: 999px;
    padding: .3rem .75rem;
  }
  .crash-chip:hover { border-color: var(--danger); }
  .crash-chip em { font-style: normal; color: var(--text-muted); }
  .crash-pct { font-weight: 700; color: var(--danger-text); font-variant-numeric: tabular-nums; }
  .crash-chip.active { background: var(--danger); border-color: var(--danger); color: #fff; }
  .crash-chip.active em, .crash-chip.active .crash-pct { color: #fff; }
  .crash-foot { margin-top: .75rem; font-size: .74rem; color: var(--text-muted); line-height: 1.5; }

  .shock-note { margin-top: .9rem; font-size: .8rem; color: var(--danger-text); font-weight: 500; }

  .about summary { cursor: pointer; font-weight: 600; font-size: .9rem; color: var(--text-2); }
  .about ul { margin: .75rem 0 0 1.1rem; display: flex; flex-direction: column; gap: .4rem; font-size: .84rem; color: var(--text-2); line-height: 1.5; }
  .about a { color: var(--primary); }
  .privacy { margin-top: 1rem; font-size: .8rem; color: var(--text-muted); line-height: 1.5; }

  .footer { display: flex; justify-content: space-between; gap: .5rem 1rem; flex-wrap: wrap; font-size: .78rem; color: var(--text-muted); }
  .legal { flex-basis: 100%; }
  .legal a { color: inherit; }
  .legal a:hover { color: var(--primary); }

  .toast {
    position: fixed; left: 50%; bottom: 1.5rem; transform: translateX(-50%);
    background: var(--nav-bg); color: #fff; padding: .55rem 1rem; border-radius: 8px;
    font-size: .85rem; box-shadow: 0 6px 20px rgba(0,0,0,.25);
  }

  @media (max-width: 600px) {
    .hero { padding: 1.1rem; }
    .stat-grid { grid-template-columns: 1fr 1fr; gap: .6rem; }
    .stat { padding: .7rem .8rem; }
    .stat-value { font-size: 1.3rem; }
    .person-grid { grid-template-columns: 1fr; }
  }
</style>
