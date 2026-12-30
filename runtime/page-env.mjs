// `env.mjs` for a page, whose window is already there.

const FLAGS = new Set(['DEV', 'PROD', 'SSR']);

export function setEnv(name, value) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = FLAGS.has(name) ? (value ? '1' : '') : String(value);
}

export const metaEnv = new Proxy(process.env, {
  get: (env, key) => (typeof key === 'string' && FLAGS.has(key) ? Boolean(env[key]) : env[key]),
  set: (_, key, value) => (setEnv(key, value), true)
});

export const environmentOf = () => ({name: 'browser'});
export const setUpEnvironment = async () => () => {};
