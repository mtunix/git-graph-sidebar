// Under vitest, Node runs this source file by type stripping: erasable syntax, type-only imports, and no value
// `import`, so Node reads it as CommonJS without a module type warning.
import type { RegexTerm, SearchCommit } from './searchQuery';

const COMMIT_FIELDS: Readonly<Record<keyof SearchCommit, null>> = { hash: null, subject: null, body: null, author: null, committer: null };

const workerThreads = process.getBuiltinModule('node:worker_threads');
const { parentPort } = workerThreads;
const terms: unknown = workerThreads.workerData;
if (parentPort === null || !isRegexTerms(terms)) {
  throw new Error('Expects the regex terms as worker data');
}
const port = parentPort;

port.on('message', (commits: unknown) => {
  if (!isCommits(commits)) {
    throw new Error('Expects a batch of commits');
  }
  port.postMessage(commits.map((commit) => terms.every((term) => term.some(({ field, pattern }) => pattern.test(commit[field])))));
});

function isRegexTerms(value: unknown): value is RegexTerm[] {
  return (
    Array.isArray(value) &&
    value.every(
      (term: unknown) =>
        Array.isArray(term) &&
        term.every(
          (probe: unknown) =>
            typeof probe === 'object' && probe !== null && 'field' in probe && isCommitField(probe.field) && 'pattern' in probe && probe.pattern instanceof RegExp,
        ),
    )
  );
}

function isCommits(value: unknown): value is SearchCommit[] {
  return (
    Array.isArray(value) &&
    value.every((commit: unknown) => typeof commit === 'object' && commit !== null && Object.keys(COMMIT_FIELDS).every((field) => field in commit && typeof Reflect.get(commit, field) === 'string'))
  );
}

function isCommitField(value: unknown): value is keyof SearchCommit {
  return typeof value === 'string' && Object.hasOwn(COMMIT_FIELDS, value);
}
