package com.merh.unsaid.voice

import org.json.JSONObject
import java.security.MessageDigest

internal const val CHUNK_BYTES = 262144
internal const val MAX_BYTES = 5242880
internal const val MAX_SAMPLES = 43200000L
internal const val SAMPLE_RATE = 48000
internal val UUID_PATTERN = Regex("^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$",RegexOption.IGNORE_CASE)
internal val TOKEN_PATTERN = Regex("^[a-f0-9]{64}$")
internal class VoiceFailure(val safeCode: String) : Exception(safeCode)
internal fun requireVoice(value: Boolean, code: String = "VOICE_INVALID_FILE") { if (!value) throw VoiceFailure(code) }
internal fun hex(bytes: ByteArray): String = bytes.joinToString("") { "%02x".format(it.toInt() and 255) }
internal fun digest(bytes: ByteArray): String = hex(MessageDigest.getInstance("SHA-256").digest(bytes))
internal data class VoiceScope(val accountId: String,val coupleId: String,val discussionId: String) {
  init { requireVoice(UUID_PATTERN.matches(accountId) && UUID_PATTERN.matches(coupleId) && UUID_PATTERN.matches(discussionId),"VOICE_INVALID_SCOPE") }
  fun json(): JSONObject = JSONObject().put("accountId",accountId).put("coupleId",coupleId).put("discussionId",discussionId)
  fun matches(value: JSONObject): Boolean = value.optString("accountId")==accountId && value.optString("coupleId")==coupleId && value.optString("discussionId")==discussionId
  fun aad(suffix: String): ByteArray = "unsaid-voice-v1\u0000$accountId\u0000$coupleId\u0000$discussionId\u0000$suffix".toByteArray(Charsets.UTF_8)
  companion object { fun parse(value: JSONObject)=VoiceScope(value.getString("accountId"),value.getString("coupleId"),value.getString("discussionId")) }
}
internal data class VoicePurge(val accountId:String,val coupleId:String?,val discussionId:String?) {
  init { requireVoice(UUID_PATTERN.matches(accountId) && (coupleId==null || UUID_PATTERN.matches(coupleId)) && (discussionId==null || (coupleId!=null && UUID_PATTERN.matches(discussionId))),"VOICE_INVALID_SCOPE") }
  fun matches(scope:VoiceScope)=accountId==scope.accountId && (coupleId==null || coupleId==scope.coupleId) && (discussionId==null || discussionId==scope.discussionId)
  companion object { fun parse(value:JSONObject)=VoicePurge(value.getString("accountId"),value.optString("coupleId").takeIf{it.isNotEmpty()},value.optString("discussionId").takeIf{it.isNotEmpty()}) }
}
