# RupSan apps (Android and iOS)

The apps open the live site (https://rupsan.vercel.app), so **website updates reach the apps
automatically**. A new app build is only needed to change the icon, the name, the app's settings or
its phone features.

Built with [Capacitor 6](https://capacitorjs.com). Run the commands below from this `mobile/` folder.

## Android

Needs Java 17 and the Android SDK (both on the build Mac).

```sh
export JAVA_HOME=/Library/Java/JavaVirtualMachines/jdk-17.0.4.jdk/Contents/Home
export ANDROID_HOME=$HOME/Library/Android/sdk
npm install
npm run android:apk
# → android/app/build/outputs/apk/release/app-release.apk
```

For a new release, raise `versionCode` (and `versionName`) in `android/app/build.gradle` first.
Otherwise phones won't install it over the old one.

### Signing key: keep a backup

Releases are signed with `android/rupsan-release.jks`. Its passwords are in `android/keystore.properties`.
Both files stay **only on the build Mac** and are not in git. Copy both somewhere safe, such as a
password manager or a private drive. Phones accept an update only if it's signed with the same key.
Without the key, everyone would have to uninstall the app and install a new one.

## iOS

Needs Xcode (free, from the Mac App Store). Installing the app on iPhones also needs an Apple
Developer account ($99 a year), either for TestFlight or for the App Store.

```sh
npm install
npm run ios:open        # opens the project in Xcode
```

In Xcode: choose the **App** target › Signing & Capabilities › pick your team, then Product › Archive.

## Icon and splash screen

The sources are `assets/icon-only.png` (1024×1024) and `assets/splash.png` (2732×2732). After
changing them, run `npm run icons` and then `npx cap sync`.

## Inside the app

- The site knows it's in the app (`window.Capacitor.isNativePlatform()`). The user agent ends with `RupSanApp`.
- Apps can't download files the way browsers do. CSV exports and the Aadhaar card go through
  `frontend/src/utils/saveFile.js`, which opens the phone's share sheet (Save to Files or Drive, WhatsApp…).
- With no internet, the app shows `www/offline.html`.
