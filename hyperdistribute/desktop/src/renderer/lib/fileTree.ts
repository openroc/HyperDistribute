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
  return String(name || '').replace(/^\/+/, '').replace(/\/+$/, '');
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
      continue;
    }
    // A file that was already known as a folder stays a folder - that can
    // only happen with a broken listing, but the tree must not lose entries.
    let node = siblings.get(leaf);
    if (!node) {
      node = createInternal(leaf, parentPath ? `${parentPath}/${leaf}` : leaf, false);
      siblings.set(leaf, node);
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

  return Array.from(roots.values())
    .map(toPublic)
    .sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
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

// The ownership of an entry: is it part of the shared channel content, only
// on this device, or can it not be told (the channel is stopped)?
export type Ownership = 'shared' | 'local' | 'unknown';

export function resolveOwnership(node: FileTreeNode): Ownership {
  // The backend knows the answer for every entry it reported.
  if (typeof node.shared === 'boolean') return node.shared ? 'shared' : 'local';
  if (!node.isDir) return 'unknown';
  // A folder that was only created on the way to a file has no own flag -
  // its children decide.
  let hasLocal = false;
  let hasShared = false;
  const walk = (nodes: FileTreeNode[]) => {
    for (const child of nodes) {
      const state = resolveOwnership(child);
      if (state === 'local') hasLocal = true;
      else if (state === 'shared') hasShared = true;
      walk(child.children);
    }
  };
  walk(node.children);
  if (hasLocal) return 'local';
  if (hasShared) return 'shared';
  return 'unknown';
}
