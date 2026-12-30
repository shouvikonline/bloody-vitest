// Fake timers and clock.

import {syncBuiltinESMExports} from 'node:module';
import {current, realTimers} from './state.mjs';

const RealDate = realTimers.Date;
const FAKED = ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'Date', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'Temporal'];
// A browser page has neither.
const nodeTimers = process.getBuiltinModule?.('node:timers') ?? {};
const nodePromises = process.getBuiltinModule?.('node:timers/promises') ?? {};

let clock = null;
let dateOnly = null;
let saved = null;

class Timeout {
  constructor(id, entry) {
    this.id = id;
    this.entry = entry;
  }
  ref() {
    return this;
  }
  unref() {
    return this;
  }
  hasRef() {
    return true;
  }
  refresh() {
    this.entry.at = clock.elapsed + this.entry.delay;
    clock?.timers.set(this.id, this.entry);
    return this;
  }
  close() {
    clock?.timers.delete(this.id);
    return this;
  }
  [Symbol.toPrimitive]() {
    return this.id;
  }
  [Symbol.dispose]() {
    this.close();
  }
}

class Clock {
  timers = new Map();
  ticks = [];
  elapsed = 0;
  sequence = 1;
  constructor(start, loopLimit) {
    this.start = start;
    this.offset = 0;
    this.loopLimit = loopLimit;
  }
  get wall() {
    return this.start + this.offset + Math.floor(this.elapsed);
  }
  add(callback, delay, args, repeat, kind = 'timeout') {
    if (typeof callback !== 'function') throw new TypeError(`[ERR_INVALID_CALLBACK]: Callback must be a function. Received ${callback}`);
    delay = Number(delay);
    delay = kind === 'immediate' ? 0 : delay >= 1 && delay <= 2147483647 ? Math.floor(delay) : repeat ? 1 : 0;
    const id = this.sequence++;
    const entry = {id, callback, args, delay, repeat, kind, at: this.elapsed + delay};
    this.timers.set(id, entry);
    return new Timeout(id, entry);
  }
  remove(handle) {
    if (handle != null) this.timers.delete(Number(handle));
  }
  next(limit = Infinity) {
    let best = null;
    for (const entry of this.timers.values()) {
      if (entry.at > limit) continue;
      if (!best || entry.at < best.at || (entry.at === best.at && rank(entry) < rank(best))) best = entry;
    }
    return best;
  }
  fire(entry) {
    this.elapsed = Math.max(this.elapsed, entry.at);
    if (entry.repeat) entry.at = this.elapsed + entry.delay;
    else this.timers.delete(entry.id);
    entry.callback(...entry.args);
  }
}

const rank = (entry) => (entry.kind === 'immediate' ? 0 : 1e9) + entry.id;

function fakeDate(read) {
  function FakeDate(...args) {
    if (!new.target) return new RealDate(read()).toString();
    return Reflect.construct(RealDate, args.length === 0 ? [read()] : args, new.target);
  }
  FakeDate.prototype = RealDate.prototype;
  Object.setPrototypeOf(FakeDate, RealDate);
  Object.defineProperty(FakeDate, 'name', {value: 'Date'});
  FakeDate.now = read;
  FakeDate.UTC = RealDate.UTC;
  FakeDate.parse = RealDate.parse;
  FakeDate.isFake = true;
  return FakeDate;
}

// `Temporal` with a `Now` that follows the clock.
function fakeTemporal(read) {
  const real = globalThis.Temporal;
  const instant = () => real.Instant.fromEpochMilliseconds(read());
  const {timeZoneId} = real.Now;
  const zoned = (zone = timeZoneId()) => instant().toZonedDateTimeISO(zone);
  const Now = {timeZoneId, instant, zonedDateTimeISO: zoned, plainDateTimeISO: (zone) => zoned(zone).toPlainDateTime(), plainDateISO: (zone) => zoned(zone).toPlainDate(), plainTimeISO: (zone) => zoned(zone).toPlainTime()};
  return Object.create(Object.prototype, {...Object.getOwnPropertyDescriptors(real), Now: {value: Now, configurable: true, writable: true}});
}

