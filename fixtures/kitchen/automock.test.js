import {expect, it, vi} from 'vitest';
import Dice, {label, rand} from './src/rand.js';

vi.mock('./src/rand.js');

it('automocks functions, keeps primitives', () => {
  expect(rand()).toBeUndefined();
  expect(vi.isMockFunction(rand)).toBe(true);
  expect(label).toBe('real');
  expect(new Dice().roll()).toBeUndefined();
});
