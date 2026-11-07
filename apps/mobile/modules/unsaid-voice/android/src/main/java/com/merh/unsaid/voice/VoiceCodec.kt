package com.merh.unsaid.voice

internal interface CodecSink { fun write(bytes: ByteArray): Boolean }
internal interface CodecSource { fun readAt(offset: Long, length: Int): ByteArray }
internal object VoiceCodec {
  init { System.loadLibrary("unsaid_voice") }
  external fun encoderCreate(sink: CodecSink): Long
  external fun encoderPush(handle: Long, pcm: ShortArray, count: Int): Int
  external fun encoderFinish(handle: Long): Int
  external fun encoderSamples(handle: Long): Long
  external fun encoderDestroy(handle: Long)
  external fun decoderCreate(source: CodecSource, byteSize: Long): Long
  external fun decoderRead(handle: Long, pcm: ShortArray): Int
  external fun decoderSeek(handle: Long, milliseconds: Long): Int
  external fun decoderDuration(handle: Long): Long
  external fun decoderPosition(handle: Long): Long
  external fun decoderDestroy(handle: Long)
}
