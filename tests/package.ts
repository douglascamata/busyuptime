// Loads the packaged app the way the catalog ships it: `busy-cli build` without `--bundle`,
// so `scripts/main.js` imports sibling modules from `scripts/`.
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {posix} from 'node:path';
import {createContext, SourceTextModule} from 'node:vm';

export const APP_ID: string = JSON.parse(readFileSync('src/appmeta/manifest.json', 'utf8')).id;
const ARCHIVE = `dist/${APP_ID}.tgz`;

/** Reads one file from the built package, by its path inside the app folder. */
export function packaged(path: string): Buffer {
  return execFileSync('tar', ['-xOf', ARCHIVE, `${APP_ID}/${path}`]);
}

/** Every packaged script, by its path under `scripts/` (for example `main.js`). */
export const scripts = new Map<string, string>(
  execFileSync('tar', ['-tzf', ARCHIVE], {encoding: 'utf8'})
    .split('\n')
    .filter((name) => name.startsWith(`${APP_ID}/scripts/`) && name.endsWith('.js'))
    .map((name) => [name.slice(`${APP_ID}/scripts/`.length), packaged(name.slice(APP_ID.length + 1)).toString('utf8')]),
);

/**
 * Runs `scripts/main.js` with `globals` as the global object and returns once its top level has run.
 * Each call gets fresh module instances, like a new launch on the bar.
 * Needs `node --experimental-vm-modules`.
 */
export function runApp(globals: object): void {
  const context = createContext(globals);
  const modules = new Map<string, SourceTextModule>();
  const load = (name: string): SourceTextModule => {
    const cached = modules.get(name);
    if (cached) return cached;
    const source = scripts.get(name);
    if (source === undefined) throw new Error(`Package has no scripts/${name}`);
    const module = new SourceTextModule(source, {context, identifier: `scripts/${name}`});
    modules.set(name, module);
    module.linkRequests(module.moduleRequests.map(({specifier}) => {
      if (!specifier.startsWith('./') && !specifier.startsWith('../')) throw new Error(`${name} imports ${specifier}`);
      return load(posix.normalize(posix.join(posix.dirname(name), specifier)));
    }));
    return module;
  };
  const main = load('main.js');
  main.instantiate();
  // Without top-level await the whole graph runs synchronously inside evaluate().
  void main.evaluate().catch(() => {});
  if (main.status === 'errored') throw main.error;
}
