cmake_minimum_required(VERSION 3.22)
project(unsaid_voice LANGUAGES C CXX)
get_filename_component(VOICE_ROOT "${CMAKE_CURRENT_SOURCE_DIR}/.." ABSOLUTE)
file(READ "${VOICE_ROOT}/codec-sources.json" CODEC_JSON)
string(JSON SOURCE_COUNT LENGTH "${CODEC_JSON}")
math(EXPR LAST_SOURCE "${SOURCE_COUNT}-1")
set(CODEC_SOURCES "${VOICE_ROOT}/common/UnsaidVoiceCodec.c")
foreach(INDEX RANGE 0 ${LAST_SOURCE})
  string(JSON RELATIVE_SOURCE GET "${CODEC_JSON}" ${INDEX})
  list(APPEND CODEC_SOURCES "${VOICE_ROOT}/${RELATIVE_SOURCE}")
endforeach()
add_library(unsaid_voice SHARED src/main/cpp/VoiceCodecJni.cpp ${CODEC_SOURCES})
set_target_properties(unsaid_voice PROPERTIES C_STANDARD 99 CXX_STANDARD 17)
target_compile_options(unsaid_voice PRIVATE -O2)
target_compile_definitions(unsaid_voice PRIVATE OPUS_BUILD USE_ALLOCA HAVE_LRINTF HAVE_LRINT HAVE_ROUND HAVE_STDINT_H OUTSIDE_SPEEX RANDOM_PREFIX=libopusenc OPUS_HAVE_OPUS_PROJECTION_H)
target_include_directories(unsaid_voice PRIVATE
  "${VOICE_ROOT}/common" "${VOICE_ROOT}/vendor/opus" "${VOICE_ROOT}/vendor/opus/include"
  "${VOICE_ROOT}/vendor/opus/celt" "${VOICE_ROOT}/vendor/opus/silk" "${VOICE_ROOT}/vendor/opus/silk/float"
  "${VOICE_ROOT}/vendor/opusenc/include" "${VOICE_ROOT}/vendor/opusenc/src"
  "${VOICE_ROOT}/vendor/ogg/include" "${VOICE_ROOT}/vendor/opusfile/include" "${VOICE_ROOT}/vendor/opusfile/src")
target_link_libraries(unsaid_voice PRIVATE m)
# Android 15+ must be able to load every native library with 16 KiB pages.
target_link_options(unsaid_voice PRIVATE "-Wl,-z,max-page-size=16384" "-Wl,-z,common-page-size=16384")
