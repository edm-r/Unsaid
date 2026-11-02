import { createHash } from 'node:crypto';
import { accessSync, constants, lstatSync, realpathSync } from 'node:fs';
import { basename, resolve } from 'node:path';

const INSPECT_ROOTS = ['/opt/android', '/home/node', '/work', '/tmp'];
const ROOTS = ['/usr/local/bin', '/usr/lib/jvm', '/opt/corepack', '/root/.gradle', '/root', ...INSPECT_ROOTS];
const BASENAMES = ['gradlew', 'gradle.properties', 'build.gradle', 'settings.gradle', 'CMakeLists.txt',
  'node', 'java', 'ninja', 'ninja.real', 'cmake', 'aapt2', 'clang', 'clang++', 'hermesc',
  'libnative-platform.so', 'libjnidispatch.so', 'libjvm.so', 'android.jar', 'zipalign', 'apksigner'];
const OPERATIONS = ['process_start', 'write', 'read', 'native_load', 'create_directory', 'create_service', 'delete', 'change_mode'];
const PROJECTS = ['app', 'react-native-screens', 'react-native-worklets', 'react-native-reanimated', 'expo', 'expo-modules-core', 'other'];
const TASKS = ['configureCMake', 'compileKotlin', 'compileJava', 'compileNative', 'package', 'mergeResources', 'sign', 'other'];
const EXCEPTION = /^(?:java\.(?:io|lang|nio\.file)|org\.gradle(?:\.[A-Za-z_$][\w$]*)*|com\.android(?:\.[A-Za-z_$][\w$]*)*)\.[A-Za-z_$][\w$]*(?:Exception|Error)$/;
const ERRORS = ['EACCES', 'EPERM', 'EROFS', 'ENOENT', 'OTHER'];
// SDK IDs consist exclusively of known component names and numeric releases.
// Never retain display names, repositories, URLs or arbitrary identifiers.
const SDK_ID = /^(?:(?:build-tools|cmake|ndk);\d{1,3}\.\d{1,3}\.\d{1,9}|platforms;android-\d{1,3}(?:\.\d{1,3})?(?:-ext\d{1,3})?)$/;
const boundedList = (value, predicate, limit = 12) => Array.isArray(value) ? [...new Set(value.filter(predicate))].slice(0, limit) : [];
const rootOf = path => ROOTS.find(root => path === root || path.startsWith(root + '/'));

// Reconstruct every field. This runs again on the Mac after the remote filter.
export function safeGradleFailure(value) {
  if (!value || typeof value !== 'object' || value.version !== 1) return null;
  const result = { version: 1, sectionSeen: value.sectionSeen === true, truncated: value.truncated === true,
    tasks: boundedList(value.tasks, item => TASKS.includes(item)),
    projects: boundedList(value.projects, item => PROJECTS.includes(item)),
    unknownAbsolutePaths: Number.isSafeInteger(value.unknownAbsolutePaths) ? Math.max(0, Math.min(32, value.unknownAbsolutePaths)) : 0,
    exceptions: boundedList(value.exceptions, item => typeof item === 'string' && item.length <= 160 && EXCEPTION.test(item)),
    operations: boundedList(value.operations, item => OPERATIONS.includes(item)),
    errno: boundedList(value.errno, item => [1, 2, 13, 30].includes(item)),
    sdkPackages: boundedList(value.sdkPackages, item => typeof item === 'string' && SDK_ID.test(item), 8),
    paths: [], gradleEnvironment: null };
  if (value.gradleEnvironment && ['javaTmp', 'gradleHome', 'javaOptions'].every(key => typeof value.gradleEnvironment[key] === 'boolean')) {
    result.gradleEnvironment = Object.fromEntries(['javaTmp', 'gradleHome', 'javaOptions'].map(key => [key, value.gradleEnvironment[key]]));
  }
  for (const path of Array.isArray(value.paths) ? value.paths.slice(0, 8) : []) {
    if (!path || !ROOTS.includes(path.root) || !/^[a-f0-9]{64}$/.test(path.pathHash)) continue;
    const item = { root: path.root, pathHash: path.pathHash };
    if (BASENAMES.includes(path.basename)) item.basename = path.basename;
    if (ERRORS.includes(path.error)) item.error = path.error;
    if (path.stat && typeof path.stat === 'object') {
      const stat = path.stat;
      if (['uid', 'gid'].every(key => Number.isSafeInteger(stat[key]) && stat[key] >= 0 && stat[key] <= 2 ** 32 - 1) &&
          /^[0-7]{4}$/.test(stat.mode) && ['file', 'directory', 'symlink', 'other'].includes(stat.type) &&
          ['read', 'write', 'execute'].every(key => typeof stat[key] === 'boolean')) {
        item.stat = Object.fromEntries(['uid', 'gid', 'mode', 'type', 'read', 'write', 'execute'].map(key => [key, stat[key]]));
      }
    }
    result.paths.push(item);
  }
  return result;
}

