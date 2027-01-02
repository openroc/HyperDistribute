// backend/src/lib/command-args.js
//
// The parsing of the commands of the TUI.
//
// Everything in here is pure: a line of text goes in, the parts of the
// command come out. It lives in its own file so that the parsing can be
// checked without a screen, without a channel and without a network - the
// command line and the TUI use the same functions, so a change here changes
// both of them at once.

// Splits a command line into its parts. A part in double quotes keeps its
// spaces, so a path like "C:\My Channels\Data" survives the split.
//
// Note: If the input has an odd number of double quotes, the `quoted` state
// remains true for the rest of the string, causing all subsequent characters
// to be treated as a single part. This is intentional - it avoids splitting
// on spaces inside an "unclosed" quoted section, which the user can then
// correct.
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
    // Non-string tokens are passed through as positional arguments.
    // This preserves behavior if the caller passes mixed types,
    // though the public API expects a string array.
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

// The arguments of "set-name <id> <name>".
//
// The name of a channel is taken from the raw tokens of the command and not
// from the parsed ones: a name may contain spaces and it may start with
// "--" - it is a name and not a list of options. A single "--" after the id
// marks the end of the options and is dropped.
//
// Returns { ok: true, id, name } or { ok: false, error }.
function parseSetNameArgs(parts) {
  const list = Array.isArray(parts) ? parts : [];
  const rawArgs = list.slice(1);
  const idIndex = rawArgs.findIndex(
    (token) => typeof token === 'string' && !token.startsWith('--')
  );
  if (idIndex < 0) {
    return { ok: false, error: 'Usage: set-name <id> <name>' };
  }
  const id = rawArgs[idIndex];
  // Everything after the id is the name - exactly as it was typed.
  const nameTokens = rawArgs.slice(idIndex + 1);
  if (nameTokens[0] === '--') nameTokens.shift();
  const name = nameTokens.join(' ');
  if (!name.trim()) {
    return { ok: false, error: 'Usage: set-name <id> <name>' };
  }
  return { ok: true, id, name };
}

module.exports = {
  NAMED_OPTIONS,
  splitCommand,
  parseCommandArgs,
  splitNameFolderDescription,
  parseSetNameArgs,
};
