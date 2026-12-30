import {expect, test} from 'vitest';

test('leaves a rejection behind', () => {
  Promise.reject(new Error('nobody caught this'));
  expect(1).toBe(1);
});
