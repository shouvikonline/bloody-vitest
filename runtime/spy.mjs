// `vi.fn`, `vi.spyOn`, automocking and `vi.when`.
//
// Tests may spy on the very built-ins a mock would use, such as `Array.prototype.push`, so the
// recording path below calls only functions captured before any test ran.

const {apply, construct, defineProperty, deleteProperty, getOwnPropertyDescriptor, getPrototypeOf, ownKeys, setPrototypeOf} = Reflect;
const uncurry = (method) => (self, ...args) => apply(method, self, args);
const push = uncurry(Array.prototype.push);
const shift = uncurry(Array.prototype.shift);
const addToSet = uncurry(Set.prototype.add);
const deleteFromSet = uncurry(Set.prototype.delete);
const reparentTo = Object.setPrototypeOf;
const PROMISIFY = Symbol.for('nodejs.util.promisify.custom');
const SKIPPED = new Set(['length', 'name', 'prototype', 'arguments', 'caller', PROMISIFY]);

export const isMockFunction = (value) => typeof value === 'function' && value._isMockFunction === true;

// Mocks with recorded calls or changed behaviour, held weakly so unused mocks can be collected.
const called = new Set();
const changed = new Set();
const refs = new WeakMap();
const internals = new WeakMap();
const restores = new Set();
const collected = new FinalizationRegistry((ref) => {
  called.delete(ref);
  changed.delete(ref);
});
const readRef = uncurry(WeakRef.prototype.deref);
const each = (set, act) => {
  for (const ref of [...set]) {
    const mock = readRef(ref);
    if (mock) act(mock);
    else set.delete(ref);
  }
};

// Modules register how to replace their exports, because a namespace object is read-only.
export const exportSetters = new WeakMap();

// Namespaces of mocked modules.
export const plainModules = new WeakSet();

// A file that mocks reads its imports into variables; these read them again after an export changed.
const imports = new Set();
export const watchImports = (read) => void addToSet(imports, read);
export const refreshImports = () => {
  if (imports.size > 0) for (const read of imports) read();
};
export const forgetImports = () => imports.clear();

let callOrder = 1;

function freshLog(log = {}) {
  log.calls = [];
  log.contexts = [];
  log.instances = [];
  log.invocationCallOrder = [];
  log.results = [];
  log.settledResults = [];
  return log;
}

const misused = (method) => new TypeError(`Cannot use \`${method}\` when called with \`new\`. Use \`mockImplementation\` with a \`class\` keyword instead. See https://vitest.dev/api/mock#class-support for more information.`);

function build(implementation, args, target, name) {
  try {
    return construct(implementation, args, target);
  } catch (error) {
    if (error instanceof TypeError && error.message.includes('is not a constructor')) {
      console.warn(`[vitest] The ${name} mock did not use 'function' or 'class' in its implementation, see https://vitest.dev/api/vi#vi-spyon for examples.`);
      throw new TypeError(`${implementation} is not a constructor`, {cause: error});
    }
    throw error;
  }
}

