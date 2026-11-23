# Sigla Drawer Edge（SIGLA-2352，ADR-0286 §6 第 1 条）：全局抽屉的原生左边缘识别器宿主 view。纯 Swift，只链 UIKit。
Pod::Spec.new do |s|
  s.name           = 'SiglaDrawerEdge'
  s.version        = '0.1.0'
  s.summary        = 'Sigla global drawer left-edge pan host'
  s.description    = 'Hosts an edge-start pan recognizer over the tab container and makes descendant pans require it to fail.'
  s.author         = ''
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'UIKit'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = '*.swift'
end
