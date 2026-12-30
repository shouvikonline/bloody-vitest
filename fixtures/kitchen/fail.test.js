import {describe, expect, test} from 'vitest';

function explode() {
  throw new TypeError('boom');
}

test('toBe number', () => {
  expect(1 + 1).toBe(3);
});

describe('objects', () => {
  test('toEqual diff', () => {
    expect({name: 'ada', tags: ['x', 'y'], nested: {on: true}}).toEqual({
      name: 'bob',
      tags: ['x', 'z'],
      nested: {on: true}
    });
  });

  test('multiline string', () => {
    expect('one\ntwo\nthree').toBe('one\n2\nthree');
  });
});

test('throws from helper', () => {
  explode();
});

test('toThrow mismatch', () => {
  expect(() => explode()).toThrow('bang');
});

test('rejects', async () => {
  await expect(Promise.reject(new Error('nope'))).resolves.toBe(1);
});

test('not contain', () => {
  expect([1, 2, 3]).not.toContain(2);
});

test('truthy', () => {
  expect(null).toBeTruthy();
});

test('called', () => {
  expect('abc').toHaveLength(2);
});
