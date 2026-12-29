Pod::Spec.new do |s|
  s.name           = 'ApplePlayer'
  s.version        = '1.0.0'
  s.summary        = 'Apple Music playback and library reading for sosu'
  s.author         = 'sosu'
  s.homepage       = 'https://github.com/tomi-alo/sosu'
  s.license        = 'MIT'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks     = 'MediaPlayer'
  s.source_files = '**/*.swift'
end
