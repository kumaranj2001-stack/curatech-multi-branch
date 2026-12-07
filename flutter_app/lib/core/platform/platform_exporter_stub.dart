Future<String> exportTextDocument({
  required String filename,
  required String content,
}) {
  throw UnsupportedError('No platform file exporter available for $filename');
}
