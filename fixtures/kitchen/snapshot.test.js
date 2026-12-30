import {expect, test} from 'vitest';

test('object', () => {
  expect({b: 2, a: [1, 'two', null, undefined], when: new Date(0), re: /x/g, fn() {}}).toMatchSnapshot();
});

test('two in one', () => {
  expect('text with `ticks` and ${dollar}').toMatchSnapshot();
  expect(new Map([['k', {v: 1}]])).toMatchSnapshot('named');
});

test('inline', () => {
  expect({x: 1}).toMatchInlineSnapshot(`
    {
      "x": 1,
    }
  `);
  expect('plain').toMatchInlineSnapshot(`"plain"`);
});

test('error', () => {
  expect(() => {
    throw new Error('bad thing');
  }).toThrowErrorMatchingInlineSnapshot(`[Error: bad thing]`);
});
