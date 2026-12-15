import 'package:flutter/material.dart';
import '../../core/config/app_config.dart';
import '../../core/state/pharmacy_store.dart';
import '../../core/theme/app_theme.dart';
import '../privacy/privacy_screen.dart';

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key, required this.store});

  final PharmacyStore store;

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _userCtrl = TextEditingController();
  final _passCtrl = TextEditingController();
  bool _obscure = true;
  bool _submitting = false;
  bool _showPrivacy = false;
  String _error = '';

  @override
  void dispose() {
    _userCtrl.dispose();
    _passCtrl.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    setState(() {
      _error = '';
      _submitting = true;
    });
    final res = await widget.store.login(_userCtrl.text, _passCtrl.text);
    if (!mounted) return;
    setState(() {
      _submitting = false;
      if (!res.ok) {
        _error = res.message ?? 'Sign in failed';
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    if (_showPrivacy) {
      return PrivacyScreen(onBack: () => setState(() => _showPrivacy = false));
    }

    final store = widget.store;
    final theme = Theme.of(context);
    final isWide = MediaQuery.sizeOf(context).width >= 860;

    final cloudStatusText = store.cloudError.isNotEmpty
        ? 'Cloud connection error'
        : store.cloudSyncing
            ? 'Syncing Firestore...'
            : store.cloudReady
                ? 'Firestore connected'
                : 'Connecting to Firestore...';

    final cloudDotColor = store.cloudError.isNotEmpty
        ? AppColors.danger
        : store.cloudReady
            ? AppColors.success
            : AppColors.warning;

    final formPane = Center(
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 380),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (!isWide) ...[
              Text(
                AppConfig.appTitle,
                style: theme.textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.w800),
              ),
              Text(
                AppConfig.appSubtitle,
                style: theme.textTheme.bodySmall?.copyWith(
                  color: theme.colorScheme.onSurface.withValues(alpha: 0.65),
                ),
              ),
              const SizedBox(height: 20),
            ],
            Card(
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(
                      'Sign in',
                      style: theme.textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w700),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      'Access your branch console',
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: theme.colorScheme.onSurface.withValues(alpha: 0.65),
                      ),
                    ),
                    const SizedBox(height: 20),
                    TextField(
                      controller: _userCtrl,
                      textInputAction: TextInputAction.next,
                      decoration: const InputDecoration(
                        labelText: 'Username',
                        prefixIcon: Icon(Icons.person_outline, size: 18),
                      ),
                    ),
                    const SizedBox(height: 14),
                    TextField(
                      controller: _passCtrl,
                      obscureText: _obscure,
                      onSubmitted: (_) => _submit(),
                      decoration: InputDecoration(
                        labelText: 'Password',
                        prefixIcon: const Icon(Icons.lock_outline, size: 18),
                        suffixIcon: IconButton(
                          onPressed: () => setState(() => _obscure = !_obscure),
                          icon: Icon(_obscure ? Icons.visibility_off_outlined : Icons.visibility_outlined, size: 18),
                        ),
                      ),
                    ),
                    const SizedBox(height: 14),
                    Row(
                      children: [
                        Container(
                          width: 8,
                          height: 8,
                          decoration: BoxDecoration(color: cloudDotColor, shape: BoxShape.circle),
                        ),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            store.cloudError.isNotEmpty ? store.cloudError : cloudStatusText,
                            style: theme.textTheme.bodySmall?.copyWith(
                              color: store.cloudError.isNotEmpty
                                  ? AppColors.danger
                                  : theme.colorScheme.onSurface.withValues(alpha: 0.65),
                            ),
                          ),
                        ),
                        if (store.cloudError.isNotEmpty)
                          TextButton(
                            onPressed: () => store.syncFromCloud(),
                            child: const Text('Retry'),
                          ),
                      ],
                    ),
                    if (_error.isNotEmpty) ...[
                      const SizedBox(height: 10),
                      Container(
                        padding: const EdgeInsets.all(10),
                        decoration: BoxDecoration(
                          color: AppColors.danger.withValues(alpha: 0.1),
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(color: AppColors.danger.withValues(alpha: 0.3)),
                        ),
                        child: Text(
                          _error,
                          style: const TextStyle(color: AppColors.danger, fontSize: 13),
                        ),
                      ),
                    ],
                    const SizedBox(height: 18),
                    FilledButton(
                      onPressed: _submitting || (!store.cloudReady && store.cloudError.isEmpty)
                          ? null
                          : _submit,
                      child: Padding(
                        padding: const EdgeInsets.symmetric(vertical: 12),
                        child: Text(_submitting ? 'Signing in...' : 'Sign In'),
                      ),
                    ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 12),
            Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                TextButton(
                  onPressed: () => setState(() => _showPrivacy = true),
                  child: const Text('Privacy Policy'),
                ),
                TextButton(
                  onPressed: store.toggleTheme,
                  child: Text(store.themeMode == ThemeMode.light ? 'Dark mode' : 'Light mode'),
                ),
              ],
            ),
          ],
        ),
      ),
    );

    if (!isWide) {
      return Scaffold(
        body: SafeArea(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(20),
            child: formPane,
          ),
        ),
      );
    }

    return Scaffold(
      body: Row(
        children: [
          Container(
            width: 380,
            color: const Color(0xFF0F172A),
            padding: const EdgeInsets.all(36),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text(
                      'CURATECH',
                      style: TextStyle(
                        color: Colors.white,
                        fontSize: 22,
                        fontWeight: FontWeight.w800,
                        letterSpacing: 1.2,
                      ),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      'PHARMACY OPERATIONS',
                      style: TextStyle(
                        color: Colors.white.withValues(alpha: 0.6),
                        fontSize: 11,
                        letterSpacing: 1.4,
                      ),
                    ),
                  ],
                ),
                Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text(
                      'Billing, batch stock, GRN approvals, and branch sync in one native workspace.',
                      style: TextStyle(
                        color: Colors.white,
                        fontSize: 22,
                        fontWeight: FontWeight.w600,
                        height: 1.35,
                      ),
                    ),
                    const SizedBox(height: 20),
                    _PanelFact(label: 'Sync', value: 'Cloud Firestore (${AppConfig.firebase.projectId})'),
                    const SizedBox(height: 8),
                    const _PanelFact(label: 'Access', value: 'Developer, Super Admin, Admin, Staff'),
                    const SizedBox(height: 8),
                    const _PanelFact(label: 'Compliance', value: 'FEFO batch tracking & GST returns'),
                  ],
                ),
                Text(
                  '© ${DateTime.now().year} CuraTech Pharmacy',
                  style: TextStyle(color: Colors.white.withValues(alpha: 0.45), fontSize: 12),
                ),
              ],
            ),
          ),
          Expanded(
            child: Padding(
              padding: const EdgeInsets.all(28),
              child: formPane,
            ),
          ),
        ],
      ),
    );
  }
}

class _PanelFact extends StatelessWidget {
  const _PanelFact({required this.label, required this.value});
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        SizedBox(
          width: 78,
          child: Text(
            label,
            style: TextStyle(color: Colors.white.withValues(alpha: 0.55), fontSize: 12),
          ),
        ),
        Expanded(
          child: Text(
            value,
            style: const TextStyle(color: Colors.white, fontSize: 12, fontWeight: FontWeight.w500),
          ),
        ),
      ],
    );
  }
}
