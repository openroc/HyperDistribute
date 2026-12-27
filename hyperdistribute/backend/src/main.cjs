// backend/src/main.cjs

const { Command } = require('commander');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { MainScreen, formatChannelInfo, formatRuntimeInfo } = require('./lib/screen.js');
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

    // A failing command must not take the whole TUI down: the error is
    // reported and the screen stays alive.
    try {
      await runTuiCommand(channelService, parts);
    } catch (err) {
      log(`Command "${cmd}" failed: ${err && err.message ? err.message : err}`);
    }
  });

  channelService.on('status', (data) => {
    screen.updateDriveStatus(data);
  });

  // The list of the channels is filled right away: the first broadcast only
  // comes after the first poll, and an empty table would look like "there
  // are no channels".
  screen.updateDriveStatus(channelService.getStatusSnapshot());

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

  for (const line of COMMAND_HELP) log(line);
}

// The commands of the TUI. They are the same ones the desktop application
// offers - the TUI is not a second, weaker application.
const COMMAND_HELP = [
  'Commands:',
  '  create <name> [folder] [--desc <text>]   create a channel (writer)',
  '  join <id> [folder] [--desc <text>]       join a channel as reader',
  '  start <id>                               start a channel',
  '  stop <id>                                stop a channel',
  '  delete <id>                              delete a channel',
  '  leave <id>                               leave a channel',
  '  list                                     list the channels',
  '  info <id> [--filter <text>]              show everything about a channel',
  '  set-desc <id> [text]                     set the description of a channel',
  '  restore <id>                             restore the local copy from the drive',
  '  add-file <id> <path>                     add a file to the channel',
  '  delete-file <id> <path>                  delete a file of the local folder',
  '  open-local <id>                          open the local folder in the file manager',
  '  open-storage <id>                        open the channel storage in the file manager',
  '  set-data-path <path>                     set the data directory',
  '  about                                    show the version and the runtime',
  '  help                                     show this list',
  '  exit                                     leave the TUI',
];

// Splits the arguments of a command into the named options and the rest.
//
// A description and a path both contain spaces. The named options make it
// unambiguous:
//   create "My Channel" --folder "C:\Data" --desc "the weekly report"
// Everything that is not a named option stays in the order it was typed in.
function parseCommandArgs(parts) {
  const options = {};
  const positional = [];
  const list = Array.isArray(parts) ? parts : [];
  for (let i = 0; i < list.length; i += 1) {
    const token = list[i];
    if (token === '--desc' || token === '--description') {
      options.description = list[i + 1] === undefined ? '' : list[i + 1];
      i += 1;
      continue;
    }
    if (token === '--folder' || token === '--path') {
      options.folder = list[i + 1] === undefined ? '' : list[i + 1];
      i += 1;
      continue;
    }
    if (token === '--filter') {
      options.filter = list[i + 1] === undefined ? '' : list[i + 1];
      i += 1;
      continue;
    }
    if (token.startsWith('--')) {
      options[token.slice(2)] = true;
      continue;
    }
    positional.push(token);
  }
  return { options, positional };
}

// Opens a folder in the file manager of the system.
//
// The folder is handed over as an argument, never as part of a command line
// of a shell - a path with spaces or a quote in it must not be able to run
// another command.
function openFolderInFileManager(folder) {
  if (!folder) return { ok: false, error: 'The folder is unknown.' };
  if (!fs.existsSync(folder)) return { ok: false, error: `The folder does not exist: ${folder}` };
  let command = 'xdg-open';
  let args = [folder];
  if (process.platform === 'win32') {
    command = 'explorer.exe';
  } else if (process.platform === 'darwin') {
    command = 'open';
  }
  try {
    const child = spawn(command, args, { detached: true, stdio: 'ignore' });
    child.on('error', () => { });
    child.unref();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: `The folder could not be opened: ${err.message}` };
  }
}

