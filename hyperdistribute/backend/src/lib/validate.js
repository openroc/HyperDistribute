// backend/src/lib/validate.js
//
// The checks of the values that the user gives: the name of a channel
// and its description.
//
// The name becomes a folder name below the data directory, so it must
// not be able to escape it. The description is optional metadata.
//
// Every function is pure: a value goes in, the reason why it is
// refused comes out.
// The description of a channel is a short note that helps the user to tell
// several channels apart. It is optional, may be empty and is capped.
const MAX_CHANNEL_DESCRIPTION_LENGTH = 500;

// Windows reserves a few names for its devices - they can never be used as
// a folder name.
const RESERVED_CHANNEL_NAMES = new Set([
  'con', 'prn', 'aux', 'nul',
  'com1', 'com2', 'com3', 'com4', 'com5', 'com6', 'com7', 'com8', 'com9',
  'lpt1', 'lpt2', 'lpt3', 'lpt4', 'lpt5', 'lpt6', 'lpt7', 'lpt8', 'lpt9'
]);

// Checks a channel name. The name becomes a folder name below the data
// directory, so it must not be able to escape it.
// Returns null when the name is valid, otherwise the reason.
function validateChannelName(name) {
  if (typeof name !== 'string') return 'The channel name is missing.';
  const trimmed = name.trim();
  if (!trimmed) return 'The channel name must not be empty.';
  if (trimmed.length > 64) return 'The channel name must not be longer than 64 characters.';
  if (/[\\/:*?"<>|]/.test(trimmed)) {
    return 'The channel name must not contain any of these characters: \\ / : * ? " < > |';
  }
  if (/[\x00-\x1f]/.test(trimmed)) return 'The channel name must not contain control characters.';
  if (trimmed === '.' || trimmed === '..') return 'The channel name must not be "." or "..".';
  if (/[ .]$/.test(trimmed)) return 'The channel name must not end with a space or a dot.';
  if (RESERVED_CHANNEL_NAMES.has(trimmed.toLowerCase())) {
    return `"${trimmed}" is a reserved device name and cannot be used.`;
  }
  return null;
}

// Normalizes the description of a channel.
//
// The description is optional metadata: an empty value is valid (it clears
// the description) and a value that is not a string is refused - the
// configuration file must only contain a string here.
function normalizeChannelDescription(description) {
  if (description === undefined || description === null) return { ok: true, value: '' };
  if (typeof description !== 'string') {
    return { ok: false, error: 'The channel description must be a string.' };
  }
  const value = description.trim();
  if (value.length > MAX_CHANNEL_DESCRIPTION_LENGTH) {
    return {
      ok: false,
      error: `The channel description must not be longer than ${MAX_CHANNEL_DESCRIPTION_LENGTH} characters.`,
    };
  }
  return { ok: true, value };
}
module.exports = {
  MAX_CHANNEL_DESCRIPTION_LENGTH,
  RESERVED_CHANNEL_NAMES,
  validateChannelName,
  normalizeChannelDescription,
};
