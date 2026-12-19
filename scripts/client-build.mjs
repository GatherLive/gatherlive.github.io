import {build, transform} from 'esbuild';
import {cp, mkdir, readFile, readdir, stat, writeFile} from 'node:fs/promises';
import {resolve, relative, posix} from 'node:path';
import {projectRoot} from './config.mjs';

export const clientRoot = resolve(projectRoot, 'src/client');
const avatarModules = 'features/avatars/providers';
const avatarRoot = resolve(clientRoot, avatarModules);
const avatarEntry = resolve(avatarRoot, 'browser.ts');
const avatarLicenses = {
  'DiceBear.txt': '@dicebear/core/LICENSE',
  'DiceBear-styles.md': '@dicebear/styles/LICENSE.md',
  'Multiavatar.txt': '@multiavatar/multiavatar/LICENSE',
  'Boring-Avatars.txt': 'boring-avatars/LICENSE',
  'React.txt': 'react/LICENSE',
  'React-DOM.txt': 'react-dom/LICENSE'
};

function buildAvatarProviders(outdir, write = true) {
  return build({
    entryPoints: [avatarEntry], outbase: clientRoot, outdir,
    format: 'esm', platform: 'browser', target: 'es2022', bundle: true, splitting: true,
    chunkNames: `${avatarModules}/parts/[name]-[hash]`,
    // Some npm entrypoints use NODE_ENV to select their browser-compatible production code.
    define: {'process.env.NODE_ENV': '"production"'}, minify: true, legalComments: 'inline',
    logLevel: 'warning', write
  });
}

let developmentAvatars;
async function developmentAvatarAsset(name) {
  const outdir = resolve(projectRoot, '.local/avatar-assets');
  const sources = [...await clientFiles(avatarRoot), resolve(projectRoot, 'src/shared/avatars/profile.ts')];
  const revision = (await Promise.all(sources.map(source => stat(source)))).map(info => info.mtimeMs).join(':');
  if (developmentAvatars?.revision !== revision) {
    const assets = buildAvatarProviders(outdir, false).then(result => new Map(result.outputFiles.map(file =>
      [relative(outdir, file.path), file.text])));
    developmentAvatars = {revision, assets};
  }
  try { return (await developmentAvatars.assets).get(name) ?? null; }
  catch (error) { developmentAvatars = null; throw error; }
}

async function clientFiles(directory = clientRoot) {
  const files = [];
  for (const entry of await readdir(directory, {withFileTypes: true})) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) files.push(...await clientFiles(path));
    else if (entry.isFile()) files.push(path);
  }
  return files;
}

function rebaseStyles(source, name) {
  return source.replace(/url\(\s*(['"]?)([^)'"\s]+)\1\s*\)/g, (match, quote, url) => {
    if (/^(?:[a-z]+:|\/|#)/i.test(url)) return match;
    const target = posix.normalize(posix.join(posix.dirname(name), url));
    return 'url(' + quote + './' + target + quote + ')';
  });
}

async function inlineStyles(name, stack = []) {
  if (stack.includes(name)) throw new Error('Circular stylesheet import: ' + name);
  const source = await readFile(resolve(clientRoot, name), 'utf8');
  const imports = [...source.matchAll(/@import\s+(?:url\(\s*)?['"](\.[^'"]+\.css)['"]\s*\)?\s*;/g)];
  let combined = '', offset = 0;
  for (const match of imports) {
    combined += rebaseStyles(source.slice(offset, match.index), name);
    const target = posix.normalize(posix.join(posix.dirname(name), match[1]));
    if (target.startsWith('../') || target.startsWith('/')) throw new Error('Stylesheet import leaves public assets.');
    combined += await inlineStyles(target, [...stack, name]);
    offset = match.index + match[0].length;
  }
  return combined + rebaseStyles(source.slice(offset), name);
}

// Bundle and minify production client code with hashed lazy chunks; keep TS sources in src/.
export async function buildClient(output) {
  await build({
    entryPoints: [resolve(clientRoot, 'app.ts')],
    outdir: output,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    bundle: true,
    splitting: true,
    minify: true,
    legalComments: 'inline',
    chunkNames: 'chunks/[hash]',
    // Some npm entrypoints use NODE_ENV to select their browser-compatible production code.
    define: {'process.env.NODE_ENV': '"production"'},
    logLevel: 'warning'
  });
  const licenseDirectory = resolve(output, 'vendor/avatar-licenses');
  await mkdir(licenseDirectory, {recursive: true});
  await Promise.all(Object.entries(avatarLicenses).map(([filename, source]) =>
    cp(resolve(projectRoot, 'node_modules', source), resolve(licenseDirectory, filename))));
  const mainCss = (await transform(await inlineStyles('styles.css'), {loader: 'css', minify: true})).code;
  await writeFile(resolve(output, 'styles.css'), mainCss);
  const resultsCss = (await transform(await inlineStyles('features/results/styles.css'), {loader: 'css', minify: true})).code;
  await writeFile(resolve(output, 'results.css'), resultsCss);
}

// Transform the requested module in development so edits appear on refresh.
export async function clientAsset(pathname) {
  const name = pathname === '/' ? 'index.html' : pathname.replace(/^\//, '');
  if (!/\.(?:js|css)$/.test(name)) return null;
  if (name.startsWith(avatarModules + '/')) {
    const file = name.slice(avatarModules.length + 1);
    return /^(?:browser|parts\/[a-z\d.-]+)\.js$/i.test(file) ? developmentAvatarAsset(name) : null;
  }
  const path = resolve(clientRoot, name.replace(/\.js$/, '.ts'));
  if (!path.startsWith(clientRoot + '/')) return null;
  let source;
  try { source = await readFile(path, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  if (name.endsWith('.css')) return source;
  return (await transform(source, {loader: 'ts', format: 'esm', target: 'es2022', sourcefile: name})).code;
}
