# Sigla Content Scroll（SIGLA-1721）：把屏的主滚动容器显式登记成所属 VC 的 content scroll view；SIGLA-2153 起兼修 RN scrollTo 按 adjustedContentInset 夹取。纯 Swift，只链 UIKit。
Pod::Spec.new do |s|
  s.name           = 'SiglaContentScroll'
  s.version        = '0.1.0'
  s.summary        = 'Sigla content scroll anchor: registers a screen scroll view with UIKit'
  s.description    = 'Calls setContentScrollView(_:for:) on the owning view controller so the navigation bar tracks the scroll view (large title collapse).'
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
