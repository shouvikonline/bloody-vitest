import {describe, expect, it, test} from 'vitest';
import {add} from './src/math.js';

test('adds', () => {
  expect(add(1, 2)).toBe(3);
});

describe('outer', () => {
  it('first', () => {
    expect({a: 1, b: [1, 2]}).toEqual({a: 1, b: [1, 2]});
  });
  describe('inner', () => {
    it('second', async () => {
      await expect(Promise.resolve(4)).resolves.toBe(4);
    });
    it.skip('skipped one', () => {
      throw new Error('no');
    });
    it.todo('todo one');
  });
});

test.each([
  [1, 1, 2],
  [2, 3, 5]
])('add(%i, %i) -> %i', (a, b, sum) => {
  expect(add(a, b)).toBe(sum);
});

test.each([{a: 1, name: 'x'}, {a: 2, name: 'y'}])('obj $a $name #%#', ({a}) => {
  expect(a).toBeGreaterThan(0);
});

test.each`
  a    | b    | total
  ${1} | ${2} | ${3}
  ${4} | ${5} | ${9}
`('$a + $b = $total', ({a, b, total}) => {
  expect(add(a, b)).toBe(total);
});

describe.each(['m', 'n'])('suite %s', (letter) => {
  test('has letter', () => {
    expect(letter).toMatch(/^[mn]$/);
  });
});
