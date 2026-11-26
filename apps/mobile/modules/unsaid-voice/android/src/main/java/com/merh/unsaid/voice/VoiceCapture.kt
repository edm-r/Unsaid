package com.merh.unsaid.voice

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Build
import android.os.Process
import android.os.SystemClock
import org.json.JSONObject
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.abs

/** Only explicit release or the declared 15-minute cap may commit; interruptions discard staging. */
internal class VoiceCapture(private val context:Context,val request:JSONObject,private val store:VoiceStore,
  private val allowed:()->Boolean,private val interactive:()->Boolean,private val emit:(Map<String,Any?>)->Unit) {
  val scope=VoiceScope.parse(request)
  val captureId=request.getString("captureId")
  private val operationId=request.getString("operationId")
  private val stopping=AtomicBoolean(false);private val started=CountDownLatch(1);private val done=CountDownLatch(1)
  private val stopLock=Any();@Volatile private var commitRequested=false;@Volatile private var cancelled=false
  @Volatile private var recorder:AudioRecord?=null;@Volatile private var completed:JSONObject?=null
  @Volatile private var failure:String?=null
  val isFinished:Boolean get()=done.count==0L
  private fun state(phase:String,duration:Long,metering:Double=0.0)=emit(mapOf("captureId" to captureId,"type" to "state","phase" to phase,"durationMs" to duration,"metering" to metering))
  init { requireVoice(UUID_PATTERN.matches(captureId) && UUID_PATTERN.matches(operationId),"VOICE_INVALID_SCOPE") }
  fun start() {
    requireVoice(context.checkSelfPermission(Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_GRANTED,"VOICE_PERMISSION_REQUIRED")
    Thread({run()},"UnsaidVoiceCapture").apply{isDaemon=true;start()}
    if(!started.await(8,TimeUnit.SECONDS)){stop(false);throw VoiceFailure("VOICE_CAPTURE_UNAVAILABLE")}
    failure?.let{throw VoiceFailure(it)}
  }
  fun stop(commit:Boolean) {
    synchronized(stopLock) {
      if(!commit){cancelled=true;commitRequested=false}
      if(stopping.compareAndSet(false,true))commitRequested=commit && !cancelled
    }
    try{recorder?.stop()}catch(_:Exception){}
  }
  fun interrupt() {
    // A lifecycle interruption cannot silently undo a release that already requested durable commit.
    synchronized(stopLock){if(commitRequested)return;failure="VOICE_CAPTURE_INTERRUPTED";stop(false)}
  }
  fun awaitResult():JSONObject? {
    requireVoice(done.await(12,TimeUnit.SECONDS),"VOICE_CAPTURE_INTERRUPTED")
    failure?.let{throw VoiceFailure(it)};return completed
  }
  fun awaitStopped() { requireVoice(done.await(12,TimeUnit.SECONDS),"VOICE_CAPTURE_INTERRUPTED") }
  private fun run() {
    var encoder=0L;var stage:VoiceStore.Staging?=null;var focus:VoiceFocus?=null;val pcm=ShortArray(960)
    try {
      Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO)
      if(stopping.get())return
      requireVoice(allowed() && interactive(),"VOICE_ACCESS_REVOKED")
      state("starting",0)
      focus=VoiceFocus(context,true){interrupt()};requireVoice(focus.acquire(),"VOICE_CAPTURE_UNAVAILABLE")
      stage=store.begin(scope,operationId)
      encoder=VoiceCodec.encoderCreate(stage);requireVoice(encoder!=0L,"VOICE_CAPTURE_UNAVAILABLE")
      val minimum=AudioRecord.getMinBufferSize(SAMPLE_RATE,AudioFormat.CHANNEL_IN_MONO,AudioFormat.ENCODING_PCM_16BIT)
      requireVoice(minimum>0,"VOICE_CAPTURE_UNAVAILABLE")
      val record=AudioRecord.Builder().setAudioSource(MediaRecorder.AudioSource.VOICE_RECOGNITION)
        .setAudioFormat(AudioFormat.Builder().setSampleRate(SAMPLE_RATE).setChannelMask(AudioFormat.CHANNEL_IN_MONO).setEncoding(AudioFormat.ENCODING_PCM_16BIT).build())
        .setBufferSizeInBytes(maxOf(minimum,pcm.size*2*4)).build()
      recorder=record;requireVoice(record.state==AudioRecord.STATE_INITIALIZED,"VOICE_CAPTURE_UNAVAILABLE")
      synchronized(stopLock) {
        if(stopping.get())return
        requireVoice(interactive(),"VOICE_CAPTURE_INTERRUPTED")
        record.startRecording();requireVoice(record.recordingState==AudioRecord.RECORDSTATE_RECORDING,"VOICE_CAPTURE_UNAVAILABLE")
      }
      started.countDown();state("recording",0)
      var samples=0L;var lastEvent=0L
      while(!stopping.get()) {
        requireVoice(allowed(),"VOICE_ACCESS_REVOKED")
        synchronized(stopLock) {
          // A release already accepted by stop(true) owns its durable finalization,
          // even when this loop iteration entered before that release.
          if(!interactive() && !commitRequested){failure="VOICE_CAPTURE_INTERRUPTED";cancelled=true;stopping.set(true)}
        }
        if(stopping.get())break
        val remaining=(MAX_SAMPLES-samples).coerceAtMost(pcm.size.toLong()).toInt()
        if(remaining<=0){stop(true);break}
        val count=record.read(pcm,0,remaining,AudioRecord.READ_BLOCKING)
        if(count<=0){if(stopping.get())break;throw VoiceFailure("VOICE_CAPTURE_INTERRUPTED")}
        if(cancelled)break
        requireVoice(VoiceCodec.encoderPush(encoder,pcm,count)==count,"VOICE_LOCAL_STORAGE_FAILED");samples+=count
        val now=SystemClock.elapsedRealtime()
        if(now-lastEvent>=120) {
          if(Build.VERSION.SDK_INT>=29 && record.activeRecordingConfiguration?.isClientSilenced==true)throw VoiceFailure("VOICE_CAPTURE_INTERRUPTED")
          val level=(0 until count).maxOf{abs(pcm[it].toInt())}/32768.0
          state("recording",(samples+47)/48,level.coerceIn(0.0,1.0));lastEvent=now
        }
        pcm.fill(0)
        if(samples>=MAX_SAMPLES){stop(true);break}
      }
      if(commitRequested && !cancelled) {
        requireVoice(allowed(),"VOICE_ACCESS_REVOKED");state("committing",(samples+47)/48)
        requireVoice(samples>0,"VOICE_EMPTY_RECORDING")
        requireVoice(VoiceCodec.encoderFinish(encoder)==0,"VOICE_LOCAL_STORAGE_FAILED")
        val descriptor=stage.commit(VoiceCodec.encoderSamples(encoder))
        if(!allowed() || cancelled){
          try{store.remove(scope,descriptor.getString("token"))}catch(_:Exception){throw VoiceFailure("VOICE_DURABLE_RECOVERY_REQUIRED")}
          throw VoiceFailure("VOICE_ACCESS_REVOKED")
        }
        completed=descriptor
        emit(mapOf("captureId" to captureId,"type" to "committed","voice" to jsonMap(descriptor)))
      }
    } catch(error:Throwable) {
      val code=(error as? VoiceFailure)?.safeCode ?: "VOICE_CAPTURE_UNAVAILABLE";failure=code
      emit(mapOf("captureId" to captureId,"type" to "error","code" to code))
    } finally {
      pcm.fill(0);started.countDown()
      try{recorder?.stop()}catch(_:Exception){};try{recorder?.release()}catch(_:Exception){};recorder=null
      if(encoder!=0L)VoiceCodec.encoderDestroy(encoder)
      try{stage?.discard()}catch(_:Exception){}
      try{focus?.release()}catch(_:Exception){};state("idle",0);done.countDown()
    }
  }
}

internal fun jsonMap(value:JSONObject):Map<String,Any?> = value.keys().asSequence().associateWith{key ->
  when(val item=value.get(key)) { is JSONObject->jsonMap(item);is org.json.JSONArray->(0 until item.length()).map { index -> when(val child=item.get(index)){is JSONObject->jsonMap(child);else->if(child==JSONObject.NULL)null else child} };JSONObject.NULL->null;else->item }
}
