package com.merh.unsaid.voice

import android.app.KeyguardManager
import android.content.Context
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.system.Os
import android.system.OsConstants
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.io.RandomAccessFile
import java.security.KeyStore
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Every byte written by the encoder is AEAD ciphertext before reaching noBackupFilesDir. */
internal class VoiceStore(private val context: Context) {
  private val base=File(context.noBackupFilesDir.canonicalFile,"UnsaidVoice").apply {
    if (!exists()) requireVoice(mkdirs(),"VOICE_LOCAL_STORAGE_FAILED")
    requireVoice(canonicalFile==absoluteFile,"VOICE_INVALID_SCOPE")
  }.canonicalFile
  private val keyStore=KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
  private val denials=File(base,"denials").apply { if(!exists())requireVoice(mkdir(),"VOICE_LOCAL_STORAGE_FAILED") }
  init {
    requireVoice(base.parentFile==context.noBackupFilesDir.canonicalFile && base.isDirectory,"VOICE_LOCAL_STORAGE_FAILED")
    requireVoice(denials.canonicalFile==denials.absoluteFile && denials.isDirectory,"VOICE_INVALID_SCOPE")
    // Staging captures were never sent explicitly. They are never rehydrated as drafts.
    base.walkTopDown().onEnter { it.canonicalFile==it.absoluteFile }.filter{it.isDirectory && it.name.endsWith(".stage")}.toList().forEach{deleteTree(it)}
    cleanupDiscards()
  }
  private fun denial(scope:VoicePurge):File {
    val identity=listOf(scope.accountId,scope.coupleId ?: "",scope.discussionId ?: "").joinToString("\u0000")
    return File(denials,digest(identity.toByteArray(Charsets.UTF_8))+".deny")
  }
  private fun discarded(scope:VoiceScope,token:String)=File(scopeDirectory(scope,false,true),"$token.discard")
  private fun tokenBlocked(scope:VoiceScope,token:String)=discarded(scope,token).exists()
  fun blocked(scope:VoiceScope):Boolean = listOf(VoicePurge(scope.accountId,null,null),VoicePurge(scope.accountId,scope.coupleId,null),VoicePurge(scope.accountId,scope.coupleId,scope.discussionId)).any{denial(it).exists()}
  private fun persistDenial(scope:VoicePurge):File {
    val target=denial(scope);requireVoice(target.canonicalFile.parentFile==denials.canonicalFile && target.canonicalFile==target.absoluteFile,"VOICE_INVALID_SCOPE")
    if(!target.exists())FileOutputStream(target).use{it.write(byteArrayOf(49));it.fd.sync()}
    requireVoice(target.isFile && target.length()==1L,"VOICE_LOCAL_STORAGE_FAILED");syncDirectory(denials);return target
  }
  private fun assertUnlocked() { requireVoice(!(context.getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager).isDeviceLocked,"VOICE_LOCAL_STORAGE_FAILED") }
  private fun alias(accountId:String)="unsaid.voice.v1."+digest(accountId.toByteArray(Charsets.UTF_8))
  @Synchronized private fun key(accountId:String,create:Boolean):SecretKey {
    assertUnlocked();val name=alias(accountId)
    val existing=keyStore.getKey(name,null)
    if(existing!=null) return existing as? SecretKey ?: throw VoiceFailure("VOICE_LOCAL_STORAGE_FAILED")
    requireVoice(create,"VOICE_INVALID_FILE")
    val spec=KeyGenParameterSpec.Builder(name,KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
      .setKeySize(256).setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setRandomizedEncryptionRequired(true)
    // Earlier releases have documented unlocked-key bugs; the explicit Keyguard check remains on all API levels.
    if(Build.VERSION.SDK_INT>=35)spec.setUnlockedDeviceRequired(true)
    return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore").apply{init(spec.build())}.generateKey()
  }
  private fun scopeDirectory(scope:VoiceScope,create:Boolean,allowDenied:Boolean=false):File {
    requireVoice(allowDenied || !blocked(scope),"VOICE_ACCESS_REVOKED")
    var file=base
    for(piece in listOf(scope.accountId,scope.coupleId,scope.discussionId)) {
      val next=File(file,piece)
      if(create && !next.exists())requireVoice(next.mkdir(),"VOICE_LOCAL_STORAGE_FAILED")
      requireVoice(next.canonicalFile.parentFile==file && next.canonicalFile==next.absoluteFile,"VOICE_INVALID_SCOPE")
      file=next.canonicalFile
    }
    return file
  }
  private fun directory(scope:VoiceScope,token:String,allowDenied:Boolean=false,allowDiscarded:Boolean=false):File {
    requireVoice(TOKEN_PATTERN.matches(token));requireVoice(allowDiscarded || !tokenBlocked(scope,token),"VOICE_ACCESS_REVOKED")
    val parent=scopeDirectory(scope,false,allowDenied);val file=File(parent,"$token.voice")
    requireVoice(file.canonicalFile.parentFile==parent && file.canonicalFile==file.absoluteFile && file.isDirectory);return file
  }
  private fun cipher(mode:Int,accountId:String,aad:ByteArray,iv:ByteArray?=null,create:Boolean=false):Cipher {
    val result=Cipher.getInstance("AES/GCM/NoPadding")
    if(mode==Cipher.ENCRYPT_MODE)result.init(mode,key(accountId,create))else result.init(mode,key(accountId,false),GCMParameterSpec(128,iv))
    result.updateAAD(aad);return result
  }
  private fun syncDirectory(directory:File) {
    val fd=Os.open(directory.path,OsConstants.O_RDONLY,0)
    try{requireVoice(OsConstants.S_ISDIR(Os.fstat(fd).st_mode),"VOICE_LOCAL_STORAGE_FAILED");Os.fsync(fd)}finally{Os.close(fd)}
  }
  private fun writeMetadata(file:File,scope:VoiceScope,token:String,value:JSONObject) {
    val plain=value.toString().toByteArray(Charsets.UTF_8)
    try {
      requireVoice(plain.size<=524288,"VOICE_LOCAL_STORAGE_FAILED")
      val encryption=cipher(Cipher.ENCRYPT_MODE,scope.accountId,scope.aad("metadata\u0000$token"))
      requireVoice(encryption.iv.size==12,"VOICE_LOCAL_STORAGE_FAILED")
      FileOutputStream(file).use { it.write(byteArrayOf(85,86,83,49));it.write(encryption.iv);it.write(encryption.doFinal(plain));it.fd.sync() }
    } finally { plain.fill(0) }
  }
  private fun metadata(scope:VoiceScope,token:String,allowDenied:Boolean=false,allowDiscarded:Boolean=false):JSONObject {
    val file=File(directory(scope,token,allowDenied,allowDiscarded),"metadata.enc")
    requireVoice(file.isFile && file.length() in 33L..524320L)
    val encrypted=file.readBytes();val plain:ByteArray
    try {
      requireVoice(encrypted.sliceArray(0..3).contentEquals(byteArrayOf(85,86,83,49)))
      plain=cipher(Cipher.DECRYPT_MODE,scope.accountId,scope.aad("metadata\u0000$token"),encrypted.sliceArray(4..15)).doFinal(encrypted,16,encrypted.size-16)
    } finally { encrypted.fill(0) }
    try {
      val result=JSONObject(String(plain,Charsets.UTF_8));val voice=result.getJSONObject("voice")
      requireVoice(scope.matches(voice) && voice.getString("token")==token && UUID_PATTERN.matches(voice.getString("operationId")))
      requireVoice(voice.getLong("byteSize") in 1L..MAX_BYTES.toLong() && voice.getLong("durationMs") in 1L..900000L)
      return result
    } finally { plain.fill(0) }
  }
  fun descriptor(scope:VoiceScope,token:String):JSONObject=metadata(scope,token).getJSONObject("voice")
  @Synchronized private fun reserveCommitOrder(scope:VoiceScope):Long {
    val parent=File(base,scope.accountId);val target=File(parent,"commit-order.enc")
    val aad="unsaid-voice-v1\u0000${scope.accountId}\u0000commit-order".toByteArray(Charsets.UTF_8)
    var previous=0L
    if(target.exists()) {
      requireVoice(target.canonicalFile==target.absoluteFile && target.length() in 33L..128L)
      val bytes=target.readBytes();val value=cipher(Cipher.DECRYPT_MODE,scope.accountId,aad,bytes.sliceArray(4..15)).doFinal(bytes,16,bytes.size-16)
      try{requireVoice(value.size==8 && bytes.sliceArray(0..3).contentEquals(byteArrayOf(85,86,83,49)));previous=java.nio.ByteBuffer.wrap(value).long}finally{value.fill(0);bytes.fill(0)}
    } else requireVoice(parent.walkTopDown().onEnter{it.canonicalFile==it.absoluteFile}.none{it.isDirectory && it.name.endsWith(".voice")},"VOICE_LOCAL_STORAGE_FAILED")
    requireVoice(previous>=0 && previous<Long.MAX_VALUE,"VOICE_LOCAL_STORAGE_FAILED")
    val next=previous+1;val plain=java.nio.ByteBuffer.allocate(8).putLong(next).array();val encryption=cipher(Cipher.ENCRYPT_MODE,scope.accountId,aad)
    val temporary=File(parent,"commit-order.next");requireVoice(temporary.canonicalFile==temporary.absoluteFile,"VOICE_INVALID_SCOPE")
    try{FileOutputStream(temporary).use{it.write(byteArrayOf(85,86,83,49));it.write(encryption.iv);it.write(encryption.doFinal(plain));it.fd.sync()}}finally{plain.fill(0)}
    Os.rename(temporary.path,target.path);syncDirectory(parent);return next
  }
  fun read(scope:VoiceScope,token:String,offset:Long,length:Int):ByteArray {
    requireVoice(offset>=0 && length in 1..CHUNK_BYTES)
    val meta=metadata(scope,token);val voice=meta.getJSONObject("voice");val size=voice.getLong("byteSize")
    requireVoice(offset<=size && length.toLong()<=size-offset)
    val pages=meta.getJSONArray("pages");val result=ByteArrayOutputStream(length)
    RandomAccessFile(File(directory(scope,token),"data.enc"),"r").use { file ->
      var expectedOffset=0L;var lastFileEnd=4L
      requireVoice(file.readInt()==0x55565331)
      for(index in 0 until pages.length()) {
        val page=pages.getJSONObject(index);val start=page.getLong("offset");val count=page.getInt("length");val fileOffset=page.getLong("fileOffset")
        requireVoice(start==expectedOffset && count in 1..CHUNK_BYTES && fileOffset==lastFileEnd)
        expectedOffset+=count;lastFileEnd=fileOffset+16+count+16
        requireVoice(lastFileEnd<=file.length())
        if(start>=offset+length || start+count<=offset)continue
        file.seek(fileOffset);val iv=ByteArray(12);file.readFully(iv);val encryptedLength=file.readInt();requireVoice(encryptedLength==count+16)
        val encrypted=ByteArray(encryptedLength);file.readFully(encrypted)
        val plain=cipher(Cipher.DECRYPT_MODE,scope.accountId,scope.aad("page\u0000${voice.getString("operationId")}\u0000$index"),iv).doFinal(encrypted)
        try { requireVoice(plain.size==count);val first=maxOf(offset-start,0).toInt();val end=minOf(offset+length-start,count.toLong()).toInt();result.write(plain,first,end-first) }
        finally { plain.fill(0);encrypted.fill(0) }
      }
      requireVoice(expectedOffset==size && lastFileEnd==file.length() && result.size()==length)
    }
    return result.toByteArray()
  }
  fun begin(scope:VoiceScope,operationId:String):Staging {
    requireVoice(UUID_PATTERN.matches(operationId),"VOICE_INVALID_SCOPE");key(scope.accountId,true)
    val token=hex(SecureRandom().generateSeed(32));val parent=scopeDirectory(scope,true);val stage=File(parent,"$token.stage")
    requireVoice(stage.mkdir(),"VOICE_LOCAL_STORAGE_FAILED");return Staging(scope,operationId,token,stage,parent)
  }
  inner class Staging(private val scope:VoiceScope,private val operationId:String,private val token:String,private val stage:File,private val parent:File):CodecSink {
    private val output=FileOutputStream(File(stage,"data.enc"));private val totalHash=MessageDigest.getInstance("SHA-256");private var chunkHash=MessageDigest.getInstance("SHA-256")
    private val pages=JSONArray();private val chunks=JSONArray();private var chunkLength=0;private var total=0;private var closed=false
    private val pageBuffer=ByteArray(65536);private var pageLength=0;private var writtenPlain=0
    init { output.write(byteArrayOf(85,86,83,49)) }
    override fun write(bytes:ByteArray):Boolean {
      if(closed)return false
      try {
        requireVoice(!blocked(scope),"VOICE_ACCESS_REVOKED")
        requireVoice(bytes.isNotEmpty() && bytes.size<=CHUNK_BYTES && bytes.size<=MAX_BYTES-total,"VOICE_LOCAL_STORAGE_FAILED")
        totalHash.update(bytes)
        var offset=0
        while(offset<bytes.size) {
          val count=minOf(CHUNK_BYTES-chunkLength,bytes.size-offset);chunkHash.update(bytes,offset,count);chunkLength+=count;offset+=count
          if(chunkLength==CHUNK_BYTES)finishChunk()
        }
        offset=0
        while(offset<bytes.size){val count=minOf(pageBuffer.size-pageLength,bytes.size-offset);bytes.copyInto(pageBuffer,pageLength,offset,offset+count);offset+=count;pageLength+=count;if(pageLength==pageBuffer.size)flushPage()}
        total+=bytes.size;return true
      } catch(_:Exception) { return false }
      finally { bytes.fill(0) }
    }
    private fun flushPage() {
      if(pageLength==0)return
      requireVoice(!blocked(scope),"VOICE_ACCESS_REVOKED")
      val encryption=cipher(Cipher.ENCRYPT_MODE,scope.accountId,scope.aad("page\u0000$operationId\u0000${pages.length()}"));requireVoice(encryption.iv.size==12)
      val encrypted=encryption.doFinal(pageBuffer,0,pageLength);val position=output.channel.position()
      output.write(encryption.iv);output.write(java.nio.ByteBuffer.allocate(4).putInt(encrypted.size).array());output.write(encrypted)
      pages.put(JSONObject().put("offset",writtenPlain).put("length",pageLength).put("fileOffset",position));writtenPlain+=pageLength;pageLength=0;pageBuffer.fill(0)
    }
    private fun finishChunk() { chunks.put(JSONObject().put("index",chunks.length()).put("byteSize",chunkLength).put("sha256",hex(chunkHash.digest())));chunkHash=MessageDigest.getInstance("SHA-256");chunkLength=0 }
    fun commit(samples:Long):JSONObject {
      requireVoice(!blocked(scope),"VOICE_ACCESS_REVOKED")
      requireVoice(!closed && samples in 1..MAX_SAMPLES && total in 1..MAX_BYTES,"VOICE_EMPTY_RECORDING")
      if(chunkLength>0)finishChunk()
      flushPage();requireVoice(writtenPlain==total,"VOICE_LOCAL_STORAGE_FAILED")
      output.fd.sync();output.close();closed=true
      val voice=scope.json().put("token",token).put("operationId",operationId).put("mime","audio/ogg").put("codec","opus").put("channels",1)
        .put("byteSize",total).put("durationMs",(samples+47)/48).put("sha256",hex(totalHash.digest())).put("chunks",chunks)
      val order=reserveCommitOrder(scope)
      writeMetadata(File(stage,"metadata.enc"),scope,token,JSONObject().put("voice",voice).put("pages",pages).put("commitOrder",order));syncDirectory(stage)
      val durable=File(parent,"$token.voice")
      try {
        requireVoice(!durable.exists() && stage.renameTo(durable),"VOICE_LOCAL_STORAGE_FAILED");syncDirectory(parent)
      } catch(_:Exception) {
        if(durable.exists())try{remove(scope,token)}catch(_:Exception){throw VoiceFailure("VOICE_DURABLE_RECOVERY_REQUIRED")}
        throw VoiceFailure("VOICE_LOCAL_STORAGE_FAILED")
      }
      return voice
    }
    fun discard() { pageBuffer.fill(0);if(!closed){try{output.close()}catch(_:Exception){};closed=true};if(stage.exists())deleteTree(stage) }
  }
  @Synchronized fun remove(scope:VoiceScope,token:String) {
    val parent=scopeDirectory(scope,false,true);requireVoice(TOKEN_PATTERN.matches(token));val target=File(parent,"$token.voice");val marker=discarded(scope,token)
    if(!target.exists() && !marker.exists())return
    requireVoice(target.canonicalFile.parentFile==parent && target.canonicalFile==target.absoluteFile)
    try {
      if(!marker.exists()) {
        metadata(scope,token,true,true) // Verify encrypted scope before first token invalidation.
        FileOutputStream(marker).use{it.write(digest(scope.aad(token)).toByteArray(Charsets.US_ASCII));it.fd.sync()};syncDirectory(parent)
      }
      requireVoice(marker.canonicalFile==marker.absoluteFile && marker.isFile && marker.length()==64L && marker.readText(Charsets.US_ASCII)==digest(scope.aad(token)),"VOICE_INVALID_SCOPE")
    } catch(_:Exception) { throw VoiceFailure("VOICE_DURABLE_RECOVERY_REQUIRED") }
    // The durable marker is the logical discard. A failed unlink remains a native cleanup job, never a recoverable send.
    try{if(target.exists())deleteTree(target);syncDirectory(parent);requireVoice(marker.delete(),"VOICE_LOCAL_STORAGE_FAILED");syncDirectory(parent)}catch(_:Exception){}
  }
  @Synchronized private fun cleanupDiscards() {
    val markers=base.walkTopDown().onEnter{it.canonicalFile==it.absoluteFile}.filter{it.isFile && it.name.endsWith(".discard")}.toList()
    for(marker in markers)try {
      val token=marker.name.removeSuffix(".discard");if(!TOKEN_PATTERN.matches(token))continue
      val discussion=marker.parentFile;val couple=discussion?.parentFile;val account=couple?.parentFile
      if(account?.parentFile!=base || couple==null || discussion==null)continue
      val scope=VoiceScope(account.name,couple.name,discussion.name)
      requireVoice(marker.canonicalFile==marker.absoluteFile && marker.length()==64L && marker.readText(Charsets.US_ASCII)==digest(scope.aad(token)),"VOICE_INVALID_SCOPE")
      val target=File(discussion,"$token.voice");if(target.exists())deleteTree(target)
      syncDirectory(discussion);requireVoice(marker.delete(),"VOICE_LOCAL_STORAGE_FAILED");syncDirectory(discussion)
    }catch(_:Exception){ /* Keep the marker: read/list remain blocked until cleanup or scoped purge succeeds. */ }
  }
  @Synchronized fun purge(scope:VoicePurge,retainAccountDenial:Boolean=false) {
    val marker=persistDenial(scope)
    var target=File(base,scope.accountId)
    if(scope.coupleId!=null)target=File(target,scope.coupleId)
    if(scope.discussionId!=null)target=File(target,scope.discussionId)
    requireVoice(target.canonicalPath.startsWith(base.path+File.separator) && target.canonicalFile==target.absoluteFile,"VOICE_INVALID_SCOPE")
    if(target.exists())deleteTree(target)
    if(scope.coupleId==null && keyStore.containsAlias(alias(scope.accountId)))keyStore.deleteEntry(alias(scope.accountId))
    syncDirectory(base)
    if(scope.coupleId==null && !retainAccountDenial){requireVoice(marker.delete(),"VOICE_LOCAL_STORAGE_FAILED");syncDirectory(denials)}
  }
  @Synchronized fun list(scope:VoicePurge):JSONArray {
    cleanupDiscards()
    val result=JSONArray();val committed=mutableListOf<Pair<Long,JSONObject>>();val account=File(base,scope.accountId)
    if(!account.exists())return result
    requireVoice(account.canonicalFile==account.absoluteFile,"VOICE_INVALID_SCOPE")
    for(couple in account.listFiles().orEmpty())if(couple.canonicalFile==couple.absoluteFile && couple.isDirectory && UUID_PATTERN.matches(couple.name) && (scope.coupleId==null || scope.coupleId==couple.name))
      for(discussion in couple.listFiles().orEmpty())if(discussion.canonicalFile==discussion.absoluteFile && discussion.isDirectory && UUID_PATTERN.matches(discussion.name) && (scope.discussionId==null || scope.discussionId==discussion.name))
        for(file in discussion.listFiles().orEmpty())if(file.isDirectory && file.name.endsWith(".voice")) {
          val candidate=VoiceScope(scope.accountId,couple.name,discussion.name)
          val token=file.name.removeSuffix(".voice");if(TOKEN_PATTERN.matches(token) && !blocked(candidate) && !tokenBlocked(candidate,token)) {
            val value=metadata(candidate,token);val order=value.getLong("commitOrder");requireVoice(order>0)
            committed.add(order to value.getJSONObject("voice"))
          }
        }
    requireVoice(committed.map{it.first}.toSet().size==committed.size,"VOICE_INVALID_FILE")
    committed.sortedBy{it.first}.forEach{result.put(it.second)}
    return result
  }
  private fun deleteTree(target:File) {
    requireVoice(target.canonicalPath.startsWith(base.path+File.separator) && target.canonicalFile==target.absoluteFile,"VOICE_INVALID_SCOPE")
    if(target.isDirectory)for(child in target.listFiles().orEmpty())deleteTree(child)
    requireVoice(target.delete() || !target.exists(),"VOICE_LOCAL_STORAGE_FAILED")
  }
}
