require 'json'

Pod::Spec.new do |s|
  s.name = 'UnsaidVoice'
  s.version = '1.0.0'
  s.summary = 'Scoped encrypted Opus voice capture and progressive playback for Unsaid.'
  s.description = s.summary
  s.license = { :type => 'Proprietary; bundled Xiph BSD notices in THIRD-PARTY-NOTICES.md' }
  s.author = 'Unsaid'
  s.homepage = 'https://github.com/edm-r/Unsaid'
  s.platforms = { :ios => '16.4' }
  s.swift_version = '5.9'
  s.source = { :git => 'https://github.com/edm-r/Unsaid.git' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.dependency 'UnsaidProtection'
  s.frameworks = 'AVFAudio', 'CryptoKit', 'Security'
  s.source_files = 'ios/**/*.swift', 'common/**/*.{h,c}', *JSON.parse(File.read(File.join(__dir__, 'codec-sources.json')))
  s.public_header_files = 'common/UnsaidVoiceCodec.h'
  s.private_header_files = 'common/ogg/config_types.h'
  s.preserve_paths = 'vendor/**/*', 'vendor-manifest.json', 'codec-sources.json', 'THIRD-PARTY-NOTICES.md'
  s.resource_bundles = { 'UnsaidVoiceNotices' => ['THIRD-PARTY-NOTICES.md'] }
  include_paths = %w[common vendor/opus vendor/opus/include vendor/opus/celt vendor/opus/silk vendor/opus/silk/float vendor/opusenc/include vendor/opusenc/src vendor/ogg/include vendor/opusfile/include vendor/opusfile/src]
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'HEADER_SEARCH_PATHS' => '$(inherited) ' + include_paths.map { |p| '"$(PODS_TARGET_SRCROOT)/' + p + '"' }.join(' '),
    'OTHER_CFLAGS' => '$(inherited) -DOPUS_BUILD -DUSE_ALLOCA -DHAVE_LRINTF -DHAVE_LRINT -DHAVE_ROUND -DHAVE_STDINT_H -DOUTSIDE_SPEEX -DRANDOM_PREFIX=libopusenc -DOPUS_HAVE_OPUS_PROJECTION_H'
  }
end
