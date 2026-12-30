import {expect, test} from 'vitest';
import {greet, type User} from './src/typed.ts';

const user: User = {id: 1, name: 'ada'};

test('typescript', () => {
  expect(greet(user)).toBe('hi ada');
  expect(user).toMatchObject({name: 'ada'} satisfies Partial<User>);
});
