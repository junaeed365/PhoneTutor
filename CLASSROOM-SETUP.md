# Set up Google Classroom on Android

Classroom authorization is supplied by Google Play services. An Android emulator image without Google Play Store cannot complete sign-in. For an emulator test, open Android Studio → Device Manager → create or edit a device → choose a system image labelled **Google Play**, download it, then run the app on that emulator. On a physical device, update Google Play services and install PhoneTutor normally.

The Android application ID is com.phonetutor.planner. Google checks both that ID and the app signing certificate when it authorizes Classroom.

## Register the debug build

1. Open the Google Cloud project that owns your Classroom integration.
2. Enable Google Classroom API.
3. Open Google Auth Platform / OAuth clients. Create an Android OAuth client. Enter package name com.phonetutor.planner and your debug certificate SHA-1.
4. To see the SHA-1 for the current debug keystore, open a terminal in PhoneTutor/android and run ./gradlew signingReport. Under Variant: debug, copy the value on the SHA1: line.
5. Configure the OAuth consent screen. If the app remains in Testing, add the Google accounts you will use as test users.
6. Keep the app installed from the same debug keystore and try Classroom → Connect and sync again.

The debug certificate SHA-1 from the build in this repository is:

D8:7C:AB:C7:3F:5D:2E:9F:1F:76:E2:A8:11:41:23:AE:F8:70:E6:F5

This fingerprint is only for that machine's debug keystore. If you build on a different computer or choose another key, register the new fingerprint.

## Prepare a Play release

The Play build is signed with the upload certificate before upload. Google Play then signs installed copies with the Play app-signing certificate. In Play Console, open your app's App integrity page and copy the SHA-1 under App signing key certificate. Add another Android OAuth client with package com.phonetutor.planner and this app-signing SHA-1. Also register a separate client for your upload key if you plan to test locally signed release APKs.

If you change application ID or signing certificate, create or update the matching OAuth client. OAuth registration can take several minutes to become available.

## Classroom permissions requested

PhoneTutor requests read-only access for active courses, student coursework and announcements. It does not create or change Classroom content. Users must belong to at least one active course for sync to import course items.