// No file is opened/read. A symlink resolving outside the container roots is
// refused before access/stat of its target; host mounts are never available.
export function inspectFailurePath(rawPath, io = { realpathSync, lstatSync, accessSync }) {
  const path = resolve(rawPath), root = rootOf(path);
  if (!root || rawPath.length > 1024 || [...rawPath].some(character => character.codePointAt(0) < 32 || character.codePointAt(0) === 127)) return null;
  const result = { root, pathHash: createHash('sha256').update(path).digest('hex') };
  if (BASENAMES.includes(basename(path))) result.basename = basename(path);
  if (!INSPECT_ROOTS.includes(root)) return result;
  try {
    const real = io.realpathSync(path);
    if (!INSPECT_ROOTS.some(root => real === root || real.startsWith(root + '/'))) return result;
    const stat = io.lstatSync(path);
    const accessible = mode => { try { io.accessSync(path, mode); return true; } catch { return false; } };
    result.stat = { uid: stat.uid, gid: stat.gid, mode: (stat.mode & 0o7777).toString(8).padStart(4, '0'),
      type: stat.isSymbolicLink() ? 'symlink' : stat.isFile() ? 'file' : stat.isDirectory() ? 'directory' : 'other',
      read: accessible(constants.R_OK), write: accessible(constants.W_OK), execute: accessible(constants.X_OK) };
  } catch (error) { result.error = ERRORS.includes(error.code) ? error.code : 'OTHER'; }
  return result;
}

const exceptionPattern = /(?:^|\n)\s*(?:>\s*|Caused by:\s*)*((?:java\.(?:io|lang|nio\.file)|org\.gradle(?:\.[A-Za-z_$][\w$]*)*|com\.android(?:\.[A-Za-z_$][\w$]*)*)\.[A-Za-z_$][\w$]*(?:Exception|Error))\b/g;
const operations = [
  ['process_start', /Cannot run program|starting process|failed to start|error occurred starting|\bspawn\b|\bexecve\b/i],
  ['write', /\bwrite\b|writing|save|output stream|FileOutputStream/i],
  ['read', /\bread\b|reading|input stream|FileInputStream/i],
  ['native_load', /System\.load|dlopen|UnsatisfiedLinkError|failed to map segment|native library/i],
  ['create_directory', /(?:create|creating|mkdir)[^\n]{0,80}(?:directory|folder)|\bmkdir\b/i],
  ['create_service', /(?:create|creating)[^\n]{0,80}service/i],
  ['delete', /\bdelete\b|deleting|\bunlink\b/i], ['change_mode', /\bchmod\b|setExecutable|setPosixFilePermissions/i],
];
const taskType = task => /configureCMake/i.test(task) ? 'configureCMake' : /compile.*Kotlin/i.test(task) ? 'compileKotlin' :
  /compile.*Java/i.test(task) ? 'compileJava' : /externalNativeBuild|buildCMake|compile.*(?:Cxx|Cpp)/i.test(task) ? 'compileNative' :
  /^package/i.test(task) ? 'package' : /merge.*Resources/i.test(task) ? 'mergeResources' : /sign/i.test(task) ? 'sign' : 'other';