// Runs one command of the TUI.
async function runTuiCommand(channelService, parts) {
  const cmd = parts[0];
  const { options, positional } = parseCommandArgs(parts.slice(1));

  switch (cmd) {
    case 'help':
    case '?':
      for (const line of COMMAND_HELP) log(line);
      break;
    case 'create': {
      const name = positional[0];
      if (!name) {
        log('Usage: create <name> [folder] [--desc <text>]');
        break;
      }
      const folder = options.folder !== undefined ? options.folder : positional[1];
      const description = options.description !== undefined
        ? options.description
        : positional.slice(2).join(' ');
      const result = await channelService.createChannel(name, folder || undefined, description || undefined);
      if (!result || result.ok !== true) {
        log(`Could not create the channel: ${result && result.error ? result.error : 'unknown error'}`);
      } else {
        log(`Created the channel "${name}" (${result.id}).`);
      }
      break;
    }
    case 'join': {
      const id = positional[0];
      if (!id) {
        log('Usage: join <id> [folder] [--desc <text>]');
        break;
      }
      const folder = options.folder !== undefined ? options.folder : positional[1];
      const description = options.description !== undefined
        ? options.description
        : positional.slice(2).join(' ');
      const joined = await channelService.joinChannel(id, folder || undefined, description || undefined);
      if (!joined) {
        log(`Could not join the channel "${id}".`);
      } else {
        log(`Joined the channel "${id}" as reader.`);
      }
      break;
    }
    case 'leave':
      await channelService.leaveChannel(positional[0]);
      break;
    case 'start':
      await channelService.startChannel(positional[0]);
      break;
    case 'stop':
      await channelService.stopChannel(positional[0]);
      break;
    case 'delete':
      await channelService.deleteChannel(positional[0]);
      break;
    case 'list': {
      const channels = channelService.getStatusSnapshot();
      if (!channels.length) {
        log('There are no channels yet.');
        break;
      }
      for (const channel of channels) {
        log(`  ${channel.name} [${channel.role}] ${channel.status}`);
        // The whole id - the user needs it to type the commands of the
        // other channels.
        log(`    id: ${channel.id}`);
        if (channel.description) log(`    description: ${channel.description}`);
      }
      break;
    }
    case 'info': {
      const id = positional[0];
      if (!id) {
        log('Usage: info <id>');
        break;
      }
      const info = await channelService.getChannelInfo(id, {});
      if (!info) {
        log(`The channel "${id}" does not exist.`);
        break;
      }
      for (const line of formatChannelInfo(info, options.filter)) log(line);
      break;
    }
    case 'set-desc': {
      const id = positional[0];
      if (!id) {
        log('Usage: set-desc <id> [text]');
        break;
      }
      const description = options.description !== undefined
        ? options.description
        : positional.slice(1).join(' ');
      const result = channelService.setChannelDescription(id, description);
      if (!result || result.ok !== true) {
        log(result && result.error ? result.error : `Could not set the description of "${id}".`);
      } else {
        log(result.description
          ? `The description of "${id}" is now: ${result.description}`
          : `The description of "${id}" was removed.`);
      }
      break;
    }
    case 'restore': {
      const id = positional[0];
      if (!id) {
        log('Usage: restore <id>');
        break;
      }
      const result = await channelService.restoreFromDrive(id);
      log(`Restored ${result.restored} of ${result.missing} missing files from the channel drive.`);
      break;
    }
    case 'add-file': {
      const id = positional[0];
      const filePath = positional.slice(1).join(' ');
      if (!id || !filePath) {
        log('Usage: add-file <id> <path>');
        break;
      }
      const absolute = path.resolve(filePath);
      if (!fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) {
        log(`The file "${filePath}" does not exist.`);
        break;
      }
      const fileName = path.basename(absolute);
      const added = await channelService.addFile(id, fileName, fs.readFileSync(absolute));
      log(added
        ? `Added "${fileName}" to the channel.`
        : `Could not add "${fileName}" to the channel.`);
      break;
    }
    case 'delete-file': {
      const id = positional[0];
      const filePath = positional.slice(1).join(' ');
      if (!id || !filePath) {
        log('Usage: delete-file <id> <path>');
        break;
      }
      const result = channelService.deleteLocalFile(id, filePath);
      if (!result || result.ok !== true) {
        log(result && result.error ? result.error : `Could not delete "${filePath}".`);
      } else {
        log(`Deleted "${filePath}" from the local folder of the channel.`);
      }
      break;
    }
    case 'open-local': {
      const id = positional[0];
      if (!id) {
        log('Usage: open-local <id>');
        break;
      }
      const result = openFolderInFileManager(channelService.getLocalPath(id));
      log(result.ok ? `Opened ${channelService.getLocalPath(id)}.` : result.error);
      break;
    }
    case 'open-storage': {
      const id = positional[0];
      if (!id) {
        log('Usage: open-storage <id>');
        break;
      }
      const result = openFolderInFileManager(channelService.getStoragePath(id));
      log(result.ok ? `Opened ${channelService.getStoragePath(id)}.` : result.error);
      break;
    }
    case 'about':
      for (const line of formatRuntimeInfo(channelService.getRuntimeInfo())) log(line);
      break;
    case 'set-data-path':
      channelService.setDataPath(positional[0]);
      break;
    case 'exit':
      log('Exiting...');
      await channelService.close();
      process.exit(0);
      break;
    default:
      log(`Unknown command: ${cmd}`);
      log('Type "help" for the list of the commands.');
  }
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
  program.parse(process.argv);

  const channelService = new ChannelService();
  await channelService.initialize();

  const args = program.opts();

  // The data path is applied before every other command, so
  // "--set-data-path <path> --create-channel <name>" works as expected.
  // setDataPath() reports the path it has set.
  if (args.setDataPath) {
    channelService.setDataPath(args.setDataPath);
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

// The module can be loaded by a check script - the CLI only runs when the
// file is started directly.
if (require.main === module) {
  main().catch((err) => {
    console.error('Fatal error:', err);
    process.exit(1);
  });
}

module.exports = { splitCommand, parseCommandArgs, openFolderInFileManager };
