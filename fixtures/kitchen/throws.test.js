import {test} from 'vitest';

throw new Error('at import');
test('never', () => {});
