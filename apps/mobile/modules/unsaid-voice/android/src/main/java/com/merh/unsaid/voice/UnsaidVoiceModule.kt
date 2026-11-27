package com.merh.unsaid.voice

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.util.Base64
import expo.modules.interfaces.permissions.PermissionsResponseListener
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONObject
import java.util.concurrent.atomic.AtomicBoolean
import com.merh.unsaid.protection.ProtectionCoordinator

/** Native I/O never exposes file paths, cipher keys, raw errors or bearer credentials to logs. */
class UnsaidVoiceModule:Module() {
  private val lock=Any();private val destroyed=AtomicBoolean(false)
  private var storage:VoiceStore?=null
  @Volatile private var capture:VoiceCapture?=null
  @Volatile private var player:VoicePlayback?=null
  @Volatile private var foreground=true
  private val versions=mutableMapOf<String,Long>()
  private var privacySeal: (() -> Unit)? = null
  private fun context():Context=appContext.reactContext?.applicationContext ?: throw VoiceFailure("VOICE_LOCAL_STORAGE_FAILED")
  private fun store():VoiceStore=synchronized(lock){storage ?: VoiceStore(context()).also{storage=it}}
  private fun revision(scope:VoiceScope):List<Long> = synchronized(lock){listOf(versions[scope.accountId]?:0L,versions["${scope.accountId}:${scope.coupleId}"]?:0L,versions["${scope.accountId}:${scope.coupleId}:${scope.discussionId}"]?:0L)}
  private fun current(scope:VoiceScope,value:List<Long>):Boolean = !destroyed.get() && revision(scope)==value && !store().blocked(scope)
  private fun captureScopeCurrent(scope:VoiceScope,value:List<Long>):Boolean = revision(scope)==value && !store().blocked(scope)
  private fun emitCapture(value:Map<String,Any?>){if(!destroyed.get())try{sendEvent("onCapture",value)}catch(_:Exception){}}
  private fun emitPlayback(value:Map<String,Any?>){if(!destroyed.get())try{sendEvent("onPlayback",value)}catch(_:Exception){}}
  private fun <T> respond(promise:Promise,fallback:String="VOICE_LOCAL_STORAGE_FAILED",block:()->T) {
    try{promise.resolve(block())}catch(error:Throwable){val code=(error as? VoiceFailure)?.safeCode ?: fallback;promise.reject(code,code,null)}
  }
  private fun permissions(promise:Promise,request:Boolean) {
    val manager=appContext.permissions
    if(manager==null){promise.reject("VOICE_PERMISSION_REQUIRED","VOICE_PERMISSION_REQUIRED",null);return}
    val listener=PermissionsResponseListener { result ->
      val value=result[Manifest.permission.RECORD_AUDIO]
      promise.resolve(mapOf("status" to (value?.status?.status?:"undetermined"),"canAskAgain" to (value?.canAskAgain?:false)))
    }
    try{if(request)manager.askForPermissions(listener,Manifest.permission.RECORD_AUDIO)else manager.getPermissions(listener,Manifest.permission.RECORD_AUDIO)}
    catch(_:Exception){promise.reject("VOICE_PERMISSION_REQUIRED","VOICE_PERMISSION_REQUIRED",null)}
  }
  @Suppress("DEPRECATION") private fun origin():String {
    val info=context().packageManager.getApplicationInfo(context().packageName,PackageManager.GET_META_DATA)
    return info.metaData?.getString("com.merh.unsaid.VOICE_API_ORIGIN") ?: "https://13.62.247.76"
  }
  override fun definition()=ModuleDefinition {
    Name("UnsaidVoice")
    Events("onCapture","onPlayback")
    Function("getInteractionEpoch") { ProtectionCoordinator.interactionEpoch }
    OnCreate { privacySeal=ProtectionCoordinator.observeSeal { capture?.interrupt();player?.stop() } }
    AsyncFunction("getPermissionAsync"){promise:Promise->permissions(promise,false)}
    AsyncFunction("requestPermissionAsync"){promise:Promise->permissions(promise,true)}
    AsyncFunction("startCaptureAsync"){json:String,epoch:Int,promise:Promise->respond(promise,"VOICE_CAPTURE_UNAVAILABLE") {
      val request=JSONObject(json);val scope=VoiceScope.parse(request);val value=revision(scope)
      requireVoice(foreground && ProtectionCoordinator.canInteract && ProtectionCoordinator.interactionEpoch==epoch && current(scope,value),"VOICE_ACCESS_REVOKED")
      val previous=player;previous?.stop();previous?.awaitStopped();player=null
      val next=VoiceCapture(context(),request,store(),{captureScopeCurrent(scope,value)},{ProtectionCoordinator.canInteract && ProtectionCoordinator.interactionEpoch==epoch},::emitCapture)
      synchronized(lock){if(capture?.isFinished==true)capture=null;requireVoice(capture==null,"VOICE_CAPTURE_UNAVAILABLE");capture=next}
      try{requireVoice(ProtectionCoordinator.canInteract && ProtectionCoordinator.interactionEpoch==epoch,"VOICE_CAPTURE_INTERRUPTED");next.start()}catch(error:Exception){next.stop(false);try{next.awaitStopped()}catch(_:Exception){};synchronized(lock){if(capture===next)capture=null};throw error}
      null
    }}
    AsyncFunction("stopCaptureAsync"){captureId:String,commit:Boolean,epoch:Int,promise:Promise->respond(promise,"VOICE_CAPTURE_INTERRUPTED") {
      requireVoice(UUID_PATTERN.matches(captureId),"VOICE_INVALID_SCOPE")
      val active=capture
      if(active==null || active.captureId!=captureId)null else {
        active.stop(commit && ProtectionCoordinator.canInteract && ProtectionCoordinator.interactionEpoch==epoch)
        try{active.awaitResult()?.toString()}finally{synchronized(lock){if(capture===active)capture=null}}
      }
    }}
    AsyncFunction("readRangeAsync"){json:String,token:String,offset:Long,length:Int,promise:Promise->respond(promise,"VOICE_INVALID_FILE") {
      val scope=VoiceScope.parse(JSONObject(json));val value=revision(scope);requireVoice(current(scope,value),"VOICE_ACCESS_REVOKED")
      val bytes=store().read(scope,token,offset,length)
      try{requireVoice(current(scope,value),"VOICE_ACCESS_REVOKED");mapOf("base64" to Base64.encodeToString(bytes,Base64.NO_WRAP),"byteSize" to bytes.size,"sha256" to digest(bytes))}finally{bytes.fill(0)}
    }}
    AsyncFunction("removeAsync"){json:String,token:String,promise:Promise->respond(promise) {
      val scope=VoiceScope.parse(JSONObject(json));val active=player
      if(active!=null && active.scope==scope && active.request.getJSONObject("source").optString("token")==token){active.stop();active.awaitStopped();if(player===active)player=null}
      store().remove(scope,token);null
    }}
    AsyncFunction("removeAcknowledgedAsync"){json:String,token:String,promise:Promise->respond(promise) {
      val scope=VoiceScope.parse(JSONObject(json));val active=player
      if(active!=null && !active.isFinished && active.scope==scope && active.request.getJSONObject("source").optString("type")=="local" && active.request.getJSONObject("source").optString("token")==token)false
      else{store().remove(scope,token);true}
    }}
    AsyncFunction("purgeScopeAsync"){json:String,promise:Promise->respond(promise) {
      val scope=VoicePurge.parse(JSONObject(json))
      synchronized(lock){val identity=listOfNotNull(scope.accountId,scope.coupleId,scope.discussionId).joinToString(":");versions[identity]=(versions[identity]?:0)+1}
      val recording=capture?.takeIf{scope.matches(it.scope)}
      val playback=player?.takeIf{scope.matches(it.scope)}
      recording?.stop(false);playback?.stop()
      // Persist denial even when an I/O thread cannot be positively joined, then fail closed.
      var interruption:Exception?=null
      try{recording?.awaitStopped()}catch(error:Exception){interruption=error}
      try{playback?.awaitStopped()}catch(error:Exception){interruption=error}
      try{store().purge(scope,interruption!=null)}finally{
        // A timed-out worker remains owned for a later stop/join attempt; its denial remains durable.
        if(capture===recording && recording?.isFinished!=false)capture=null
        if(player===playback && playback?.isFinished!=false)player=null
      }
      if(interruption!=null)throw VoiceFailure("VOICE_ACCESS_REVOKED")
      null
    }}
    AsyncFunction("listDurableAsync"){json:String,promise:Promise->respond(promise) {store().list(VoicePurge.parse(JSONObject(json))).toString()}}
    AsyncFunction("playAsync"){json:String,epoch:Int,promise:Promise->respond(promise,"VOICE_PLAYBACK_UNAVAILABLE") {
      val request=JSONObject(json);val scope=VoiceScope.parse(request.getJSONObject("scope"));val value=revision(scope)
      requireVoice(foreground && ProtectionCoordinator.canInteract && ProtectionCoordinator.interactionEpoch==epoch && current(scope,value),"VOICE_ACCESS_REVOKED")
      val recording=capture;recording?.interrupt();recording?.awaitStopped();if(capture===recording)capture=null
      val previous=player;val initial=if(previous?.playbackId==request.getString("playbackId"))previous.positionMs else 0
      previous?.stop();previous?.awaitStopped()
      requireVoice(foreground && ProtectionCoordinator.canInteract && ProtectionCoordinator.interactionEpoch==epoch && current(scope,value),"VOICE_ACCESS_REVOKED")
      val next=VoicePlayback(context(),request,store(),origin(),{ProtectionCoordinator.canInteract && ProtectionCoordinator.interactionEpoch==epoch && current(scope,value)},::emitPlayback,initial)
      player=next;next.start();null
    }}
    AsyncFunction("pauseAsync"){id:String,promise:Promise->respond(promise,"VOICE_PLAYBACK_UNAVAILABLE") {player?.takeIf{it.playbackId==id}?.pause();null}}
    AsyncFunction("resumeAsync"){id:String,epoch:Int,promise:Promise->respond(promise,"VOICE_PLAYBACK_UNAVAILABLE") {requireVoice(foreground && ProtectionCoordinator.canInteract && ProtectionCoordinator.interactionEpoch==epoch,"VOICE_PLAYBACK_UNAVAILABLE");player?.takeIf{it.playbackId==id}?.resume();null}}
    AsyncFunction("seekAsync"){id:String,milliseconds:Long,epoch:Int,promise:Promise->respond(promise,"VOICE_PLAYBACK_UNAVAILABLE") {requireVoice(foreground && ProtectionCoordinator.canInteract && ProtectionCoordinator.interactionEpoch==epoch,"VOICE_PLAYBACK_UNAVAILABLE");player?.takeIf{it.playbackId==id}?.seek(milliseconds);null}}
    AsyncFunction("stopPlaybackAsync"){id:String,promise:Promise->respond(promise,"VOICE_PLAYBACK_UNAVAILABLE") {val active=player?.takeIf{it.playbackId==id};active?.stop();active?.awaitStopped();if(player===active)player=null;null}}
    OnActivityEntersForeground { foreground=true }
    OnActivityEntersBackground { foreground=false;capture?.interrupt();player?.pause() }
    OnDestroy { privacySeal?.invoke();privacySeal=null;destroyed.set(true);capture?.interrupt();player?.stop() }
  }
}
