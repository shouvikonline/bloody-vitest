// Keys of a US keyboard, as the DevTools protocol wants them described.

const NAMED = {
  Backspace: 8, Tab: 9, Enter: 13, Pause: 19, CapsLock: 20, Escape: 27, PageUp: 33, PageDown: 34, End: 35, Home: 36, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40,
  PrintScreen: 44, Insert: 45, Delete: 46, ContextMenu: 93, NumLock: 144, ScrollLock: 145
};
const MODIFIERS = {Alt: {bit: 1, keyCode: 18}, Control: {bit: 2, keyCode: 17}, Meta: {bit: 4, keyCode: 91}, Shift: {bit: 8, keyCode: 16}};
const SYMBOLS = {';:': ['Semicolon', 186], '=+': ['Equal', 187], ',<': ['Comma', 188], '-_': ['Minus', 189], '.>': ['Period', 190], '/?': ['Slash', 191], '`~': ['Backquote', 192], '[{': ['BracketLeft', 219], '\\|': ['Backslash', 220], ']}': ['BracketRight', 221], "'\"": ['Quote', 222]};
const SHIFTED = ')!@#$%^&*(';
// What an editor does on macOS is decided by the browser, not by the page's key handlers.
const EDITS = {a: 'selectAll', c: 'copy', v: 'paste', x: 'cut', z: 'undo'};

const byKey = new Map();
const byCode = new Map();
const add = (key, code, keyCode, more = {}) => {
  const entry = {key, code, windowsVirtualKeyCode: keyCode, ...more};
  byKey.set(key, entry);
  if (!byCode.has(code)) byCode.set(code, entry);
};
for (const [key, keyCode] of Object.entries(NAMED)) add(key, key, keyCode, key === 'Enter' ? {text: '\r'} : {});
for (let i = 1; i <= 12; i++) add(`F${i}`, `F${i}`, 111 + i);
for (let i = 0; i < 26; i++) for (const char of [String.fromCharCode(97 + i), String.fromCharCode(65 + i)]) add(char, `Key${String.fromCharCode(65 + i)}`, 65 + i, {text: char});
for (let i = 0; i < 10; i++) for (const char of [String(i), SHIFTED[i]]) add(char, `Digit${i}`, 48 + i, {text: char});
for (const [pair, [code, keyCode]] of Object.entries(SYMBOLS)) for (const char of pair) add(char, code, keyCode, {text: char});
add(' ', 'Space', 32, {text: ' '});
for (const [key, {bit, keyCode}] of Object.entries(MODIFIERS)) {
  add(key, `${key}Left`, keyCode, {bit, location: 1});
  byCode.set(`${key}Right`, {key, code: `${key}Right`, windowsVirtualKeyCode: keyCode, bit, location: 2});
}
byKey.set('AltGraph', byCode.get('AltRight'));
// `{backspace}` is as good as `{Backspace}`.
for (const [key, entry] of [...byKey]) if (key.length > 1 && !byKey.has(key.toLowerCase())) byKey.set(key.toLowerCase(), entry);
byKey.set('\n', byKey.get('Enter')).set('\r', byKey.get('Enter')).set('Space', byKey.get(' '));

export const COMMAND = process.platform === 'darwin' ? 'Meta' : 'Control';
// `[KeyA]` names a place on the keyboard, and means the key that is usually there.
const describe = (key, isCode) => (key === 'ControlOrMeta' ? byKey.get(COMMAND) : isCode ? byKey.get(byCode.get(key)?.key) : (byKey.get(key) ?? byCode.get(key)));

// Presses keys on a page and knows which are down.
export function keyboardFor(send) {
  let modifiers = 0;
  const dispatch = (type, {text, bit, ...key}, more) => send('Input.dispatchKeyEvent', {type, modifiers, ...key, ...more});
  const down = async (name, isCode) => {
    const key = describe(name, isCode);
    if (!key) return isCode ? undefined : send('Input.insertText', {text: name});
    if (key.bit) modifiers |= key.bit;
    const isCommand = modifiers & 6;
    const text = isCommand ? undefined : key.text;
    const edit = modifiers & MODIFIERS[COMMAND].bit ? EDITS[key.key.toLowerCase()] : undefined;
    await dispatch(text ? 'keyDown' : 'rawKeyDown', key, {...(text && {text, unmodifiedText: text}), ...(edit && {commands: [edit]})});
  };
  const up = async (name, isCode) => {
    const key = describe(name, isCode);
    if (!key) return;
    if (key.bit) modifiers &= ~key.bit;
    await dispatch('keyUp', key);
  };
  return {
    get modifiers() {
      return modifiers;
    },
    down, up,
    async play(events) {
      for (const event of events) {
        if (event.insert !== undefined) await send('Input.insertText', {text: event.insert});
        else if (event.press) await down(event.press).then(() => up(event.press));
        else if (event.down !== undefined) await down(event.down, event.isCode);
        else await up(event.up, event.isCode);
      }
    }
  };
}
