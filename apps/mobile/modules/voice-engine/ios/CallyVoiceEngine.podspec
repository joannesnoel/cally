Pod::Spec.new do |s|
  s.name           = 'CallyVoiceEngine'
  s.version        = '0.1.0'
  s.summary        = 'On-device voice engine for Cally'
  s.description    = 'Echo-cancelled capture, speech detection, on-device transcription and system TTS playback for hands-free conversation.'
  s.author         = ''
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.platforms      = {
    :ios => '16.4'
  }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'AVFoundation', 'Speech'

  # Swift/Objective-C compatibility
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = "**/*.{h,m,mm,swift,hpp,cpp}"
end
