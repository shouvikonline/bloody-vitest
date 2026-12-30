import {afterAll, afterEach, beforeAll, beforeEach, describe, expect, onTestFinished, test} from 'vitest';

const log = [];
beforeAll(() => {
  log.push('beforeAll');
  return () => log.push('cleanup beforeAll');
});
afterAll(() => log.push('afterAll'));
beforeEach(() => {
  log.push('beforeEach 1');
  return () => log.push('cleanup beforeEach');
});
beforeEach(() => log.push('beforeEach 2'));
afterEach(() => log.push('afterEach 1'));
afterEach(() => log.push('afterEach 2'));

describe('group', () => {
  beforeEach(() => log.push('inner beforeEach'));
  afterEach(() => log.push('inner afterEach'));
  test('one', () => {
    onTestFinished(() => log.push('finished one'));
    log.push('one');
  });
});

test('order', () => {
  expect(log).toEqual([
    'beforeAll',
    'beforeEach 1',
    'beforeEach 2',
    'inner beforeEach',
    'one',
    'inner afterEach',
    'afterEach 2',
    'afterEach 1',
    'cleanup beforeEach',
    'finished one',
    'beforeEach 1',
    'beforeEach 2'
  ]);
});
