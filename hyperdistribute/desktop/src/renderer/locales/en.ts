// desktop/src/renderer/locales/en.ts
//
// The English texts of the interface.
//
// The keys are flat and grouped by a prefix that names the part of the app
// the text belongs to. The Chinese dictionary (zh-CN.ts) must have exactly
// the same keys - a script in the repository checks that.
//
// Placeholders are written as {name} and are filled by t(key, params).

export const en: Record<string, string> = {
  // ---------------------------------------------------------------------------
  // The navigation bar
  // ---------------------------------------------------------------------------
  'app.nav.channels': 'Channels',
  'app.nav.about': 'About',
  'app.nav.settings': 'Settings',
  'app.window.minimize': 'Minimize',
  'app.window.maximize': 'Maximize',
  'app.window.close': 'Close',

  // ---------------------------------------------------------------------------
  // Texts that are used in more than one place
  // ---------------------------------------------------------------------------
  'common.cancel': 'Cancel',
  'common.confirm': 'Confirm',
  'common.close': 'Close',
  'common.save': 'Save',
  'common.create': 'Create',
  'common.join': 'Join',
  'common.clear': 'Clear',
  'common.browse': 'Browse',
  'common.open': 'Open',
  'common.copy': 'Copy',
  'common.refresh': 'Refresh',
  'common.loadMore': 'Load more',
  'common.expandAll': 'Expand all',
  'common.collapseAll': 'Collapse all',
  'common.channelId': 'Channel ID',
  'common.folderPath': 'Folder path',
  'common.storagePath': 'Storage path',
  'common.unknownError': 'Unknown error',

  // ---------------------------------------------------------------------------
  // The state and the role of a channel
  // ---------------------------------------------------------------------------
  'status.running': 'Running',
  'status.stopped': 'Stopped',
  'status.starting': 'Starting',
  'status.stopping': 'Stopping',
  'role.writer': 'writer',
  'role.reader': 'reader',

  // ---------------------------------------------------------------------------
  // The overview page
  // ---------------------------------------------------------------------------
  'home.title': 'Channels',
  'home.subtitle': 'Peer-to-peer channels that are synchronized on this device',
  'home.create': 'Create Channel',
  'home.join': 'Join Channel',
  'home.stat.channels': 'Channels',
  'home.stat.running': 'Running',
  'home.stat.writers': 'Writers',
  'home.stat.readers': 'Readers',
  'home.group.writer': 'Writer channels',
  'home.group.reader': 'Reader channels',
  'home.empty.title': 'No channels yet',
  'home.empty.text': 'Create a channel to share a local folder, or join an existing one with its channel ID.',

  // ---------------------------------------------------------------------------
  // The card of a channel
  // ---------------------------------------------------------------------------
  'card.action.rename': 'Rename channel',
  'card.action.copyId': 'Copy ID',
  'card.action.editDescription': 'Edit description',
  'card.metric.size': 'Size',
  'card.metric.version': 'Version',
  'card.metric.peers': 'Peers',
  'card.metric.uptime': 'Uptime',
  'card.peersHint': 'The peers that are connected to this channel right now.',
  'card.description.empty': 'No description yet',
  'card.action.start': 'Start',
  'card.action.stop': 'Stop',
  'card.action.info': 'Info',
  'card.action.history': 'History',
  'card.action.leave': 'Leave',
  'card.action.delete': 'Delete',

  // ---------------------------------------------------------------------------
  // The lookup of the DHT
  // ---------------------------------------------------------------------------
  'discovery.label.idle': 'idle',
  'discovery.label.searching': 'searching',
  'discovery.label.ready': 'ready',
  'discovery.label.failed': 'failed',
  'discovery.label.timeout': 'timeout',
  'discovery.note.connectedFailed': 'Connected to {peers} peer(s), but the DHT lookup failed.',
  'discovery.note.connectedFailedWithError': 'Connected to {peers} peer(s), but the DHT lookup failed: {error}',
  'discovery.note.noPeersWithError': 'No peers found yet - the DHT lookup failed: {error}',
  'discovery.note.foundNone': 'The DHT found {found} peer(s), but none of them is connected yet (lookup: {state}).',
  'discovery.note.searching': 'No peers found yet - the DHT lookup is still running.',
  'discovery.note.timeout': 'No peers found yet - the DHT lookup did not answer in time.',
  'discovery.note.failed': 'No peers found yet - the DHT lookup failed.',
  'discovery.note.idle': 'No peers found yet - the channel is waiting for the DHT.',
  'discovery.note.answeredNobody': 'No peers found yet - the DHT answered, but it found nobody yet.',
  'discovery.note.again': 'The DHT lookup was repeated {times} time(s).',

  // ---------------------------------------------------------------------------
  // The units of the formatted values
  // ---------------------------------------------------------------------------
  'format.minutes': '{value} min',
  'format.hours': '{value} h {rest} min',
  'format.days': '{value} d {rest} h',

  // ---------------------------------------------------------------------------
  // The dialogs that create and join a channel
  // ---------------------------------------------------------------------------
  'form.create.title': 'Create Channel',
  'form.create.name': 'Channel Name',
  'form.create.namePlaceholder': 'my-channel',
  'form.create.description': 'Description',
  'form.create.descriptionPlaceholder': 'Optional - a short note that tells this channel apart',
  'form.create.folder': 'Local Data Folder',
  'form.create.folderPlaceholder': 'Leave empty for default or click Browse',
  'form.join.title': 'Join Channel',
  'form.join.id': 'Channel ID',
  'form.join.idPlaceholder': 'asd8fua9sdfadf...',
  'form.join.description': 'Description',
  'form.join.descriptionPlaceholder': 'Optional - a short note that tells this channel apart',
  'form.join.folder': 'Local Data Folder',
  'form.join.folderPlaceholder': 'Directory for synchronized data',

  // ---------------------------------------------------------------------------
  // The editors of the name and of the description
  // ---------------------------------------------------------------------------
  'edit.description.title': 'Channel Description',
  'edit.description.channel': 'Channel',
  'edit.description.label': 'Description',
  'edit.description.placeholder': 'A short note that tells this channel apart from the others',
  'edit.rename.title': 'Rename Channel',
  'edit.rename.channel': 'Channel',
  'edit.rename.label': 'New name',
  'edit.rename.placeholder': 'The new name of this channel',
  'edit.rename.hint': 'The name is only a label. The channel ID, its storage and its local folder do not change.',

  // ---------------------------------------------------------------------------
  // The version history
  // ---------------------------------------------------------------------------
  'history.title': 'Version History',
  'history.current': 'current: v{version}',
  'history.loading': 'Reading the version history...',
  'history.versions': 'Versions',
  'history.older': 'Older versions exist that are not shown. The history shows the last {limit} versions.',
  'history.currentBadge': 'current',
  'history.files': '{count} files',
  'history.added': '+{count} added',
  'history.removed': '-{count} removed',
  'history.changed': '{count} changed',
  'history.noChange': 'no change',
  'history.version': 'Version',
  'history.previewLoading': 'Reading the version...',
  'history.previewFilesCount': '{count}',
  'history.previewFiles': 'files in this version.',
  'history.currentAt': 'The channel is currently at version {version}.',
  'history.gone': 'Gone after the rollback ({count})',
  'history.back': 'Back with the rollback ({count})',
  'history.olderContent': 'Older content again ({count})',
  'history.localOnly': 'Only in the local folder, deleted as well ({count})',
  'history.filesOfVersion': 'Files of this version ({count})',
  'history.rollbackWarning': 'A rollback is not a cleanup: everything written after the chosen version is gone for everyone.',
  'history.rollbackTo': 'Roll back to v{version}',
  'history.error.read': 'The version history could not be read.',
  'history.error.readVersion': 'The version could not be read.',

  // ---------------------------------------------------------------------------
  // The information of a channel
  // ---------------------------------------------------------------------------
  'info.title': 'Channel Info',
  'info.subtitle': 'Hyperdrive channel',
  'info.metric.localSize': 'Local size',
  'info.metric.uptime': 'Uptime',
  'info.metric.driveVersion': 'Drive version',
  'info.metric.peers': 'Peers',
  'info.metric.discovered': 'Discovered',
  'info.metric.discovery': 'Discovery',
  'info.peersHint': 'The peers that are connected to this channel right now.',
  'info.discoveredHint': 'The peers the DHT announced for this channel - connected or not.',
  'info.discoveryHint': 'The state of the DHT lookup for this channel.',
  'info.section.id': 'Channel ID',
  'info.section.idHint': 'Share this ID with the peers that should join this channel.',
  'info.section.localFolder': 'Local folder',
  'info.section.localFolderNote': '(this device)',
  'info.section.storage': 'Local channel storage',
  'info.section.storageNote': '(copy of the channel data on this device)',
  'info.section.how': 'How this channel works',
  'info.how.writer': 'The writer uploads every file of the local folder into the channel. Deleting a shared file removes it from the channel - for this device and for every peer that syncs it.',
  'info.how.reader': 'A reader downloads the channel content into the local folder. Local changes are never shared and are overwritten by the next sync.',
  'info.panel.shared': 'Shared content (channel drive)',
  'info.panel.local': 'Local files on this device',
  'info.filter.shared': 'Filter shared content',
  'info.filter.local': 'Filter local files',
  'info.drive.emptyFailed': 'The channel drive could not be read completely - the ownership of the local files cannot be shown.',
  'info.drive.emptyNotAvailable': 'The drive is only available while the channel is running.',
  'info.drive.empty': 'The channel drive is empty.',
  'info.drive.truncated': 'Showing the first {shown} entries of the drive ({total} files in total).',
  'info.local.noMatch': 'No file matches the filter.',
  'info.local.empty': 'This folder is empty.',
  'info.local.truncated': 'Showing the first {shown} of {total} entries ({files} files in total).',
  'info.restore.button': 'Restore from drive',
  'info.restore.hintNotAvailable': 'The channel drive is only available while the channel is running.',
  'info.restore.hintRepair': 'Puts the local folder of this channel back to the state of the channel drive. The channel waits for this before it writes again.',
  'info.restore.hintDownload': 'Downloads the shared content of the channel into the local folder of this device.',
  'info.count.files': '{count} files',
  'info.count.ofFiles': '{count} of {total} files',
  'info.count.filesFolders': '{files} files, {folders} folders',
  'info.count.driveUnavailable': 'drive not available',
  'info.count.couldNotRead': 'could not be read',
  'info.delete.hint.writerFolder': 'Deletes the folder and everything inside it from the channel - every peer that syncs this channel loses the content as well.',
  'info.delete.hint.writerFile': 'Deletes the {what} from the channel - every peer that syncs this channel loses it as well.',
  'info.delete.hint.readerShared': 'Removes only the local copy of the {what}{inside}. It belongs to the channel and comes back with the next sync.',
  'info.delete.hint.readerLocal': 'Removes only the local copy of the {what}{inside} on this device.',
  'info.error.load': 'Could not load the channel information: {error}',
  'info.error.notExist': 'This channel does not exist any more.',
  'info.file': 'file',
  'info.folder': 'folder',
  'info.andInside': ' and everything inside it',

  // ---------------------------------------------------------------------------
  // The file tree
  // ---------------------------------------------------------------------------
  'tree.expand': 'Expand',
  'tree.collapse': 'Collapse',
  'tree.fileCountOne': '{count} file',
  'tree.fileCountMany': '{count} files',
  'tree.folderCountOne': '{count} folder',
  'tree.folderCountMany': '{count} folders',
  'tree.empty': 'Empty folder',
  'tree.ownership.shared': 'shared',
  'tree.ownership.local': 'local',
  'tree.ownership.unknown': 'unknown',

  // ---------------------------------------------------------------------------
  // The about page
  // ---------------------------------------------------------------------------
  'about.subtitle': 'Peer-to-peer channels that are synchronized on this device',
  'about.versionInfo': 'Version information',
  'about.version': 'Version',
  'about.license': 'License',
  'about.author': 'Author',
  'about.new': 'What is new in v{version}',
  'about.newItem1': 'The About page shows the version, the license and the author of the build that is running.',
  'about.newItem2': 'The author is openroc - the same name in the repository and in the package manifests.',
  'about.newItem3': 'The license is Apache-2.0, matching the LICENSE file at the root of the repository.',
  'about.newItem4': 'The full license text ships with the installer and with the portable zip.',
  'about.runtime': 'Runtime',
  'about.electron': 'Electron',
  'about.chromium': 'Chromium',
  'about.node': 'Node.js',
  'about.platform': 'Platform',
  'about.arch': 'Architecture',

  // ---------------------------------------------------------------------------
  // The settings page
  // ---------------------------------------------------------------------------
  'settings.title': 'Settings',
  'settings.subtitle': 'The settings of the application',
  'settings.language.title': 'Language',
  'settings.language.description': 'The language of the user interface. It is remembered for the next start.',
  'settings.language.current': 'Current language: {name}',

  // ---------------------------------------------------------------------------
  // The messages of the toast
  // ---------------------------------------------------------------------------
  'toast.copied': '{label} copied to the clipboard',
  'toast.couldNotCopy': 'Could not copy: {error}',
  'toast.startFailed': 'Failed to start channel: {error}',
  'toast.stopFailed': 'Failed to stop channel: {error}',
  'toast.leaveFailed': 'Failed to leave channel: {error}',
  'toast.deleteFailed': 'Failed to delete channel: {error}',
  'toast.leftKept': 'Left channel "{name}" - the local data was kept',
  'toast.leftDeleted': 'Left channel "{name}" - the local data was deleted',
  'toast.deleted': 'Deleted channel "{name}"',
  'toast.selectFolderFailed': 'Failed to select folder: {error}',
  'toast.nameRequired': 'Channel name is required',
  'toast.created': 'Channel created successfully!',
  'toast.createFailed': 'Failed to create channel: {error}',
  'toast.idAndFolderRequired': 'Channel ID and Local Folder are required',
  'toast.joined': 'Channel joined successfully!',
  'toast.joinFailed': 'Failed to join channel: {error}',
  'toast.descriptionSaved': 'Description saved',
  'toast.descriptionSaveFailed': 'Failed to save the description: {error}',
  'toast.descriptionCleared': 'Description cleared',
  'toast.descriptionClearFailed': 'Failed to clear the description: {error}',
  'toast.nameMustNotBeEmpty': 'The name must not be empty',
  'toast.renamed': 'Channel renamed',
  'toast.renameFailed': 'Failed to rename the channel: {error}',
  'toast.rolledBack': 'Channel rolled back to version {version}',
  'toast.rolledBackFiles': 'Channel rolled back to version {version} - {count} file(s) removed',
  'toast.rollbackFailed': 'Rollback failed: {error}',
  'toast.refreshFailed': 'Refresh failed: {error}',
  'toast.openFolderFailed': 'Could not open the folder: {error}',
  'toast.restoreFailed': 'Restore failed: {error}',
  'toast.restoredRepaired': 'The local folder was put back to the state of the channel drive',
  'toast.restoredCount': '{count} file(s) restored from the channel drive',
  'toast.restoredInSync': 'The local folder is in sync with the channel drive',
  'toast.fileDeleted': '{path} deleted',
  'toast.deleteFileFailed': 'Delete failed: {error}',

  // ---------------------------------------------------------------------------
  // The confirmation dialogs
  // ---------------------------------------------------------------------------
  'confirm.leave.title': 'Leave Channel',
  'confirm.leave.body': 'Leave channel "{name}"?\nThe channel is removed from this machine. The local copy of the content can be kept or deleted.',
  'confirm.leave.deleteLocalData': 'Delete local data',
  'confirm.leave.keepLocalData': 'Keep local data',
  'confirm.delete.title': 'Delete Channel',
  'confirm.delete.body': 'Delete channel "{name}"?\nThis will remove all hyperdrive storage data.',
  'confirm.replaceExisting.title': 'Replace the channel',
  'confirm.replaceExisting.body': 'A channel with the name "{name}" already exists.\n\nShould it be replaced? The old channel and its data are removed on this device.',
  'confirm.replaceExisting.label': 'Replace channel',
  'confirm.rollback.title': 'Roll the channel back',
  'confirm.rollback.body': 'Roll channel "{name}" back to version {version}?\n\nEverything that was written after version {version} is gone - for this device and for every reader of the channel. It cannot be undone.\n\nRemoved: {removed} file(s)\nBack: {restored} file(s)\nOlder content again: {reverted} file(s)',
  'confirm.rollback.bodyLocalOnly': 'Only in the local folder, deleted as well: {count} file(s)',
  'confirm.rollback.label': 'Roll back',
  'confirm.restore.title': 'Restore from drive',
  'confirm.restore.body': 'Downloads the shared content of the channel into the local folder of this device.\n\nFiles that were deleted locally come back. Local changes to a shared file are overwritten by the content of the channel.',
  'confirm.repair.title': 'Repair the local folder',
  'confirm.repair.body': 'Puts the local folder of this channel back to the state of the channel drive.\n\nThe local folder is not in a known state after a failed rollback. Everything in it that is not in the drive is removed.',
  'confirm.deleteFile.titleFolder': 'Delete folder',
  'confirm.deleteFile.titleFile': 'Delete file',
  'confirm.deleteFile.bodyFolder': 'Are you sure you want to delete the folder "{path}" and everything inside it?',
  'confirm.deleteFile.bodyFile': 'Are you sure you want to delete "{path}"?',
};
