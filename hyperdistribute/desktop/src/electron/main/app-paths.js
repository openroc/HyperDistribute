// desktop/src/electron/main/app-paths.js
//
// The paths that the main process needs: the folders of the user, the icon
// of the application, the manifest and the backend service.
//
// The functions take the values they need as arguments instead of reading
// them from the Electron API themselves. That keeps them free of side
// effects and testable on their own.

import { join, isAbsolute } from 'path';
import * as fs from 'fs';

// Chromium derives its roaming app-data directory from the user's home
// directory. When HOME/USERPROFILE point at a directory that does not contain
// AppData\Roaming yet (fresh profile folders, CI sandboxes, isolated test
// profiles), Chromium aborts with a CHECK failure (0x80000003) while it
// initialises its profile - before the window is ever shown. Creating the
// directory skeleton up front makes the app start in any environment.
export function ensureHomeSkeleton() {
  const homes = [process.env.HOME, process.env.USERPROFILE].filter(Boolean);
  for (const home of homes) {
    // Only absolute paths are meaningful here: a POSIX-style HOME would be
    // resolved against the current drive and create the folder in the wrong
    // place.
    if (!isAbsolute(home)) continue;
    for (const rel of ['AppData/Roaming', 'AppData/Local']) {
      try {
        fs.mkdirSync(join(home, rel), { recursive: true });
      } catch (err) {
        console.error(`[app-paths.js] Could not create ${join(home, rel)}: ${err.message}`);
      }
    }
  }
}

// Resolves the application icon used by the window / taskbar.
//
// Development: <desktop>/build/icon.png (produced by scripts/generate-icons.js)
// Production:  resources/icon.png - electron-builder copies it there through
//   extraResources, because the native image loader does not reliably read
//   from inside app.asar. The in-archive copy is kept as a fallback.
export function resolveAppIconPath({ isDev, appPath, resourcesPath, bundleDir }) {
  const candidates = isDev
    ? [
        join(appPath, 'build', 'icon.png'),
        join(bundleDir, '..', '..', 'build', 'icon.png'),
      ]
    : [
        join(resourcesPath, 'icon.png'),
        join(appPath, 'build', 'icon.png'),
      ];

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch (err) {
      console.error(`[app-paths.js] Could not stat ${candidate}: ${err.message}`);
    }
  }
  console.error('[app-paths.js] Application icon not found, window will use the default icon');
  return null;
}

// Reads the manifest of the application. The About page shows the version and
// the metadata of this build - in the packaged application the manifest lives
// inside the archive, which the file system of Electron reads transparently.
export function readAppManifest(appPath) {
  try {
    const file = join(appPath, 'package.json');
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    console.error('[app-paths.js] Could not read the manifest of the application:', err.message);
    return {};
  }
}

// Backend service path.
// - development: <repo>/desktop -> <repo>/backend/src/lib/channel.js
// - production:  the backend is vendored into the app (see
//   desktop/scripts/prepare-backend.js) as <app>/vendor/backend/src/lib/channel.js
export function resolveChannelServicePath({ isDev, appPath, resourcesPath }) {
  const candidates = isDev
    ? [
        join(appPath, '..', 'backend', 'src', 'lib', 'channel.js'),
        join(appPath, 'vendor', 'backend', 'src', 'lib', 'channel.js'),
      ]
    : [
        join(appPath, 'vendor', 'backend', 'src', 'lib', 'channel.js'),
        join(resourcesPath, 'vendor', 'backend', 'src', 'lib', 'channel.js'),
        join(appPath, '..', 'backend', 'src', 'lib', 'channel.js'),
      ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return candidates[0];
}
