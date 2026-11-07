#include "UnsaidVoiceCodec.h"
#include "opusenc.h"
#include "opusfile.h"
#include <stdio.h>
#include <stdlib.h>

#define UV_MAX_SAMPLES (INT64_C(900) * 48000)
struct UVEncoder { OggOpusEnc *encoder; void *context; UVWrite write; int64_t samples; int finished; };
struct UVDecoder { OggOpusFile *file; void *context; UVReadAt read; int64_t size; int64_t position; int at_end; };

static int uv_write(void *context, const unsigned char *bytes, opus_int32 length) {
  UVEncoder *encoder = context;
  return encoder->write(encoder->context, bytes, length) == 0 ? 0 : 1;
}
static int uv_close(void *context) { (void)context; return 0; }

UVEncoder *uv_encoder_create(void *context, UVWrite write) {
  if (!write) return NULL;
  UVEncoder *value = calloc(1, sizeof(*value));
  if (!value) return NULL;
  value->context = context; value->write = write;
  OggOpusComments *comments = ope_comments_create();
  if (!comments) { free(value); return NULL; }
  const OpusEncCallbacks callbacks = { uv_write, uv_close };
  int error = 0;
  value->encoder = ope_encoder_create_callbacks(&callbacks, value, comments, 48000, 1, 0, &error);
  ope_comments_destroy(comments);
  if (!value->encoder || error ||
      ope_encoder_ctl(value->encoder, OPUS_SET_BITRATE(24000)) != OPE_OK ||
      ope_encoder_ctl(value->encoder, OPUS_SET_VBR(0)) != OPE_OK ||
      ope_encoder_ctl(value->encoder, OPUS_SET_APPLICATION(OPUS_APPLICATION_VOIP)) != OPE_OK ||
      ope_encoder_ctl(value->encoder, OPE_SET_COMMENT_PADDING(0)) != OPE_OK ||
      ope_encoder_ctl(value->encoder, OPE_SET_MUXING_DELAY(4800)) != OPE_OK) {
    uv_encoder_destroy(value); return NULL;
  }
  return value;
}
int uv_encoder_push(UVEncoder *encoder, const int16_t *pcm, int samples) {
  if (!encoder || !pcm || samples < 0 || encoder->finished) return -1;
  const int64_t remaining = UV_MAX_SAMPLES - encoder->samples;
  if (samples > remaining) samples = (int)remaining;
  if (samples && ope_encoder_write(encoder->encoder, pcm, samples) != OPE_OK) return -1;
  encoder->samples += samples;
  return samples;
}
int uv_encoder_finish(UVEncoder *encoder) {
  if (!encoder || !encoder->samples) return -1;
  if (encoder->finished) return 0;
  if (ope_encoder_drain(encoder->encoder) != OPE_OK) return -1;
  encoder->finished = 1;
  return 0;
}
int64_t uv_encoder_samples(const UVEncoder *encoder) { return encoder ? encoder->samples : 0; }
void uv_encoder_destroy(UVEncoder *encoder) {
  if (encoder) { if (encoder->encoder) ope_encoder_destroy(encoder->encoder); free(encoder); }
}

static int uv_read(void *context, unsigned char *bytes, int length) {
  UVDecoder *decoder = context;
  if (length < 0 || decoder->position > decoder->size) return -1;
  const int64_t remaining = decoder->size - decoder->position;
  if (length > remaining) length = (int)remaining;
  if (!length) return 0;
  int count = decoder->read(decoder->context, decoder->position, bytes, length);
  if (count < 0 || count > length) return -1;
  decoder->position += count;
  return count;
}
static int uv_seek(void *context, opus_int64 offset, int whence) {
  UVDecoder *decoder = context;
  const int64_t base = whence == SEEK_SET ? 0 : whence == SEEK_CUR ? decoder->position : whence == SEEK_END ? decoder->size : -1;
  if (base < 0 || offset < -base || offset > decoder->size - base) return -1;
  decoder->position = base + offset;
  return 0;
}
static opus_int64 uv_tell(void *context) { return ((UVDecoder *)context)->position; }
UVDecoder *uv_decoder_create(void *context, UVReadAt read, int64_t byte_size) {
  if (!read || byte_size <= 0 || byte_size > 5 * 1024 * 1024) return NULL;
  UVDecoder *value = calloc(1, sizeof(*value));
  if (!value) return NULL;
  value->context = context; value->read = read; value->size = byte_size;
  const OpusFileCallbacks callbacks = { uv_read, uv_seek, uv_tell, NULL };
  int error = 0;
  value->file = op_open_callbacks(value, &callbacks, NULL, 0, &error);
  if (!value->file || error || op_link_count(value->file) != 1 || op_channel_count(value->file, -1) != 1 ||
      op_pcm_total(value->file, -1) <= 0 || op_pcm_total(value->file, -1) > UV_MAX_SAMPLES) {
    uv_decoder_destroy(value); return NULL;
  }
  return value;
}
int uv_decoder_read(UVDecoder *decoder, int16_t *pcm, int max_samples) {
  if (!decoder || !pcm || max_samples <= 0 || max_samples > 48000) return -1;
  if (decoder->at_end) return 0;
  return op_read(decoder->file, pcm, max_samples, NULL);
}
int uv_decoder_seek_ms(UVDecoder *decoder, int64_t milliseconds) {
  if (!decoder || milliseconds < 0 || milliseconds > 900000) return -1;
  const int64_t total = op_pcm_total(decoder->file, -1);
  if (total < 0 || milliseconds > (total + 47) / 48) return -1;
  const int64_t requested = milliseconds * 48;
  // opusfile's PCM seek range excludes EOF, while the UI's duration includes
  // the rounded last millisecond. Represent that valid endpoint explicitly.
  if (requested >= total) { decoder->at_end = 1; return 0; }
  const int result = op_pcm_seek(decoder->file, requested);
  if (!result) decoder->at_end = 0;
  return result;
}
int64_t uv_decoder_duration_ms(UVDecoder *decoder) { return decoder ? (op_pcm_total(decoder->file, -1) + 47) / 48 : 0; }
int64_t uv_decoder_position_ms(UVDecoder *decoder) { return decoder ? decoder->at_end ? uv_decoder_duration_ms(decoder) : op_pcm_tell(decoder->file) / 48 : 0; }
void uv_decoder_destroy(UVDecoder *decoder) { if (decoder) { if (decoder->file) op_free(decoder->file); free(decoder); } }
