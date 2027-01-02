// desktop/src/renderer/lib/fileTree.ts
//
// Turns the flat listings of the channel info (local folder and channel
// drive) into a tree that mirrors the folder structure on disk.
//
// The listings are flat: an entry of a sub folder is named "sub/photo.png"
// and the folder itself is a separate entry ("sub/"). The drive listing does
// not contain folder entries at all. Both are merged here into one tree, so
// every folder appears exactly once - no matter in how many listings it was
// mentioned.

export interface TreeEntry {
  // The path of the entry, relative to the root of the channel. Directories
  // may end with a slash.
  name: string;
  isDir?: boolean;
  size?: number | null;
  // True when the entry is part of the shared channel content.
  shared?: boolean;
}

// The ownership of an entry: is it part of the shared channel content, only
// on this device, or can it not be told (the channel is stopped)?
export type Ownership = 'shared' | 'local' | 'unknown';

export interface FileTreeNode {
  // The name of this node - one path segment, not the full path.
  name: string;
  // The full path relative to the root, without a leading or trailing slash.
  path: string;
  isDir: boolean;
  size: number | null;
  shared?: boolean;
  children: FileTreeNode[];
  // The number of files below this node (folders included).
  fileCount: number;
  // The number of folders below this node.
  dirCount: number;
  // The summed size of all files below this node.
  totalSize: number;
  // The ownership of this node. It is calculated once when the tree is built,
  // so the render path never has to walk the subtree of a node again.
  ownership?: Ownership;
}

interface InternalNode {
  name: string;
  path: string;
  isDir: boolean;
  size: number | null;
  shared?: boolean;
  children: Map<string, InternalNode>;
}

function normalizePath(name: string): string {
  const raw = String(name || '').replace(/^\/+/, '').replace(/\/+$/, '');
  if (!raw) return '';
  // The path must stay inside the root of the channel: empty and "." segments
  // are dropped and a ".." segment is removed as well, so no entry can point
  // above the root.
  return raw
    .split('/')
    .filter((part) => part && part !== '.' && part !== '..')
    .join('/');
}

function createInternal(name: string, path: string, isDir: boolean): InternalNode {
  return { name, path, isDir, size: null, children: new Map() };
}

