package com.merh.unsaid.voice

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build

internal class VoiceFocus(context:Context,private val capture:Boolean,onLoss:()->Unit) {
  private val manager=context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
  private val listener=AudioManager.OnAudioFocusChangeListener { change -> if(change<0)onLoss() }
  private var request:AudioFocusRequest?=null
  @Suppress("DEPRECATION") fun acquire():Boolean {
    val gain=if(capture)AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE else AudioManager.AUDIOFOCUS_GAIN_TRANSIENT
    val result=if(Build.VERSION.SDK_INT>=26) {
      val attributes=AudioAttributes.Builder().setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
        .setUsage(if(capture)AudioAttributes.USAGE_VOICE_COMMUNICATION else AudioAttributes.USAGE_MEDIA).build()
      val value=AudioFocusRequest.Builder(gain).setAudioAttributes(attributes).setOnAudioFocusChangeListener(listener).setAcceptsDelayedFocusGain(false).build()
      request=value;manager.requestAudioFocus(value)
    } else manager.requestAudioFocus(listener,AudioManager.STREAM_MUSIC,gain)
    return result==AudioManager.AUDIOFOCUS_REQUEST_GRANTED
  }
  @Suppress("DEPRECATION") fun release() { val value=request;if(Build.VERSION.SDK_INT>=26 && value!=null)manager.abandonAudioFocusRequest(value)else manager.abandonAudioFocus(listener) }
}
