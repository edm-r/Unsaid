#include "UnsaidVoiceCodec.h"
#include "../vendor/opus/include/opus.h"
#include "../vendor/opusenc/include/opusenc.h"
#include <assert.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef struct { unsigned char *bytes; int size; int capacity; int64_t bytesRead; int largestRead; } TestStream;
static int append(void *context, const unsigned char *bytes, int length) {
  TestStream *stream = context;
  if (length < 0 || stream->size + length > 5 * 1024 * 1024) return 1;
  if (stream->size + length > stream->capacity) {
    stream->capacity = stream->size + length + 65536;
    stream->bytes = realloc(stream->bytes, stream->capacity);
    if (!stream->bytes) return 1;
  }
  memcpy(stream->bytes + stream->size, bytes, length); stream->size += length;
  return 0;
}
static int read_at(void *context, int64_t offset, unsigned char *bytes, int length) {
  TestStream *stream = context;
  if (offset < 0 || length < 0 || offset + length > stream->size) return -1;
  memcpy(bytes, stream->bytes + offset, length);
  stream->bytesRead += length;
  if (length > stream->largestRead) stream->largestRead = length;
  return length;
}
int main(void) {
  assert(strcmp(opus_get_version_string(), "libopus 1.6.1") == 0);
  assert(strcmp(ope_get_version_string(), "libopusenc 0.3") == 0);
  TestStream stream = {0};
  UVEncoder *encoder = uv_encoder_create(&stream, append); assert(encoder);
  int16_t frame[960];
  for (int i = 0; i < 960; ++i) frame[i] = (int16_t)(12000 * sin(i * 440.0 * 6.283185307 / 48000));
  for (int i = 0; i < 91 * 50; ++i) assert(uv_encoder_push(encoder, frame, 960) == 960);
  assert(uv_encoder_samples(encoder) == 91 * 48000);
  assert(uv_encoder_finish(encoder) == 0); assert(uv_encoder_finish(encoder) == 0);
  uv_encoder_destroy(encoder);
  assert(stream.size > 262144 && stream.size < 400000);
  assert(memcmp(stream.bytes, "OggS", 4) == 0);
  assert(memcmp(stream.bytes + 28, "OpusHead", 8) == 0);
  UVDecoder *decoder = uv_decoder_create(&stream, read_at, stream.size); assert(decoder);
  assert(uv_decoder_duration_ms(decoder) == 91000);
  int16_t decoded[5760];
  int count = uv_decoder_read(decoder, decoded, 5760); assert(count > 0);
  // Callback playback begins with head/tail ranges before the complete object is read.
  assert(stream.bytesRead < stream.size);
  const int64_t beforePlaybackBytes = stream.bytesRead;
  assert(uv_decoder_seek_ms(decoder, 45000) == 0);
  assert(uv_decoder_read(decoder, decoded, 5760) > 0);
  assert(uv_decoder_position_ms(decoder) >= 45000);
  assert(uv_decoder_seek_ms(decoder, 91000) == 0);
  assert(uv_decoder_position_ms(decoder) == 91000);
  assert(uv_decoder_read(decoder, decoded, 5760) == 0);
  assert(uv_decoder_seek_ms(decoder, 0) == 0);
  int64_t samples = 0;
  while ((count = uv_decoder_read(decoder, decoded, 5760)) > 0) samples += count;
  assert(count == 0 && samples == 91 * 48000);
  uv_decoder_destroy(decoder);
  // A renamed/invalid object cannot become an Opus voice.
  unsigned char original = stream.bytes[0]; stream.bytes[0] = 'X';
  assert(!uv_decoder_create(&stream, read_at, stream.size)); stream.bytes[0] = original;
  TestStream short_voice = {0};
  encoder = uv_encoder_create(&short_voice, append); assert(encoder);
  assert(uv_encoder_finish(encoder) == -1); // Empty voices are rejected, not a one-second minimum.
  assert(uv_encoder_push(encoder, frame, 1) == 1); assert(uv_encoder_finish(encoder) == 0);
  uv_encoder_destroy(encoder);
  decoder = uv_decoder_create(&short_voice, read_at, short_voice.size); assert(decoder);
  assert(uv_decoder_duration_ms(decoder) == 1); assert(uv_decoder_read(decoder, decoded, 5760) == 1);
  assert(uv_decoder_seek_ms(decoder, 1) == 0); assert(uv_decoder_read(decoder, decoded, 5760) == 0);
  assert(uv_decoder_position_ms(decoder) == 1);
  assert(uv_decoder_seek_ms(decoder, 2) != 0);
  assert(uv_decoder_read(decoder, decoded, 5760) == 0);
  assert(uv_decoder_seek_ms(decoder, 0) == 0);
  assert(uv_decoder_read(decoder, decoded, 5760) == 1);
  uv_decoder_destroy(decoder); free(short_voice.bytes);
  TestStream limited = {0};
  encoder = uv_encoder_create(&limited, append); assert(encoder);
  for (int i = 0; i < 900 * 50; ++i) assert(uv_encoder_push(encoder, frame, 960) == 960);
  assert(uv_encoder_push(encoder, frame, 960) == 0); assert(uv_encoder_samples(encoder) == INT64_C(900) * 48000);
  assert(uv_encoder_finish(encoder) == 0); uv_encoder_destroy(encoder);
  decoder = uv_decoder_create(&limited, read_at, limited.size); assert(decoder);
  assert(uv_decoder_duration_ms(decoder) == 900000); assert(limited.size < 5 * 1024 * 1024);
  uv_decoder_destroy(decoder); free(limited.bytes);
  printf("{\"passed\":true,\"codec\":\"opus\",\"container\":\"ogg\",\"channels\":1,\"durationMs\":91000,\"encodedBytes\":%d,\"bytesReadBeforeFirstPlayback\":%lld,\"largestCallbackBytes\":%d,\"decodedSamples\":%lld,\"seekAndMalformedChecked\":true,\"fifteenMinuteLimitChecked\":true,\"oneSampleVoiceDecoded\":true}\n", stream.size, (long long)beforePlaybackBytes, stream.largestRead, (long long)samples);
  free(stream.bytes);
  return 0;
}
