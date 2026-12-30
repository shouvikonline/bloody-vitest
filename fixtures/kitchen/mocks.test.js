import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {add, roll} from './src/math.js';
import Dice, {label, rand} from './src/rand.js';

const {fixed} = vi.hoisted(() => ({fixed: 0.5}));

vi.mock('./src/rand.js', async (importOriginal) => {
  const real = await importOriginal();
  return {...real, rand: vi.fn(() => fixed)};
});

describe('vi.mock', () => {
  it('replaces a transitive import', () => {
    expect(roll()).toBe(3);
    expect(rand).toHaveBeenCalledTimes(1);
  });
  it('keeps the original exports', () => {
    expect(label).toBe('real');
    expect(new Dice().roll()).toBe(4);
    expect(add(1, 1)).toBe(2);
  });
});

describe('vi.fn', () => {
  it('records calls', () => {
    const fn = vi.fn((x) => x * 2);
    fn(1);
    fn(2, 'b');
    expect(fn).toHaveBeenCalledTimes(2);
    expect(fn).toHaveBeenCalledWith(2, 'b');
    expect(fn).toHaveBeenLastCalledWith(2, expect.any(String));
    expect(fn.mock.results.map((r) => r.value)).toEqual([2, 4]);
  });
  it('implementations', async () => {
    const fn = vi.fn().mockReturnValueOnce(1).mockResolvedValue(9);
    expect(fn()).toBe(1);
    await expect(fn()).resolves.toBe(9);
    fn.mockReset();
    expect(fn()).toBeUndefined();
  });
  it('spyOn', () => {
    const target = {hi: (n) => `hi ${n}`};
    const spy = vi.spyOn(target, 'hi').mockReturnValue('mocked');
    expect(target.hi('a')).toBe('mocked');
    spy.mockRestore();
    expect(target.hi('a')).toBe('hi a');
  });
});

describe('timers', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2024-01-01T00:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  it('advances', () => {
    const fn = vi.fn();
    setTimeout(fn, 1000);
    const every = vi.fn();
    setInterval(every, 300);
    vi.advanceTimersByTime(999);
    expect(fn).not.toHaveBeenCalled();
    expect(every).toHaveBeenCalledTimes(3);
    vi.advanceTimersByTime(1);
    expect(fn).toHaveBeenCalledOnce();
    expect(Date.now()).toBe(Date.UTC(2024, 0, 1, 0, 0, 1));
  });
  it('async advance', async () => {
    const seen = [];
    (async () => {
      await new Promise((r) => setTimeout(r, 50));
      seen.push('a');
      await new Promise((r) => setTimeout(r, 50));
      seen.push('b');
    })();
    await vi.advanceTimersByTimeAsync(100);
    expect(seen).toEqual(['a', 'b']);
  });
});

describe('env and globals', () => {
  it('stubs', () => {
    vi.stubEnv('KITCHEN', 'yes');
    vi.stubGlobal('sink', 1);
    expect(process.env.KITCHEN).toBe('yes');
    expect(globalThis.sink).toBe(1);
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    expect(process.env.KITCHEN).toBeUndefined();
    expect(globalThis.sink).toBeUndefined();
  });
});
