import {expect, test, vi} from 'vitest';

test('called with', () => {
  const fn = vi.fn();
  fn(1, 'a');
  fn({b: 2});
  expect(fn).toHaveBeenCalledWith(1, 'b');
});
test('not called', () => {
  const spy = vi.fn().mockName('thing');
  spy(1);
  expect(spy).not.toHaveBeenCalled();
});
test('returned with', () => {
  const fn = vi.fn((x) => x + 1);
  fn(1);
  expect(fn).toHaveReturnedWith(5);
});
test('custom error', () => {
  throw Object.assign(new Error('with props'), {code: 'E_X', details: {a: [1]}, cause: new Error('inner')});
});
test('non error', () => {
  throw 'just text';
});
test('match object', () => {
  expect({a: 1, b: 2, c: {d: 3}}).toMatchObject({a: 1, c: {d: 4}});
});
test('asymmetric', () => {
  expect({id: 7, name: 'x', at: 'now'}).toEqual({id: expect.any(Number), name: 'y', at: expect.any(String)});
});
test('long', () => {
  const list = Array.from({length: 30}, (_, i) => i);
  expect(list).toEqual(list.map((n) => (n === 20 ? 'x' : n)));
});
test('strict', () => {
  expect({a: undefined, b: 1}).toStrictEqual({b: 1});
});
test('deep but not same', () => {
  expect({a: 1}).toBe({a: 1});
});
