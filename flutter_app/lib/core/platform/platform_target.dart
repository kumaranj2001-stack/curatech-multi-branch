import 'package:flutter/foundation.dart';

enum NativePlatformTarget {
  android('Android', 'APK / AAB'),
  ios('iOS', 'IPA'),
  windows('Windows', 'EXE / MSIX'),
  macos('macOS', 'APP / DMG'),
  linux('Linux', 'AppImage / Bundle'),
  web('Web', 'Browser');

  const NativePlatformTarget(this.label, this.artifactKind);
  final String label;
  final String artifactKind;

  bool get isDesktop =>
      this == NativePlatformTarget.windows ||
      this == NativePlatformTarget.macos ||
      this == NativePlatformTarget.linux;

  bool get isMobile =>
      this == NativePlatformTarget.android || this == NativePlatformTarget.ios;
}

NativePlatformTarget currentPlatformTarget() {
  if (kIsWeb) return NativePlatformTarget.web;
  switch (defaultTargetPlatform) {
    case TargetPlatform.android:
      return NativePlatformTarget.android;
    case TargetPlatform.iOS:
      return NativePlatformTarget.ios;
    case TargetPlatform.windows:
      return NativePlatformTarget.windows;
    case TargetPlatform.macOS:
      return NativePlatformTarget.macos;
    case TargetPlatform.linux:
      return NativePlatformTarget.linux;
    case TargetPlatform.fuchsia:
      return NativePlatformTarget.linux;
  }
}
