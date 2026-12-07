import 'package:flutter/material.dart';
import 'core/config/app_config.dart';
import 'core/state/pharmacy_store.dart';
import 'core/theme/app_theme.dart';
import 'features/auth/login_screen.dart';
import 'features/shell/app_shell.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  final store = PharmacyStore()..initialize();
  runApp(CuraTechApp(store: store));
}

class CuraTechApp extends StatelessWidget {
  const CuraTechApp({super.key, required this.store});

  final PharmacyStore store;

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: store,
      builder: (context, _) {
        return MaterialApp(
          title: AppConfig.appTitle,
          debugShowCheckedModeBanner: false,
          themeMode: store.themeMode,
          theme: AppTheme.light(),
          darkTheme: AppTheme.dark(),
          home: store.currentUser == null
              ? LoginScreen(store: store)
              : AppShell(store: store),
        );
      },
    );
  }
}