function createMock({name, implementation, original, restore, defaultName, parent}) {
  const log = freshLog();
  const config = {implementation, once: [], name: defaultName};
  const inner = {builders: [], fixedPrototype: false};
  let ref;

  const holder = {
    [name](...args) {},
    // A plain function, so the mock can be called with `new`.
    run: function (...args) {
      const isNew = new.target !== undefined;
      const result = {type: 'undefined', value: undefined};
      const settled = {type: 'incomplete', value: undefined};
      const order = callOrder++;
      const spot = log.instances.length;
      const parentLog = parent?.mock;
      const parentSpot = parentLog?.instances.length;
      const self = isNew ? undefined : this;
      for (let i = 0; i < (parentLog ? 2 : 1); i++) {
        const to = i === 0 ? log : parentLog;
        push(to.calls, args);
        push(to.invocationCallOrder, order);
        push(to.results, result);
        push(to.settledResults, settled);
        push(to.contexts, self);
        push(to.instances, self);
      }
      addToSet(called, ref);
      if (parent) addToSet(called, refs.get(parent));
      const next = config.once.length > 0 ? shift(config.once) : (config.implementation ?? original ?? parent?.getMockImplementation());
      let value;
      try {
        if (isNew) {
          reparent(next);
          value = next ? build(next, args, new.target, config.name) : this;
          for (const act of inner.builders) act(value);
          log.instances[spot] = log.contexts[spot] = value;
          if (parentLog) parentLog.instances[parentSpot] = parentLog.contexts[parentSpot] = value;
        } else {
          value = next ? apply(next, this, args) : undefined;
        }
      } catch (error) {
        result.type = 'throw';
        result.value = error;
        settled.type = 'rejected';
        settled.value = error;
        throw error;
      }
      result.type = 'return';
      result.value = value;
      if (value !== null && typeof value === 'object' && typeof value.then === 'function') {
        value.then(
          (done) => {
            settled.type = 'fulfilled';
            settled.value = done;
          },
          (error) => {
            settled.type = 'rejected';
            settled.value = error;
          }
        );
      } else {
        settled.type = 'fulfilled';
        settled.value = value;
      }
      return value;
    }
  };
  const mock = holder.run;
  defineProperty(mock, 'name', {value: name, configurable: true});
  ref = new WeakRef(mock);
  refs.set(mock, ref);
  internals.set(mock, inner);
  collected.register(mock, ref);

  const source = original ?? implementation;
  if (source) for (const key of ownKeys(source)) if (!SKIPPED.has(key)) defineProperty(mock, key, getOwnPropertyDescriptor(source, key));
  defineProperty(mock, 'length', {value: source?.length ?? 0, configurable: true, writable: true});
  defineProperty(mock, 'mock', {enumerable: true, value: log});
  defineProperty(log, 'lastCall', {get: () => log.calls[log.calls.length - 1], enumerable: false});

  // Instances belong to the mock and to whatever class currently stands in for it.
  const plainPrototype = mock.prototype;
  function reparent(standIn = config.once[0] ?? config.implementation ?? original) {
    if (inner.fixedPrototype) return;
    const target = standIn?.prototype ?? Object.prototype;
    if (getPrototypeOf(plainPrototype) !== target) reparentTo(plainPrototype, target);
  }
  reparent();

  const change = (act) => {
    act();
    addToSet(changed, ref);
    reparent();
    return mock;
  };
  const give = (method, body, once) => (value) =>
    mock[once ? 'mockImplementationOnce' : 'mockImplementation'](function () {
      if (new.target && !method.startsWith('mockThrow')) throw misused(method);
      return apply(body, this, [value]);
    });
  const methods = {
    _isMockFunction: true,
    getMockImplementation: () => config.once[0] ?? config.implementation,
    getMockName: () => config.name || 'vi.fn()',
    mockName: (next) => (typeof next === 'string' ? change(() => (config.name = next)) : mock),
    mockImplementation: (next) => change(() => (config.implementation = next)),
    mockImplementationOnce: (next) => change(() => push(config.once, next)),
    withImplementation(next, callback) {
      const {implementation: before, once} = config;
      change(() => Object.assign(config, {implementation: next, once: []}));
      const undo = () => change(() => Object.assign(config, {implementation: before, once}));
      const result = callback();
      return typeof result?.then === 'function' ? result.then(undo) : undo();
    },
    mockReturnThis: () =>
      mock.mockImplementation(function () {
        return this;
      }),
    mockClear() {
      freshLog(log);
      deleteFromSet(called, ref);
      return mock;
    },
    mockReset() {
      mock.mockClear();
      Object.assign(config, {implementation, once: [], name: defaultName});
      deleteFromSet(changed, ref);
      reparent();
      return mock;
    },
    mockRestore() {
      mock.mockReset();
      restore?.();
    }
  };
  for (const [method, body] of [
    ['mockReturnValue', (value) => value],
    ['mockResolvedValue', (value) => Promise.resolve(value)],
    ['mockRejectedValue', (value) => Promise.reject(value)],
    ['mockThrow', (value) => { throw value; }]
  ]) {
    methods[method] = give(method, body, false);
    methods[`${method}Once`] = give(`${method}Once`, body, true);
  }
  Object.assign(mock, methods);
  if (Symbol.dispose) mock[Symbol.dispose] = () => mock.mockRestore();
  return mock;
}

export function fn(implementation) {
  if (isMockFunction(implementation)) return implementation;
  return createMock({name: implementation?.name || 'Mock', implementation, defaultName: 'vi.fn()'});
}

