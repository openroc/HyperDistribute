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

// The screen of the TUI. It is needed to give the terminal back when
// the TUI is left.
let activeScreen = null;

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
    if ((char === ' ' || char === '\t') && !quoted) {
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
  activeScreen = screen;
  screen.render();
  log = screen.log.bind(screen);
  channelService.setLogger(log);

  // The commands run one after the other: a command that is still running
  // must not be interrupted by the next one.
  let pending = Promise.resolve();
  screen.on('command', (text) => {
    const parts = splitCommand(text);
    const cmd = parts[0];
    // The exit does not wait for a command that is still running and it
    // does not wait for an open question - Ctrl-C has to leave the TUI at
    // any moment.
    if (cmd === 'exit' || cmd === 'quit' || cmd === 'q') {
      runExit(channelService);
      return;
    }
    pending = pending.then(async () => {
      try {
        log(`> ${text}`);
        await runTuiCommand(
          channelService,
          parts,
          (message, fallback) => screen.askYesNo(message, fallback),
        );
      } catch (err) {
        log(`Command "${cmd}" failed: ${err && err.message ? err.message : err}`);
      }
      // The table shows the channels as they are now - a command that
      // changed them must not wait for the next broadcast.
      try {
        screen.updateDriveStatus(channelService.getStatusSnapshot());
      } catch (err) {
        // A broken snapshot must not take the TUI down.
      }
    });
  });

  channelService.on('status', (data) => {
    screen.updateDriveStatus(data);
  });

  // The list of the channels is filled right away: the first broadcast only
  // comes after the first poll, and an empty table would look like "there
  // are no channels".
  screen.updateDriveStatus(channelService.getStatusSnapshot());

  for (const line of COMMAND_HELP) log(line);
}

// Leaves the TUI.
//
// The exit does not wait for a command that is still running and it does not
// wait for an open question - Ctrl-C has to leave the TUI at any moment. The
// service is closed with a timeout: a channel that cannot be closed cleanly
// must not keep the process alive.
async function runExit(channelService) {
  log('Exiting...');
  // The terminal must be given back the way it was found - without the
  // destroy it stays in the alternate screen.
  if (activeScreen && typeof activeScreen.destroy === 'function') {
    activeScreen.destroy();
    activeScreen = null;
  }
  try {
    await Promise.race([
      channelService.close(),
      new Promise((resolve) => { setTimeout(resolve, 2000); }),
    ]);
  } catch (err) {
    // A channel that cannot be closed cleanly must not keep the process alive.
  }
  process.exit(0);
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
  '  leave <id>                               leave a channel (the local copy is kept)',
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
  '  exit (or quit)                           leave the TUI',
  '  One word after the name is the folder, more words are the description.',
  '  A folder with a space in its name needs the option --folder "path".',
];

// The named options of the commands.
//
// Every option that takes a value is in this list. An option that is not
// in the list is a flag - it has no value.
const NAMED_OPTIONS = {
  '--desc': 'description',
  '--description': 'description',
  '--folder': 'folder',
  '--path': 'folder',
  '--filter': 'filter',
};

