#include <jni.h>
#include <cstdint>
#include <cstring>
#include <new>
#include "UnsaidVoiceCodec.h"

struct Callback {
  JavaVM *vm = nullptr;
  jobject object = nullptr;
  jmethodID method = nullptr;
  UVEncoder *encoder = nullptr;
  UVDecoder *decoder = nullptr;
};
static JNIEnv *environment(Callback *value) {
  JNIEnv *env = nullptr;
  if (!value || value->vm->GetEnv(reinterpret_cast<void **>(&env), JNI_VERSION_1_6) != JNI_OK) return nullptr;
  return env;
}
static int write_bytes(void *raw, const unsigned char *bytes, int length) {
  auto *value = static_cast<Callback *>(raw); JNIEnv *env = environment(value);
  if (!env || length <= 0 || length > 262144) return -1;
  jbyteArray data = env->NewByteArray(length); if (!data) return -1;
  env->SetByteArrayRegion(data, 0, length, reinterpret_cast<const jbyte *>(bytes));
  jboolean accepted = env->CallBooleanMethod(value->object, value->method, data);
  env->DeleteLocalRef(data);
  if (env->ExceptionCheck()) { env->ExceptionClear(); return -1; }
  return accepted ? 0 : -1;
}
static int read_bytes(void *raw, int64_t offset, unsigned char *bytes, int length) {
  auto *value = static_cast<Callback *>(raw); JNIEnv *env = environment(value);
  if (!env || offset < 0 || length <= 0 || length > 262144) return -1;
  auto data = static_cast<jbyteArray>(env->CallObjectMethod(value->object, value->method, static_cast<jlong>(offset), static_cast<jint>(length)));
  if (env->ExceptionCheck()) { env->ExceptionClear(); return -1; }
  if (!data) return -1;
  const int count = env->GetArrayLength(data);
  if (count < 0 || count > length) { env->DeleteLocalRef(data); return -1; }
  env->GetByteArrayRegion(data, 0, count, reinterpret_cast<jbyte *>(bytes)); env->DeleteLocalRef(data);
  return env->ExceptionCheck() ? (env->ExceptionClear(), -1) : count;
}
static Callback *callback(JNIEnv *env, jobject object, const char *name, const char *signature) {
  auto *value = new(std::nothrow) Callback(); if (!value) return nullptr;
  env->GetJavaVM(&value->vm); value->object = env->NewGlobalRef(object);
  jclass cls = env->GetObjectClass(object); value->method = env->GetMethodID(cls, name, signature); env->DeleteLocalRef(cls);
  if (!value->object || !value->method || env->ExceptionCheck()) { env->ExceptionClear(); if (value->object) env->DeleteGlobalRef(value->object); delete value; return nullptr; }
  return value;
}
static void release(JNIEnv *env, Callback *value) {
  if (!value) return;
  if (value->encoder) uv_encoder_destroy(value->encoder);
  if (value->decoder) uv_decoder_destroy(value->decoder);
  env->DeleteGlobalRef(value->object); delete value;
}
static Callback *ptr(jlong handle) { return reinterpret_cast<Callback *>(static_cast<intptr_t>(handle)); }
extern "C" JNIEXPORT jlong JNICALL Java_com_merh_unsaid_voice_VoiceCodec_encoderCreate(JNIEnv *env, jobject, jobject sink) {
  Callback *value = callback(env, sink, "write", "([B)Z"); if (!value) return 0;
  value->encoder = uv_encoder_create(value, write_bytes); if (!value->encoder) { release(env, value); return 0; }
  return reinterpret_cast<jlong>(value);
}
extern "C" JNIEXPORT jint JNICALL Java_com_merh_unsaid_voice_VoiceCodec_encoderPush(JNIEnv *env, jobject, jlong handle, jshortArray pcm, jint count) {
  Callback *value = ptr(handle); if (!value || !value->encoder || count <= 0 || count > env->GetArrayLength(pcm) || count > 48000) return -1;
  jshort *samples = env->GetShortArrayElements(pcm, nullptr); if (!samples) return -1;
  int result = uv_encoder_push(value->encoder, samples, count); env->ReleaseShortArrayElements(pcm, samples, JNI_ABORT); return result;
}
extern "C" JNIEXPORT jint JNICALL Java_com_merh_unsaid_voice_VoiceCodec_encoderFinish(JNIEnv *, jobject, jlong handle) { return ptr(handle) ? uv_encoder_finish(ptr(handle)->encoder) : -1; }
extern "C" JNIEXPORT jlong JNICALL Java_com_merh_unsaid_voice_VoiceCodec_encoderSamples(JNIEnv *, jobject, jlong handle) { return ptr(handle) ? uv_encoder_samples(ptr(handle)->encoder) : 0; }
extern "C" JNIEXPORT void JNICALL Java_com_merh_unsaid_voice_VoiceCodec_encoderDestroy(JNIEnv *env, jobject, jlong handle) { release(env, ptr(handle)); }
extern "C" JNIEXPORT jlong JNICALL Java_com_merh_unsaid_voice_VoiceCodec_decoderCreate(JNIEnv *env, jobject, jobject source, jlong size) {
  Callback *value = callback(env, source, "readAt", "(JI)[B"); if (!value) return 0;
  value->decoder = uv_decoder_create(value, read_bytes, size); if (!value->decoder) { release(env, value); return 0; }
  return reinterpret_cast<jlong>(value);
}
extern "C" JNIEXPORT jint JNICALL Java_com_merh_unsaid_voice_VoiceCodec_decoderRead(JNIEnv *env, jobject, jlong handle, jshortArray pcm) {
  Callback *value = ptr(handle); if (!value || !value->decoder) return -1;
  const int size = env->GetArrayLength(pcm); if (size <= 0 || size > 48000) return -1;
  jshort *samples = env->GetShortArrayElements(pcm, nullptr); if (!samples) return -1;
  int result = uv_decoder_read(value->decoder, samples, size); env->ReleaseShortArrayElements(pcm, samples, 0); return result;
}
extern "C" JNIEXPORT jint JNICALL Java_com_merh_unsaid_voice_VoiceCodec_decoderSeek(JNIEnv *, jobject, jlong handle, jlong ms) { return ptr(handle) ? uv_decoder_seek_ms(ptr(handle)->decoder, ms) : -1; }
extern "C" JNIEXPORT jlong JNICALL Java_com_merh_unsaid_voice_VoiceCodec_decoderDuration(JNIEnv *, jobject, jlong handle) { return ptr(handle) ? uv_decoder_duration_ms(ptr(handle)->decoder) : 0; }
extern "C" JNIEXPORT jlong JNICALL Java_com_merh_unsaid_voice_VoiceCodec_decoderPosition(JNIEnv *, jobject, jlong handle) { return ptr(handle) ? uv_decoder_position_ms(ptr(handle)->decoder) : 0; }
extern "C" JNIEXPORT void JNICALL Java_com_merh_unsaid_voice_VoiceCodec_decoderDestroy(JNIEnv *env, jobject, jlong handle) { release(env, ptr(handle)); }
