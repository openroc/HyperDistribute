// desktop/src/renderer/locales/zh-CN.ts
//
// The Simplified Chinese texts of the interface.
//
// The keys must be exactly the same as in the English dictionary (en.ts) - a
// script in the repository checks that. The texts are not a literal
// translation of the English ones: they are written the way the sentence
// would be written in Chinese.

export const zhCN: Record<string, string> = {
  // ---------------------------------------------------------------------------
  // The navigation bar
  // ---------------------------------------------------------------------------
  'app.nav.channels': '频道',
  'app.nav.about': '关于',
  'app.nav.settings': '设置',
  'app.window.minimize': '最小化',
  'app.window.maximize': '最大化',
  'app.window.close': '关闭',

  // ---------------------------------------------------------------------------
  // Texts that are used in more than one place
  // ---------------------------------------------------------------------------
  'common.cancel': '取消',
  'common.confirm': '确认',
  'common.close': '关闭',
  'common.save': '保存',
  'common.create': '创建',
  'common.join': '加入',
  'common.clear': '清空',
  'common.browse': '浏览',
  'common.open': '打开',
  'common.copy': '复制',
  'common.refresh': '刷新',
  'common.loadMore': '加载更多',
  'common.expandAll': '全部展开',
  'common.collapseAll': '全部收起',
  'common.channelId': '频道 ID',
  'common.folderPath': '文件夹路径',
  'common.storagePath': '存储路径',
  'common.unknownError': '未知错误',

  // ---------------------------------------------------------------------------
  // The state and the role of a channel
  // ---------------------------------------------------------------------------
  'status.running': '运行中',
  'status.stopped': '已停止',
  'status.starting': '启动中',
  'status.stopping': '停止中',
  'role.writer': '写入方',
  'role.reader': '读取方',

  // ---------------------------------------------------------------------------
  // The overview page
  // ---------------------------------------------------------------------------
  'home.title': '频道',
  'home.subtitle': '在本设备上同步的点对点频道',
  'home.create': '创建频道',
  'home.join': '加入频道',
  'home.stat.channels': '频道',
  'home.stat.running': '运行中',
  'home.stat.writers': '写入方',
  'home.stat.readers': '读取方',
  'home.group.writer': '写入方频道',
  'home.group.reader': '读取方频道',
  'home.empty.title': '还没有频道',
  'home.empty.text': '创建一个频道来共享本地文件夹，或用频道 ID 加入一个已有的频道。',

  // ---------------------------------------------------------------------------
  // The card of a channel
  // ---------------------------------------------------------------------------
  'card.action.rename': '重命名频道',
  'card.action.copyId': '复制 ID',
  'card.action.editDescription': '编辑描述',
  'card.metric.size': '大小',
  'card.metric.version': '版本',
  'card.metric.peers': '连接数',
  'card.metric.uptime': '运行时长',
  'card.peersHint': '当前连接到这个频道的节点。',
  'card.description.empty': '暂无描述',
  'card.action.start': '启动',
  'card.action.stop': '停止',
  'card.action.info': '详情',
  'card.action.history': '历史',
  'card.action.leave': '离开',
  'card.action.delete': '删除',

  // ---------------------------------------------------------------------------
  // The lookup of the DHT
  // ---------------------------------------------------------------------------
  'discovery.label.idle': '空闲',
  'discovery.label.searching': '查找中',
  'discovery.label.ready': '就绪',
  'discovery.label.failed': '失败',
  'discovery.label.timeout': '超时',
  'discovery.note.connectedFailed': '已连接到 {peers} 个节点，但 DHT 查找失败。',
  'discovery.note.connectedFailedWithError': '已连接到 {peers} 个节点，但 DHT 查找失败：{error}',
  'discovery.note.noPeersWithError': '暂未找到节点 —— DHT 查找失败：{error}',
  'discovery.note.foundNone': 'DHT 找到了 {found} 个节点，但它们都还没有连接上（查找状态：{state}）。',
  'discovery.note.searching': '暂未找到节点 —— DHT 查找仍在进行中。',
  'discovery.note.timeout': '暂未找到节点 —— DHT 查找没有及时响应。',
  'discovery.note.failed': '暂未找到节点 —— DHT 查找失败。',
  'discovery.note.idle': '暂未找到节点 —— 频道正在等待 DHT。',
  'discovery.note.answeredNobody': '暂未找到节点 —— DHT 已经响应，但还没有找到任何节点。',
  'discovery.note.again': 'DHT 查找已重复 {times} 次。',

  // ---------------------------------------------------------------------------
  // The units of the formatted values
  // ---------------------------------------------------------------------------
  'format.minutes': '{value} 分钟',
  'format.hours': '{value} 小时 {rest} 分钟',
  'format.days': '{value} 天 {rest} 小时',

  // ---------------------------------------------------------------------------
  // The dialogs that create and join a channel
  // ---------------------------------------------------------------------------
  'form.create.title': '创建频道',
  'form.create.name': '频道名称',
  'form.create.namePlaceholder': 'my-channel',
  'form.create.description': '描述',
  'form.create.descriptionPlaceholder': '可选 —— 一句用于区分各个频道的简短说明',
  'form.create.folder': '本地数据文件夹',
  'form.create.folderPlaceholder': '留空则使用默认位置，或点击浏览',
  'form.join.title': '加入频道',
  'form.join.id': '频道 ID',
  'form.join.idPlaceholder': 'asd8fua9sdfadf...',
  'form.join.description': '描述',
  'form.join.descriptionPlaceholder': '可选 —— 一句用于区分各个频道的简短说明',
  'form.join.folder': '本地数据文件夹',
  'form.join.folderPlaceholder': '用于存放同步数据的目录',

  // ---------------------------------------------------------------------------
  // The editors of the name and of the description
  // ---------------------------------------------------------------------------
  'edit.description.title': '频道描述',
  'edit.description.channel': '频道',
  'edit.description.label': '描述',
  'edit.description.placeholder': '一句用于区分各个频道的简短说明',
  'edit.rename.title': '重命名频道',
  'edit.rename.channel': '频道',
  'edit.rename.label': '新名称',
  'edit.rename.placeholder': '这个频道的新名称',
  'edit.rename.hint': '名称只是一个标签。频道 ID、它的存储和本地文件夹都不会改变。',

  // ---------------------------------------------------------------------------
  // The version history
  // ---------------------------------------------------------------------------
  'history.title': '版本历史',
  'history.current': '当前：v{version}',
  'history.loading': '正在读取版本历史…',
  'history.versions': '版本列表',
  'history.older': '还存在更早的版本，未在此显示。历史只显示最近 {limit} 个版本。',
  'history.currentBadge': '当前',
  'history.files': '{count} 个文件',
  'history.added': '+{count} 新增',
  'history.removed': '-{count} 删除',
  'history.changed': '{count} 修改',
  'history.noChange': '无变化',
  'history.version': '版本',
  'history.previewLoading': '正在读取该版本…',
  'history.previewFilesCount': '{count}',
  'history.previewFiles': '个文件属于该版本。',
  'history.currentAt': '频道当前位于版本 {version}。',
  'history.gone': '回滚后将消失（{count}）',
  'history.back': '回滚后重新出现（{count}）',
  'history.olderContent': '恢复为较早的内容（{count}）',
  'history.localOnly': '仅存在于本地文件夹、也将被删除（{count}）',
  'history.filesOfVersion': '该版本的文件（{count}）',
  'history.rollbackWarning': '回滚不是清理：所选版本之后写入的内容对所有人都将消失。',
  'history.rollbackTo': '回滚到 v{version}',
  'history.error.read': '无法读取版本历史。',
  'history.error.readVersion': '无法读取该版本。',

  // ---------------------------------------------------------------------------
  // The information of a channel
  // ---------------------------------------------------------------------------
  'info.title': '频道详情',
  'info.subtitle': 'Hyperdrive 频道',
  'info.metric.localSize': '本地大小',
  'info.metric.uptime': '运行时长',
  'info.metric.driveVersion': 'Drive 版本',
  'info.metric.peers': '连接数',
  'info.metric.discovered': '已发现',
  'info.metric.discovery': '发现状态',
  'info.peersHint': '当前连接到这个频道的节点。',
  'info.discoveredHint': 'DHT 为该频道公布的节点数 —— 不论是否已连接。',
  'info.discoveryHint': '该频道的 DHT 查找状态。',
  'info.section.id': '频道 ID',
  'info.section.idHint': '把这个 ID 分享给需要加入该频道的节点。',
  'info.section.localFolder': '本地文件夹',
  'info.section.localFolderNote': '（本设备）',
  'info.section.storage': '本地频道存储',
  'info.section.storageNote': '（本设备上频道数据的副本）',
  'info.section.how': '这个频道如何工作',
  'info.how.writer': '写入方会把本地文件夹中的每个文件上传到频道里。删除一个已共享的文件会把它从频道中移除 —— 对本设备以及每一个同步该频道的节点都是如此。',
  'info.how.reader': '读取方会把频道内容下载到本地文件夹。本地的改动不会被共享，并会在下次同步时被覆盖。',
  'info.panel.shared': '共享内容（频道 Drive）',
  'info.panel.local': '本设备上的本地文件',
  'info.filter.shared': '筛选共享内容',
  'info.filter.local': '筛选本地文件',
  'info.drive.emptyFailed': '无法完整读取频道 Drive —— 因此无法显示本地文件的所有权。',
  'info.drive.emptyNotAvailable': 'Drive 只在频道运行时可用。',
  'info.drive.empty': '频道 Drive 是空的。',
  'info.drive.truncated': '显示 Drive 中的前 {shown} 条记录（共 {total} 个文件）。',
  'info.local.noMatch': '没有文件符合筛选条件。',
  'info.local.empty': '这个文件夹是空的。',
  'info.local.truncated': '显示前 {shown} 条记录（共 {total} 条，其中 {files} 个文件）。',
  'info.restore.button': '从 Drive 恢复',
  'info.restore.hintNotAvailable': 'Drive 只在频道运行时可用。',
  'info.restore.hintRepair': '把这个频道的本地文件夹恢复成频道 Drive 中的状态。频道会等待恢复完成后再继续写入。',
  'info.restore.hintDownload': '把频道的共享内容下载到本设备的本地文件夹。',
  'info.count.files': '{count} 个文件',
  'info.count.ofFiles': '{total} 个文件中的 {count} 个',
  'info.count.filesFolders': '{files} 个文件，{folders} 个文件夹',
  'info.count.driveUnavailable': 'Drive 不可用',
  'info.count.couldNotRead': '无法读取',
  'info.delete.hint.writerFolder': '把这个文件夹及其中的全部内容从频道中删除 —— 每一个同步该频道的节点都会失去这些内容。',
  'info.delete.hint.writerFile': '把这个{what}从频道中删除 —— 每一个同步该频道的节点都会失去它。',
  'info.delete.hint.readerShared': '只删除本地的{what}{inside}副本。它属于频道，会在下次同步时回来。',
  'info.delete.hint.readerLocal': '只删除本设备上{what}{inside}的本地副本。',
  'info.error.load': '无法加载频道信息：{error}',
  'info.error.notExist': '这个频道已不存在。',
  'info.file': '文件',
  'info.folder': '文件夹',
  'info.andInside': '及其中的全部内容',

  // ---------------------------------------------------------------------------
  // The file tree
  // ---------------------------------------------------------------------------
  'tree.expand': '展开',
  'tree.collapse': '收起',
  'tree.fileCountOne': '{count} 个文件',
  'tree.fileCountMany': '{count} 个文件',
  'tree.folderCountOne': '{count} 个文件夹',
  'tree.folderCountMany': '{count} 个文件夹',
  'tree.empty': '空文件夹',
  'tree.ownership.shared': '已共享',
  'tree.ownership.local': '本地',
  'tree.ownership.unknown': '未知',

  // ---------------------------------------------------------------------------
  // The about page
  // ---------------------------------------------------------------------------
  'about.subtitle': '在本设备上同步的点对点频道',
  'about.versionInfo': '版本信息',
  'about.version': '版本',
  'about.license': '许可证',
  'about.author': '作者',
  'about.new': 'v{version} 的更新内容',
  'about.newItem1': '关于页面会显示当前运行版本的版本号、许可证和作者。',
  'about.newItem2': '作者是 openroc —— 与仓库和软件包清单中的名字一致。',
  'about.newItem3': '许可证为 Apache-2.0，与仓库根目录的 LICENSE 文件一致。',
  'about.newItem4': '完整的许可证文本会随安装包和便携版压缩包一起分发。',
  'about.runtime': '运行环境',
  'about.electron': 'Electron',
  'about.chromium': 'Chromium',
  'about.node': 'Node.js',
  'about.platform': '平台',
  'about.arch': '架构',

  // ---------------------------------------------------------------------------
  // The settings page
  // ---------------------------------------------------------------------------
  'settings.title': '设置',
  'settings.subtitle': '应用的各项设置',
  'settings.language.title': '语言',
  'settings.language.description': '界面的显示语言。该选择会在下次启动时继续生效。',
  'settings.language.current': '当前语言：{name}',

  // ---------------------------------------------------------------------------
  // The messages of the toast
  // ---------------------------------------------------------------------------
  'toast.copied': '{label} 已复制到剪贴板',
  'toast.couldNotCopy': '无法复制：{error}',
  'toast.startFailed': '启动频道失败：{error}',
  'toast.stopFailed': '停止频道失败：{error}',
  'toast.leaveFailed': '离开频道失败：{error}',
  'toast.deleteFailed': '删除频道失败：{error}',
  'toast.leftKept': '已离开频道“{name}”—— 本地数据已保留',
  'toast.leftDeleted': '已离开频道“{name}”—— 本地数据已删除',
  'toast.deleted': '已删除频道“{name}”',
  'toast.selectFolderFailed': '选择文件夹失败：{error}',
  'toast.nameRequired': '频道名称不能为空',
  'toast.created': '频道创建成功！',
  'toast.createFailed': '创建频道失败：{error}',
  'toast.idAndFolderRequired': '频道 ID 和本地文件夹都不能为空',
  'toast.joined': '已加入频道！',
  'toast.joinFailed': '加入频道失败：{error}',
  'toast.descriptionSaved': '描述已保存',
  'toast.descriptionSaveFailed': '保存描述失败：{error}',
  'toast.descriptionCleared': '描述已清空',
  'toast.descriptionClearFailed': '清空描述失败：{error}',
  'toast.nameMustNotBeEmpty': '名称不能为空',
  'toast.renamed': '频道已重命名',
  'toast.renameFailed': '重命名频道失败：{error}',
  'toast.rolledBack': '频道已回滚到版本 {version}',
  'toast.rolledBackFiles': '频道已回滚到版本 {version} —— 已删除 {count} 个文件',
  'toast.rollbackFailed': '回滚失败：{error}',
  'toast.refreshFailed': '刷新失败：{error}',
  'toast.openFolderFailed': '无法打开文件夹：{error}',
  'toast.restoreFailed': '恢复失败：{error}',
  'toast.restoredRepaired': '本地文件夹已恢复成频道 Drive 中的状态',
  'toast.restoredCount': '已从频道 Drive 恢复 {count} 个文件',
  'toast.restoredInSync': '本地文件夹与频道 Drive 已是同步状态',
  'toast.fileDeleted': '{path} 已删除',
  'toast.deleteFileFailed': '删除失败：{error}',

  // ---------------------------------------------------------------------------
  // The confirmation dialogs
  // ---------------------------------------------------------------------------
  'confirm.leave.title': '离开频道',
  'confirm.leave.body': '要离开频道“{name}”吗？\n该频道会从本设备移除。本地的内容副本可以保留，也可以删除。',
  'confirm.leave.deleteLocalData': '删除本地数据',
  'confirm.leave.keepLocalData': '保留本地数据',
  'confirm.delete.title': '删除频道',
  'confirm.delete.body': '要删除频道“{name}”吗？\n这会删除全部 hyperdrive 存储数据。',
  'confirm.replaceExisting.title': '替换频道',
  'confirm.replaceExisting.body': '已存在名为“{name}”的频道。\n\n要替换它吗？旧频道及其数据会在本设备上被删除。',
  'confirm.replaceExisting.label': '替换频道',
  'confirm.rollback.title': '回滚频道',
  'confirm.rollback.body': '要把频道“{name}”回滚到版本 {version} 吗？\n\n版本 {version} 之后写入的内容都会消失 —— 对本设备以及该频道的每一个读取方都是如此，且无法撤销。\n\n删除：{removed} 个文件\n恢复：{restored} 个文件\n恢复为较早内容：{reverted} 个文件',
  'confirm.rollback.bodyLocalOnly': '仅存在于本地文件夹、也将被删除：{count} 个文件',
  'confirm.rollback.label': '回滚',
  'confirm.restore.title': '从 Drive 恢复',
  'confirm.restore.body': '把频道的共享内容下载到本设备的本地文件夹。\n\n本地被删除的文件会回来。对共享文件的本地改动会被频道内容覆盖。',
  'confirm.repair.title': '修复本地文件夹',
  'confirm.repair.body': '把这个频道的本地文件夹恢复成频道 Drive 中的状态。\n\n回滚失败后，本地文件夹处于未知状态。其中所有不在 Drive 里的内容都会被删除。',
  'confirm.deleteFile.titleFolder': '删除文件夹',
  'confirm.deleteFile.titleFile': '删除文件',
  'confirm.deleteFile.bodyFolder': '确定要删除文件夹“{path}”及其中的全部内容吗？',
  'confirm.deleteFile.bodyFile': '确定要删除“{path}”吗？',
};
