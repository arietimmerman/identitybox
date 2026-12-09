// Emit once with TypeScript's semantic decorator metadata, without running diagnostics.
const ts = require('typescript');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
const config = ts.readConfigFile(path.join(root, 'tsconfig.json'), ts.sys.readFile);
const options = ts.convertCompilerOptionsFromJson(config.config.compilerOptions, root).options;
const files = [];
function discover(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) discover(file);
    else if (file.endsWith('.ts')) files.push(file);
  }
}
discover(path.join(root, 'src'));
discover(path.join(root, 'test'));
files.sort();
const hash = crypto.createHash('sha256').update(ts.version + JSON.stringify(options));
hash.update(fs.readFileSync(__filename));
hash.update(fs.readFileSync(path.join(root, '../../package-lock.json')));
for (const file of files) hash.update(file).update(fs.readFileSync(file));
const cache = path.join(process.env.IDENTITYBOX_TEST_CACHE, hash.digest('hex'));
const manifest = path.join(cache, 'index.json');
fs.mkdirSync(cache, { recursive: true });
if (!fs.existsSync(manifest)) {
  const index = {};
  const program = ts.createProgram(files, {
    ...options,
    noEmit: false,
    noCheck: true,
    noEmitOnError: false,
    sourceMap: false,
    declaration: false,
  });
  const result = program.emit(undefined, (name, code, _bom, _error, sources) => {
    if (!name.endsWith('.js') || !sources?.length) return;
    const source = sources[0].fileName;
    const target = path.join(
      cache,
      crypto.createHash('sha256').update(source).digest('hex') + '.cjs',
    );
    fs.writeFileSync(target, code);
    index[source] = target;
  });
  if (result.emitSkipped) throw new Error('TypeScript skipped test compilation');
  fs.writeFileSync(manifest, JSON.stringify(index));
}
fs.copyFileSync(manifest, process.env.IDENTITYBOX_TEST_INDEX);
