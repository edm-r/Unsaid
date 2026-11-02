// No log line, URL, path, exception body or matched capture group leaves this
// module. A bounded rolling tail handles markers split across stream chunks.
export const DIAGNOSTICS = Object.freeze([
  'SDK_MISSING', 'BUILD_TOOLS_MISSING', 'NDK_MISSING', 'CMAKE_MISSING',
  'FILESYSTEM_PERMISSION', 'READ_ONLY_FILESYSTEM', 'NETWORK_DNS', 'NETWORK_DOWNLOAD',
  'JAVA_HEAP_OOM', 'JAVA_METASPACE_OOM', 'GRADLE_DAEMON_DISAPPEARED',
  'COMPILATION_FAILED', 'UNKNOWN_COMMAND_FAILURE',
]);
const patterns = [
  ['SDK_MISSING', /SDK location not found|Failed to find Platform SDK|(?:platforms;android-[\d.]+|Android SDK Platform)[^\n]{0,100}(?:not installed|not accepted|missing)/i],
  ['BUILD_TOOLS_MISSING', /Failed to find Build Tools revision|(?:Build Tools|build-tools;)[^\n]{0,100}(?:not found|not installed|missing|corrupted|not accepted)/i],
  ['NDK_MISSING', /(?:NDK|ndk;)[^\n]{0,120}(?:not found|not installed|missing|does not have a source.properties|not accepted)|(?:failed to find|failed to install)[^\n]{0,100}\bNDK\b/i],
  ['CMAKE_MISSING', /CMake[^\n]{0,120}(?:not found|not installed|missing|not accepted)|(?:failed to find|failed to install)[\s\S]{0,200}CMake/i],
  ['FILESYSTEM_PERMISSION', /Permission denied|\bEACCES\b|\bEPERM\b|(?:directory|file|SDK)[^\n]{0,80}not writable/i],
  ['READ_ONLY_FILESYSTEM', /Read-only file system|\bEROFS\b|(?:directory|SDK)[^\n]{0,80}read.only/i],
  ['NETWORK_DNS', /UnknownHostException|\bENOTFOUND\b|\bEAI_AGAIN\b|Temporary failure in name resolution|Could not resolve host/i],
  ['NETWORK_DOWNLOAD', /Could not (?:GET|HEAD|download)|Failed to download|SSLHandshakeException|PKIX path building failed|Connection reset|connect(?:ion)? timed out|HTTP [45]\d\d/i],
  ['JAVA_HEAP_OOM', /OutOfMemoryError:\s*(?:Java heap space|GC overhead limit exceeded)|java heap space/i],
  ['JAVA_METASPACE_OOM', /OutOfMemoryError:\s*(?:Metaspace|Compressed class space)/i],
  ['GRADLE_DAEMON_DISAPPEARED', /Gradle build daemon disappeared unexpectedly|daemon has disappeared/i],
  ['COMPILATION_FAILED', /Compilation (?:error|failed)|CMake Error|ninja: build stopped|Execution failed for task[^\n]{0,160}(?:compile|externalNativeBuild)|clang\+\+: error:/i],
];

export function failureClassifier() {
  let tail = '';
  const found = new Set();
  return {
    consume(chunk) {
      // Scan bounded windows, even if a producer emits a very long line/chunk.
      const text = String(chunk);
      for (let offset = 0; offset < text.length; offset += 4096) {
        const window = tail + text.slice(offset, offset + 4096);
        for (const [code, pattern] of patterns) if (pattern.test(window)) found.add(code);
        tail = window.slice(-512);
      }
    },
    finish() {
      tail = '';
      const result = [...found].sort(); found.clear();
      return result.length ? result : ['UNKNOWN_COMMAND_FAILURE'];
    },
  };
}
