import 'platform_exporter_stub.dart'
    if (dart.library.io) 'platform_exporter_io.dart'
    if (dart.library.html) 'platform_exporter_web.dart' as impl;

Future<String> exportTextDocument({
  required String filename,
  required String content,
}) {
  return impl.exportTextDocument(filename: filename, content: content);
}
