// No log line, URL, path, exception body or matched capture group leaves this
// module. A bounded rolling tail handles markers split across stream chunks.
export const DIAGNOSTICS = Object.freeze([
  'SDK_MISSING', 'BUILD_TOOLS_MISSING', 'NDK_MISSING', 'CMAKE_MISSING',
  'FILESYSTEM_PERMISSION', 'READ_ONLY_FILESYSTEM', 'NETWORK_DNS', 'NETWORK_DOWNLOAD',
  'JAVA_HEAP_OOM', 'JAVA_METASPACE_OOM', 'GRADLE_DAEMON_DISAPPEARED',
  'COMPILATION_FAILED', 'UNKNOWN_COMMAND_FAILURE', 'FINAL_CAUSE_UNKNOWN', 'JAVA_PREFLIGHT_FAILED', 'SDK_PREFLIGHT_FAILED',
  'TMP_EXEC_PERMISSION', 'WORK_EXEC_PERMISSION', 'SDK_WRITE_PERMISSION',
  'TMP_NATIVE_LOAD_PERMISSION', 'WORK_NATIVE_LOAD_PERMISSION',
  'GRADLE_TASK_CONFIGURE_CMAKE', 'GRADLE_TASK_COMPILE_KOTLIN', 'GRADLE_TASK_COMPILE_NATIVE', 'GRADLE_TASK_PACKAGE',
  'GRADLE_EXEC_NODE', 'GRADLE_EXEC_JAVA', 'GRADLE_EXEC_CMAKE', 'GRADLE_EXEC_NINJA',
  'GRADLE_EXEC_AAPT2', 'GRADLE_EXEC_CLANG', 'GRADLE_EXEC_HERMESC',
]);
const patterns = [
  ['SDK_MISSING', /SDK location not found|Failed to find Platform SDK|(?:platforms;android-[\d.]+|Android SDK Platform)[^\n]{0,100}(?:not installed|not accepted|missing)/i],
  ['BUILD_TOOLS_MISSING', /Failed to find Build Tools revision|(?:Build Tools|build-tools;)[^\n]{0,100}(?:not found|not installed|missing|corrupted|not accepted)/i],
  ['NDK_MISSING', /(?:NDK|ndk;)[^\n]{0,120}(?:not found|not installed|missing|does not have a source.properties|not accepted)|(?:failed to find|failed to install)[^\n]{0,100}\bNDK\b/i],
  ['CMAKE_MISSING', /CMake[^\n]{0,120}(?:not found|not installed|missing|not accepted)|(?:failed to find|failed to install)[\s\S]{0,200}CMake/i],
  ['FILESYSTEM_PERMISSION', /Permission denied|\bEACCES\b|\bEPERM\b|(?:directory|file|SDK)[^\n]{0,80}not writable/i],
  ['READ_ONLY_FILESYSTEM', /Read-only file system|\bEROFS\b|(?:directory|SDK)[^\n]{0,80}read.only/i],
  ['TMP_EXEC_PERMISSION', /(?:Cannot run program ["']\/tmp\/[^\n]{0,240}(?:Permission denied|error=13)|(?:spawn|exec(?:ve)?)[^\n]{0,30}\/tmp\/[^\n]{0,240}\bEACCES\b|\bEACCES\b[^\n]{0,30}(?:spawn|exec(?:ve)?) \/tmp\/)/i],
  ['WORK_EXEC_PERMISSION', /(?:Cannot run program ["']\/work\/[^\n]{0,240}(?:Permission denied|error=13)|(?:spawn|exec(?:ve)?)[^\n]{0,30}\/work\/[^\n]{0,240}\bEACCES\b|\bEACCES\b[^\n]{0,30}(?:spawn|exec(?:ve)?) \/work\/)/i],
  ['SDK_WRITE_PERMISSION', /(?:cannot|could not|failed to|unable to) (?:create|write|save|install|mkdir)[^\n]{0,120}\/opt\/android(?:\/|\b)[^\n]{0,200}(?:Permission denied|read.only|EACCES|EROFS)|(?:EACCES|EROFS)[^\n]{0,40}(?:mkdir|write|open[^\n]{0,10}["']w)[^\n]{0,40}\/opt\/android(?:\/|\b)/i],
  ['TMP_NATIVE_LOAD_PERMISSION', /\/tmp\/[^\n]{0,240}(?:failed to map segment from shared object|cannot enable executable stack|Permission denied[^\n]{0,30}(?:dlopen|System\.load))|(?:dlopen|System\.load)[^\n]{0,80}\/tmp\/[^\n]{0,200}Permission denied/i],
  ['WORK_NATIVE_LOAD_PERMISSION', /\/work\/[^\n]{0,240}(?:failed to map segment from shared object|cannot enable executable stack|Permission denied[^\n]{0,30}(?:dlopen|System\.load))|(?:dlopen|System\.load)[^\n]{0,80}\/work\/[^\n]{0,200}Permission denied/i],
  ['NETWORK_DNS', /UnknownHostException|\bENOTFOUND\b|\bEAI_AGAIN\b|Temporary failure in name resolution|Could not resolve host/i],
  ['NETWORK_DOWNLOAD', /Could not (?:GET|HEAD|download)|Failed to download|SSLHandshakeException|PKIX path building failed|Connection reset|connect(?:ion)? timed out|HTTP [45]\d\d/i],
  ['JAVA_HEAP_OOM', /OutOfMemoryError:\s*(?:Java heap space|GC overhead limit exceeded)|java heap space/i],
  ['JAVA_METASPACE_OOM', /OutOfMemoryError:\s*(?:Metaspace|Compressed class space)/i],
  ['GRADLE_DAEMON_DISAPPEARED', /Gradle build daemon disappeared unexpectedly|daemon has disappeared/i],
  ['COMPILATION_FAILED', /Compilation (?:error|failed)|CMake Error|ninja: build stopped|Execution failed for task[^\n]{0,160}(?:compile|externalNativeBuild)|clang\+\+: error:/i],
  ['GRADLE_TASK_CONFIGURE_CMAKE', /Execution failed for task ["'][^"'\n]{0,160}:configureCMake[^"'\n]{0,80}["']/i, true],
  ['GRADLE_TASK_COMPILE_KOTLIN', /Execution failed for task ["'][^"'\n]{0,160}:compile[^"'\n]{0,80}Kotlin["']/i, true],
  ['GRADLE_TASK_COMPILE_NATIVE', /Execution failed for task ["'][^"'\n]{0,160}:(?:externalNativeBuild|buildCMake|compile[^"'\n]{0,60}(?:Cxx|Cpp))[^"'\n]{0,80}["']/i, true],
  ['GRADLE_TASK_PACKAGE', /Execution failed for task ["'][^"'\n]{0,160}:package[^"'\n]{0,80}["']/i, true],
  ['GRADLE_EXEC_NODE', /(?:Cannot run program ["']|(?:starting process|failed to start)[^\n]{0,80}command ['"])(?:[^"'\n]{0,300}\/)?node["']/i, true],
  ['GRADLE_EXEC_JAVA', /(?:Cannot run program ["']|(?:starting process|failed to start)[^\n]{0,80}command ['"])(?:[^"'\n]{0,300}\/)?java["']/i, true],
  ['GRADLE_EXEC_CMAKE', /(?:Cannot run program ["']|(?:starting process|failed to start)[^\n]{0,80}command ['"])(?:[^"'\n]{0,300}\/)?cmake["']/i, true],
  ['GRADLE_EXEC_NINJA', /(?:Cannot run program ["']|(?:starting process|failed to start)[^\n]{0,80}command ['"])(?:[^"'\n]{0,300}\/)?ninja(?:\.real)?["']/i, true],
  ['GRADLE_EXEC_AAPT2', /(?:Cannot run program ["']|(?:starting process|failed to start)[^\n]{0,80}command ['"])(?:[^"'\n]{0,300}\/)?aapt2["']/i, true],
  ['GRADLE_EXEC_CLANG', /(?:Cannot run program ["']|(?:starting process|failed to start)[^\n]{0,80}command ['"])(?:[^"'\n]{0,300}\/)?clang(?:\+\+)?["']/i, true],
  ['GRADLE_EXEC_HERMESC', /(?:Cannot run program ["']|(?:starting process|failed to start)[^\n]{0,80}command ['"])(?:[^"'\n]{0,300}\/)?hermesc["']/i, true],

];

// A warning earlier in EAS output is an observation, not the final Gradle cause.
// Prefer recognized errors in the last explicit failure section. Otherwise keep
// bounded hints and mark final causality unknown; never retain the section text.
const markers = /FAILURE: Build failed with an exception\.|\* What went wrong:|\* Try:|\* Get more help|BUILD FAILED/g;
export function failureClassifier() {
  let tail = '', processed = 0, lastMarker = -1, finalStart = -1, finalEnd = Infinity;
  const found = new Set(), finalFound = new Set();
  let hasFinalCause = false;
  return {
    consume(chunk) {
      const text = String(chunk);
      for (let offset = 0; offset < text.length; offset += 4096) {
        const part = text.slice(offset, offset + 4096);
        const window = tail + part, base = processed - tail.length;
        processed += part.length;
        for (const marker of window.matchAll(markers)) {
          const position = base + marker.index;
          if (position <= lastMarker) continue;
          lastMarker = position;
          if (marker[0].startsWith('FAILURE:') || marker[0].startsWith('* What')) {
            finalStart = position + marker[0].length; finalEnd = Infinity; finalFound.clear(); hasFinalCause = false;
          } else if (finalStart >= 0) finalEnd = Math.min(finalEnd, position);
        }
        for (const [code, pattern, contextOnly = false] of patterns) {
          for (const match of window.matchAll(new RegExp(pattern.source, pattern.flags + 'g'))) {
            const position = base + match.index;
            const inFailure = finalStart >= 0 && position >= finalStart && position < finalEnd;
            if (!contextOnly || inFailure) found.add(code);
            if (inFailure) { finalFound.add(code); if (!contextOnly && code !== 'FILESYSTEM_PERMISSION') hasFinalCause = true; }
          }
        }
        tail = window.slice(-512);
      }
    },
    finish() {
      const result = [...(finalFound.size ? finalFound : found)];
      if (found.size && !hasFinalCause) result.push('FINAL_CAUSE_UNKNOWN');
      tail = ''; processed = 0; lastMarker = -1; finalStart = -1; finalEnd = Infinity;
      found.clear(); finalFound.clear(); hasFinalCause = false;
      return result.length ? result.sort() : ['UNKNOWN_COMMAND_FAILURE'];
    },
  };
}
