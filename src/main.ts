// Copyright (C) 2026 sorband
// SPDX-License-Identifier: AGPL-3.0-or-later

import { mount } from 'svelte';
import App from './App.svelte';
import './app.css';

export default mount(App, { target: document.getElementById('app')! });