const toMillis = (value) => (value === undefined ? RealDate.now() : typeof value === 'number' ? value : (value?.epochMilliseconds ?? new RealDate(value).getTime()));
const needClock = () => {
  if (!clock) throw new Error('A function to advance timers was called but the timers APIs are not mocked. Call `vi.useFakeTimers()` in the test file first.');
  return clock;
};
const breathe = () => new Promise((resolve) => realTimers.setImmediate(resolve));

function overLimit() {
  throw new Error(`Aborting after running ${clock.loopLimit} timers, assuming an infinite loop!`);
}

function swap(target, name, value) {
  saved.push([target, name, Object.getOwnPropertyDescriptor(target, name)]);
  Object.defineProperty(target, name, {configurable: true, writable: true, enumerable: true, value});
}

export const timers = {
  useFakeTimers(options = {}) {
    timers.useRealTimers();
    const settings = {...current.config.fakeTimers, ...options};
    const now = settings.now === undefined && dateOnly !== null ? +dateOnly : toMillis(settings.now);
    clock = new Clock(now, settings.loopLimit ?? 10000);
    const exists = (name) => name in globalThis;
    const chosen = (settings.toFake ?? FAKED).filter((name) => exists(name) && !settings.toNotFake?.includes(name));
    const frame = () => 16 - (Math.floor(clock.elapsed) % 16);
    const fakes = {
      setTimeout: (callback, delay, ...args) => clock.add(callback, delay, args, false),
      setInterval: (callback, delay, ...args) => clock.add(callback, delay, args, true),
      setImmediate: (callback, ...args) => clock.add(callback, 0, args, false, 'immediate'),
      requestAnimationFrame: (callback) => clock.add(() => callback(clock.elapsed), frame(), [], false).id,
      requestIdleCallback: (callback) => clock.add(() => callback({didTimeout: false, timeRemaining: () => 0}), 0, [], false).id,
      queueMicrotask: (callback) => void clock.ticks.push(callback),
      nextTick: (callback, ...args) => void clock.ticks.push(() => callback(...args)),
      Date: fakeDate(() => clock.wall),
      performance: Object.create(realTimers.performance, {now: {value: () => clock.elapsed, configurable: true, writable: true}, timeOrigin: {value: now}})
    };
    for (const name of ['Timeout', 'Interval', 'Immediate']) fakes[`clear${name}`] = (handle) => clock?.remove(handle);
    fakes.cancelAnimationFrame = fakes.cancelIdleCallback = fakes.clearTimeout;
    if (chosen.includes('Temporal')) fakes.Temporal = fakeTemporal(() => clock.wall);
    saved = [];
    for (const name of chosen) swap(name === 'nextTick' ? process : globalThis, name, fakes[name]);
    if (settings.fakeNodeBuiltins) {
      const later = (add) => (delay, value) => new Promise((resolve) => add(resolve, delay, value));
      const promised = {
        setTimeout: later(fakes.setTimeout),
        setImmediate: (value) => new Promise((resolve) => fakes.setImmediate(resolve, value)),
        async *setInterval(delay, value) {
          for (;;) yield await promised.setTimeout(delay, value);
        }
      };
      for (const name of chosen) {
        if (name in nodeTimers) swap(nodeTimers, name, fakes[name]);
        if (name in promised) swap(nodePromises, name, promised[name]);
      }
      syncBuiltinESMExports();
    }
    if (settings.shouldAdvanceTime) {
      const step = settings.advanceTimeDelta ?? 20;
      clock.ticker = realTimers.setInterval(() => timers.advanceTimersByTime(step), step);
      clock.ticker.unref?.();
    }
    return this;
  },
  useRealTimers() {
    if (clock?.ticker) realTimers.clearInterval(clock.ticker);
    for (const [target, name, descriptor] of saved ?? []) Object.defineProperty(target, name, descriptor);
    if (saved?.some(([target]) => target === nodeTimers || target === nodePromises)) syncBuiltinESMExports();
    clock = saved = dateOnly = null;
    return this;
  },
  isFakeTimers: () => clock !== null,
  setSystemTime(time) {
    const at = toMillis(time);
    if (clock) clock.offset = at - clock.start - Math.floor(clock.elapsed);
    else {
      if (dateOnly === null) {
        saved = [];
        swap(globalThis, 'Date', fakeDate(() => +dateOnly));
        if (globalThis.Temporal) swap(globalThis, 'Temporal', fakeTemporal(() => +dateOnly));
      }
      dateOnly = time instanceof RealDate ? time : new RealDate(at);
    }
    return this;
  },
  getMockedSystemTime: () => (clock ? new Date(clock.wall) : dateOnly),
  getRealSystemTime: () => realTimers.wall(),
  getTimerCount: () => needClock().timers.size,
  setTimerTickMode(mode, interval = 20) {
    const mine = needClock();
    realTimers.clearInterval(mine.ticker);
    const token = (mine.ticking = Symbol(mode));
    if (mode === 'interval') {
      mine.ticker = realTimers.setInterval(() => timers.advanceTimersByTime(interval), interval);
      mine.ticker.unref?.();
    } else if (mode === 'nextTimerAsync') {
      void (async () => {
        while (clock === mine && mine.ticking === token) {
          await breathe();
          const next = mine.next();
          if (next && clock === mine) mine.fire(next);
        }
      })();
    } else if (mode !== 'manual') throw new Error(`Invalid tick mode: ${mode}`);
    return this;
  },
  clearAllTimers() {
    needClock().timers.clear();
    return this;
  },
  runAllTicks() {
    const {ticks} = needClock();
    for (let i = 0; ticks.length > 0; i++) (i > clock.loopLimit ? overLimit : ticks.shift())();
    return this;
  },
  advanceTimersByTime(amount) {
    const until = needClock().elapsed + amount;
    timers.runAllTicks();
    for (let next; clock && (next = clock.next(until)); ) {
      clock.fire(next);
      if (clock) timers.runAllTicks();
    }
    if (clock) clock.elapsed = Math.max(clock.elapsed, until);
    return this;
  },
  async advanceTimersByTimeAsync(amount) {
    const until = needClock().elapsed + amount;
    await breathe();
    for (let next; clock && (next = clock.next(until)); await breathe()) clock.fire(next);
    if (clock) clock.elapsed = Math.max(clock.elapsed, until);
    await breathe();
    return this;
  },
  advanceTimersToNextTimer() {
    const next = needClock().next();
    if (next) clock.fire(next);
    return this;
  },
  async advanceTimersToNextTimerAsync() {
    await breathe();
    timers.advanceTimersToNextTimer();
    await breathe();
    return this;
  },
  advanceTimersToNextFrame() {
    return timers.advanceTimersByTime(16 - (Math.floor(needClock().elapsed) % 16));
  },
  runAllTimers() {
    timers.runAllTicks();
    for (let i = 0; clock?.timers.size > 0; i++) (i >= clock.loopLimit ? overLimit() : clock.fire(clock.next()));
    return this;
  },
  async runAllTimersAsync() {
    needClock();
    await breathe();
    for (let i = 0; clock?.timers.size > 0; i++, await breathe()) (i >= clock.loopLimit ? overLimit() : clock.fire(clock.next()));
    return this;
  },
  runOnlyPendingTimers() {
    const last = Math.max(needClock().elapsed, ...[...clock.timers.values()].map((entry) => entry.at));
    return timers.advanceTimersByTime(last - clock.elapsed);
  },
  async runOnlyPendingTimersAsync() {
    const last = Math.max(needClock().elapsed, ...[...clock.timers.values()].map((entry) => entry.at));
    await timers.advanceTimersByTimeAsync(last - clock.elapsed);
    return this;
  }
};
