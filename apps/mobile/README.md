# AMF Connect · iOS and Android

This is the native Expo / React Native application for Al Mahdi Foundation. It uses the same scoped API and typed commands as the web portal. It is functional application source, with independently pinned mobile dependencies. An exported JavaScript bundle is not a signed installable application or an App Store submission.

## Included journeys

| Workspace     | Native capabilities                                                                                                                                                                                                 |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Administrator | Sunday staffing coverage, planned confirmations versus actual arrivals, suitable cover candidates and assignment, readiness checklist, all-class teaching access, leave decisions, fee and recorded-payment history |
| Teacher       | Confirm / tentative / unavailable response, running-late estimate, arrival check-in, personal Sunday programme, assigned classes, pupil registers, lesson and homework publishing, leave requests                   |
| Parent        | Linked children and subject groups, published Sunday programme, absence reporting for an upcoming Sunday, lessons and homework, assessments and attendance history, fee balances and recorded payments              |
| All accounts  | Role switcher based on granted account roles, announcements with explicit acknowledgements, new conversations with authorised contacts and replies, refresh and error handling, optional push device registration   |

An administrator who also teaches can switch to the teacher workspace and keep all-class access. Changing the visible workspace does not grant server permissions. The server applies the signed-in account's permissions to every read and command.

Native staffing uses the published programme whenever one exists, including its date, duties and assignments in both confirmation and arrival modes. Separate draft edits stay in the management portal. A programme with no published snapshot is labelled as a draft, and its cover action explicitly saves draft cover without sending a cover email. An administrator's Teacher or Parent workspace shows only published programmes. Preparation checklist actions continue to use the administrator's working checklist.

Coverage and cover candidates are bound to the originating account, workspace, Sunday, snapshot and staffing mode. Changing that context hides old results immediately, ignores delayed responses and prevents an old selection from being submitted against a different programme. Cover commands carry the matching published or working target and the selected snapshot's version.

Cancelled and completed Sundays are clearly labelled, with availability, arrival and cover actions closed. Cancelled registers are closed; authorised teachers and administrators can still correct historical registers for completed sessions. Pull-to-refresh and foreground refresh keep records current; opening a notification also reloads the server data.

The full programme editor, bulk communications, account management, website content management, and detailed operational setup are in the web portal. The native app shows payment history; online checkout is not configured. Push registration is wired, but this code does not send notifications.

## Local setup

Run commands from this folder. The mobile project deliberately keeps its own lockfile and dependency tree because Expo's React Native versions differ from the web workspace.

```sh
cd apps/mobile
npm ci --workspaces=false
cp .env.example .env.local
```

Set `EXPO_PUBLIC_AMF_API_URL` to the API origin reachable from the device. A production build requires HTTPS. Development builds permit HTTP for an explicitly configured local development API. A phone's `localhost` means the phone itself; use the development machine's reachable address or an approved development tunnel. Keep any development server with fictional data on a trusted development network.

```dotenv
EXPO_PUBLIC_AMF_API_URL=https://your-api-host.example
# Optional until push enrollment and a real Expo project are configured:
EXPO_PUBLIC_EAS_PROJECT_ID=
```

The Expo project UUID is public configuration. Never put Supabase service-role keys, database credentials, signing keys, email tokens, or push-provider credentials into `EXPO_PUBLIC_*` variables. The app fetches the public Supabase URL and publishable key from `/v1/config`.

```sh
npm run start --workspaces=false
```

Use a development build for remote notifications. Expo Go may be used for supported development UI checks, but it is not a remote-push validation environment; Android remote push is unavailable in Expo Go. `expo-dev-client` is included for development builds.

For local native builds, install the relevant platform tooling first:

```sh
npm run android --workspaces=false
# On macOS with Xcode:
npm run ios --workspaces=false
```

## Authentication and data handling

- Live accounts sign in with Supabase email and password. Authenticator-app MFA challenges are supported. Administrators without a configured second factor must enroll through the web portal before accessing an MFA-required API.
- Native sessions use Expo SecureStore, with small chunks and a committed manifest to handle larger session payloads. Replacement failures leave the previous complete session readable. Authentication tokens are never logged or stored in a plain-text application cache.
- Student records stay in application memory and are refreshed from the server. This release does not provide an offline pupil database.
- A background cover hides the active content and dismisses modal content from the visible background view. This does not guarantee screenshot prevention on every OS or device.
- Signing out requests removal of this device's push registration and removes the local sign-in session. A failed unregister operation is surfaced, particularly for shared phones.
- Development identity selection is separate from workspace switching. It appears only when both the server explicitly enables demo mode and the native bundle is a development build. A production bundle does not expose demo sign-in.
- API reads and commands use the shared `AmfClient`. Network errors remain visible; a successful command reloads server state. Conflicting changes trigger a refresh.

## Push notifications and links

Permission is requested only after the person taps **Enable notifications**. The button remains unavailable until a real EAS project UUID is configured. Android uses a `madrassa-updates` notification channel with private lock-screen visibility. The push token is sent to `device.register`; sign-out uses `device.unregister`.

Supported app links include:

```text
amfconnect://announcements
amfconnect://announcements/announcement-id
amfconnect://schedule
```

Announcement links currently open the announcements inbox. They do not bypass authentication or open external URLs supplied in a notification. Universal Links / Android App Links are not configured; those need the final public app domain and ownership association files.

Remote push requires working APNs / FCM credentials, a real development or release application, a push sender connected to the server, and device testing. Registering a device alone does not establish delivery.

## Build and release configuration