// Builds the tree. Entries of the same folder are merged, folders that are
// only mentioned by their children are created on the way.
export function buildFileTree(entries: TreeEntry[]): FileTreeNode[] {
  const roots = new Map<string, InternalNode>();

  const ensureDir = (parent: Map<string, InternalNode>, segment: string, parentPath: string): InternalNode => {
    const path = parentPath ? `${parentPath}/${segment}` : segment;
    let node = parent.get(segment);
    if (!node) {
      node = createInternal(segment, path, true);
      parent.set(segment, node);
    } else if (!node.isDir) {
      // A folder wins over a file with the same name. The node keeps its
      // children and the size of the file is dropped - the size of a folder
      // is aggregated from the entries below it.
      node.isDir = true;
      node.size = null;
    }
    return node;
  };

  for (const entry of entries || []) {
    const raw = String(entry.name || '');
    const isDirEntry = entry.isDir === true || raw.endsWith('/');
    const clean = normalizePath(raw);
    if (!clean) continue;
    const parts = clean.split('/').filter(Boolean);
    if (!parts.length) continue;

    let siblings = roots;
    let parentPath = '';
    // Every segment but the last one is a folder.
    for (let i = 0; i < parts.length - 1; i++) {
      const node = ensureDir(siblings, parts[i], parentPath);
      parentPath = node.path;
      siblings = node.children;
    }

    const leaf = parts[parts.length - 1];
    if (isDirEntry) {
      const dir = ensureDir(siblings, leaf, parentPath);
      dir.isDir = true;
      // The backend knows whether a folder is part of the shared content - the
      // flag belongs to the folder and must not be lost.
      if (typeof entry.shared === 'boolean') dir.shared = entry.shared;
      continue;
    }
    // A file that was already known as a folder stays a folder - that can
    // only happen with a broken listing, but the tree must not lose entries.
    let node = siblings.get(leaf);
    if (!node) {
      node = createInternal(leaf, parentPath ? `${parentPath}/${leaf}` : leaf, false);
      siblings.set(leaf, node);
    } else if (node.isDir) {
      // The folder wins over the file: the entries below the folder stay in
      // the tree and the size of the file is dropped.
      continue;
    }
    node.isDir = false;
    node.size = typeof entry.size === 'number' ? entry.size : null;
    if (typeof entry.shared === 'boolean') node.shared = entry.shared;
  }

  const toPublic = (node: InternalNode): FileTreeNode => {
    const children = Array.from(node.children.values())
      .map(toPublic)
      .sort((a, b) => {
        if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
    let fileCount = 0;
    let dirCount = 0;
    let totalSize = 0;
    for (const child of children) {
      fileCount += child.fileCount;
      dirCount += child.dirCount + (child.isDir ? 1 : 0);
      totalSize += child.totalSize;
    }
    if (!node.isDir) {
      fileCount = 1;
      totalSize = node.size || 0;
    }
    return {
      name: node.name,
      path: node.path,
      isDir: node.isDir,
      size: node.size,
      shared: node.shared,
      children,
      fileCount,
      dirCount,
      totalSize,
    };
  };

  const roots2 = Array.from(roots.values())
    .map(toPublic)
    .sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

  // The ownership of every node is calculated once, bottom-up. Doing it here
  // keeps the render path free of recursive walks - the old implementation
  // walked every subtree again for every node (2^depth calls for a deep tree).
  assignOwnership(roots2);
  return roots2;
}

// Keeps only the entries that match the filter. A folder is kept when its
// name matches, a file when its name or its path matches - that way the
// ancestors of a matching file stay in the tree.
export function filterTreeEntries(entries: TreeEntry[], filter: string): TreeEntry[] {
  const needle = String(filter || '').trim().toLowerCase();
  if (!needle) return entries || [];
  return (entries || []).filter((entry) => {
    const raw = String(entry.name || '').toLowerCase();
    if (raw.includes(needle)) return true;
    const leaf = raw.replace(/\/+$/, '').split('/').pop() || '';
    return leaf.includes(needle);
  });
}

// Counts of a tree: files, folders and their summed size.
export function countTree(nodes: FileTreeNode[]): { fileCount: number; dirCount: number; totalSize: number } {
  let fileCount = 0;
  let dirCount = 0;
  let totalSize = 0;
  for (const node of nodes) {
    if (node.isDir) {
      // A folder counts its own files and folders - the counts of a node
      // already include everything below it.
      fileCount += node.fileCount;
      dirCount += 1 + node.dirCount;
    } else {
      fileCount += 1;
    }
    totalSize += node.totalSize;
  }
  return { fileCount, dirCount, totalSize };
}

// Calculates the ownership of every node of the tree in one bottom-up pass.
// A node that knows its own flag (the backend reported it) keeps it, a file
// without a flag is unknown, and a folder without a flag inherits the
// ownership of its children - a local file wins over a shared one.
function assignOwnership(nodes: FileTreeNode[]): void {
  for (const node of nodes) {
    if (node.children.length) assignOwnership(node.children);
    if (typeof node.shared === 'boolean') {
      node.ownership = node.shared ? 'shared' : 'local';
      continue;
    }
    if (!node.isDir) {
      node.ownership = 'unknown';
      continue;
    }
    let hasLocal = false;
    let hasShared = false;
    for (const child of node.children) {
      if (child.ownership === 'local') hasLocal = true;
      else if (child.ownership === 'shared') hasShared = true;
    }
    node.ownership = hasLocal ? 'local' : hasShared ? 'shared' : 'unknown';
  }
}

// The ownership of a node. The value is taken from the tree when it was built
// by buildFileTree; for a node from somewhere else it is calculated with a
// single memoized pass, so a deep tree cannot explode into 2^depth calls.
export function resolveOwnership(node: FileTreeNode): Ownership {
  if (node.ownership) return node.ownership;

  const memo = new WeakMap<FileTreeNode, Ownership>();
  const visit = (current: FileTreeNode): Ownership => {
    const cached = memo.get(current);
    if (cached) return cached;
    if (typeof current.shared === 'boolean') {
      const own = current.shared ? 'shared' : 'local';
      memo.set(current, own);
      return own;
    }
    if (!current.isDir) {
      memo.set(current, 'unknown');
      return 'unknown';
    }
    let hasLocal = false;
    let hasShared = false;
    for (const child of current.children) {
      const state = visit(child);
      if (state === 'local') hasLocal = true;
      else if (state === 'shared') hasShared = true;
    }
    const own = hasLocal ? 'local' : hasShared ? 'shared' : 'unknown';
    memo.set(current, own);
    return own;
  };

  return visit(node);
}
