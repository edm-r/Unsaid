// ExpoRootProjectPlugin reads android.cmakeVersion for every application and
// library module. CMAKE_VERSION alone only covers ReactAndroid's own build.
export const JAVA_TEMP_DIRECTORY = '/work/tmp';
export const JAVA_TOOL_OPTIONS = '-Djava.io.tmpdir=' + JAVA_TEMP_DIRECTORY;

export function gradleProperties() {
  return [
    'android.cmakeVersion=3.30.5',
    'org.gradle.jvmargs=-Xmx2048m -XX:MaxMetaspaceSize=512m -XX:+ExitOnOutOfMemoryError ' + JAVA_TOOL_OPTIONS,
    'org.gradle.workers.max=1', 'org.gradle.parallel=false', 'org.gradle.daemon=false',
    'org.gradle.vfs.watch=false', 'org.gradle.priority=low', 'kotlin.compiler.execution.strategy=in-process',
    'kotlin.incremental=false', 'org.gradle.java.installations.auto-download=false', '',
  ].join('\n');
}
