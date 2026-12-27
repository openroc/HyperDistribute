// backend/src/main.cjs

const { Command } = require('commander');
const { MainScreen } = require('./lib/screen.js');
const { ChannelService } = require('./lib/channel.js');

const program = new Command();
program
  .description('HyperDistribute P2P Channel System')
  .option('--screen', 'run as TUI mode')
  .option('--create-channel <name>', 'create a new channel')
  .option('--start-channel <channelId>', 'start a channel')
  .option('--join-channel <channelId>', 'join a channel as reader')
  .option('--leave-channel <channelId>', 'leave a channel')
  .option('--delete-channel <channelId>', 'delete a channel')
  .option('--set-data-path <path>', 'set data directory path')
  .action((options) => {});

program.parse(process.argv);

let log = console.log;

// Splits a command line into its parts. A part in double quotes keeps its
// spaces, so a path like "C:\My Channels\Data" survives the split.
function splitCommand(text) {
  const parts = [];
  let current = '';
  let quoted = false;
  for (const char of String(text || '')) {
    if (char === '"') {
      quoted = !quoted;
      continue;
    }
    if (char === ' ' && !quoted) {
      if (current) {
        parts.push(current);
        current = '';
      }
      continue;
    }
    current += char;
  }
  if (current) parts.push(current);
  return parts;
}

async function startScreen(channelService) {
  const screen = new MainScreen();
  screen.render();
  log = screen.log.bind(screen);
  channelService.setLogger(log);

  screen.on('command', async (text) => {
    log(`> ${text}`);
    const parts = splitCommand(text);
    const cmd = parts[0];
    const arg1 = parts[1];
    const arg2 = parts[2];

    // A failing command must not take the whole TUI down: the error is
    // reported and the screen stays alive.
    try {
      switch (cmd) {
        case 'create':
          await channelService.createChannel(arg1, arg2);
          break;
        case 'join':
          await channelService.joinChannel(arg1, arg2);
          break;
        case 'leave':
          await channelService.leaveChannel(arg1);
          break;
        case 'start':
          await channelService.startChannel(arg1);
          break;
        case 'stop':
          await channelService.stopChannel(arg1);
          break;
        case 'delete':
          await channelService.deleteChannel(arg1);
          break;
        case 'info':
          await channelService.channelInfo(arg1);
          break;
        case 'list':
          channelService.listChannels();
          break;
        case 'set-data-path':
          channelService.setDataPath(arg1);
          break;
        case 'exit':
          log('Exiting...');
          await channelService.close();
          process.exit(0);
          break;
        default:
          log(`Unknown command: ${cmd}`);
      }
    } catch (err) {
      log(`Command "${cmd}" failed: ${err && err.message ? err.message : err}`);
    }
  });

  channelService.on('status', (data) => {
    screen.updateDriveStatus(data);
  });

  channelService.on('leave:confirm', (data) => {
    screen.question(
      `Leave channel "${data.name}"?\n` +
      `  Storage: ${data.storage}\n` +
      `  Local: ${data.localDataFolder}\n\n` +
      `Clear (1) storage only, (2) local only, (3) both, (4) neither?`,
      async (err, answer) => {
        try {
          // The channel has to be stopped first: the storage is locked while the
          // channel is running, and the local folder is watched by the writer.
          await channelService.stopChannel(data.id);

          if (answer === '1') await channelService.clearChannelData(data.id, 'storage');
          else if (answer === '2') await channelService.clearChannelData(data.id, 'local');
          else if (answer === '3') await channelService.clearChannelData(data.id, 'all');

          log(`Left channel "${data.name}".`);
        } catch (err) {
          log(`Leaving the channel failed: ${err && err.message ? err.message : err}`);
        }
      }
    );
  });
}

// Keeps a foreground channel running until the process is interrupted. The
// service is closed on SIGINT/SIGTERM so the channel is stopped cleanly,
// "wasRunning" is recorded and the storage lock is released.
async function runUntilInterrupted(channelService) {
  await new Promise((resolve) => {
    const shutdown = async (signal) => {
      log(`\nReceived ${signal}, shutting down...`);
      try {
        await channelService.close();
      } catch (err) {
        console.error('Shutdown error:', err.message);
      }
      process.exit(0);
    };
    process.once('SIGINT', () => shutdown('SIGINT'));
    process.once('SIGTERM', () => shutdown('SIGTERM'));
  });
}

async function main() {
  const channelService = new ChannelService();
  await channelService.initialize();

  const args = program.opts();

  // The data path is applied before every other command, so
  // "--set-data-path <path> --create-channel <name>" works as expected.
  if (args.setDataPath) {
    channelService.setDataPath(args.setDataPath);
    log(`Data path set to: ${args.setDataPath}`);
  }

  if (args.screen) {
    await startScreen(channelService);
    return;
  }

  if (args.createChannel) {
    await channelService.createChannel(args.createChannel);
  } else if (args.deleteChannel) {
    await channelService.deleteChannel(args.deleteChannel);
  } else if (args.leaveChannel) {
    await channelService.leaveChannel(args.leaveChannel);
  } else if (args.startChannel) {
    // A started channel keeps running in the foreground until the process is
    // stopped (Ctrl+C).
    await channelService.startChannel(args.startChannel);
    log(`Channel ${args.startChannel} is running. Press Ctrl+C to stop.`);
    await runUntilInterrupted(channelService);
    return;
  } else if (args.joinChannel) {
    await channelService.joinChannel(args.joinChannel);
    log(`Channel ${args.joinChannel} is running as reader. Press Ctrl+C to stop.`);
    await runUntilInterrupted(channelService);
    return;
  } else if (args.setDataPath) {
    // Only the data path was given - nothing else to do.
    await channelService.close();
    process.exit(0);
  } else {
    program.help();
    return;
  }

  // One-shot commands: close the service so the process can terminate.
  await channelService.close();
  process.exit(0);
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