export function spyOn(object, key, accessor) {
  if (object == null) throw new Error('The vi.spyOn() function could not find an object to spy upon. The first argument must be defined.');
  if (typeof object !== 'object' && typeof object !== 'function') throw new Error('Vitest cannot spy on a primitive value.');
  let owner = object;
  let descriptor;
  while (owner && !(descriptor = getOwnPropertyDescriptor(owner, key))) owner = getPrototypeOf(owner);
  if (!descriptor && !(key in object)) throw new Error(`The property "${String(key)}" is not defined on the ${typeof object}.`);

  const throughGetter = !accessor && descriptor?.value == null && descriptor?.get;
  const original = accessor ? (descriptor?.[accessor] ?? (accessor === 'get' ? () => descriptor?.value ?? object[key] : undefined)) : object[key];
  if (!accessor && typeof original !== 'function') throw new Error(`vi.spyOn() can only spy on a function. Received ${typeof original}.`);
  if (isMockFunction(original)) return original;

  const setExport = exportSetters.get(object)?.[key];
  const put = (value) => {
    if (setExport) return setExport(value), refreshImports();
    const base = {configurable: true, enumerable: descriptor?.enumerable ?? true};
    if (accessor) return void Object.defineProperty(object, key, {...base, get: descriptor?.get, set: descriptor?.set, [accessor]: value});
    if (throughGetter) return void Object.defineProperty(object, key, {...base, get: () => value});
    return void Object.defineProperty(object, key, {...base, writable: true, value});
  };
  const restore = () => {
    deleteFromSet(restores, restore);
    if (setExport) setExport(original), refreshImports();
    else if (owner === object && descriptor) defineProperty(object, key, descriptor);
    else deleteProperty(object, key);
  };
  const label = original?.name || String(key);
  const mock = createMock({name: label, original, restore, defaultName: label});
  try {
    put(mock);
  } catch (error) {
    if (object[Symbol.toStringTag] === 'Module') {
      throw new TypeError(`Cannot spy on export "${String(key)}". Module namespace is not configurable in ESM. See: https://vitest.dev/guide/mocking/modules#mocking-a-module`, {cause: error});
    }
    throw error;
  }
  addToSet(restores, restore);
  return mock;
}

export const clearAllMocks = () => each(called, (mock) => mock.mockClear());
export const resetAllMocks = () => {
  each(called, (mock) => mock.mockReset());
  each(changed, (mock) => mock.mockReset());
};
export const restoreAllMocks = () => [...restores].reverse().forEach((restore) => restore());

// ---- automocking ----

const isPlain = (value) => {
  const tag = Object.prototype.toString.call(value);
  return tag === '[object Object]' || tag === '[object Module]';
};

// A copy with every function replaced by a mock. `keep` calls through to the original.
export function automock(value, keep = false, seen = new Map()) {
  if (seen.has(value)) return seen.get(value);
  if (typeof value === 'function') {
    if (isMockFunction(value)) return value;
    const mock = createMock({name: value.name || 'Mock', implementation: keep ? value : undefined, defaultName: 'vi.fn()'});
    seen.set(value, mock);
    mock.length = value.length;
    if (value.prototype) mockPrototype(mock, value, keep, seen);
    for (const key of ownKeys(value)) if (!SKIPPED.has(key) && !(key in mock && keep)) copyMember(mock, value, key, keep, seen);
    return mock;
  }
  if (Array.isArray(value)) return keep ? value.map((item) => automock(item, keep, seen)) : [];
  if (value === null || typeof value !== 'object' || !isPlain(value)) return value;
  const isModule = value[Symbol.toStringTag] === 'Module';
  const copy = isModule ? {} : Object.create(getPrototypeOf(value));
  seen.set(value, copy);
  for (let at = value; at && at !== Object.prototype; at = isModule ? null : getPrototypeOf(at)) {
    for (const key of ownKeys(at)) {
      if (key === 'constructor' || Object.hasOwn(copy, key) || (typeof key === 'symbol' && isModule)) continue;
      copyMember(copy, at, key, keep, seen, isModule);
    }
  }
  return copy;
}

function copyMember(target, source, key, keep, seen, isModule = false) {
  const descriptor = getOwnPropertyDescriptor(source, key);
  if (!isModule && (descriptor.get || descriptor.set)) {
    const none = () => undefined;
    const {get, set} = descriptor;
    defineProperty(target, key, {configurable: true, enumerable: descriptor.enumerable, get: get && (keep ? get : none), set: set && (keep ? set : none)});
    return;
  }
  defineProperty(target, key, {configurable: true, writable: true, enumerable: descriptor.enumerable, value: automock(isModule ? source[key] : descriptor.value, keep, seen)});
}

// Each instance of a mocked class gets its own method mocks, which also count on the prototype's.
function mockPrototype(mock, original, keep, seen) {
  const methods = mock.prototype;
  const inner = internals.get(mock);
  setPrototypeOf(methods, original.prototype);
  inner.fixedPrototype = true;
  for (let at = original.prototype; at && at !== Object.prototype; at = getPrototypeOf(at)) {
    for (const key of ownKeys(at)) if (key !== 'constructor' && !Object.hasOwn(methods, key)) copyMember(methods, at, key, keep, seen);
  }
  const names = ownKeys(methods).filter((key) => key !== 'constructor' && isMockFunction(getOwnPropertyDescriptor(methods, key).value));
  inner.builders.push((instance) => {
    for (const key of names) {
      const parent = methods[key];
      // A subclass that is not mocked may override the method.
      if (instance[key] !== parent) continue;
      defineProperty(instance, key, {configurable: true, writable: true, enumerable: false, value: createMock({name: parent.name, defaultName: 'vi.fn()', parent})});
    }
  });
}
