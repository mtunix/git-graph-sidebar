import type { FileChange } from '../protocol';

/** A row of a commit's file list in tree layout. */
export type FileTreeEntry =
  | {
      readonly kind: 'folder';
      /** Repository-relative, without a trailing `/`. */
      readonly path: string;
      /** With `compact`, a chain of single-child folders is one row, `src/core`, like the SCM view. */
      readonly name: string;
      readonly depth: number;
    }
  | { readonly kind: 'file'; readonly file: FileChange; readonly depth: number };

interface Folder {
  /** Folders keyed `name/`, so a file and a folder of the same name both stay. */
  readonly children: Map<string, Folder | FileChange>;
}

/** Folders and files in the order of `files`: git lists a folder's paths together, so the tree keeps the review's file order. */
export function fileTree(files: readonly FileChange[], compact: boolean): FileTreeEntry[] {
  const root: Folder = { children: new Map() };
  for (const file of files) {
    const names = file.path.split('/');
    const fileName = names.pop() ?? file.path;
    let folder = root;
    for (const name of names) {
      const child = folder.children.get(`${name}/`);
      if (child !== undefined && isFolder(child)) {
        folder = child;
      } else {
        const created: Folder = { children: new Map() };
        folder.children.set(`${name}/`, created);
        folder = created;
      }
    }
    folder.children.set(fileName, file);
  }
  return entries(root, '', 0, compact);
}

function entries(folder: Folder, parent: string, depth: number, compact: boolean): FileTreeEntry[] {
  return [...folder.children].flatMap(([key, child]): FileTreeEntry[] => {
    if (!isFolder(child)) {
      return [{ kind: 'file', file: child, depth }];
    }
    let name = key.slice(0, -1);
    let compacted = child;
    if (compact) {
      for (let only = soleSubfolder(compacted); only !== undefined; only = soleSubfolder(compacted)) {
        name = `${name}/${only.name}`;
        compacted = only.folder;
      }
    }
    const path = parent + name;
    return [{ kind: 'folder', path, name, depth }, ...entries(compacted, `${path}/`, depth + 1, compact)];
  });
}

function soleSubfolder({ children }: Folder): { readonly name: string; readonly folder: Folder } | undefined {
  const [only, ...rest] = children;
  return only !== undefined && rest.length === 0 && isFolder(only[1]) ? { name: only[0].slice(0, -1), folder: only[1] } : undefined;
}

function isFolder(child: Folder | FileChange): child is Folder {
  return 'children' in child;
}
