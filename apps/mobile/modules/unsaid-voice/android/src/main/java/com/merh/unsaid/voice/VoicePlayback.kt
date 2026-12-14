package com.merh.unsaid.voice

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.os.Build
import android.os.SystemClock
import org.json.JSONObject
import java.net.URI
import java.net.URL
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import javax.net.ssl.HttpsURLConnection

internal interface VoiceByteSource:CodecSource { val byteSize:Long;val durationMs:Long;val failureCode:String?;fun cancel() }
/** Two 64 KiB RAM blocks at most; remote audio is never written to the filesystem. */
internal abstract class BoundedVoiceSource:VoiceByteSource {
  protected val cancelled=AtomicBoolean(false)
  private val cache=linkedMapOf<Long,ByteArray>()
  @Volatile protected var lastFailure:String?=null
  override val failureCode:String? get()=lastFailure
  protected abstract fun fetch(offset:Long,length:Int):ByteArray
  @Synchronized override fun readAt(offset:Long,length:Int):ByteArray {
    requireVoice(!cancelled.get(),"VOICE_ACCESS_REVOKED")
    requireVoice(offset>=0 && length in 1..CHUNK_BYTES && offset<=byteSize && length.toLong()<=byteSize-offset)
    val result=ByteArray(length);var copied=0
    while(copied<length) {
      requireVoice(!cancelled.get(),"VOICE_ACCESS_REVOKED")
      val position=offset+copied;val blockOffset=position/65536*65536
      var bytes=cache.remove(blockOffset)
      if(bytes==null)bytes=fetch(blockOffset,minOf(65536L,byteSize-blockOffset).toInt())
      cache[blockOffset]=bytes
      while(cache.size>2){val first=cache.entries.first();first.value.fill(0);cache.remove(first.key)}
      val within=(position-blockOffset).toInt();val count=minOf(length-copied,bytes.size-within);requireVoice(count>0)
      bytes.copyInto(result,copied,within,within+count);copied+=count
    }
    return result
  }
  override fun cancel() { cancelled.set(true) }
  @Synchronized fun clear(){for(bytes in cache.values)bytes.fill(0);cache.clear()}
}
internal class LocalVoiceSource(private val store:VoiceStore,private val scope:VoiceScope,private val token:String):BoundedVoiceSource() {
  private val descriptor=store.descriptor(scope,token)
  override val byteSize=descriptor.getLong("byteSize")
  override val durationMs=descriptor.getLong("durationMs")
  override fun fetch(offset:Long,length:Int):ByteArray = try{store.read(scope,token,offset,length)}catch(error:Exception){lastFailure=(error as? VoiceFailure)?.safeCode ?: "VOICE_INVALID_FILE";throw error}
}
internal class RemoteVoiceSource(private val source:JSONObject,scope:VoiceScope,origin:String,private val buffering:()->Unit):BoundedVoiceSource() {
  override val byteSize=source.getLong("byteSize")
  override val durationMs=source.getLong("durationMs")
  private val authorization=source.getString("authorization")
  private val sha=source.getString("sha256")
  private val address:URL
  @Volatile private var connection:HttpsURLConnection?=null
  init {
    val expected=URI(origin);val actual=URI(source.getString("url"))
    requireVoice(expected.scheme=="https" && expected.rawUserInfo==null && expected.rawQuery==null && expected.rawFragment==null && expected.rawPath in listOf("","/") && (expected.port==-1 || expected.port==443),"VOICE_INVALID_SCOPE")
    requireVoice(actual.scheme=="https" && actual.host.equals(expected.host,true) && (actual.port==-1 || actual.port==443) && actual.rawUserInfo==null && actual.rawQuery==null && actual.rawFragment==null,"VOICE_INVALID_SCOPE")
    val prefix="/v1/couples/${scope.coupleId}/discussions/${scope.discussionId}/messages/"
    requireVoice(actual.rawPath.startsWith(prefix) && actual.rawPath.endsWith("/audio") && UUID_PATTERN.matches(actual.rawPath.removePrefix(prefix).removeSuffix("/audio")),"VOICE_INVALID_SCOPE")
    requireVoice(byteSize in 1L..MAX_BYTES.toLong() && durationMs in 1L..900000L && TOKEN_PATTERN.matches(sha) && Regex("^Bearer [A-Za-z0-9_-]{43}$").matches(authorization))
    address=actual.toURL()
  }
  override fun fetch(offset:Long,length:Int):ByteArray {
    var attempt=0
    while(true) {
      requireVoice(!cancelled.get(),"VOICE_ACCESS_REVOKED");buffering()
      try {
        val request=address.openConnection() as HttpsURLConnection;connection=request
        try {
          requireVoice(!cancelled.get(),"VOICE_ACCESS_REVOKED")
          request.instanceFollowRedirects=false;request.connectTimeout=10000;request.readTimeout=10000;request.useCaches=false
          request.setRequestProperty("Authorization",authorization);request.setRequestProperty("Accept","audio/ogg");request.setRequestProperty("Range","bytes=$offset-${offset+length-1}");request.setRequestProperty("Accept-Encoding","identity")
          requireVoice(!cancelled.get(),"VOICE_ACCESS_REVOKED")
          val status=request.responseCode
          if(status==401){lastFailure="VOICE_AUTH_REQUIRED";throw VoiceFailure("VOICE_PLAYBACK_UNAVAILABLE")}
          if(status==403 || status==404 || status==410){lastFailure="VOICE_ACCESS_REVOKED";throw VoiceFailure("VOICE_ACCESS_REVOKED")}
          if(status>=500 || status==408 || status==429)throw java.io.IOException()
          requireVoice(status==206 && request.getHeaderField("Content-Range")=="bytes $offset-${offset+length-1}/$byteSize"
            && request.getHeaderFieldLong("Content-Length",-1)==length.toLong() && request.getHeaderField("Content-Type")?.substringBefore(';')?.trim()=="audio/ogg"
            && request.getHeaderField("ETag")=="\"$sha\"","VOICE_INVALID_FILE")
          val result=ByteArray(length)
          request.inputStream.use { input ->
            var count=0
            while(count<length){
              requireVoice(!cancelled.get(),"VOICE_ACCESS_REVOKED")
              val read=input.read(result,count,length-count)
              if(read<=0)throw java.io.EOFException() // A truncated transport retries the same authorized Range.
              count+=read
            }
            requireVoice(input.read()==-1,"VOICE_INVALID_FILE")
          }
          requireVoice(!cancelled.get(),"VOICE_ACCESS_REVOKED");return result
        } finally { request.disconnect();if(connection===request)connection=null }
      } catch(error:Exception) {
        if(cancelled.get())throw VoiceFailure("VOICE_ACCESS_REVOKED")
        if(lastFailure=="VOICE_AUTH_REQUIRED" || error is VoiceFailure){if(lastFailure==null)lastFailure=(error as? VoiceFailure)?.safeCode;throw error}
        if(attempt++>=2){lastFailure="VOICE_PLAYBACK_UNAVAILABLE";throw VoiceFailure("VOICE_PLAYBACK_UNAVAILABLE")}
        Thread.sleep(if(attempt==1)250 else 750)
      }
    }
  }
  override fun cancel(){super.cancel();connection?.disconnect()}
}

