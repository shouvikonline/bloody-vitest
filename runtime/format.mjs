// Value printing. `pretty` is the snapshot and diff format; `brief` is the one-line form used in
// assertion messages, cut to a width.

const objectToString = Object.prototype.toString;
const SYMBOL_NAME = /^Symbol\((.*)\)(.*)$/;
const PLAIN_KEY = /^[a-z_]\w*$/i;
const ARRAY_TAG = /^\[object (?:Array|ArrayBuffer|DataView|(?:Big)?(?:Float|Int|Uint)\d+(?:Clamped)?Array)\]$/;
export const ASYMMETRIC = Symbol.for('jest.asymmetricMatcher');

const tagOf = (value) => objectToString.call(value);

const PRETTY_DEFAULTS = {
  callToJSON: true,
  compareKeys: undefined,
  escapeRegex: false,
  escapeString: true,
  indent: 2,
  maxDepth: Infinity,
  maxWidth: Infinity,
  min: false,
  printBasicPrototype: true,
  printErrors: false,
  printFunctionName: true,
  quoteKeys: true,
  singleQuote: false,
  serializers: []
};

export function pretty(value, options = {}) {
  const config = {...PRETTY_DEFAULTS, ...options};
  config.step = config.min ? '' : ' '.repeat(config.indent);
  config.inner = options.spacingInner ?? (config.min ? ' ' : '\n');
  config.outer = options.spacingOuter ?? (config.min ? '' : '\n');
  if (config.min && options.printBasicPrototype === undefined) config.printBasicPrototype = false;
  return print(value, config, '', 0, []);
}

function constructorName(value) {
  return (typeof value.constructor === 'function' && value.constructor.name) || 'Object';
}

function print(value, config, pad, depth, seen, jsonDone) {
  for (const serializer of config.serializers) {
    if (!serializer.test(value)) continue;
    if (serializer.serialize) {
      return serializer.serialize(value, config, pad, depth, seen, (child, c, p, d, s) =>
        print(child, c ?? config, p ?? pad, d ?? depth, s ?? seen)
      );
    }
    return serializer.print(
      value,
      (child) => print(child, config, pad, depth, seen),
      (text) => pad + config.step + text.replaceAll('\n', `\n${pad}${config.step}`),
      {edgeSpacing: config.outer, min: config.min, spacing: config.inner},
      {}
    );
  }
  if (value?.$$typeof === ASYMMETRIC) return printAsymmetric(value, config, pad, depth, seen);
  if (isDomNode(value)) return printDom(value, config, pad, depth, seen);
  if (isReact(value)) return printReact(value, config, pad, depth, seen);
  if (COLLECTION.test(value?.constructor?.name)) return printCollection(value, config, pad, depth, seen);
  if (config.printErrors && value instanceof Error) return printErrorFields(value, config, pad, depth, seen);
  return printBasic(value, config) ?? printComplex(value, config, pad, depth, seen, jsonDone);
}

