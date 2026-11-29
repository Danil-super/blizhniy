import { randomUUID } from 'node:crypto';
import {
  closeSync, constants, fstatSync, fsyncSync, lstatSync, openSync, readFileSync,
  realpathSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';

const app = process.env.APP_DIR || '/var/www/blizhniy';
const releases = process.env.RELEASES_DIR || join(dirname(app), 'blizhniy-releases');
const pm2 = process.env.PM2_HOME || join(homedir(), '.pm2');
const appName = process.env.APP_NAME || 'blizhniy';
const dump = join(pm2, 'dump.pm2');
const backup = dump + '.bak';
const pendingFile = join(pm2, '.blizhniy-release-pending.json');
const uid = process.getuid();
const invalid = () => new Error('Untrusted or inconsistent deployment state');

function trustedDirectory(path) {
  if (!isAbsolute(path) || resolve(path) !== path || realpathSync(path) !== path) throw invalid();
  for (let entry = path; ; entry = dirname(entry)) {
    const info = lstatSync(entry);
    const stickyRoot = info.uid === 0 && (info.mode & 0o1777) === 0o1777;
    if (!info.isDirectory() || ![0, uid].includes(info.uid) || ((info.mode & 0o22) && !stickyRoot)) throw invalid();
    if (entry === dirname(entry)) return;
  }
}

function readOwned(path, optional = false, privateFile = false) {
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if (optional && error.code === 'ENOENT') return null;
    throw error;
  }
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.uid !== uid || info.nlink !== 1 || (info.mode & (privateFile ? 0o077 : 0o022))) throw invalid();
    return readFileSync(fd, 'utf8');
  } finally {
    closeSync(fd);
  }
}

function release(path) {
  if (typeof path !== 'string' || dirname(path) !== releases) throw invalid();
  trustedDirectory(join(path, '.next'));
  const build = readOwned(join(path, '.next', 'BUILD_ID')).trim();
  const entry = lstatSync(join(path, 'server.js'));
  if (!/^[a-f0-9]{40}$/.test(build) || !/^20\d{12}-[a-f0-9]{12}$/.test(basename(path)) ||
      !path.endsWith('-' + build.slice(0, 12)) || !entry.isFile() || entry.uid !== uid || (entry.mode & 0o022)) throw invalid();
  return path;
}

function currentRelease() {
  const info = lstatSync(app);
  if (!info.isSymbolicLink() || info.uid !== uid) throw invalid();
  return release(realpathSync(app));
}

function readDump(path) {
  const raw = readOwned(path, true);
  if (raw === null) return null;
  let rows;
  try { rows = JSON.parse(raw); } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
  return Array.isArray(rows) && rows.every(row => row && typeof row.name === 'string') ? rows : null;
}

function webProcess(rows, path) {
  const matches = rows?.filter(row => row.name === appName);
  if (matches?.length !== 1 || matches[0].pm_cwd !== path || matches[0].pm_exec_path !== join(path, 'server.js')) throw invalid();
  return matches[0];
}

function sync(path, flags) {
  const fd = openSync(path, flags);
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

function publish(path, create) {
  const directory = dirname(path);
  const temp = join(directory, '.blizhniy-recovery-' + randomUUID());
  try {
    create(temp);
    renameSync(temp, path);
    sync(directory, constants.O_RDONLY | constants.O_DIRECTORY);
  } finally {
    rmSync(temp, { force: true });
  }
}

function writeJson(path, data) {
  publish(path, temp => {
    writeFileSync(temp, JSON.stringify(data) + '\n', { flag: 'wx', mode: 0o600, flush: true });
  });
}

function clearPending() {
  unlinkSync(pendingFile);
  sync(pm2, constants.O_RDONLY | constants.O_DIRECTORY);
}

function main(command, candidate) {
  if (!['prepare', 'confirm', 'cancel', 'recover'].includes(command) ||
      (command === 'recover' ? candidate !== undefined : candidate === undefined)) throw invalid();
  trustedDirectory(pm2);
  const raw = readOwned(pendingFile, true, true);
  if (command === 'recover' && raw === null) return;
  trustedDirectory(dirname(app));
  const current = currentRelease();

  if (command === 'prepare') {
    if (raw !== null || release(candidate) === current) throw invalid();
    const saved = readDump(dump);
    webProcess(saved, current);
    writeJson(pendingFile, { previous: current, candidate, saved });
    return;
  }

  const pending = raw === null ? null : JSON.parse(raw);
  if (!pending || !Array.isArray(pending.saved)) throw invalid();
  const previous = release(pending.previous);
  const next = release(pending.candidate);
  const previousProcess = webProcess(pending.saved, previous);
  if (previous === next || (current !== previous && current !== next)) throw invalid();
  if (command !== 'recover') {
    if (candidate !== next || current !== (command === 'confirm' ? next : previous)) throw invalid();
    const saved = readDump(dump);
    webProcess(saved, current);
    sync(dump, constants.O_RDONLY | constants.O_NOFOLLOW);
    writeJson(backup, saved);
  } else {
    // Keep other PM2 services from the most recent usable dump.
    const primary = readDump(dump);
    if (primary?.some(row => row.name === appName)) {
      webProcess(primary, primary.find(row => row.name === appName).pm_cwd === next ? next : previous);
    }
    const saved = primary ?? readDump(backup) ?? pending.saved;
    const restored = [...saved.filter(row => row.name !== appName), previousProcess];
    writeJson(backup, restored);
    writeJson(dump, restored);
    if (current !== previous) publish(app, temp => symlinkSync(previous, temp));
  }
  clearPending();
}

try {
  if (process.argv.length > 4) throw invalid();
  main(process.argv[2], process.argv[3]);
} catch {
  process.stderr.write('PM2 deployment recovery refused. Check the release pointer and saved process state.\n');
  process.exitCode = 1;
}
