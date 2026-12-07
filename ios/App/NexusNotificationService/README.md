# Nexus Notification Service Extension

This directory contains the source for the Nexus Chat **Notification Service
Extension (NSE)**. The extension renders/enriches the incoming-call APNs alert
even when the host app is backgrounded, suspended, or terminated. It is also
what applies the `time-sensitive` interruption level on iOS 15+.

The target is **already wired into `ios/App/App.xcodeproj/project.pbxproj`**:
`NexusNotificationService` is an `app-extension` target that compiles
`NotificationService.swift` here, embeds itself into the app via an *Embed
Foundation Extensions* build phase (`dstSubfolderSpec = 13`), declares a
`PBXTargetDependency` on the App target, and sets
`IPHONEOS_DEPLOYMENT_TARGET = 13.0`. Open `ios/App/App.xcworkspace` and it is
present — no manual target creation is required.

`npm run readiness:calling` validates this wiring structurally (it fails if a
`project.pbxproj` edit ever breaks the product type, Sources phase, embed phase,
target dependency or deployment target).

## What the operator still supplies on a Mac

1. Select the Apple Developer **Team** on both the `App` and
   `NexusNotificationService` targets (`ProvisioningStyle = Automatic`).
2. On the **App** target → **Signing & Capabilities**, ensure the **Push
   Notifications** capability is enabled. The `aps-environment` entitlement
   comes from this capability (do not add `aps-environment` to `Info.plist`).
   The App Group / capabilities are shared automatically because the extension
   is embedded in the app.
3. Also ensure the App target has **Background Modes** with `Remote
   notifications` (already declared in `App/App/Info.plist` via
   `UIBackgroundModes`).
4. Build & run on a physical device with a real APNs environment
   (sandbox/production) — the extension does not run in the simulator for
   remote pushes.

## Recreating the target by hand (only if the project file is lost)

If `project.pbxproj` ever has to be rebuilt from scratch:

1. Open `ios/App/App.xcworkspace` in Xcode.
2. **File > New > Target...** → iOS → **Notification Service Extension**.
3. Product Name: `NexusNotificationService`
   - Bundle Identifier: `com.nexus.chat.app.NexusNotificationService`
   - Language: **Swift**; Interface: n/a (this template has no UI).
4. Do **not** activate the scheme (not needed to build the app).
5. Replace the auto-generated `NotificationService.swift` and `Info.plist` with
   the two files in this folder.
6. Confirm the extension's `Info.plist` contains:
   - `NSExtension` → `NSExtensionPointIdentifier` =
     `com.apple.usernotifications.service`
   - `NSExtension` → `NSExtensionPrincipalClass` =
     `$(PRODUCT_MODULE_NAME).NotificationService`

## How the extension is delivered

APNs will only invoke the extension if the pushed payload includes
`"aps": { "mutable-content": 1 }` (in addition to the alert fields). The server
must set `mutable-content: 1` for call pushes, otherwise the NSE never runs.

## APNs payload keys the extension reads

Top-level custom keys (iOS passes these through to `content.userInfo`):

| Key          | Meaning                                   |
| ------------ | ----------------------------------------- |
| `type`       | Always `"call"` for incoming-call pushes  |
| `fromName`   | Caller display name (becomes the title)   |
| `kind`       | `"voice"` or `"video"` (used in the body) |
| `callId`     | Call identifier                           |
| `chatId`     | Chat identifier                           |
| `fromUserId` | Caller user id                            |
| `fromAvatar` | Caller avatar URL                         |

Example server payload:

```json
{
  "aps": {
    "alert": { "title": "<caller name>", "body": "Incoming voice call" },
    "sound": "default",
    "interruption-level": "time-sensitive",
    "content-available": 1,
    "mutable-content": 1
  },
  "type": "call",
  "callId": "...",
  "chatId": "...",
  "fromUserId": "...",
  "fromName": "...",
  "fromAvatar": "...",
  "kind": "voice"
}
```
