import {describe, expect, test} from 'vitest';

let attempts = 0;
test('retries', {retry: 2}, () => {
  attempts++;
  expect(attempts).toBe(3);
});

test.fails('expected failure', () => {
  expect(1).toBe(2);
});

test('times out', async () => {
  await new Promise(() => {});
}, 50);

describe.concurrent('concurrent', () => {
  const order = [];
  test('slow', async ({expect}) => {
    order.push('slow start');
    await new Promise((r) => setTimeout(r, 30));
    expect(order).toEqual(['slow start', 'fast start']);
  });
  test('fast', async () => {
    order.push('fast start');
  });
});

test('logs', () => {
  console.log('to stdout');
  console.error('to stderr');
});

test('ctx skip', ({skip}) => {
  skip('not today');
});

const extended = test.extend({
  db: async ({}, use) => {
    const db = {open: true};
    await use(db);
    db.open = false;
  },
  user: ({db}, use) => use({name: 'ada', db})
});
extended('fixtures', ({user}) => {
  expect(user).toEqual({name: 'ada', db: {open: true}});
});
