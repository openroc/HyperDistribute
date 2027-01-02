// backend/src/main.cjs

const { Command } = require('commander');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { formatChannelInfo, formatRuntimeInfo } = require('./lib/format.js');
const { ChannelService } = require('./lib/channel.js');

const program = new Command();
program
  .description('HyperDistribute P2P Channel System')
  .option('--screen', 'run as TUI mode')
  .option('--daemon', 'run as a daemon without a screen: the channels of the saved state keep running')
  .option('--create-channel <name>', 'create a new channel')
  .option('--start-channel <channelId>', 'start a channel')
  .option('--join-channel <channelId>', 'join a channel as reader')
  .option('--leave-channel <channelId>', 'leave a channel')
  .option('--delete-channel <channelId>', 'delete a channel')
  .option('--set-data-path <path>', 'set data directory path')
  .option('--replace', 'replace a channel with the same name instead of refusing the creation')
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
  // The screen is loaded here and not at the top of the file: the terminal
  // UI needs blessed, the commands do not. A daemon or a single command
  // must not load a library for a screen that is never drawn.
  const { MainScreen } = require('./lib/screen.js');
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
//
// The timeout is long enough for a corestore that still has to write its
// last blocks: two seconds were not, and a forced exit in the middle of that
// leaves the storage locked - the next start fails with a lock error.
const EXIT_CLOSE_TIMEOUT = 10000;

async function runExit(channelService) {
  log('Exiting...');
  // The terminal must be given back the way it was found - without the
  // destroy it stays in the alternate screen.
  if (activeScreen && typeof activeScreen.destroy === 'function') {
    activeScreen.destroy();
    activeScreen = null;
  }
  // The screen is gone: the warnings below belong to the terminal.
  log = console.log;
  let closed = false;
  try {
    await Promise.race([
      channelService.close().then(() => { closed = true; }),
      new Promise((resolve) => { setTimeout(resolve, EXIT_CLOSE_TIMEOUT); }),
    ]);
  } catch (err) {
    // A channel that cannot be closed cleanly must not keep the process alive.
  }
  if (!closed) {
    // The close did not finish in time. The channels may still hold their
    // storage lock - the user has to know that, otherwise the next start
    // fails with a lock error that nobody can explain.
    console.error('The channels could not be closed in time - the storage of a channel may still be locked.');
    console.error('If the next start fails with a lock error, close the other program that uses the same data directory.');
  }
  process.exit(0);
}

