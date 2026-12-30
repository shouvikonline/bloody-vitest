import {test} from 'vitest';
import {missing} from './src/nope.js';

test('never', () => missing());
