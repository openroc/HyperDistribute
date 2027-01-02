// desktop/test/trust.test.mjs
//
// The rules that decide which senders may use the IPC bridge.
//
// The file under test is the one the main process uses - trust.mjs is
// loaded directly, so a change of the rules cannot slip past the tests.

import test from 'node:test';
import assert from 'node:assert';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// The file under test is loaded by its path - the test does not depend on
// the folder the command was started in.
const moduleUrl = new URL('../src/electron/main/trust.mjs', import.meta.url);
const { isAppUrl, isTrustedSender, DEV_APP_ORIGINS } = await import(moduleUrl.href);

const APP_PATH = path.resolve('C:\\app');
const DIST = pathToFileURL(path.join(APP_PATH, 'dist', 'index.html')).href;

test('the dev build trusts exactly the origin of the dev server', () => {
  const options = { isDev: true, appPath: APP_PATH };
  assert.strictEqual(isAppUrl('http://localhost:5173', options), true);
  assert.strictEqual(isAppUrl('http://127.0.0.1:5173', options), true);
  assert.strictEqual(isAppUrl('http://localhost:5173/index.html', options), true);
});

test('the dev build trusts nothing else', () => {
  const options = { isDev: true, appPath: APP_PATH };
  // Another port of another local process.
  assert.strictEqual(isAppUrl('http://localhost:5174', options), false);
  assert.strictEqual(isAppUrl('http://127.0.0.1:3000', options), false);
  // A host name that only looks like the dev server.
  assert.strictEqual(isAppUrl('http://evil.localhost:5173', options), false);
  assert.strictEqual(isAppUrl('http://localhost:5173@evil.com', options), false);
  // A file of the machine and a page from the network.
  assert.strictEqual(isAppUrl('file:///C:/app/dist/index.html', options), false);
  assert.strictEqual(isAppUrl('https://localhost:5173', options), false);
  assert.strictEqual(isAppUrl('', options), false);
  assert.strictEqual(isAppUrl(null, options), false);
});

test('the dev origins can be given by the caller', () => {
  const options = { isDev: true, appPath: APP_PATH, devOrigins: ['http://localhost:4321'] };
  assert.strictEqual(isAppUrl('http://localhost:4321', options), true);
  assert.strictEqual(isAppUrl('http://localhost:5173', options), false);
});

test('the packaged build trusts only the files of its own dist folder', () => {
  const options = { isDev: false, appPath: APP_PATH };
  assert.strictEqual(isAppUrl(DIST, options), true);
  assert.strictEqual(
    isAppUrl(pathToFileURL(path.join(APP_PATH, 'dist', 'assets', 'index.js')).href, options),
    true
  );
  // A file next to the dist folder is not part of the application.
  assert.strictEqual(
    isAppUrl(pathToFileURL(path.join(APP_PATH, 'other', 'index.html')).href, options),
    false
  );
  assert.strictEqual(isAppUrl('file:///C:/elsewhere/index.html', options), false);
  assert.strictEqual(isAppUrl('https://example.com', options), false);
});

test('the dev origins are the ones the application uses', () => {
  assert.deepStrictEqual(DEV_APP_ORIGINS, ['http://localhost:5173', 'http://127.0.0.1:5173']);
});

test('isTrustedSender only accepts the main frame of the window', () => {
  const mainFrame = { url: 'http://localhost:5173' };
  const contents = { mainFrame };
  const mainWindow = { webContents: contents, isDestroyed: () => false };
  const options = { isDev: true, appPath: APP_PATH, mainWindow };

  const event = { sender: contents, senderFrame: mainFrame };
  assert.strictEqual(isTrustedSender(event, options), true);

  // A frame that was added to the page.
  const otherFrame = { url: 'http://localhost:5173' };
  assert.strictEqual(
    isTrustedSender({ sender: contents, senderFrame: otherFrame }, options),
    false
  );

  // A window that does not exist (yet).
  assert.strictEqual(isTrustedSender(event, { isDev: true, appPath: APP_PATH }), false);

  // A destroyed window.
  assert.strictEqual(
    isTrustedSender(event, { isDev: true, appPath: APP_PATH, mainWindow: { isDestroyed: () => true } }),
    false
  );
});

test('isTrustedSender refuses a sender that is not the window', () => {
  const mainFrame = { url: 'http://localhost:5173' };
  const contents = { mainFrame };
  const mainWindow = { webContents: contents, isDestroyed: () => false };
  const options = { isDev: true, appPath: APP_PATH, mainWindow };

  // Another window of the application.
  assert.strictEqual(
    isTrustedSender({ sender: { mainFrame }, senderFrame: mainFrame }, options),
    false
  );
  // No event at all.
  assert.strictEqual(isTrustedSender(null, options), false);
  // A page that does not belong to the application.
  assert.strictEqual(
    isTrustedSender({ sender: contents, senderFrame: { url: 'https://evil.example' } }, options),
    false
  );
});
