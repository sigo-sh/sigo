Pod::Spec.new do |s|
  s.name           = 'HerdbeatDeviceKey'
  s.version        = '0.1.0'
  s.summary        = 'Herdbeat 设备钥：Secure Enclave 中的不可导出 P-256 签名钥'
  s.description    = s.summary
  s.license        = 'UNLICENSED'
  s.author         = 'Herdbeat'
  s.homepage       = 'https://herdbeat.sigla.pro'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = '**/*.{h,m,swift}'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
