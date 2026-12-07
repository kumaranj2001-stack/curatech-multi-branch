import 'dart:io';
import 'package:path_provider/path_provider.dart';

Future<String> exportTextDocument({
  required String filename,
  required String content,
}) async {
  final dir = await getApplicationDocumentsDirectory();
  final safeName = filename.replaceAll(RegExp(r'[^a-zA-Z0-9._-]'), '_');
  final exportDir = Directory('${dir.path}${Platform.pathSeparator}CuraTechExports');
  if (!await exportDir.exists()) {
    await exportDir.create(recursive: true);
  }
  final file = File('${exportDir.path}${Platform.pathSeparator}$safeName');
  await file.writeAsString(content);
  return file.path;
}
