/** Prefixes `git log` filters by: pathspec, pickaxe, date range. */
const LOG_PREFIXES = ['path', 'code', 'after', 'before'] as const;
const PREFIX_FIELDS = ['hash', 'author', 'committer', 'msg', ...LOG_PREFIXES] as const;

export type SearchField = 'any' | (typeof PREFIX_FIELDS)[number];
export type LogPrefix = (typeof LOG_PREFIXES)[number];
type TextField = Exclude<SearchField, LogPrefix>;

/** `any` matches a hash prefix, subject, body, author or committer. */
export interface SearchTerm {
  readonly field: SearchField;
  readonly text: string;
}

export interface SearchOptions {
  readonly matchCase: boolean;
  readonly regex: boolean;
}

/** All terms must match. */
export interface SearchQuery extends SearchOptions {
  readonly terms: readonly SearchTerm[];
}

/** One searchable commit record, as read from `git log`. */
export interface SearchCommit {
  readonly hash: string;
  readonly subject: string;
  readonly body: string;
  /** `Name <email>`, like git's own `--author`. */
  readonly author: string;
  readonly committer: string;
}

/** A query split between `git log`, which limits the history it reads, and the core, which matches what it reads. */
export interface CompiledSearch {
  /** `git log` options, then `--` and the pathspecs. */
  readonly logArgs: readonly string[];
  readonly matching: CommitMatching;
}

/** All terms must match. A regex query's terms stay patterns, for a worker thread: one can backtrack for minutes. */
export type CommitMatching =
  | { readonly regex: false; readonly matches: (commit: SearchCommit) => boolean }
  | { readonly regex: true; readonly terms: readonly RegexTerm[] };

/** Matches when one of its patterns matches its field. */
export type RegexTerm = readonly { readonly field: keyof SearchCommit; readonly pattern: RegExp }[];

/** The commit fields each term matches. */
const TERM_FIELDS: Readonly<Record<TextField, readonly (keyof SearchCommit)[]>> = {
  hash: ['hash'],
  author: ['author'],
  committer: ['committer'],
  msg: ['subject', 'body'],
  any: ['hash', 'subject', 'body', 'author', 'committer'],
};

/** Git can't AND two values of a `LogPrefix`. */
export class RepeatedPrefixError extends Error {
  constructor(readonly prefix: LogPrefix) {
    super(`${prefix}: used more than once`);
  }
}

/** An invalid regular expression; `reason` is the engine's, without the pattern. */
export class InvalidRegexError extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}

const PREFIX = new RegExp(`^(${PREFIX_FIELDS.join('|')}):`, 'i');

/** Whitespace separates terms; double quotes group words and keep a prefix literal. */
export function parseSearchQuery(text: string, options: SearchOptions): SearchQuery {
  const terms: SearchTerm[] = [];
  for (const [token] of text.matchAll(/(?:[^\s"]+|"[^"]*"?)+/g)) {
    const prefix = PREFIX.exec(token);
    const name = prefix?.[1]?.toLowerCase();
    const value = (prefix === null ? token : token.slice(prefix[0].length)).replaceAll('"', '');
    if (value !== '') {
      terms.push({ field: PREFIX_FIELDS.find((field) => field === name) ?? 'any', text: value });
    }
  }
  return { terms, ...options };
}

/** The `path:` query for a repository-relative, `/`-separated path; undefined for a `"`, which the query syntax can't hold. */
export function pathSearch(path: string): string | undefined {
  if (path.includes('"')) {
    return undefined;
  }
  // An empty value is no term; git reads `.` as the whole repository.
  const value = path === '' ? '.' : path;
  return /\s/.test(value) ? `path:"${value}"` : `path:${value}`;
}

/** Throws a RepeatedPrefixError or an InvalidRegexError. */
export function compileSearchQuery(query: SearchQuery): CompiledSearch {
  const logTerms = new Map<LogPrefix, string>();
  const textTerms: (SearchTerm & { readonly field: TextField })[] = [];
  for (const { field, text } of query.terms) {
    if (isLogPrefix(field)) {
      if (logTerms.has(field)) {
        throw new RepeatedPrefixError(field);
      }
      logTerms.set(field, text);
    } else {
      textTerms.push({ field, text });
    }
  }
  const logArgs = toLogArgs(logTerms, query);
  if (query.regex) {
    const terms = textTerms.map(({ field, text }): RegexTerm => {
      const pattern = toRegExp(text, query.matchCase ? '' : 'i');
      const hashPattern = toRegExp(`^(?:${text})`, 'i');
      return TERM_FIELDS[field].map((commitField) => ({ field: commitField, pattern: commitField === 'hash' ? hashPattern : pattern }));
    });
    return { logArgs, matching: { regex: true, terms } };
  }
  const termMatchers = textTerms.map(({ field, text }): ((commit: SearchCommit) => boolean) => {
    const matches = textMatcher(text, query.matchCase);
    const hashMatches = hashPrefixMatcher(text);
    return (commit) => TERM_FIELDS[field].some((commitField) => (commitField === 'hash' ? hashMatches : matches)(commit[commitField]));
  });
  return { logArgs, matching: { regex: false, matches: (commit) => termMatchers.every((matches) => matches(commit)) } };
}

function toRegExp(source: string, flags: string): RegExp {
  try {
    return new RegExp(source, flags);
  } catch (error) {
    if (!(error instanceof SyntaxError)) {
      throw error;
    }
    // V8's message: `Invalid regular expression: /<source>/<flags>: <reason>`.
    const separator = error.message.lastIndexOf(': ');
    throw new InvalidRegexError(separator === -1 ? error.message : error.message.slice(separator + 2));
  }
}

function isLogPrefix(field: SearchField): field is LogPrefix {
  return LOG_PREFIXES.some((logPrefix) => logPrefix === field);
}

function toLogArgs(terms: ReadonlyMap<LogPrefix, string>, { matchCase, regex }: SearchOptions): string[] {
  const args: string[] = [];
  const code = terms.get('code');
  if (code !== undefined) {
    args.push(`-S${code}`, ...(regex ? ['--pickaxe-regex'] : []), ...(matchCase ? [] : ['--regexp-ignore-case']));
  }
  const after = terms.get('after');
  if (after !== undefined) {
    args.push(`--since=${startOfDay(after)}`);
  }
  const before = terms.get('before');
  if (before !== undefined) {
    args.push(`--until=${startOfDay(before)}`);
  }
  const path = terms.get('path');
  if (path === undefined) {
    return [...args, '--'];
  }
  // Non-merge commits that changed the path, as with pickaxe. Default simplification hides a change a merge discarded;
  // merges would list wherever their parents differ.
  return [...args, '--full-history', '--no-merges', '--', path];
}

/** Git reads a bare date at the current time of day. */
function startOfDay(date: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? `${date} 00:00` : date;
}

function textMatcher(text: string, matchCase: boolean): (value: string) => boolean {
  if (matchCase) {
    return (value) => value.includes(text);
  }
  const needle = text.toLowerCase();
  return (value) => value.toLowerCase().includes(needle);
}

/** Hex digits have no case; git prints them lowercase. */
function hashPrefixMatcher(text: string): (hash: string) => boolean {
  const prefix = text.toLowerCase();
  return (hash) => hash.startsWith(prefix);
}
