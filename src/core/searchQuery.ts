const PREFIX_FIELDS = ['hash', 'author', 'committer', 'msg'] as const;

export type SearchField = 'any' | (typeof PREFIX_FIELDS)[number];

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

/** Throws a SyntaxError for an invalid regular expression. */
export function compileSearchQuery(query: SearchQuery): (commit: SearchCommit) => boolean {
  const termMatchers = query.terms.map((term): ((commit: SearchCommit) => boolean) => {
    const matches = textMatcher(term.text, query);
    const hashMatches = hashPrefixMatcher(term.text, query.regex);
    const msgMatches = (commit: SearchCommit): boolean => matches(commit.subject) || matches(commit.body);
    switch (term.field) {
      case 'hash':
        return (commit) => hashMatches(commit.hash);
      case 'author':
        return (commit) => matches(commit.author);
      case 'committer':
        return (commit) => matches(commit.committer);
      case 'msg':
        return msgMatches;
      case 'any':
        return (commit) =>
          hashMatches(commit.hash) || msgMatches(commit) || matches(commit.author) || matches(commit.committer);
    }
  });
  return (commit) => termMatchers.every((matches) => matches(commit));
}

function textMatcher(text: string, { matchCase, regex }: SearchOptions): (value: string) => boolean {
  if (regex) {
    const pattern = new RegExp(text, matchCase ? '' : 'i');
    return (value) => pattern.test(value);
  }
  if (matchCase) {
    return (value) => value.includes(text);
  }
  const needle = text.toLowerCase();
  return (value) => value.toLowerCase().includes(needle);
}

/** Hex digits have no case; git prints them lowercase. */
function hashPrefixMatcher(text: string, regex: boolean): (hash: string) => boolean {
  if (regex) {
    const pattern = new RegExp(`^(?:${text})`, 'i');
    return (hash) => pattern.test(hash);
  }
  const prefix = text.toLowerCase();
  return (hash) => hash.startsWith(prefix);
}