function printBasic(value, config) {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'undefined':
    case 'boolean':
      return String(value);
    case 'number':
      return Object.is(value, -0) ? '-0' : String(value);
    case 'bigint':
      return `${value}n`;
    case 'string': {
      const quote = config.singleQuote ? "'" : '"';
      const text = config.escapeString ? value.replaceAll(config.singleQuote ? /['\\]/g : /["\\]/g, '\\$&') : value;
      return quote + text + quote;
    }
    case 'function':
      return config.printFunctionName ? `[Function ${value.name || 'anonymous'}]` : '[Function]';
    case 'symbol':
      return value.toString().replace(SYMBOL_NAME, 'Symbol($1)');
  }
  const tag = tagOf(value);
  if (tag === '[object WeakMap]') return 'WeakMap {}';
  if (tag === '[object WeakSet]') return 'WeakSet {}';
  if (tag === '[object Date]') return Number.isNaN(+value) ? 'Date { NaN }' : Date.prototype.toISOString.call(value);
  if (tag === '[object Error]' || value instanceof Error) return `[${Error.prototype.toString.call(value)}]`;
  if (tag === '[object RegExp]') {
    const text = RegExp.prototype.toString.call(value);
    return config.escapeRegex ? text.replaceAll(/[$()*+.?[\\\]^{|}]/g, '\\$&') : text;
  }
  return null;
}

function printComplex(value, config, pad, depth, seen, jsonDone) {
  if (seen.includes(value)) return '[Circular]';
  seen = [...seen, value];
  const tooDeep = ++depth > config.maxDepth;
  if (config.callToJSON && !tooDeep && !jsonDone && typeof value.toJSON === 'function') {
    return print(value.toJSON(), config, pad, depth, seen, true);
  }
  const tag = tagOf(value);
  const child = (item, childPad) => print(item, config, childPad, depth, seen);
  if (tag === '[object Arguments]') {
    return tooDeep ? '[Arguments]' : `${config.min ? '' : 'Arguments '}[${list(value, config, pad, child)}]`;
  }
  if (ARRAY_TAG.test(tag)) {
    const name = value.constructor.name;
    if (tooDeep) return `[${name}]`;
    const items = value instanceof ArrayBuffer ? new Int8Array(value) : value instanceof DataView ? new Int8Array(value.buffer, value.byteOffset, value.byteLength) : value;
    return `${!config.printBasicPrototype && name === 'Array' ? '' : `${name} `}[${list(items, config, pad, child)}]`;
  }
  if (tag === '[object Map]') {
    if (tooDeep) return '[Map]';
    const row = ([key, item], childPad) => `${child(key, childPad)} => ${child(item, childPad)}`;
    return `Map {${rows([...value], config, pad, row)}}`;
  }
  if (tag === '[object Set]') return tooDeep ? '[Set]' : `Set {${rows([...value], config, pad, child)}}`;
  const name = constructorName(value);
  if (tooDeep || value === globalThis.window) return `[${name}]`;
  return `${!config.printBasicPrototype && name === 'Object' ? '' : `${name} `}{${properties(value, config, pad, child)}}`;
}

function rows(items, config, pad, print) {
  if (items.length === 0) return '';
  const childPad = pad + config.step;
  let out = config.outer;
  for (let i = 0; i < items.length; i++) {
    out += childPad;
    if (i === config.maxWidth) {
      out += `…(${items.length - i})`;
      break;
    }
    out += print(items[i], childPad, i);
    if (i < items.length - 1) out += `,${config.inner}`;
    else if (!config.min) out += ',';
  }
  return out + config.outer + pad;
}

function list(items, config, pad, child) {
  return rows(Array.from(items, (_, i) => i), config, pad, (i, childPad) => (i in items ? child(items[i], childPad) : ''));
}

function keysOf(value, compareKeys) {
  const keys = Object.keys(value);
  if (compareKeys !== null) keys.sort(compareKeys);
  for (const symbol of Object.getOwnPropertySymbols(value)) {
    if (Object.getOwnPropertyDescriptor(value, symbol).enumerable) keys.push(symbol);
  }
  return keys;
}

function properties(value, config, pad, child, compareKeys = config.compareKeys) {
  return rows(keysOf(value, compareKeys), config, pad, (key, childPad) => {
    const bare = !config.quoteKeys && typeof key === 'string' && key !== '__proto__' && PLAIN_KEY.test(key);
    return `${bare ? key : child(key, childPad)}: ${child(value[key], childPad)}`;
  });
}

function printAsymmetric(matcher, config, pad, depth, seen) {
  const name = matcher.toString();
  const child = (item, childPad) => print(item, config, childPad, depth + 1, seen);
  if (/^Array(?:Not)?Containing$/.test(name)) {
    return depth + 1 > config.maxDepth ? `[${name}]` : `${name} [${list(matcher.sample, config, pad, child)}]`;
  }
  if (/^Object(?:Not)?Containing$/.test(name)) {
    return depth + 1 > config.maxDepth ? `[${name}]` : `${name} {${properties(matcher.sample, config, pad, child)}}`;
  }
  if (/^String(?:Not)?(?:Matching|Containing)$/.test(name)) return `${name} ${print(matcher.sample, config, pad, depth, seen)}`;
  return matcher.toAsymmetricMatcher().replaceAll('\n', `\n${pad}`);
}

function printErrorFields(error, config, pad, depth, seen) {
  if (seen.includes(error)) return '[Circular]';
  seen = [...seen, error];
  const name = error.name !== 'Error' ? error.name : constructorName(error);
  if (++depth > config.maxDepth) return `[${name}]`;
  const {message, cause, ...rest} = error;
  const fields = {message: error.message ?? message};
  if (error.cause !== undefined) fields.cause = error.cause;
  if (error instanceof AggregateError) fields.errors = error.errors;
  Object.assign(fields, rest);
  return `${name} {${properties(fields, config, pad, (item, childPad) => print(item, config, childPad, depth, seen), null)}}`;
}

function isDomNode(value) {
  if (!value || typeof value !== 'object' || !value.constructor?.name) return false;
  const {name} = value.constructor;
  switch (value.nodeType) {
    case 1:
      return /^(?:(?:HTML|SVG)\w*)?Element$/.test(name) || (typeof value.tagName === 'string' && value.tagName.includes('-'));
    case 3:
      return name === 'Text';
    case 8:
      return name === 'Comment';
    case 11:
      return name === 'DocumentFragment';
    default:
      return false;
  }
}

const escapeHtml = (text) => text.replaceAll('<', '&lt;').replaceAll('>', '&gt;');

// `props` are `[name, value]` pairs; `children` are strings or values.
function printMarkup(type, props, children, config, pad, depth, seen, shadow = []) {
  if (++depth > config.maxDepth) return `<${type} … />`;
  const childPad = pad + config.step;
  const prop = ([name, value]) => {
    let text = print(value, config, childPad + (typeof value === 'string' ? '' : config.step), depth, seen);
    if (typeof value !== 'string') text = `{${text.includes('\n') ? config.outer + childPad + config.step + text + config.outer + childPad : text}}`;
    return `${config.inner}${childPad}${name}=${text}`;
  };
  const nested = (items, at) => items.map((c) => config.outer + at + (typeof c === 'string' ? escapeHtml(c) : print(c, config, at, depth, seen))).join('');
  const attributes = props.map(prop).join('');
  const roots = shadow.length > 0 ? `${config.outer}${childPad}#shadow-root${nested(shadow, childPad + config.step)}` : '';
  const body = roots + nested(children, childPad);
  const head = `<${type}${attributes && attributes + config.outer + pad}`;
  return body ? `${head}>${body}${config.outer}${pad}</${type}>` : `${head}${attributes && !config.min ? '' : ' '}/>`;
}

const byName = ([a], [b]) => (a < b ? -1 : 1);

function printDom(node, config, pad, depth, seen) {
  if (node.nodeType === 3) return escapeHtml(node.data);
  if (node.nodeType === 8) return `<!--${escapeHtml(node.data)}-->`;
  const isFragment = node.nodeType === 11;
  // vitest marks elements for itself with test ids like this one.
  const props = isFragment ? [] : [...node.attributes].filter((a) => a.name !== 'data-testid' || !/^__vitest_\d+__$/.test(a.value)).map((a) => [a.name, a.value]).sort(byName);
  return printMarkup(isFragment ? 'DocumentFragment' : node.tagName.toLowerCase(), props, [...node.childNodes], config, pad, depth, seen, config.printShadowRoot === false ? [] : [...(node.shadowRoot?.children ?? [])]);
}

const COLLECTION = /^(?:HTML\w*Collection|NodeList|DOMStringMap|NamedNodeMap)$/;

function printCollection(value, config, pad, depth, seen) {
  const {name} = value.constructor;
  if (++depth > config.maxDepth) return `[${name}]`;
  const child = (item, childPad) => print(item, config, childPad, depth, seen);
  const head = config.min ? '' : `${name} `;
  if (name === 'NamedNodeMap') return `${head}{${properties(Object.fromEntries(Array.from(value, (a) => [a.name, a.value])), config, pad, child)}}`;
  return name === 'DOMStringMap' ? `${head}{${properties({...value}, config, pad, child)}}` : `${head}[${list([...value], config, pad, child)}]`;
}

const REACT = new Set(['react.element', 'react.transitional.element', 'react.test.json'].map((name) => Symbol.for(name)));
const isReact = (value) => value !== null && typeof value === 'object' && REACT.has(value.$$typeof);

function reactName(type) {
  if (typeof type === 'string') return type;
  if (typeof type === 'function') return type.displayName || type.name || 'Unknown';
  if (typeof type === 'symbol') return {'react.fragment': 'React.Fragment', 'react.suspense': 'React.Suspense'}[Symbol.keyFor(type)] ?? 'UNDEFINED';
  const wrapped = (label, inner) => type.displayName || (inner.displayName || inner.name ? `${label}(${inner.displayName || inner.name})` : label);
  switch (type?.$$typeof && Symbol.keyFor(type.$$typeof)) {
    case 'react.forward_ref':
      return wrapped('ForwardRef', type.render);
    case 'react.memo':
      return type.displayName ? `Memo(${type.displayName})` : wrapped('Memo', type.type);
    case 'react.provider':
    case 'react.context':
      return 'Context.Provider';
    case 'react.consumer':
      return 'Context.Consumer';
    default:
      return 'UNDEFINED';
  }
}

function printReact(element, config, pad, depth, seen) {
  const isRendered = element.$$typeof === Symbol.for('react.test.json');
  const props = Object.entries(element.props ?? {}).filter(([name, value]) => value !== undefined && (isRendered || name !== 'children')).sort(byName);
  const children = isRendered ? (element.children ?? []) : [element.props.children].flat(Infinity).filter((child) => child != null && child !== false && child !== '');
  return printMarkup(isRendered ? element.type : reactName(element.type), props, children, config, pad, depth, seen);
}

// ---- brief ----

const CONTROL = /['\\\u0000-\u001f\u007f-\u009f\u00ad\u0600-\u0604\u070f\u17b4\u17b5\u200c-\u200f\u2028-\u202f\u2060-\u206f\ufeff\ufff0-\uffff]/g;
const ESCAPES = {'\b': '\\b', '\t': '\\t', '\n': '\\n', '\f': '\\f', '\r': '\\r', "'": "\\'", '\\': '\\\\'};
const escaped = (char) => ESCAPES[char] ?? `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`;
const ERROR_FIELDS = new Set(['stack', 'line', 'column', 'name', 'message', 'fileName', 'lineNumber', 'columnNumber', 'number', 'description', 'cause']);

function cut(text, width, tail = '…') {
  text = String(text);
  if (tail.length > width && text.length > tail.length) return tail;
  if (text.length > width && text.length > tail.length) {
    let end = width - tail.length;
    if (end > 0 && /[\uD800-\uDBFF]/.test(text[end - 1])) end--;
    return text.slice(0, end) + tail;
  }
  return text;
}

// `budget.room` is shared with `print`, which spends some on a key before its value. What it leaves
// is what the look-ahead at the next item gets, so the cut lands where chai's does.
function briefList(items, budget, print, separator = ', ') {
  const width = budget.room;
  let out = '';
  let peek = '';
  for (let i = 0; i < items.length; i++) {
    const last = i + 1 === items.length;
    const nextToLast = i + 2 === items.length;
    const omitted = `…(${items.length - i})`;
    budget.room = width - out.length - (last ? 0 : separator.length);
    const text = peek || print(items[i], budget) + (last ? '' : separator);
    const next = out.length + text.length;
    if (last && next > width && out.length + omitted.length <= width) return out + omitted;
    if (!last && !nextToLast && next + omitted.length > width) return out + omitted;
    peek = last ? '' : print(items[i + 1], budget) + (nextToLast ? '' : separator);
    if (nextToLast && next + omitted.length > width && next + peek.length > width) return out + omitted;
    out += text;
    if (!last && !nextToLast && next + peek.length >= width) return `${out}…(${items.length - i - 1})`;
  }
  return out;
}

function briefNumber(value, width) {
  if (value === 0) return 1 / value > 0 ? '+0' : '-0';
  return Number.isFinite(value) ? cut(value, width) : String(value);
}

function briefValue(value, width, seen) {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'undefined':
    case 'boolean':
      return String(value);
    case 'number':
      return briefNumber(value, width);
    case 'bigint': {
      const digits = cut(value, width - 1);
      return digits === '…' ? digits : `${digits}n`;
    }
    case 'string':
      return `'${cut(value.replace(CONTROL, escaped), width - 2)}'`;
    case 'symbol':
      return value.description ? `Symbol(${value.description})` : 'Symbol()';
    case 'function': {
      const kind = value[Symbol.toStringTag] || 'Function';
      return value.name ? `[${kind} ${cut(value.name, width - 11)}]` : `[${kind}]`;
    }
  }
  if (value.$$typeof === ASYMMETRIC) {
    const text = pretty(value, {min: true});
    return text.length <= width ? text : `${value.toString()}{…}`;
  }
  const child = (item, budget) => briefValue(item, budget.room, seen);
  const pair = ([key, item], budget) => {
    budget.room -= 2;
    const name = typeof key === 'symbol' ? `[${briefValue(key, budget.room, seen)}]` : /^[a-z_]\w*$/i.test(key) ? key : `'${JSON.stringify(key).slice(1, -1).replace(/'/g, "\\'").replace(/\\"/g, '"')}'`;
    budget.room -= name.length;
    return `${name}: ${child(item, budget)}`;
  };
  const tag = tagOf(value);
  if (Array.isArray(value)) {
    const extra = Object.keys(value).slice(value.length);
    if (value.length + extra.length === 0) return '[]';
    const budget = {room: width - 4};
    const items = briefList(value, budget, child);
    budget.room = width - 4 - items.length;
    const more = extra.length > 0 ? briefList(extra.map((key) => [key, value[key]]), budget, pair) : '';
    return `[ ${items}${more ? `, ${more}` : ''} ]`;
  }
  if (tag === '[object Date]') return Number.isNaN(+value) ? 'Invalid Date' : cut(value.toJSON(), width);
  if (tag === '[object RegExp]') return `/${cut(value.source, width - (2 + value.flags.length))}/${value.flags}`;
  if (tag === '[object Map]') {
    const entry = ([key, item], budget) => {
      budget.room -= 4;
      const name = child(key, budget);
      budget.room -= name.length;
      return `${name} => ${child(item, budget)}`;
    };
    return value.size === 0 ? 'Map{}' : `Map{ ${briefList([...value], {room: width - 7}, entry)} }`;
  }
  if (tag === '[object Set]') return value.size === 0 ? 'Set{}' : `Set{ ${briefList([...value], {room: width - 7}, child)} }`;
  if (tag === '[object Promise]') return 'Promise{…}';
  if (tag === '[object Arguments]') return value.length === 0 ? 'Arguments[]' : `Arguments[ ${briefList(value, {room: width - 13}, child)} ]`;
  if (tag === '[object WeakSet]' || tag === '[object WeakMap]') return `${tag.slice(8, -1)}{…}`;
  if (ArrayBuffer.isView(value) && !(value instanceof DataView)) {
    const name = value instanceof Buffer ? 'Buffer' : value.constructor.name;
    return value.length === 0 ? `${name}[]` : `${name}[ ${briefList([...value], {room: width - name.length - 4}, (n, budget) => cut(n, budget.room))} ]`;
  }
  if (isDomNode(value)) return cut(pretty(value, {min: true}), width);
  if (seen.includes(value)) return '[Circular]';
  seen.push(value);
  try {
    if (value instanceof Error) {
      const fields = Object.getOwnPropertyNames(value).filter((key) => !ERROR_FIELDS.has(key));
      const name = String(value.name);
      const message = value.message ? `: ${cut(value.message, width - name.length)}` : '';
      const body = briefList(fields.map((key) => [key, value[key]]), {room: width - name.length - message.length - 5}, pair);
      return `${name}${message}${body ? ` { ${body} }` : ''}`;
    }
    const isPlain = !value.constructor || value.constructor === Object || typeof value.constructor !== 'function';
    const name = isPlain ? '' : value[Symbol.toStringTag] || value.constructor.name || '<Anonymous Class>';
    const names = Object.getOwnPropertyNames(value);
    const symbols = Object.getOwnPropertySymbols(value);
    if (names.length + symbols.length === 0) return `${name}{}`;
    const budget = {room: width - name.length - 4};
    const body = briefList(names.map((key) => [key, value[key]]), budget, pair);
    const extra = briefList(symbols.map((key) => [key, value[key]]), budget, pair);
    return `${name}{ ${body}${body && extra ? ', ' : ''}${extra} }`;
  } finally {
    seen.pop();
  }
}

export function brief(value, width = Infinity) {
  return briefValue(value, width, []);
}

// The `#{this}` / `#{exp}` form: past the width, containers collapse to a summary.
export function display(value, width = 40) {
  const text = brief(value, width);
  if (text.length < width) return text;
  if (typeof value === 'function') return value.name ? `[Function: ${value.name}]` : '[Function]';
  if (Array.isArray(value)) return `[ Array(${value.length}) ]`;
  if (tagOf(value) === '[object Object]' && value.$$typeof !== ASYMMETRIC) {
    const keys = Object.keys(value);
    return `{ Object (${keys.length > 2 ? `${keys.slice(0, 2).join(', ')}, ...` : keys.join(', ')}) }`;
  }
  return text;
}

// The title form used by `%o` and `$name` in parameterised tests.
export function inline(value, width = 0) {
  const options = {min: true, singleQuote: true, quoteKeys: false, spacingInner: ' ', spacingOuter: ' ', printBasicPrototype: false, compareKeys: null, escapeString: false, maxDepth: 10};
  let text = pretty(value, options);
  if (width === 0 || text.length <= width) return text;
  if (typeof value === 'string') return `'${text.slice(1, width - 1)}…'`;
  for (let depth = 5; depth >= 1 && text.length > width; depth = depth >> 1) text = pretty(value, {...options, maxDepth: depth});
  for (let items = width; items >= 0 && text.length > width; items--) text = pretty(value, {...options, maxDepth: 1, maxWidth: items});
  return text;
}

export function clip(text, width) {
  return width === 0 || text.length <= width ? text : `${text.slice(0, width - 1)}…`;
}

const DIRECTIVE = /%[sdjifoOc%]/g;

export function formatTitle(template, items, index, width) {
  if (template.includes('%#') || template.includes('%$')) {
    template = template.replace(/%%/g, '\0').replace(/%#/g, String(index)).replace(/%\$/g, String(index + 1)).replace(/\0/g, '%%');
  }
  const first = items[0];
  const isObject = first !== null && typeof first === 'object' && !Array.isArray(first);
  const fields = (text) =>
    text.replace(/\$([$\p{ID_Continue}.]+)/gu, (whole, path) => {
      const isIndex = /^\d+$/.test(path);
      if (!isObject && !isIndex) return whole;
      const fallback = isIndex ? items[path] : undefined;
      const value = isObject ? (readPath(first, path) ?? fallback) : fallback;
      return typeof value === 'string' ? clip(value, width) : inline(value, width);
    });
  const count = template.split('%').length - 1;
  let out = '';
  let last = 0;
  let used = 0;
  for (const match of template.matchAll(DIRECTIVE)) {
    out += fields(template.slice(last, match.index));
    last = match.index + match[0].length;
    out += used < count ? directive(match[0], items, used++, width) : match[0];
  }
  return out + fields(template.slice(last));
}

function readPath(object, path) {
  if (Object.hasOwn(object, path)) return object[path];
  return path.split('.').reduce((value, key) => value?.[key], object);
}

function directive(kind, items, index, width) {
  if (kind === '%%') return '%';
  const value = items[index];
  switch (kind) {
    case '%s':
      if (typeof value === 'bigint') return `${value}n`;
      if (Object.is(value, -0)) return '-0';
      if (typeof value === 'object' && value !== null) return typeof value.toString === 'function' && value.toString !== objectToString ? value.toString() : inline(value, width);
      return String(value);
    case '%d':
      return typeof value === 'bigint' ? `${value}n` : typeof value === 'symbol' ? 'NaN' : Object.is(value, -0) ? '-0' : String(Number(value));
    case '%i':
      return typeof value === 'bigint' ? `${value}n` : String(Number.parseInt(String(value)));
    case '%f':
      return Object.is(value, -0) ? '-0' : String(Number.parseFloat(String(value)));
    case '%j':
      return JSON.stringify(value);
    case '%c':
      return '';
    default:
      return inline(value, width);
  }
}
