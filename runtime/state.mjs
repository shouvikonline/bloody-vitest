// What the running worker shares between modules, plus the timers tests cannot replace.

import {host} from './host.mjs';

export const realTimers = {...host.timers, nextTick: process.nextTick, Date: globalThis.Date, performance: globalThis.performance, wall: Date.now};

export const current = {config: {}, file: null, test: null, snapshot: null, serializers: [], running: new Set(), environment: 'node', missing: []};