internal class VoicePlayback(private val context:Context,val request:JSONObject,private val store:VoiceStore,private val origin:String,
  private val allowed:()->Boolean,private val emit:(Map<String,Any?>)->Unit,initialPosition:Long=0) {
  val scope=VoiceScope.parse(request.getJSONObject("scope"));val playbackId=request.getString("playbackId")
  private val stopped=AtomicBoolean(false);private val paused=AtomicBoolean(false);private val seek=AtomicLong(initialPosition)
  @Volatile var positionMs=initialPosition;private set
  @Volatile var durationMs=0L;private set
  @Volatile private var track:AudioTrack?=null;@Volatile private var source:VoiceByteSource?=null
  @Volatile private var running=false;private var done=CountDownLatch(0);@Volatile private var finished=false
  val isFinished:Boolean get()=done.count==0L
  private val receiver=object:BroadcastReceiver(){override fun onReceive(context:Context?,intent:Intent?){if(intent?.action==AudioManager.ACTION_AUDIO_BECOMING_NOISY)pause()}}
  private var receiverRegistered=false
  init{requireVoice(UUID_PATTERN.matches(playbackId),"VOICE_INVALID_SCOPE")}
  private fun state(phase:String,error:String?=null,needsAuth:Boolean=false){
    val value=mutableMapOf<String,Any?>("playbackId" to playbackId,"phase" to phase,"positionMs" to positionMs,"durationMs" to durationMs,"needsAuth" to needsAuth)
    if(error!=null)value["error"]=error;emit(value)
  }
  @Synchronized fun start() {
    requireVoice(!stopped.get(),"VOICE_PLAYBACK_UNAVAILABLE");if(running)return
    running=true;done=CountDownLatch(1);Thread({run()},"UnsaidVoicePlayback").apply{isDaemon=true;start()}
  }
  fun pause(){paused.set(true);try{track?.pause()}catch(_:Exception){};state("paused")}
  fun resume(){requireVoice(!stopped.get(),"VOICE_PLAYBACK_UNAVAILABLE");paused.set(false);if(!running){if(finished){positionMs=0;seek.set(0);finished=false}else seek.set(positionMs);start()}else try{track?.play()}catch(_:Exception){} }
  fun seek(milliseconds:Long){requireVoice(milliseconds in 0L..900000L);seek.set(milliseconds);finished=false;if(!running)positionMs=milliseconds}
  fun stop(){stopped.set(true);source?.cancel();try{track?.pause();track?.flush();track?.stop()}catch(_:Exception){}}
  fun awaitStopped(){requireVoice(done.await(12,TimeUnit.SECONDS),"VOICE_PLAYBACK_UNAVAILABLE")}
  private fun run() {
    var decoder=0L;var focus:VoiceFocus?=null;val pcm=ShortArray(960);var byteSource:VoiceByteSource?=null
    try {
      requireVoice(allowed(),"VOICE_ACCESS_REVOKED");state("loading")
      val selected=request.getJSONObject("source")
      byteSource=if(selected.getString("type")=="local")LocalVoiceSource(store,scope,selected.getString("token"))
        else if(selected.getString("type")=="remote")RemoteVoiceSource(selected,scope,origin){if(running && !stopped.get())state("buffering")}
        else throw VoiceFailure("VOICE_INVALID_FILE")
      source=byteSource;durationMs=byteSource.durationMs
      decoder=VoiceCodec.decoderCreate(byteSource,byteSource.byteSize);requireVoice(decoder!=0L,byteSource.failureCode?:"VOICE_INVALID_FILE")
      requireVoice(VoiceCodec.decoderDuration(decoder)==durationMs,"VOICE_INVALID_FILE")
      focus=VoiceFocus(context,false){pause()};requireVoice(focus.acquire(),"VOICE_PLAYBACK_UNAVAILABLE")
      val minimum=AudioTrack.getMinBufferSize(SAMPLE_RATE,AudioFormat.CHANNEL_OUT_MONO,AudioFormat.ENCODING_PCM_16BIT);requireVoice(minimum>0,"VOICE_PLAYBACK_UNAVAILABLE")
      val audio=AudioTrack.Builder().setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
        .setAudioFormat(AudioFormat.Builder().setSampleRate(SAMPLE_RATE).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).setEncoding(AudioFormat.ENCODING_PCM_16BIT).build())
        .setTransferMode(AudioTrack.MODE_STREAM).setBufferSizeInBytes(maxOf(minimum,pcm.size*4)).build()
      track=audio;requireVoice(audio.state==AudioTrack.STATE_INITIALIZED,"VOICE_PLAYBACK_UNAVAILABLE")
      if(Build.VERSION.SDK_INT>=33)context.registerReceiver(receiver,IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY),Context.RECEIVER_NOT_EXPORTED)
      else @Suppress("DEPRECATION") context.registerReceiver(receiver,IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY))
      receiverRegistered=true;audio.play();var lastEvent=0L;var framesWritten=0L
      playback@ while(!stopped.get()) {
        requireVoice(allowed(),"VOICE_ACCESS_REVOKED")
        val requested=seek.getAndSet(-1)
        if(requested>=0){audio.pause();audio.flush();framesWritten=0;requireVoice(VoiceCodec.decoderSeek(decoder,minOf(requested,durationMs))==0,"VOICE_PLAYBACK_UNAVAILABLE");positionMs=minOf(requested,durationMs);if(!paused.get())audio.play()}
        if(paused.get()){Thread.sleep(40);continue}
        val count=VoiceCodec.decoderRead(decoder,pcm);requireVoice(count>=0,byteSource.failureCode?:"VOICE_INVALID_FILE")
        if(count==0){
          var drainDeadline=SystemClock.elapsedRealtime()+2000
          while(!stopped.get() && (audio.playbackHeadPosition.toLong() and 0xffffffffL)<framesWritten) {
            if(seek.get()>=0)continue@playback
            if(paused.get())drainDeadline=SystemClock.elapsedRealtime()+2000
            else requireVoice(SystemClock.elapsedRealtime()<drainDeadline,"VOICE_PLAYBACK_UNAVAILABLE")
            Thread.sleep(10)
          }
          if(stopped.get())break
          if(seek.get()>=0)continue@playback
          positionMs=durationMs;finished=true;state("finished");break
        }
        var offset=0
        while(offset<count && !stopped.get()) {
          if(seek.get()>=0)break
          if(paused.get()){Thread.sleep(40);continue}
          val written=audio.write(pcm,offset,count-offset,AudioTrack.WRITE_NON_BLOCKING);requireVoice(written>=0,"VOICE_PLAYBACK_UNAVAILABLE")
          offset+=written;framesWritten+=written;if(written==0)Thread.sleep(5)
        }
        pcm.fill(0);positionMs=VoiceCodec.decoderPosition(decoder)
        val now=SystemClock.elapsedRealtime();if(now-lastEvent>=150){state(if(paused.get())"paused"else"playing");lastEvent=now}
      }
      if(stopped.get())state("stopped")
    } catch(error:Throwable) {
      if(!stopped.get()) {
        val code=byteSource?.failureCode ?: (error as? VoiceFailure)?.safeCode ?: "VOICE_PLAYBACK_UNAVAILABLE"
        state("paused",if(code=="VOICE_AUTH_REQUIRED")null else if(code=="VOICE_ACCESS_REVOKED")"VOICE_ACCESS_REVOKED"else"VOICE_PLAYBACK_UNAVAILABLE",code=="VOICE_AUTH_REQUIRED")
      }
    } finally {
      pcm.fill(0);byteSource?.cancel();(byteSource as? BoundedVoiceSource)?.clear();source=null
      try{track?.stop()}catch(_:Exception){};try{track?.release()}catch(_:Exception){};track=null
      if(decoder!=0L)VoiceCodec.decoderDestroy(decoder)
      if(receiverRegistered){try{context.unregisterReceiver(receiver)}catch(_:Exception){};receiverRegistered=false}
      try{focus?.release()}catch(_:Exception){};running=false;done.countDown()
    }
  }
}
