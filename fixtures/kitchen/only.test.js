import {describe, expect, test} from 'vitest';

test('not run', () => {
  throw new Error('should not run');
});
test.only('run', () => {
  expect(1).toBe(1);
});
describe('nested', () => {
  test('not run either', () => {
    throw new Error('should not run');
  });
});
