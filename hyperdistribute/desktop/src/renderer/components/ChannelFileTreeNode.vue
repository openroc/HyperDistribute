<!-- desktop/src/renderer/components/ChannelFileTreeNode.vue -->
<!--
  One node of a file tree. The component renders itself recursively, so a
  folder shows its children below its own row.
-->
<template>
  <li class="tree-node">
    <div class="tree-row" :style="{ paddingLeft: `${depth * 16 + 8}px` }">
      <button
        v-if="node.isDir"
        type="button"
        class="btn btn-sm btn-link tree-toggle p-0 me-1"
        :aria-expanded="expanded ? 'true' : 'false'"
        :title="expanded ? t('tree.collapse') : t('tree.expand')"
        @click="toggle"
      >
        <i :class="expanded ? 'bi bi-chevron-down' : 'bi bi-chevron-right'"></i>
      </button>
      <span v-else class="tree-toggle-spacer me-1"></span>

      <i :class="node.isDir ? 'bi bi-folder-fill tree-dir' : 'bi bi-file-earmark tree-file'" class="me-1"></i>
      <span class="tree-name text-break" :class="{ 'tree-name-tree': node.isDir }" :title="node.path">{{ node.name }}</span>

      <span v-if="node.isDir" class="badge bg-secondary ms-2 tree-count">
        {{ node.fileCount === 1 ? t('tree.fileCountOne', { count: node.fileCount }) : t('tree.fileCountMany', { count: node.fileCount }) }}
      </span>
      <span v-if="node.isDir && node.dirCount" class="badge bg-secondary ms-1 tree-count">
        {{ node.dirCount === 1 ? t('tree.folderCountOne', { count: node.dirCount }) : t('tree.folderCountMany', { count: node.dirCount }) }}
      </span>

      <span class="ms-auto text-muted small text-nowrap ms-2">{{ formatBytes(node.isDir ? node.totalSize : node.size) }}</span>

      <span v-if="showOwnership" class="badge ms-2 tree-count" :class="ownershipClass(node)">
        {{ ownershipLabel(node) }}
      </span>

      <button
        v-if="deletable"
        type="button"
        class="btn btn-sm btn-outline-danger ms-2 tree-delete"
        :title="deleteTitle"
        @click="$emit('delete', node)"
      >
        <i class="bi bi-trash"></i>
      </button>
    </div>

    <ul v-if="node.isDir && expanded && node.children.length" class="list-unstyled mb-0">
      <ChannelFileTreeNode
        v-for="child in node.children"
        :key="child.path"
        :node="child"
        :depth="depth + 1"
        :expanded-paths="expandedPaths"
        :deletable="deletable"
        :show-ownership="showOwnership"
        :delete-title="deleteTitle"
        @toggle="$emit('toggle', $event)"
        @delete="$emit('delete', $event)"
      />
    </ul>
    <p v-else-if="node.isDir && expanded" class="tree-empty ms-4 mb-0">{{ t('tree.empty') }}</p>
  </li>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { FileTreeNode } from '../lib/fileTree';
import { resolveOwnership } from '../lib/fileTree';
import { useI18n } from '../lib/i18n';

// The component renders itself recursively - the name is needed for that.
defineOptions({ name: 'ChannelFileTreeNode' });

const { t } = useI18n();

const props = defineProps<{
  node: FileTreeNode;
  depth: number;
  // The paths of the folders that are open. The set is reactive, so the
  // tree can be rebuilt (every few seconds) without losing the state.
  expandedPaths: Set<string>;
  // The local folder can be deleted, the drive content is read only.
  deletable?: boolean;
  showOwnership?: boolean;
  deleteTitle?: string;
}>();

const emit = defineEmits<{
  (e: 'toggle', path: string): void;
  (e: 'delete', node: FileTreeNode): void;
}>();

const expanded = computed(() => props.expandedPaths.has(props.node.path));

function toggle() {
  emit('toggle', props.node.path);
}

function formatBytes(bytes: number | null | undefined) {
  if (bytes === null || bytes === undefined) return '';
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(2) + ' MB';
  return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
}

// The ownership of a local file: shared with the channel, only on this
// device, or unknown (the channel is stopped and cannot tell).
// The tree already carries the ownership of every node - it is calculated
// once when the tree is built, so no subtree is walked again here.
function ownershipLabel(node: FileTreeNode): string {
  const state = node.ownership || resolveOwnership(node);
  if (state === 'shared') return t('tree.ownership.shared');
  if (state === 'local') return t('tree.ownership.local');
  return t('tree.ownership.unknown');
}

function ownershipClass(node: FileTreeNode): string {
  const state = node.ownership || resolveOwnership(node);
  if (state === 'shared') return 'hd-badge-accent';
  if (state === 'local') return 'bg-secondary';
  return 'bg-light text-muted border';
}
</script>

<style scoped>
.tree-node {
  list-style: none;
}

.tree-row {
  display: flex;
  align-items: center;
  gap: 0.15rem;
  padding-top: 2px;
  padding-bottom: 2px;
  padding-right: 0.25rem;
  border-radius: 4px;
}

.tree-row:hover {
  background-color: rgba(255, 255, 255, 0.06);
}

/* The delete button stays quiet until the row is hovered. */
.tree-delete {
  opacity: 0.55;
  transition: opacity 0.12s ease-in-out;
}

.tree-row:hover .tree-delete,
.tree-delete:focus-visible {
  opacity: 1;
}

.tree-toggle {
  width: 1.1rem;
  color: inherit;
  text-decoration: none;
}

.tree-toggle-spacer {
  display: inline-block;
  width: 1.1rem;
}

.tree-name {
  min-width: 0;
}

.tree-name-tree {
  font-weight: 600;
}

/* The icons of the tree are not colored: a folder is a little brighter than
   a file, that is enough to tell them apart. */
.tree-dir {
  color: var(--hd-text);
}

.tree-file {
  color: var(--hd-text-dim);
}

.tree-count {
  font-weight: 500;
}

.tree-empty {
  color: var(--bs-secondary-color, #6c757d);
  font-size: 0.8125rem;
}
</style>
