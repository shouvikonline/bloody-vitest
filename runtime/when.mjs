// `vi.when(mock).calledWith(...args).thenReturn(value)`: behaviour chosen by arguments.

import {LOOSE, equals} from './equals.mjs';
import {define} from './expect.mjs';
import {brief, pretty} from './format.mjs';
import {isMockFunction} from './spy.mjs';

const CHAIN = Symbol.for('$$vitest:when');
const show = (value) => pretty(value, {escapeString: false, maxDepth: 10});
const mark = (chain) => Object.defineProperty(chain, CHAIN, {value: true});

export const isWhenChain = (value) => value !== null && typeof value === 'object' && CHAIN in value;

const spent = (action) => action.left === 0 || (action.left === Infinity && action.used);
const ACTS = {
  Return: (value) => value,
  Throw: (value) => {
    throw value;
  },
  Resolve: (value) => Promise.resolve(value),
  Reject: (value) => Promise.reject(value)
};

export function when(spy, {onUnmatched} = {}) {
  if (!isMockFunction(spy)) throw new TypeError('vi.when: the argument must be a mock function created with `vi.fn()` or `vi.spyOn()`');
  const behaviours = [];
  const original = spy.getMockImplementation();
  const find = (args) => behaviours.find((behaviour) => equals(args, behaviour.args, LOOSE));

  spy.mockImplementation(function (...args) {
    const action = find(args)?.actions.findLast((item) => !(item.left === 0 && item.used));
    if (!action) {
      if (onUnmatched === 'throw') throw new Error(`vi.when: no behavior defined when called with [${args.map(show).join(', ')}]`);
      return (typeof onUnmatched === 'function' ? onUnmatched : original)?.apply(this, args);
    }
    action.left -= 1;
    action.used = true;
    return ACTS[action.kind](action.value);
  });

  const chain = mark({
    calledWith(...args) {
      let behaviour = find(args);
      if (!behaviour) behaviours.push((behaviour = {args, actions: []}));
      const next = mark({...chain});
      for (const kind of Object.keys(ACTS)) {
        const add = (value, times) => {
          behaviour.actions.push({kind, value, times, left: times, used: false});
          return next;
        };
        next[`then${kind}`] = (value, {times = Infinity} = {}) => {
          if (times <= 0) throw new RangeError('vi.when: `times` option must be greater than 0');
          return add(value, times);
        };
        next[`then${kind}Once`] = (value) => add(value, 1);
      }
      return next;
    },
    _getDiagnostics() {
      const pending = behaviours.filter(({actions}) => actions.length === 0 || !actions.every(spent));
      return {isExhausted: behaviours.length > 0 && pending.length === 0, pendingBehaviors: pending.map(describe).join('\n\n')};
    }
  });
  if (Symbol.dispose) chain[Symbol.dispose] = () => void spy.mockImplementation(original ?? (() => {}));
  return chain;
}

function describe({args, actions}) {
  const head = `calledWith(${args.map(show).join(', ')})`;
  if (actions.length === 0) return `${head}  → no actions`;
  const rows = actions.map((action, i) => {
    const {kind, value, times, left} = action;
    const limit = times === Infinity ? '' : `, { times: ${times} }`;
    const hidden = !spent(action) && actions.slice(i + 1).some((later) => later.times === Infinity);
    const status = spent(action) ? (left === Infinity ? 'exhausted' : `exhausted (${times} of ${times})`) : left === Infinity ? 'never called' : `${left} remaining (out of ${times})`;
    return [`  ${spent(action) ? '✓' : '✗'} then${kind}(${show(value)}${limit})`, `${status}${hidden ? '  → unreachable action' : ''}`];
  });
  const width = Math.max(...rows.map(([text]) => text.length)) + 2;
  return `${head}\n${rows.map(([text, status]) => text.padEnd(width) + status).join('\n')}`;
}

define('toHaveBeenExhausted', function () {
  if (!isWhenChain(this._obj)) throw new TypeError(`${brief(this._obj, 40)} is not a \`vi.when\` instance`);
  const {isExhausted, pendingBehaviors} = this._obj._getDiagnostics();
  return this.assert(isExhausted, `expected all behaviors to have been exhausted, but some remain:\n\n  ${pendingBehaviors.replaceAll(/\n(?!\n)/g, '\n  ')}`, 'expected at least one behavior to remain un-exhausted, but all were');
});
