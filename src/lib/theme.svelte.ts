// Copyright (C) 2026 sorband
// SPDX-License-Identifier: AGPL-3.0-or-later

export type ThemePref = 'light' | 'dark' | 'system';

const KEY = 'uk-pension-planner.theme';
const mq = window.matchMedia('(prefers-color-scheme: dark)');

function readPref(): ThemePref {
  try {
    const v = localStorage.getItem(KEY);
    if (v === 'light' || v === 'dark' || v === 'system') return v;
  } catch {
    /* storage unavailable */
  }
  return 'system';
}

let pref = $state<ThemePref>(readPref());
let systemDark = $state(mq.matches);
mq.addEventListener('change', (e) => (systemDark = e.matches));

const dark = $derived(pref === 'dark' || (pref === 'system' && systemDark));

$effect.root(() => {
  $effect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  });
});

export const theme = {
  get pref() {
    return pref;
  },
  /** The theme actually in effect, with "system" resolved. */
  get dark() {
    return dark;
  },
  set(p: ThemePref) {
    pref = p;
    try {
      localStorage.setItem(KEY, p);
    } catch {
      /* storage unavailable */
    }
  },
};
