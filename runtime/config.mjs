// `vitest/config`, and the program that evaluates a project's config file for the host.

export const defaultInclude = ['**/*.{test,spec}.?(c|m)[jt]s?(x)'];
export const defaultExclude = ['**/node_modules/**', '**/.git/**'];
export const coverageConfigDefaults = {provider: 'v8', enabled: false, exclude: [], reporter: ['text', 'html', 'clover', 'json']};
export const configDefaults = {include: defaultInclude, exclude: defaultExclude, testTimeout: 5000, hookTimeout: 10000, coverage: coverageConfigDefaults};

export const defineConfig = (config) => config;
export const defineProject = defineConfig;
export const defineWorkspace = defineConfig;
export const loadEnv = () => ({});

export function mergeConfig(base, extra) {
  if (typeof extra === 'function') throw new TypeError('Cannot merge config in form of callback');
  const merged = {...base};
  for (const [key, value] of Object.entries(extra ?? {})) {
    if (value === undefined) continue;
    const old = merged[key];
    if (Array.isArray(old) || Array.isArray(value)) merged[key] = [...[old ?? []].flat(), ...[value].flat()];
    else if (old && value && typeof old === 'object' && typeof value === 'object') merged[key] = mergeConfig(old, value);
    else merged[key] = value;
  }
  return merged;
}
