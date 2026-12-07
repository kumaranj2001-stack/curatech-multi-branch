# CuraTech Pharmacy — Native Flutter Client

Native multi-platform Flutter implementation that connects directly to the existing **Firebase Firestore** collections (`gp_*`) and **Vercel `/api/*` backend** without altering either the existing React web app (`src/`) or backend (`server/`, `api/`).

## Module Layout

- `lib/core/config/` — Firebase project config, Firestore collection names, and backend API URL (`--dart-define` overridable).
- `lib/core/platform/` — Conditional native exporters (`io` vs `web`) and target platform detection (`android`, `ios`, `windows`, `macos`, `linux`).
- `lib/core/data/` — Pure-Dart Firestore REST v1 client (compatible across mobile and desktop without C++ plugin gaps) and backend API client.
- `lib/core/models/` — Strongly typed models matching `src/store/types.ts` 1:1.
- `lib/core/state/` — `PharmacyStore` (`ChangeNotifier`) managing cloud sync, branch isolation, cutoffs, feature flags, and audit logging.
- `lib/core/theme/` & `lib/core/widgets/` — Flat, clinical Material 3 light/dark theme and shared layout components.
- `lib/features/` — Modular screens (`auth`, `shell`, `dashboard`, `billing`, `invoices`, `inventory`, `purchases`, `grn`, `returns`, `directory`, `reports`, `audit`, `settings`, `support`, `privacy`).

## Generating Native Platform Runners & Building

Run from `flutter_app/` once Flutter 3.22+ is installed:

```bash
# 1. Generate native Android, iOS, Windows, macOS, and Linux project runners
flutter create --platforms=android,ios,windows,macos,linux --project-name curatech_pharmacy --org com.curatech .

# 2. Fetch packages, analyze, and run tests
flutter pub get
flutter analyze
flutter test

# 3. Export native platform builds (on each target OS)
flutter build apk --release
flutter build appbundle --release
flutter build ios --release --no-codesign
flutter build windows --release
flutter build macos --release
flutter build linux --release
```
