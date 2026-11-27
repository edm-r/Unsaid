Pod::Spec.new do |s|
  s.name = 'UnsaidProtection'
  s.version = '1.0.0'
  s.summary = 'Opaque native privacy surfaces and interaction fences for Unsaid.'
  s.description = s.summary
  s.license = { :type => 'Proprietary' }
  s.author = 'Unsaid'
  s.homepage = 'https://github.com/edm-r/Unsaid'
  s.platforms = { :ios => '16.4' }
  s.swift_version = '5.9'
  s.source = { :git => 'https://github.com/edm-r/Unsaid.git' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.swift'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