// Only the final failure section is buffered (<=32KiB) and never serialized.
// Paths are inspected before the supervisor removes the disposable container.
// EAS may already have removed its own work directory; ENOENT is then explicit.
export function gradleFailureCollector() {
  let pending = '', head = '', tail = '', sectionLength = 0, active = false, sectionSeen = false, truncated = false, gradleEnvironment = null;
  const line = raw => {
    const text = raw.replace(new RegExp(String.fromCharCode(27) + '\\[[0-?]*[ -/]*[@-~]', 'g'), '').replace(/^\[RUN_GRADLEW\]\s*/, '');
    const environment = /UNSAID_GRADLE_ENV:(true|false),(true|false),(true|false)/.exec(text);
    if (environment) gradleEnvironment = { javaTmp: environment[1] === 'true', gradleHome: environment[2] === 'true', javaOptions: environment[3] === 'true' };
    if (/FAILURE: Build failed with an exception\./.test(text)) { head = ''; tail = ''; sectionLength = 0; truncated = false; active = true; sectionSeen = true; }
    if (/\* What went wrong:|\* Exception is:/.test(text)) { active = true; sectionSeen = true; }
    if (/\* Try:|\* Get more help|BUILD FAILED/.test(text)) active = false;
    if (active) {
      let addition = text + '\n'; sectionLength += addition.length;
      const headRoom = 16384 - head.length;
      if (headRoom > 0) { head += addition.slice(0, headRoom); addition = addition.slice(headRoom); }
      tail = (tail + addition).slice(-16384);
      if (sectionLength > 32768) truncated = true;
    }
  };
  return {
    consume(chunk) {
      const text = String(chunk);
      for (let offset = 0; offset < text.length; offset += 4096) {
        pending += text.slice(offset, offset + 4096);
        let end;
        while ((end = pending.indexOf('\n')) >= 0) { line(pending.slice(0, end)); pending = pending.slice(end + 1); }
        if (pending.length > 8192) { line(pending.slice(0, 8192)); pending = ''; truncated = true; }
      }
    },
    finish({ inspect = inspectFailurePath } = {}) {
      if (pending) line(pending);
      // Keep the first explanation and deepest Caused-by tail, never an
      // unbounded trace. A separator avoids inventing a token at the gap.
      const section = head + (truncated ? '\n' : '') + tail;
      const taskMatches = [...section.matchAll(/Execution failed for task ['"]([^'"\n]{1,240})['"]/g)].map(match => match[1].split(':'));
      const tasks = taskMatches.map(parts => taskType(parts.at(-1)));
      const projectNames = [...taskMatches.map(parts => parts.at(-2)),
        ...[...section.matchAll(/(?:configuring|evaluating) (?:root )?project ['"]([^'"\n]{1,160})['"]/g)].map(match => match[1].split(':').at(-1))];
      const projects = projectNames.map(project => PROJECTS.includes(project) ? project : 'other');
      const exceptions = [...section.matchAll(exceptionPattern)].map(match => match[1]);
      const errno = [...section.matchAll(/(?:error[= ]|errno[= :]+|os error )(1|2|13|30)\b/g)].map(match => Number(match[1]));
      const sdkPackages = [...section.matchAll(/(?:^|\n)\s*(?:>\s*)?((?:build-tools|cmake|ndk);[\d.]+|platforms;android-[\d.]+(?:-ext\d+)?)(?=\s|$)/g)].map(match => match[1]);
      const paths = [], seen = new Set(); let unknownAbsolutePaths = 0;
      // Public container roots outside the four workspace/SDK roots are hashed
      // but never stat'ed. Other absolute paths are only counted, never output.
      const quoted = [...section.matchAll(/(["'])(\/(?!\/)[^"'\r\n]{1,1023})\1/g)].map(match => match[2]);
      const unquoted = [...section.matchAll(/(?:^|[\s(=:])(\/(?!\/)[^\s'"<>|;,):]{1,1023})(?=$|[\s'"<>|;,):])/gm)].map(match => match[1]);
      for (const path of [...quoted, ...unquoted]) {
        if (seen.has(path)) continue;
        seen.add(path);
        if (!rootOf(resolve(path))) { unknownAbsolutePaths = Math.min(32, unknownAbsolutePaths + 1); continue; }
        if (paths.length < 8) { const item = inspect(path); if (item) paths.push(item); }
      }
      const result = safeGradleFailure({ version: 1, sectionSeen, truncated, tasks, projects, unknownAbsolutePaths, exceptions,
        operations: operations.filter(([, pattern]) => pattern.test(section)).map(([operation]) => operation), errno, sdkPackages, paths, gradleEnvironment });
      pending = ''; head = ''; tail = ''; sectionLength = 0; active = false; sectionSeen = false; truncated = false; gradleEnvironment = null;
      return result;
    },
  };
}
