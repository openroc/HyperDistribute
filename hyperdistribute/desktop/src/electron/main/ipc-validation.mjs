// desktop/src/electron/main/ipc-validation.mjs
//
// The checks of the payloads that come over the IPC bridge.
//
// They are pure: they look at a value and return an error message or null.
// The bridge rejects a payload before it reaches the backend, so a wrong
// value produces a precise message instead of a strange error further down.
//
// The rules of the backend itself live in the backend (backend/src/lib/
// validate.js). These checks are the second line of defence - they catch the
// obvious mistakes in the renderer before they cost a round trip.
//
// The file has the extension ".mjs" so that Node can load it directly - the
// unit tests run against this file and not against a copy of it.

// Maximum size of a file that may be added through the IPC bridge.
export const MAX_FILE_CONTENT_BYTES = 10 * 1024 * 1024;

// Maximum length of the description of a channel - a short note that helps
// the user to tell several channels apart.
export const MAX_CHANNEL_DESCRIPTION_LENGTH = 500;

// Only text and binary payloads are accepted. Objects (or anything else) used
// to be written as the literal string "{}" and silently corrupted the file.
export function isValidFileContent(content) {
  if (typeof content === 'string') {
    return Buffer.byteLength(content, 'utf8') <= MAX_FILE_CONTENT_BYTES;
  }
  if (Buffer.isBuffer(content)) return content.length <= MAX_FILE_CONTENT_BYTES;
  if (content instanceof ArrayBuffer) return content.byteLength <= MAX_FILE_CONTENT_BYTES;
  if (ArrayBuffer.isView(content)) return content.byteLength <= MAX_FILE_CONTENT_BYTES;
  return false;
}

// The description of a channel is optional. It is checked here as well, so
// the user gets a precise message instead of a generic failure.
export function validateChannelDescription(description) {
  if (description === undefined || description === null || description === '') return null;
  if (typeof description !== 'string') return 'The description must be a string';
  if (description.length > MAX_CHANNEL_DESCRIPTION_LENGTH) {
    return `The description must not be longer than ${MAX_CHANNEL_DESCRIPTION_LENGTH} characters`;
  }
  return null;
}

// A version of the drive is a number that starts at 1. It is checked here,
// so a wrong value does not reach the backend as a strange number that would
// be rounded or refused with a strange message.
export function validateChannelVersion(version) {
  if (!Number.isInteger(version) || version < 1) {
    return 'The version must be a whole number that is at least 1.';
  }
  return null;
}

// The kinds of data that may be cleared from a channel.
//
// The value comes from the renderer. A value that is not in this list would
// clear nothing at all - the user would think the data was deleted while it
// is still on the disk.
export const CLEAR_TYPES = ['all', 'storage', 'local'];

export function validateClearType(clearType) {
  if (!CLEAR_TYPES.includes(clearType)) {
    return `The clear type must be one of: ${CLEAR_TYPES.join(', ')}`;
  }
  return null;
}

export function validateChannelPayload(payload, requiredFields) {
  if (!payload || typeof payload !== 'object') return 'Invalid payload';
  for (const field of requiredFields) {
    if (payload[field] === undefined || payload[field] === null || payload[field] === '') {
      return `Missing required field: ${field}`;
    }
  }
  // Basic string length limit
  for (const [key, value] of Object.entries(payload)) {
    if (typeof value === 'string' && value.length > 10000) {
      return `Field ${key} exceeds maximum length`;
    }
  }
  return null;
}
