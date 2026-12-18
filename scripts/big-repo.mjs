// node scripts/big-repo.mjs <new dir> [commits=120000]
// The same repository for the same arguments: a main line, interleaved feature branches merged back, octopus and
// criss-cross merges, tags, merged and abandoned branches, an upstream diverged both ways, 2000 files in 100 folders.
// Rare words to search for: "frobnicate" in subjects, "zanzibar" in bodies, `code:needle` in files.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';

const [dir, commitsArg = '120000'] = process.argv.slice(2);
if (dir === undefined || existsSync(dir)) {
  console.error('usage: node scripts/big-repo.mjs <new dir> [commits=120000]');
  process.exit(2);
}
const target = Number(commitsArg);

// mulberry32
let seed = 48;
function random() {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = Math.imul(seed ^ (seed >>> 15), seed | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = (items) => items[Math.floor(random() * items.length)];
const between = (low, high) => low + Math.floor(random() * (high - low + 1));

const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
const git = (...args) => execFileSync('git', args, { cwd: dir, env, encoding: 'utf8' });
execFileSync('git', ['init', '--quiet', '--initial-branch=main', dir], { env });
const fastImport = spawn('git', ['fast-import', '--quiet', '--done'], { cwd: dir, env, stdio: ['pipe', 'inherit', 'inherit'] });

let chunks = [];
let chunkLength = 0;
function flush() {
  fastImport.stdin.write(chunks.join(''));
  chunks = [];
  chunkLength = 0;
}
function write(text) {
  chunks.push(text);
  chunkLength += text.length;
  if (chunkLength > 1 << 20) {
    flush();
  }
}
const data = (text) => `data ${Buffer.byteLength(text)}\n${text}\n`;

const AUTHORS = Array.from({ length: 60 }, (_, i) => `Dev${i} Person${i % 7} <dev${i}@example.com>`);
const WORDS = 'parse render layout lane graph commit branch merge cache index scroll search filter refresh page token buffer stream worker queue config theme badge hover menu tree folder file diff blame review'.split(' ');
const PATHS = [];
for (let area = 0; area < 10; area++) {
  for (let pkg = 0; pkg < 10; pkg++) {
    for (let file = 0; file < 20; file++) {
      PATHS.push(`src/area${area}/pkg${pkg}/${pick(WORDS)}${file}.ts`);
    }
  }
}

let mark = 0;
let clock = 1_500_000_000;
function content(path, n) {
  const lines = [`// ${path}`];
  for (let i = 0; i < 8; i++) {
    lines.push(`export const ${pick(WORDS)}${i} = '${pick(WORDS)} ${pick(WORDS)} ${n}';`);
  }
  if (random() < 0.0005) {
    lines.push(`const needle = 'haystack-${n}';`);
  }
  return `${lines.join('\n')}\n`;
}
function message(kind) {
  const subject = `${kind} ${pick(WORDS)} in ${pick(WORDS)} (${mark})${random() < 0.0008 ? ' frobnicate' : ''}`;
  return random() < 0.3 ? `${subject}\n\n${pick(WORDS)} ${pick(WORDS)} ${pick(WORDS)}${random() < 0.002 ? ' zanzibar' : ''}\n` : `${subject}\n`;
}

/** Returns the commit's mark; `touched` collects the files it writes. */
function commit({ from, merges = [], files = [], kind = 'Change', touched }) {
  mark++;
  clock += between(20, 600);
  const who = pick(AUTHORS);
  write(`commit refs/big-repo/scratch\nmark :${mark}\nauthor ${who} ${clock} +0000\ncommitter ${who} ${clock} +0000\n${data(message(kind))}`);
  if (from !== undefined) {
    write(`from :${from}\n`);
  }
  for (const parent of merges) {
    write(`merge :${parent}\n`);
  }
  for (const [path, text] of files) {
    write(`M 100644 inline ${path}\n${data(text)}`);
    touched?.set(path, text);
  }
  write('\n');
  return mark;
}
const edits = () => Array.from({ length: between(1, 3) }, () => pick(PATHS)).map((path) => [path, content(path, mark)]);

let main = commit({ files: PATHS.map((path) => [path, content(path, 0)]), kind: 'Initial' });
const mainLine = [main];
/** Branched, not merged yet: { id, tip, length, target, touched }. */
const open = [];
/** Done, waiting for an octopus merge. */
const done = [];
/** [ref, mark]. */
const refs = [];
let features = 0;
let mainCommits = 0;

function mergeIntoMain(merged, kind) {
  const files = new Map();
  for (const feature of merged) {
    for (const [path, text] of feature.touched) {
      files.set(path, text);
    }
  }
  main = commit({ from: main, merges: merged.map((feature) => feature.tip), files: [...files], kind });
  mainLine.push(main);
  for (const feature of merged.filter(({ id }) => id % 10 === 0)) {
    refs.push([`refs/heads/feature/f${feature.id}`, feature.tip]);
  }
}

while (mark < target) {
  if (random() < 0.5) {
    main = commit({ from: main, files: edits() });
    mainLine.push(main);
    if (++mainCommits % 1000 === 0) {
      refs.push([`refs/tags/v${mainCommits / 1000}.0`, main]);
    }
    continue;
  }
  if (open.length === 0 || (open.length < 6 && random() < 0.25)) {
    open.push({ id: ++features, tip: main, length: 0, target: between(1, 12), touched: new Map() });
  }
  const feature = pick(open);
  feature.tip = commit({ from: feature.tip, files: edits(), kind: 'Feature', touched: feature.touched });
  if (++feature.length < feature.target) {
    continue;
  }
  open.splice(open.indexOf(feature), 1);
  if (feature.id % 50 === 0) {
    refs.push([`refs/heads/abandoned/a${feature.id}`, feature.tip]);
    continue;
  }
  const partner = feature.id % 97 === 0 ? open.find(({ length }) => length > 0) : undefined;
  if (partner !== undefined) {
    // Criss-cross: each merges the other's tip before both merge into main.
    open.splice(open.indexOf(partner), 1);
    const [featureTip, partnerTip] = [feature.tip, partner.tip];
    feature.tip = commit({ from: featureTip, merges: [partnerTip], kind: 'Criss-cross' });
    partner.tip = commit({ from: partnerTip, merges: [featureTip], kind: 'Criss-cross' });
    mergeIntoMain([feature], 'Merge');
    mergeIntoMain([partner], 'Merge');
  } else if (feature.id % 31 !== 0) {
    mergeIntoMain([feature], 'Merge');
  } else {
    done.push(feature);
    if (done.length >= 3) {
      mergeIntoMain(done.splice(0), 'Octopus');
    }
  }
}
for (const feature of [...open, ...done]) {
  refs.push([`refs/heads/wip/w${feature.id}`, feature.tip]);
}

// origin/main: 30 main-line commits behind main, 5 of its own ahead.
let upstream = mainLine[mainLine.length - 31];
for (let i = 0; i < 5; i++) {
  upstream = commit({ from: upstream, files: edits(), kind: 'Upstream' });
}
refs.push(['refs/heads/main', main], ['refs/remotes/origin/main', upstream]);
for (const [ref, at] of refs.filter(([ref]) => ref.startsWith('refs/heads/feature/')).slice(0, 40)) {
  refs.push([ref.replace('refs/heads/', 'refs/remotes/origin/'), at]);
}
for (const [ref, at] of refs) {
  const release = /^refs\/tags\/(v(\d+)\.0)$/.exec(ref);
  if (release !== null && Number(release[2]) % 5 === 0) {
    clock += 60;
    write(`tag ${release[1]}\nfrom :${at}\ntagger Release Bot <release@example.com> ${clock} +0000\n${data(`Release ${release[1]}\n`)}`);
  } else {
    write(`reset ${ref}\nfrom :${at}\n\n`);
  }
}
write('done\n');
flush();
fastImport.stdin.end();
await new Promise((resolve, reject) => {
  fastImport.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`git fast-import exited with code ${code}`))));
});
git('update-ref', '-d', 'refs/big-repo/scratch');
git('config', 'remote.origin.url', 'https://github.com/example/big.git');
git('config', 'remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*');
git('config', 'branch.main.remote', 'origin');
git('config', 'branch.main.merge', 'refs/heads/main');
git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
git('read-tree', 'main');
git('checkout-index', '--all');
console.log(`${mark} commits, ${refs.length} refs`);
