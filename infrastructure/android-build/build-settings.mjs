// ExpoRootProjectPlugin reads android.cmakeVersion for every application and
// library module. CMAKE_VERSION alone only covers ReactAndroid's own build.
export const JAVA_TEMP_DIRECTORY = '/work/tmp';
export const JAVA_TOOL_OPTIONS = '-Djava.io.tmpdir=' + JAVA_TEMP_DIRECTORY;

export function androidVariant({ profile = 'preview', variant = 'universal' } = {}) {
  if (!((profile === 'preview' && variant === 'universal') || (profile === 'preview-arm64' && variant === 'arm64'))) {
    throw Error('ANDROID_VARIANT_INVALID');
  }
  return { profile, variant, abis: variant === 'arm64' ? ['arm64-v8a'] : ['armeabi-v7a', 'arm64-v8a', 'x86', 'x86_64'] };
}

export function gradleProperties(options) {
  const { abis } = androidVariant(options);
  return [
    'reactNativeArchitectures=' + abis.join(','),
    'android.cmakeVersion=3.30.5',
    'org.gradle.jvmargs=-Xmx2048m -XX:MaxMetaspaceSize=512m -XX:+ExitOnOutOfMemoryError ' + JAVA_TOOL_OPTIONS,
    'org.gradle.logging.stacktrace=all',
    'org.gradle.caching=true', 'org.gradle.configuration-cache=false',
    'org.gradle.workers.max=1', 'org.gradle.parallel=false', 'org.gradle.daemon=false',
    'org.gradle.vfs.watch=false', 'org.gradle.priority=low', 'kotlin.compiler.execution.strategy=in-process',
    'kotlin.incremental=false', 'org.gradle.java.installations.auto-download=false', '',
  ].join('\n');
}

// Only compiler outputs may enter the persistent build cache. Packaging, signing,
// JS bundling and upload tasks remain ephemeral; this never enables caching for
// a task that Gradle or its plugin considers non-cacheable.
export function gradleCacheInit() {
  return `gradle.settingsEvaluated { settings ->
    settings.buildCache.local {
      directory = new File("/work/gradle-build-cache")
      enabled = true
      push = true
    }
    if (settings.buildCache.remote != null) {
      settings.buildCache.remote.enabled = false
      settings.buildCache.remote.push = false
    }
  }
  gradle.beforeProject { project ->
    project.tasks.configureEach { task ->
      def compilerTask = false
      for (def type = task.class; type != null; type = type.superclass) {
        if (type.name in ["org.gradle.api.tasks.compile.JavaCompile",
                         "org.jetbrains.kotlin.gradle.tasks.KotlinCompile"]) {
          compilerTask = true
        }
      }
      if (!compilerTask) {
        task.outputs.doNotCacheIf("Unsaid allows compiler outputs only") { true }
      }
    }
  }
`;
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