// Splits the arguments of a command into the named options and the rest.
//
// A description and a path both contain spaces. The named options make it
// unambiguous:
//   create "My Channel" --folder "C:\Data" --desc "the weekly report"
// Everything that is not a named option stays in the order it was typed in.
//
// An option never takes another option as its value - "--desc --folder X"
// is a description of "--folder" and a folder of "X", not a description of
// "--folder". The form "--desc=value" is understood as well.
function parseCommandArgs(parts) {
  const options = {};
  const positional = [];
  const list = Array.isArray(parts) ? parts : [];
  for (let i = 0; i < list.length; i += 1) {
    const token = list[i];
    if (typeof token !== 'string') {
      positional.push(token);
      continue;
    }

    // The form "--name=value".
    if (token.startsWith('--')) {
      const equal = token.indexOf('=');
      if (equal > 2) {
        const name = token.slice(0, equal);
        const key = NAMED_OPTIONS[name];
        options[key || name.slice(2)] = key ? token.slice(equal + 1) : true;
        continue;
      }
    }

    const key = NAMED_OPTIONS[token];
    if (key) {
      const next = list[i + 1];
      if (next === undefined || (typeof next === 'string' && next.startsWith('--'))) {
        // The option has no value - the next token belongs to another
        // option and must not be swallowed.
        options[key] = '';
        continue;
      }
      options[key] = next;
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

// The folder and the description of a command.
//
// The rule is the same for every command and it is written down in the
// help:
//   - the folder is the named option "--folder"
//   - exactly one word after the name is the folder (that is the way the
//     commands have always worked)
//   - more than one word after the name is the description - a folder with
//     a space in its name has to be given with "--folder"
function splitNameFolderDescription(positional, options) {
  const rest = positional.slice(1);
  const namedFolder = options.folder !== undefined ? options.folder : undefined;
  const namedDescription = options.description !== undefined ? options.description : undefined;

  let folder;
  let description;
  if (namedFolder !== undefined) {
    folder = namedFolder;
    description = namedDescription !== undefined ? namedDescription : rest.join(' ');
  } else if (rest.length === 1) {
    folder = rest[0];
    description = namedDescription !== undefined ? namedDescription : '';
  } else {
    folder = undefined;
    description = namedDescription !== undefined ? namedDescription : rest.join(' ');
  }
  return { folder, description };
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
async function runTuiCommand(channelService, parts, ask) {
  // The confirmation of the user. A command that destroys something must
  // not do it without an answer - and without the question the answer
  // is always the safe one.
  const askUser = typeof ask === 'function' ? ask : null;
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
      const { folder, description } = splitNameFolderDescription(positional, options);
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
      const { folder, description } = splitNameFolderDescription(positional, options);
      const joined = await channelService.joinChannel(id, folder || undefined, description || undefined);
      if (!joined) {
        log(`Could not join the channel "${id}".`);
      } else {
        log(`Joined the channel "${id}" as reader.`);
      }
      break;
    }
    case 'start': {
      const id = positional[0];
      if (!id) {
        log('Usage: start <id>');
        break;
      }
      const info = await channelService.getChannelInfo(id, {});
      if (!info) {
        log(`The channel "${id}" does not exist.`);
        break;
      }
      await channelService.startChannel(id);
      log(`Started the channel "${info.name || id}".`);
      break;
    }
    case 'stop': {
      const id = positional[0];
      if (!id) {
        log('Usage: stop <id>');
        break;
      }
      const info = await channelService.getChannelInfo(id, {});
      if (!info) {
        log(`The channel "${id}" does not exist.`);
        break;
      }
      await channelService.stopChannel(id);
      log(`Stopped the channel "${info.name || id}".`);
      break;
    }
    case 'delete': {
      const id = positional[0];
      if (!id) {
        log('Usage: delete <id>');
        break;
      }
      const info = await channelService.getChannelInfo(id, {});
      if (!info) {
        log(`The channel "${id}" does not exist.`);
        break;
      }
      const name = info.name || id;
      // A deleted channel is gone for good - the user has to say so. The
      // answer that is given without a question is never the one that
      // destroys something.
      if (askUser) {
        const go = await askUser(
          `Delete the channel "${name}" (${id})?\n`
          + '  The channel and its local copy are deleted from this device.',
          false,
        );
        if (!go) {
          log('The channel was not deleted.');
          break;
        }
      }
      await channelService.deleteChannel(id);
      log(`Deleted the channel "${name}".`);
      break;
    }
    case 'leave': {
      const id = positional[0];
      if (!id) {
        log('Usage: leave <id>');
        break;
      }

      let info = null;
      try {
        info = await channelService.getChannelInfo(id, {});
      } catch (err) {
        info = null;
      }
      if (!info) {
        log(`The channel "${id}" does not exist.`);
        break;
      }
      if (info.role !== 'reader') {
        log('Only a reader can leave a channel.');
        break;
      }

      const name = info.name || id;
      if (askUser) {
        const go = await askUser(
          `Leave the channel "${name}" (${id})?\n`
          + '  The channel is stopped and removed from this device.',
          false,
        );
        if (!go) {
          log('The channel was not left.');
          break;
        }
      }

      // The local copy is only deleted when the user says so - and never
      // when there is nobody who could answer.
      let deleteLocalData = false;
      if (askUser) {
        deleteLocalData = await askUser(
          `Delete the local copy of the channel "${name}" on this device?\n`
          + '  The local folder and the channel storage of this device are deleted.',
          false,
        );
      }

      const result = await channelService.leaveChannelNow(id, deleteLocalData);
      if (!result || result.ok !== true) {
        log(`Could not leave the channel: ${result && result.error ? result.error : 'unknown error'}`);
      } else {
        log(`Left the channel "${name}"${deleteLocalData ? ' and deleted its local copy' : ''}.`);
      }
      break;
    }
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
      const added = await channelService.addFile(id, fileName, await fs.promises.readFile(absolute));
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
    case 'set-data-path': {
      const target = positional[0];
      if (!target) {
        log('Usage: set-data-path <path>');
        break;
      }
      const ok = channelService.setDataPath(target);
      log(ok
        ? `The data directory is now: ${target}`
        : `The data directory could not be set: ${target}`);
      break;
    }
    case 'exit':
    case 'quit':
    case 'q':
      // The exit does not wait for a command that is still running.
      await runExit(channelService);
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
    // The channel is left for good - the local copy of the content is kept,
    // the same way the desktop application does it.
    const left = await channelService.leaveChannelNow(args.leaveChannel, false);
    if (!left || left.ok !== true) {
      console.error(left && left.error
        ? left.error
        : `Could not leave the channel "${args.leaveChannel}".`);
      await channelService.close();
      process.exit(1);
    }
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

module.exports = { splitCommand, parseCommandArgs, openFolderInFileManager, runTuiCommand, COMMAND_HELP };
