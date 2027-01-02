// shared/index.js - 共享类型与常量

// The IPC channel names live in channels.json - that file is the single
// source of truth for the desktop main process, the preload bridge and the
// renderer (they all import it, so a channel cannot drift apart any more).
//
// The channels are grouped by their direction: the renderer calls a channel
// with invoke(), the main process pushes a channel to the renderer. The
// preload bridge checks every call against the group of its direction.
const {
  IPC_CHANNELS,
  IPC_INVOKE_CHANNELS,
  IPC_SEND_CHANNELS,
  IPC_ON_CHANNELS,
  WINDOW_CHANNELS,
  LOG_CHANNEL,
} = require('./channels.json');

/**
 * Channel 角色
 */
const CHANNEL_ROLE = {
  WRITER: 'writer',
  READER: 'reader',
};

/**
 * Channel 状态
 */
const CHANNEL_STATUS = {
  STOPPED: 'stopped',
  STARTING: 'starting',
  RUNNING: 'running',
  STOPPING: 'stopping',
};

/**
 * 默认配置路径
 */
const DEFAULT_CONFIG_PATH = '~/.hyperdistribute/config.json';

/**
 * 默认数据目录
 */
const DEFAULT_DATA_PATH = '~/.hyperdistribute/data';

module.exports = {
  IPC_CHANNELS,
  IPC_INVOKE_CHANNELS,
  IPC_SEND_CHANNELS,
  IPC_ON_CHANNELS,
  WINDOW_CHANNELS,
  LOG_CHANNEL,
  CHANNEL_ROLE,
  CHANNEL_STATUS,
  DEFAULT_CONFIG_PATH,
  DEFAULT_DATA_PATH,
};