// The commands of the TUI. They are the same ones the desktop application
// offers - the TUI is not a second, weaker application.
const COMMAND_HELP = [
  'Commands:',
  '  create <name> [folder] [--desc <text>]   create a channel (writer)',
  '      [--replace]                            replace a channel with the same name',
  '  join <id> [folder] [--desc <text>]       join a channel as reader',
  '  start <id>                               start a channel',
  '  stop <id>                                stop a channel',
  '  delete <id>                              delete a channel',
  '  leave <id>                               leave a channel (the local copy is kept)',
  '  list                                     list the channels',
  '  info <id> [--filter <text>]              show everything about a channel',
  '  set-desc <id> [text]                     set the description of a channel',
  '  set-name <id> <name>                     set the name of a channel',
  '  history <id> [--limit <n>]               show the version history of a channel',
  '  truncate <id> <version> [--yes]          roll a channel back to an older version',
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
  '  The id of a channel may be shortened - the beginning of it is enough when it',
  '  belongs to only one channel. Otherwise the known channels are listed.',
  '  A rollback is not a cleanup: everything that was written after the version is',
  '  gone for the writer and for every reader. "truncate" shows what it would',
  '  change and only does it with "--yes".',
  '  "history" shows the last versions of a channel - "--limit <n>" says how many.',
  '  This works for every command with an id - "join" is the exception: a channel',
  '  has to be known before it can be joined.',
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
  '--limit': 'limit',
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

// The channels that this device knows.
//
// The list is the one of the status snapshot. It holds every channel of the
// configuration - also the ones that are not running - and the id that the
// user has to type for it.
function knownChannels(channelService) {
  let snapshot = [];
  try {
    snapshot = channelService.getStatusSnapshot() || [];
  } catch (err) {
    // A service that cannot answer is not the same as a device without any
    // channel - the user has to know which one it is.
    return { ok: false, channels: [], error: (err && err.message) || String(err) };
  }
  if (!Array.isArray(snapshot)) {
    return { ok: false, channels: [], error: 'the list of the channels is not a list' };
  }
  return {
    ok: true,
    error: null,
    channels: snapshot.filter((entry) => entry && typeof entry.id === 'string' && entry.id),
  };
}

// Finds the channel of an id or of the beginning of an id.
//
// Nobody wants to type 64 characters, so the beginning of the id is enough:
//   - the whole id belongs to a channel: that channel is used
//   - the beginning belongs to exactly one channel: that channel is used
//   - the beginning belongs to more than one channel: the candidates are
//     listed - a guess would be wrong too often
//   - the beginning belongs to no channel: the known channels are listed
//
// The result carries the state: "exact", "prefix", "multiple", "none" or
// "empty".
function resolveChannelId(channelService, input) {
  const raw = String(input === undefined || input === null ? '' : input).trim();
  const known = knownChannels(channelService);
  const channels = known.channels;
  if (!raw) {
    return { status: 'empty', input: raw, id: '', matches: [], channels, error: known.error };
  }
  const wanted = raw.toLowerCase();
  const exact = channels.find((entry) => entry.id.toLowerCase() === wanted);
  if (exact) {
    return { status: 'exact', input: raw, id: exact.id, matches: [exact], channels, error: known.error };
  }
  const matches = channels.filter((entry) => entry.id.toLowerCase().startsWith(wanted));
  if (matches.length === 1) {
    return { status: 'prefix', input: raw, id: matches[0].id, matches, channels, error: known.error };
  }
  if (matches.length > 1) {
    return { status: 'multiple', input: raw, id: '', matches, channels, error: known.error };
  }
  return { status: 'none', input: raw, id: '', matches: [], channels, error: known.error };
}

// Tells the user which channels there are when the id is not clear.
//
// The command is not carried out on a guess: the user sees the ids and types
// a longer beginning of the one that is meant.
function reportUnclearId(resolved) {
  const raw = resolved.input;
  if (resolved.status === 'multiple') {
    log(`"${raw}" is the beginning of ${resolved.matches.length} channels:`);
    for (const entry of resolved.matches) {
      log(`  ${entry.id.slice(0, 12)}  ${entry.name || '(no name)'} [${entry.role || 'unknown'}]`);
    }
    log('  Type more characters of the id to pick one of them.');
    return;
  }
  if (resolved.status === 'none') {
    log(`No channel starts with "${raw}".`);
    if (resolved.error) {
      log(`  The channels of this device could not be read: ${resolved.error}`);
      return;
    }
    if (!resolved.channels.length) {
      log('  There are no channels on this device yet.');
      return;
    }
    log('  The channels of this device:');
    for (const entry of resolved.channels) {
      log(`  ${entry.id.slice(0, 12)}  ${entry.name || '(no name)'} [${entry.role || 'unknown'}]`);
    }
  }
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

  // The channel of a command that takes an id.
  //
  // The id of a channel is 64 characters long - nobody wants to type all of
  // them. The beginning of the id is enough when it belongs to exactly one
  // channel. When it belongs to more than one channel, or to none, the
  // known channels are listed and the command is not carried out - a guess
  // would be wrong too often, and the command can destroy something.
  //
  // The result is the whole id of the channel, or an empty string when the
  // id is not clear.
  const takeChannelId = (raw) => {
    const resolved = resolveChannelId(channelService, raw);
    if (resolved.status === 'exact' || resolved.status === 'prefix') {
      return resolved.id;
    }
    reportUnclearId(resolved);
    return '';
  };

  switch (cmd) {
    case 'help':
    case '?':
      for (const line of COMMAND_HELP) log(line);
      break;
    case 'create': {
      const name = positional[0];
      if (!name) {
        log('Usage: create <name> [folder] [--desc <text>] [--replace]');
        break;
      }
      const { folder, description } = splitNameFolderDescription(positional, options);
      // A channel with the same name is never replaced silently: the user
      // has to say so.
      let replaceExisting = options.replace === true;
      let result = await channelService.createChannel(
        name,
        folder || undefined,
        description || undefined,
        { replaceExisting },
      );
      if (result && result.ok !== true && result.conflict) {
        if (!askUser) {
          log(`Could not create the channel: ${result.error}`);
          log('  A channel with the same name exists - "--replace" replaces it.');
          break;
        }
        const go = await askUser(
          `A channel with the name "${name}" already exists.\n`
          + '  Replace it? The old channel is stopped, its storage is kept aside and the new channel is created.',
          false,
        );
        if (!go) {
          log('The channel was not created.');
          break;
        }
        replaceExisting = true;
        result = await channelService.createChannel(
          name,
          folder || undefined,
          description || undefined,
          { replaceExisting },
        );
      }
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
      const wanted = positional[0];
      if (!wanted) {
        log('Usage: start <id>');
        break;
      }
      // The id may be shortened - see takeChannelId().
      const id = takeChannelId(wanted);
      if (!id) break;
      const info = await channelService.getChannelInfo(id, {});
      if (!info) {
        log(`The channel "${id}" does not exist.`);
        break;
      }
      // A failed start must not be reported as a started channel: the user
      // would stop the channel and wait for a sync that never happens.
      const started = await channelService.startChannel(id);
      if (!started) {
        log(`Could not start the channel "${info.name || id}".`);
        log('The storage may be locked by another program, or the key of the channel is not valid.');
        break;
      }
      log(`Started the channel "${info.name || id}".`);
      // A channel in the repair state starts without syncing: the local
      // folder is not in a known state and a sync would push a half rolled
      // back folder into the drive.
      if (info.needsRepair) {
        log('  The channel is in the repair state: the sync stays paused until the local folder is restored.');
        log('  Restore it with: restore <id>');
      }
      break;
    }
    case 'stop': {
      const wanted = positional[0];
      if (!wanted) {
        log('Usage: stop <id>');
        break;
      }
      // The id may be shortened - see takeChannelId().
      const id = takeChannelId(wanted);
      if (!id) break;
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
      const wanted = positional[0];
      if (!wanted) {
        log('Usage: delete <id>');
        break;
      }
      // The id may be shortened - see takeChannelId().
      const id = takeChannelId(wanted);
      if (!id) break;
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
      const deleted = await channelService.deleteChannel(id);
      if (!deleted || deleted.ok !== true) {
        // The channel keeps its configuration when its storage could not be
        // deleted - the folder would be an orphan otherwise.
        log(`The channel was not deleted: ${deleted && deleted.error ? deleted.error : 'unknown error'}`);
        break;
      }
      log(`Deleted the channel "${name}".`);
      break;
    }
    case 'leave': {
      const wanted = positional[0];
      if (!wanted) {
        log('Usage: leave <id>');
        break;
      }
      // The id may be shortened - see takeChannelId().
      const id = takeChannelId(wanted);
      if (!id) break;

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
        log(`  ${channel.name} [${channel.role}] ${channel.status}` +
          (channel.needsRepair ? ' (needs repair)' : ''));
        // The whole id - the user needs it to type the commands of the
        // other channels.
        log(`    id: ${channel.id}`);
        if (channel.description) log(`    description: ${channel.description}`);
        // A channel in the repair state does not sync: the local folder is
        // not in a known state. The user has to know that, otherwise the
        // channel looks like a channel that is simply stopped.
        if (channel.needsRepair) {
          log('    needs repair: the local folder has to be restored from the drive (restore <id>)');
        }
      }
      break;
    }
    case 'info': {
      const wanted = positional[0];
      if (!wanted) {
        log('Usage: info <id>');
        break;
      }
      // The id may be shortened - see takeChannelId().
      const id = takeChannelId(wanted);
      if (!id) break;
      const info = await channelService.getChannelInfo(id, {});
      if (!info) {
        log(`The channel "${id}" does not exist.`);
        break;
      }
      for (const line of formatChannelInfo(info, options.filter)) log(line);
      break;
    }
    case 'set-desc': {
      const wanted = positional[0];
      if (!wanted) {
        log('Usage: set-desc <id> [text]');
        break;
      }
      // The id may be shortened - see takeChannelId().
      const id = takeChannelId(wanted);
      if (!id) break;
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
    case 'set-name': {
      // The name is taken from the raw tokens of the command and not from
      // the parsed ones: a name may contain spaces and it may start with
      // "--" - it is a name and not a list of options.
      const rawArgs = parts.slice(1);
      const idIndex = rawArgs.findIndex(
        (token) => typeof token === 'string' && !token.startsWith('--')
      );
      const wanted = idIndex >= 0 ? rawArgs[idIndex] : undefined;
      if (!wanted) {
        log('Usage: set-name <id> <name>');
        break;
      }
      // The id may be shortened - see takeChannelId().
      const id = takeChannelId(wanted);
      if (!id) break;
      // Everything after the id is the name - exactly as it was typed. A
      // single "--" marks the end of the options and is dropped.
      const nameTokens = rawArgs.slice(idIndex + 1);
      if (nameTokens[0] === '--') nameTokens.shift();
      const name = nameTokens.join(' ');
      if (!name.trim()) {
        log('Usage: set-name <id> <name>');
        break;
      }
      const result = channelService.setChannelName(id, name);
      if (!result || result.ok !== true) {
        log(result && result.error ? result.error : `Could not set the name of "${id}".`);
      } else {
        log(`The name of "${id}" is now: ${result.name}`);
      }
      break;
    }
    case 'history': {
      const wanted = positional[0];
      if (!wanted) {
        log('Usage: history <id>');
        break;
      }
      // The id may be shortened - see takeChannelId().
      const id = takeChannelId(wanted);
      if (!id) break;
      // A limit that is not a number is not silently ignored: the user gets
      // a message and the default is used.
      let limit = options.limit;
      if (limit !== undefined) {
        const parsed = Number(limit);
        if (!Number.isInteger(parsed) || parsed < 1) {
          log(`"${limit}" is not a valid limit - the default is used.`);
          limit = undefined;
        }
      }
      const result = await channelService.getChannelVersions(id, { limit });
      if (!result || result.ok !== true) {
        log(result && result.error ? result.error : `Could not read the version history of "${id}".`);
        break;
      }
      log(`Version history of "${id}" - the channel is at version ${result.currentVersion}:`);
      // The newest version comes first - the same order as in the desktop
      // application, so the version that can be rolled back to is at the top.
      for (const version of [...result.versions].reverse()) {
        const changes = [];
        if (version.added.length) changes.push(`+${version.added.length} added`);
        if (version.removed.length) changes.push(`-${version.removed.length} removed`);
        if (version.changed.length) changes.push(`${version.changed.length} changed`);
        const mark = version.isCurrent ? ' (current)' : '';
        log(`  v${version.version}${mark}: ${version.fileCount} files` + (changes.length ? ` - ${changes.join(', ')}` : ''));
      }
      if (result.olderVersions) {
        log('  Older versions exist that are not shown.');
      }
      log('  Roll the channel back with: truncate <id> <version> --yes');
      break;
    }
    case 'truncate': {
      const wanted = positional[0];
      const versionText = positional[1];
      if (!wanted || !versionText) {
        log('Usage: truncate <id> <version> [--yes]');
        break;
      }
      // The id may be shortened - see takeChannelId().
      const id = takeChannelId(wanted);
      if (!id) break;
      const version = Number(versionText);
      if (!Number.isFinite(version)) {
        log('The version must be a whole number that is at least 1.');
        break;
      }
      // A version is a whole number. A version like 3.7 would be rounded
      // down by the backend and the rollback would go to another version
      // than the one that is written here.
      if (!Number.isInteger(version)) {
        log('The version must be a whole number that is at least 1.');
        break;
      }
      // The preview comes first: the user sees what the rollback would change
      // before anything is changed.
      const preview = await channelService.previewChannelTruncate(id, version);
      if (!preview || preview.ok !== true) {
        log(preview && preview.error ? preview.error : `Could not read the version ${version} of "${id}".`);
        break;
      }
      log(`Rolling "${id}" back to version ${version} (the channel is at version ${preview.currentVersion}):`);
      log(`  ${preview.fileCount} files in that version`);
      if (preview.removed.length) log(`  gone: ${preview.removed.join(', ')}`);
      if (preview.restored.length) log(`  back: ${preview.restored.join(', ')}`);
      if (preview.reverted.length) log(`  older content again: ${preview.reverted.join(', ')}`);
      if (preview.localOnly.length) log(`  only in the local folder, deleted as well: ${preview.localOnly.join(', ')}`);
      // The warning is shown in both cases: it must be read before the
      // rollback is done and it must be read when it is done.
      log('  This is a rollback, not a cleanup: everything that was written after this');
      log('  version is gone for the writer and for every reader. It cannot be undone.');
      if (!options.yes) {
        log('  Run it again with --yes to do it.');
        break;
      }
      const result = await channelService.truncateChannel(id, version);
      if (!result || result.ok !== true) {
        log(result && result.error ? result.error : `Could not roll "${id}" back.`);
      } else {
        const removed = result.removed && result.removed.length ? result.removed.length : 0;
        log(`Rolled "${id}" back to version ${result.currentVersion} (${removed} file(s) removed).`);
        // A problem that does not stop the rollback is reported as well - the
        // rollback itself worked.
        if (result.warning) log(`  ${result.warning}`);
      }
      break;
    }
    case 'restore': {
      const wanted = positional[0];
      if (!wanted) {
        log('Usage: restore <id>');
        break;
      }
      // The id may be shortened - see takeChannelId().
      const id = takeChannelId(wanted);
      if (!id) break;
      const result = await channelService.restoreFromDrive(id);
      if (result && result.repaired) {
        log(`The local folder of "${id}" was put back to the state of the channel drive - the channel works again.`);
      } else {
        log(`Restored ${result.restored} of ${result.missing} missing files from the channel drive.`);
      }
      break;
    }
    case 'add-file': {
      const wanted = positional[0];
      const filePath = positional.slice(1).join(' ');
      if (!wanted || !filePath) {
        log('Usage: add-file <id> <path>');
        break;
      }
      // The id may be shortened - see takeChannelId().
      const id = takeChannelId(wanted);
      if (!id) break;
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
      const wanted = positional[0];
      const filePath = positional.slice(1).join(' ');
      if (!wanted || !filePath) {
        log('Usage: delete-file <id> <path>');
        break;
      }
      // The id may be shortened - see takeChannelId().
      const id = takeChannelId(wanted);
      if (!id) break;
      const result = channelService.deleteLocalFile(id, filePath);
      if (!result || result.ok !== true) {
        log(result && result.error ? result.error : `Could not delete "${filePath}".`);
      } else {
        log(`Deleted "${filePath}" from the local folder of the channel.`);
      }
      break;
    }
    case 'open-local': {
      const wanted = positional[0];
      if (!wanted) {
        log('Usage: open-local <id>');
        break;
      }
      // The id may be shortened - see takeChannelId().
      const id = takeChannelId(wanted);
      if (!id) break;
      const result = openFolderInFileManager(channelService.getLocalPath(id));
      log(result.ok ? `Opened ${channelService.getLocalPath(id)}.` : result.error);
      break;
    }
    case 'open-storage': {
      const wanted = positional[0];
      if (!wanted) {
        log('Usage: open-storage <id>');
        break;
      }
      // The id may be shortened - see takeChannelId().
      const id = takeChannelId(wanted);
      if (!id) break;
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
      const ok = await channelService.setDataPath(target);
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

// The writer of the daemon.
//
// Every line gets a time stamp, so that the log of a daemon that runs in the
// background can be read later. The output goes to the standard output -
// there is no screen, so nothing is drawn.
function createDaemonWriter() {
  const out = console.log;
  const stamp = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
  return (text) => out(`[${stamp()}] ${text}`);
}

// The time the daemon waits for the service to close.
const CLOSE_TIMEOUT = 15000;

// Stops the daemon.
//
// The handlers are registered before the service is started: a stop that
// arrives while the channels are started must not be lost - a service
// manager that stops the daemon right after the start would otherwise have
// to kill it.
function createDaemonStopper(channelService, write) {
  let resolveDone;
  const done = new Promise((resolve) => { resolveDone = resolve; });
  let stopped = false;
  const shutdown = async (signal) => {
    if (stopped) return;
    stopped = true;
    write(`Received ${signal}, shutting down...`);
    // The service is closed with a timeout: a channel that does not stop
    // cleanly must not keep the daemon alive forever.
    let closed = false;
    try {
      closed = await Promise.race([
        channelService.close().then(() => true, (err) => {
          write(`The shutdown failed: ${err && err.message ? err.message : err}`);
          return true;
        }),
        new Promise((resolve) => setTimeout(() => resolve(false), CLOSE_TIMEOUT)),
      ]);
    } catch (err) {
      write(`The shutdown failed: ${err && err.message ? err.message : err}`);
      closed = true;
    }
    if (!closed) {
      write(`The service did not close within ${CLOSE_TIMEOUT} ms - the process ends anyway.`);
    }
    resolveDone();
    // The output is flushed before the process ends: a line that is written
    // into a pipe can be lost when the process leaves right away.
    await new Promise((resolve) => {
      if (!process.stdout.writableLength) {
        resolve();
        return;
      }
      process.stdout.write('', resolve);
    });
    process.exit(0);
  };
  process.once('SIGINT', () => { shutdown('SIGINT'); });
  process.once('SIGTERM', () => { shutdown('SIGTERM'); });
  return {
    shutdown,
    done,
    // Was the daemon asked to stop? A daemon that is stopped while it is
    // starting must not report a start that nobody wants any more.
    get requested() { return stopped; },
  };
}

// Runs the backend without a screen.
//
// The daemon has nobody in front of it: it reads no commands and it draws
// nothing. The channels that were running when the device was left are
// started again - the state is in the configuration ("wasRunning") and the
// service restores it while it initializes. A channel that was stopped is
// not started.
//
// The daemon runs until the process is stopped.
async function runDaemon(channelService, write, stopper) {
  const snapshot = channelService.getStatusSnapshot();
  const running = snapshot.filter((entry) => entry.status === 'running');
  const stopped = snapshot.filter((entry) => entry.status !== 'running');
  write('HyperDistribute daemon started.');
  write(`Channels of this device: ${snapshot.length} (running: ${running.length}).`);
  for (const entry of running) {
    write(`Running: ${entry.name || entry.id} [${entry.role}]`);
  }
  for (const entry of stopped) {
    write(`Stopped: ${entry.name || entry.id} [${entry.role}]`);
  }

  // The status is written when it changes: a daemon that writes only on a
  // change can be watched in a log file.
  let last = '';
  channelService.on('status', (data) => {
    const line = (Array.isArray(data) ? data : [])
      .map((entry) => `${entry.name || entry.id}: ${entry.status} (peers: ${entry.peers})`)
      .join(' | ');
    if (line === last) return;
    last = line;
    write(`Status: ${line || '(no channels)'}`);
  });

  // Nobody can answer a question in a daemon. A request that waits for an
  // answer would hang forever - it is written down and ignored.
  channelService.on('leave:confirm', (data) => {
    const name = data && data.name ? data.name : (data && data.id ? data.id : 'unknown');
    write(`A leave request for "${name}" cannot be answered without a screen - it is ignored.`);
  });

  // The daemon runs until it is stopped.
  await stopper.done;
}

async function main() {
  program.parse(process.argv);

  const args = program.opts();

  // The two modes cannot be combined. The command is refused before the
  // service is started - a command that cannot be used must not start the
  // channels of the saved state first.
  if (args.screen && args.daemon) {
    console.error('Only one of --screen and --daemon can be used at a time.');
    process.exit(1);
  }

  const channelService = new ChannelService();

  // The daemon writes every line with a time stamp. The logger is set
  // before the service is initialized, so that the messages of the start
  // (the channels that are started again) are stamped as well.
  const daemonWrite = args.daemon ? createDaemonWriter() : null;
  let daemonStopper = null;
  if (daemonWrite) {
    channelService.setLogger((...parts) => {
      daemonWrite(parts.map((value) => (typeof value === 'string' ? value : String(value))).join(' '));
    });
    // The stop handlers are registered before the service is started: a stop
    // that arrives while the channels are started must not be lost.
    daemonStopper = createDaemonStopper(channelService, daemonWrite);
  }

  // The data path is applied before every other command, so
  // "--set-data-path <path> --create-channel <name>" works as expected.
  // setDataPath() reports the path it has set.
  //
  // It is applied before the service is initialized, so that the channels
  // that are started again use the data path of the command and not the one
  // that was in the configuration. The channels themselves always come from
  // the configuration file - the data path does not decide which ones run.
  //
  // The channels that already exist move with the data path: their storage
  // and their local folder are moved into the new directory and the
  // configuration follows them. A migration that fails changes nothing.
  if (args.setDataPath) {
    // A failed migration changes nothing - the command has to end with a non
    // zero exit code, otherwise the script believes that the channels moved.
    const moved = await channelService.setDataPath(args.setDataPath);
    if (!moved) {
      console.error(`Could not set the data directory: ${args.setDataPath}`);
      await channelService.close();
      process.exit(1);
    }
  }

  await channelService.initialize();

  if (args.daemon) {
    // The daemon has no screen: it only keeps the channels of the saved
    // state running until the process is stopped.
    if (daemonStopper.requested) {
      // The daemon was stopped while it was starting - there is nothing to
      // report any more.
      await daemonStopper.done;
      return;
    }
    await runDaemon(channelService, daemonWrite, daemonStopper);
    return;
  }

  if (args.screen) {
    await startScreen(channelService);
    return;
  }

  if (args.createChannel) {
    // "--replace" replaces a channel with the same name. Without it the
    // command fails and the existing channel stays as it is.
    const created = await channelService.createChannel(
      args.createChannel,
      undefined,
      undefined,
      { replaceExisting: args.replace === true },
    );
    if (!created || created.ok !== true) {
      const conflict = created && created.conflict;
      console.error(created && created.error
        ? created.error
        : `Could not create the channel "${args.createChannel}".`);
      if (conflict && !args.replace) {
        console.error('A channel with the same name already exists. Use --replace to replace it.');
      }
      await channelService.close();
      process.exit(1);
    }
  } else if (args.deleteChannel) {
    const deleted = await channelService.deleteChannel(args.deleteChannel);
    if (!deleted || deleted.ok !== true) {
      console.error(deleted && deleted.error
        ? deleted.error
        : `Could not delete the channel "${args.deleteChannel}".`);
      await channelService.close();
      process.exit(1);
    }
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
    //
    // A failed start ends the command with a non zero exit code: a script
    // that waits for the channel must see the failure - and the process must
    // not stay alive in front of a channel that never runs.
    const started = await channelService.startChannel(args.startChannel);
    if (!started) {
      console.error(`Could not start the channel "${args.startChannel}".`);
      console.error('The storage may be locked by another program, or the key of the channel is not valid.');
      await channelService.close();
      process.exit(1);
    }
    log(`Channel ${args.startChannel} is running. Press Ctrl+C to stop.`);
    await runUntilInterrupted(channelService);
    return;
  } else if (args.joinChannel) {
    const joined = await channelService.joinChannel(args.joinChannel);
    if (!joined) {
      console.error(`Could not join the channel "${args.joinChannel}".`);
      console.error('The key of the channel is not valid, or the storage is locked by another program.');
      await channelService.close();
      process.exit(1);
    }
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

module.exports = { splitCommand, parseCommandArgs, openFolderInFileManager, runTuiCommand, COMMAND_HELP, runDaemon, runUntilInterrupted, createDaemonWriter, createDaemonStopper, main };
