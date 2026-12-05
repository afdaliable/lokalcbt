# LokalCBT Exam for Android

Optional companion app for Android 8.0 and later. Students can still use an ordinary browser unless the school enables browser restrictions. All connections go directly to the school server.

## Use in the exam room

1. Install the test APK from the **Android exam browser** artifact in GitHub Actions, or build it below. The debug APK is for testing, not production distribution.
2. Connect the device to the school network. Enter an address such as `192.168.1.10:8080` or scan a QR code containing the server's HTTP(S) address or `/ujian/` URL. Scanning fills in the address; check it before opening.
3. Select **Open exam** (**Buka ujian**) and accept Android screen pinning. Enable screen pinning in device settings if the option does not appear; pinning can be released with a system gesture. On managed devices, the device administrator can allow package `id.lokalcbt.exam` to use lock task mode.
4. Sign in, select the exam, enter the token, answer, and submit. Switching away from the app during an active exam is reported in the proctor log as **Keluar dari browser ujian Android** (“Left the Android exam browser”). Event delivery is best-effort: a force stop or device shutdown may prevent reporting. Android screenshots and screen recordings are blocked on the exam page.

User-Agent marker: `LokalCBTExamAndroid`. Server admins can add it to the advanced setting `allowed_user_agent_contains` to reject other student browsers. The marker does not authenticate devices. For HTTP, use an isolated exam LAN; for HTTPS, use a certificate trusted by Android. As in Chrome, WebView requires a secure context for a service worker to cache the page for offline reloads. The answer queue still handles network interruptions while the exam page remains open.

## Build and test

Requires Node 22, JDK 21, Android SDK Platform 35, and Build Tools 35.0.0.

```sh
cd apps/exam-android/capacitor
npm ci
npm run sync
cd android
./gradlew :app:testDebugUnitTest :app:assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

In the emulator, go to `http://10.0.2.2:8080` if the server is running on the host on port 8080. Verify that pinning is active, take a screenshot (exam content should not appear), answer a question, and submit. Repeat, switching apps after unpinning, and check the proctor log. Test scanning with a server address QR code displayed on another screen.
