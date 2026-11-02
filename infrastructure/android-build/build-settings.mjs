// ExpoRootProjectPlugin reads android.cmakeVersion for every application and
// library module. CMAKE_VERSION alone only covers ReactAndroid's own build.
export const JAVA_TEMP_DIRECTORY = '/work/tmp';
export const JAVA_TOOL_OPTIONS = '-Djava.io.tmpdir=' + JAVA_TEMP_DIRECTORY;

export function gradleProperties() {
  return [
    'android.cmakeVersion=3.30.5',
    'org.gradle.jvmargs=-Xmx2048m -XX:MaxMetaspaceSize=512m -XX:+ExitOnOutOfMemoryError ' + JAVA_TOOL_OPTIONS,
    'org.gradle.logging.stacktrace=all',
    'org.gradle.workers.max=1', 'org.gradle.parallel=false', 'org.gradle.daemon=false',
    'org.gradle.vfs.watch=false', 'org.gradle.priority=low', 'kotlin.compiler.execution.strategy=in-process',
    'kotlin.incremental=false', 'org.gradle.java.installations.auto-download=false', '',
  ].join('\n');
}

// The init script runs inside the actual Gradle JVM. Values are compared here;
// environment values, user paths and project/signing properties are never printed.
export function gradleDiagnosticInit() {
  return `println("UNSAID_GRADLE_ENV:" +
    (System.getProperty("java.io.tmpdir") == "/work/tmp") + "," +
    (gradle.gradleUserHomeDir.canonicalPath == "/work/gradle") + "," +
    (System.getenv("JAVA_TOOL_OPTIONS") == "-Djava.io.tmpdir=/work/tmp"))
`;
}
