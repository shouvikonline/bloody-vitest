// Makes the files of a release out of the four programs: each one packed, the npm package, install.sh,
// NOTICES.txt and SHA256SUMS. Publishes nothing.
//
//   node packaging/release.mjs PROGRAMS_DIR OUT_DIR [TAG]
//
// With a TAG, such as v0.1.0, it also checks that everything is ready to be published under it.

import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {gzipSync} from 'node:zlib';

const root = join(import.meta.dirname, '..');
const read = (name) => readFileSync(join(root, name), 'utf8');
const stop = (message) => { console.error(`release.mjs: ${message}`); process.exit(1); };

const [programs, out, tag] = process.argv.slice(2);
if (!out) stop('usage: node packaging/release.mjs PROGRAMS_DIR OUT_DIR [TAG]');
// What `uname` calls each system: the npm package finds its program by that name.
const SYSTEMS = {'macos-arm64': 'Darwin-arm64', 'macos-x64': 'Darwin-x86_64', 'linux-arm64': 'Linux-aarch64', 'linux-x64': 'Linux-x86_64'};

const version = /VERSION: str = "([^"]+)"/.exec(read('src/options.blood'))[1];
if (!read('package.blood').includes(`version: "${version}"`)) stop(`package.blood and src/options.blood differ in their version (${version})`);
const repo = /^repo=(.+)$/m.exec(read('install.sh'))[1];
if (tag) {
  if (tag !== `v${version}`) stop(`the tag is ${tag}, but this is version ${version}`);
  if (repo.startsWith('OWNER/') || read('README.md').includes('OWNER/')) stop('replace OWNER in install.sh and README.md with the GitHub account first');
  if (process.env.GITHUB_REPOSITORY && process.env.GITHUB_REPOSITORY !== repo) stop(`install.sh downloads from ${repo}, but this is ${process.env.GITHUB_REPOSITORY}`);
}

rmSync(out, {recursive: true, force: true});
mkdirSync(out, {recursive: true});
const staged = mkdtempSync(join(tmpdir(), 'bloody-vitest-npm-'));
cpSync(join(root, 'packaging/npm'), staged, {recursive: true});
mkdirSync(join(staged, 'programs'));

for (const [system, uname] of Object.entries(SYSTEMS)) {
  const file = join(programs, `bloody-vitest-${system}`);
  if (!existsSync(file)) stop(`${file} is missing`);
  const program = readFileSync(file);
  if (!program.includes(version)) stop(`${file} is not version ${version}`);
  writeFileSync(join(out, `bloody-vitest-${system}.gz`), gzipSync(program, {level: 9}));
  writeFileSync(join(staged, 'programs', uname), program, {mode: 0o755});
}

const own = ['LICENSE', 'THIRD-PARTY.md', 'LICENSE-vitest', 'LICENSE-playwright'].map((name) => `======== ${name} ========\n\n${read(name).trim()}\n`);
const notices = own.join('\n\n') + readFileSync(join(programs, 'blood-notices.txt'), 'utf8');
writeFileSync(join(out, 'NOTICES.txt'), notices);
writeFileSync(join(staged, 'NOTICES.txt'), notices);
cpSync(join(root, 'LICENSE'), join(staged, 'LICENSE'));
cpSync(join(root, 'install.sh'), join(out, 'install.sh'));

const about = JSON.parse(readFileSync(join(staged, 'package.json'), 'utf8'));
const url = `https://github.com/${repo}`;
writeFileSync(join(staged, 'package.json'), `${JSON.stringify({...about, version, homepage: `${url}#readme`, bugs: `${url}/issues`, repository: {type: 'git', url: `git+${url}.git`}}, null, 2)}\n`);
writeFileSync(join(staged, 'README.md'), readFileSync(join(staged, 'README.md'), 'utf8').replaceAll('REPOSITORY', url));
execFileSync('npm', ['pack', '--silent', '--pack-destination', resolve(out)], {cwd: staged, stdio: ['ignore', 'ignore', 'inherit']});
rmSync(staged, {recursive: true, force: true});

const names = readdirSync(out).sort();
writeFileSync(join(out, 'SHA256SUMS'), names.map((name) => `${createHash('sha256').update(readFileSync(join(out, name))).digest('hex')}  ${name}\n`).join(''));
for (const name of names) console.log(`${(readFileSync(join(out, name)).length / 1e6).toFixed(2).padStart(6)} MB  ${name}`);
