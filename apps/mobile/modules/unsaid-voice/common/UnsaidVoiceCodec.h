#ifndef UNSAID_VOICE_CODEC_H
#define UNSAID_VOICE_CODEC_H
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif
typedef struct UVEncoder UVEncoder;
typedef struct UVDecoder UVDecoder;
typedef int (*UVWrite)(void *context, const unsigned char *bytes, int length);
typedef int (*UVReadAt)(void *context, int64_t offset, unsigned char *bytes, int length);
UVEncoder *uv_encoder_create(void *context, UVWrite write);
int uv_encoder_push(UVEncoder *encoder, const int16_t *pcm, int samples);
int uv_encoder_finish(UVEncoder *encoder);
int64_t uv_encoder_samples(const UVEncoder *encoder);
void uv_encoder_destroy(UVEncoder *encoder);
UVDecoder *uv_decoder_create(void *context, UVReadAt read, int64_t byte_size);
int uv_decoder_read(UVDecoder *decoder, int16_t *pcm, int max_samples);
int uv_decoder_seek_ms(UVDecoder *decoder, int64_t milliseconds);
int64_t uv_decoder_duration_ms(UVDecoder *decoder);
int64_t uv_decoder_position_ms(UVDecoder *decoder);
void uv_decoder_destroy(UVDecoder *decoder);
#ifdef __cplusplus
}
#endif
#endif
