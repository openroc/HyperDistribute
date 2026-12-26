// shared/index.js - 共享类型与常量

/**
 * IPC Channel 白名单
 */
const IPC_CHANNELS = {
  // Channel 管理
  CHANNEL_CREATE: 'channel:create',
  CHANNEL_JOIN: 'channel:join',
  CHANNEL_LEAVE: 'channel:leave',
  CHANNEL_DELETE: 'channel:delete',
  CHANNEL_LIST: 'channel:list',
  CHANNEL_STATUS: 'channel:status',
  CHANNEL_INFO: 'channel:info',
  CHANNEL_START: 'channel:start',
  CHANNEL_STOP: 'channel:stop',
  CHANNEL_CLEAR: 'channel:clear',

  // Peer 管理
  PEER_LIST: 'peer:list',
  PEER_CONNECTED: 'peer:connected',
  PEER_DISCONNECTED: 'peer:disconnected',

  // 配置
  CONFIG_GET: 'config:get',
  CONFIG_SET: 'config:set',

  // 系统
  APP_QUIT: 'app:quit',
};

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
  CHANNEL_ROLE,
  CHANNEL_STATUS,
  DEFAULT_CONFIG_PATH,
  DEFAULT_DATA_PATH,
};
