// Copyright (C) 2026 sorband
// SPDX-License-Identifier: AGPL-3.0-or-later

import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

export default defineConfig({
  // Relative asset paths: the same build works at a GitHub Pages project path
  // (/uk-pension-planner/), at a domain root, or opened via `vite preview`.
  base: './',
  plugins: [svelte()],
});
