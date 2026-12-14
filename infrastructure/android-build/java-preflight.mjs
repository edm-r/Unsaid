import { writeFileSync, rmSync } from 'node:fs';
import { JAVA_TEMP_DIRECTORY, JAVA_TOOL_OPTIONS } from './build-settings.mjs';

// Fixed source only: no project, credentials, network or user-supplied paths.
// Check Java itself, since TMPDIR does not set java.io.tmpdir on Linux.
export const JAVA_PREFLIGHT_SOURCE = `
import java.nio.file.*;
import java.nio.file.attribute.PosixFilePermissions;
public class UnsaidJavaTemporaryCheck {
  public static void main(String[] ignored) throws Exception {
    Path root = Path.of(System.getProperty("java.io.tmpdir")).toRealPath();
    if (!root.equals(Path.of("/work/tmp").toRealPath())) throw new Exception("JAVA_TEMP_DIRECTORY_INVALID");
    Path executable = Files.createTempFile("unsaid-java-exec-", ".bin");
    try {
      if (!executable.getParent().toRealPath().equals(root)) throw new Exception("JAVA_TEMP_DIRECTORY_INVALID");
      Files.copy(Path.of("/usr/bin/true"), executable, StandardCopyOption.REPLACE_EXISTING);
      Files.setPosixFilePermissions(executable, PosixFilePermissions.fromString("rwx------"));
      Process child = new ProcessBuilder(executable.toString()).start();
      if (!child.waitFor(5, java.util.concurrent.TimeUnit.SECONDS)) {
        child.destroyForcibly(); throw new Exception("JAVA_TEMP_EXECUTION_TIMEOUT");
      }
      if (child.exitValue() != 0) throw new Exception("JAVA_TEMP_EXECUTION_FAILED");
    } finally { Files.deleteIfExists(executable); }
  }
}
`;

export async function verifyJavaTemporaryExecution({ run, env, write = writeFileSync, remove = rmSync }) {
  if (env.JAVA_TOOL_OPTIONS !== JAVA_TOOL_OPTIONS || env.TMPDIR !== JAVA_TEMP_DIRECTORY || env.EXPO_TOKEN) {
    throw Error('JAVA_PREFLIGHT_ENV_INVALID');
  }
  const path = JAVA_TEMP_DIRECTORY + '/UnsaidJavaTemporaryCheck.java';
  write(path, JAVA_PREFLIGHT_SOURCE, { mode: 0o600, flag: 'wx' });
  try {
    // Capture and discard the fixed JVM banner; no output is forwarded.
    await run('java', ['--source', '17', path], { env, capture: true, timeoutMs: 30000 });
  } finally { remove(path, { force: true }); }
}