`app.json` contains the proposed bundle identifiers `uk.org.almahdifoundation.connect`. Confirm ownership and availability before registering them. `app.config.ts` accepts the real project UUID from `EXPO_PUBLIC_EAS_PROJECT_ID`. No fabricated EAS project ID is included.

`eas.json` provides development, internal preview and production profiles. After the organisation's Expo account and project have been created or selected, the owner can run these commands in their approved environment:

```sh
eas init
eas build --profile development --platform android
eas build --profile development --platform ios
eas build --profile preview --platform android
eas build --profile production --platform all
```

These are future release commands; no cloud build or store submission was performed as part of this source delivery. Local native builds can also be used with the required Apple / Android toolchains. An EAS account is required by the current Expo push-token registration path even if application builds are produced locally.

Before public distribution, complete the real organisation signing credentials, APNs / FCM configuration, production API and account invitations, final icon / splash / brand assets, store listing information, privacy details, and physical-device acceptance checks. The evergreen / warm-white / brass design is provisional; it is not presented as a verified copy of the existing website's branding.

## Accessible typography

The shared native type roles in `src/ui.tsx` follow the
[Material 3 type scale](https://developer.android.com/develop/ui/compose/designsystems/material3)
using the platform typeface: headings 32/40, section titles 22/28, body text
16/24, secondary text 14/20, action labels 14/20 and minor labels 12/16. Values
are the base font size/line height before the user's system text setting.

Text and input labels retain system font scaling without a maximum multiplier
or shrink-to-fit. Decorative tab/checkmark glyphs remain fixed, while their
separate accessible labels scale. Buttons, chips, badges and headings can wrap
and grow vertically. The tab bar responds to the OS font scale and wraps its
items when the labels need more room. Short conversation/objective previews
retain the existing explicit action that opens their full content.

Muted and placeholder text uses a darker green-grey. Its checked contrast is at
least 5.12:1 against the currently used white, canvas, message, chip and notice
surfaces; text on the dark green hero also exceeds 4.5:1. These checks address
the [text contrast criterion](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html),
not a complete accessibility certification. Native compilation verifies that
these styles build. Physical iOS and Android checks at 100% and 200% text size,
including keyboard-open forms and narrow-screen navigation, remain part of
device acceptance.

## Verification

```sh
npm run typecheck --workspaces=false
npm test --workspaces=false
CI=1 EXPO_OFFLINE=1 npm run export --workspaces=false
```

The export command compiles the application for **both iOS and Android** and writes Metro / Hermes output into ignored `dist/`. It verifies JavaScript platform compilation, not native signing, push delivery, store acceptance, or physical-device behaviour.

The test suite exercises Europe/London date boundaries, invalid date handling, published programme selection alongside differing drafts, explicit cover targets and matching versions, stale staffing contexts, closed staffing actions, integer-pence balances, role-specific timetable filtering, allowed app links, secure-session storage replacement and removal, and preserving a previous session when a replacement write fails.

## Version baseline and references

The application pins Expo **58.1.5**, React Native **0.88.2**, and React **19.3.0**. Expo modules were matched to that Expo package's `bundledNativeModules.json`, including notifications **58.1.12**, SecureStore **58.0.4**, and development client **58.0.23**. Avoid independently upgrading React Native or React without following the corresponding Expo SDK upgrade instructions.

Official implementation references:

- [Expo SDK reference](https://docs.expo.dev/versions/latest/)
- [Expo monorepo guidance](https://docs.expo.dev/guides/monorepos/)
- [Expo development builds](https://docs.expo.dev/develop/development-builds/introduction/)
- [Expo notification setup](https://docs.expo.dev/push-notifications/push-notifications-setup/)
- [Expo Notifications reference](https://docs.expo.dev/versions/latest/sdk/notifications/)
- [Expo SecureStore reference](https://docs.expo.dev/versions/latest/sdk/securestore/)
- [Supabase authenticator assurance levels](https://supabase.com/docs/reference/javascript/auth-mfa-getauthenticatorassurancelevel)
- [Supabase MFA challenge and verification](https://supabase.com/docs/reference/javascript/auth-mfa-challengeandverify)

The shared contract and catalogue sources are imported directly from
`../../packages/contracts` and `../../packages/curriculum`. Metro explicitly
watches both directories. Keep this folder inside the supplied monorepo when
installing and building it.

## Curriculum and private resources

Staff open **Learning → Curriculum** to select a class/year, plan individual
topics, build an annual sequence with skipped Sundays, record teaching completion,
reopen a lesson with a reason, and read the cover handover. Schedule cards open
the matching lesson plan directly. Parent-only views retain the existing learning
and homework screens.

File picking uses Expo DocumentPicker **58.0.5**, private caching uses FileSystem
**58.0.18**, and the native open/save sheet uses Sharing **58.0.25**, all pinned to
the installed Expo SDK’s compatible versions. Uploads are bounded to 8 MiB per
file. Downloads use an Authorization header and an app-private cache, with a
deadline and captured account/role/plan/version checks. Cached downloads are
cleared when leaving the curriculum workspace. There are no public file links.

The curriculum tests additionally cover Sunday generation over daylight-saving
changes, excluded holidays, academic-year overflow, distinct class progress and
resource contexts that become stale after account, role, plan or version changes.
See [the curriculum guide](../../docs/curriculum.md) for permissions, supported
formats, catalogue evidence and the distinction between lesson plans and
published parent homework.

Official resource API references:

- [Expo DocumentPicker](https://docs.expo.dev/versions/latest/sdk/document-picker/)
- [Expo FileSystem](https://docs.expo.dev/versions/latest/sdk/filesystem/)
- [Expo Sharing](https://docs.expo.dev/versions/latest/sdk/sharing/)
