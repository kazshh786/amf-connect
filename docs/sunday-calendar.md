# Sunday calendar

The web portal presents each Sunday as a day calendar, with a time ruler,
activity blocks, parallel activities in separate columns, and an optional agenda
view. Event details retain the full title, times, location and instructions.
The calendar uses AMF's Material 3 text roles and London-local times.

## Staff panel

Administrator and teacher workspaces have a persistent calendar on the right
at desktop widths. It stays visible while the main page scrolls, and its
contents scroll separately. Collapse it to a narrow rail or use the Sunday
calendar button in the top bar. Only the collapsed preference is saved locally,
separately for each account and workspace; no timetable or lesson data is cached
there.

On smaller screens the same control opens a dialog drawer. Escape and its close
button dismiss it. Opening an activity closes the drawer before showing the
activity details. Parent workspaces use their own full-page family calendar and
do not receive the staff panel.

The panel's Sunday is independent of the main page's selected programme. Moving
backward or forward a week, or choosing a Sunday, does not change an editor's
working programme, publish a draft, or save a lesson. Weeks without a programme
show an explicit empty state. Authorised lesson plans already dated to that
Sunday can be shown as awaiting a published timetable, without inventing times.

## My timetable and all classes

My timetable shows actual staff assignments and shared activities. Permission to
teach a class does not, by itself, count as an assigned duty. An administrator
can switch to All classes, including when using their teacher workspace. The
administrator workspace opens All classes by default; teacher workspaces open
My timetable. The
up-next summary uses the person's actual assignments. The current-time marker
appears only on the current London date; cancelled and completed programmes
retain their status.

Operational calendars use the published snapshot when one exists. A teacher
never receives an administrator's unpublished working programme through a
workspace switch. The administrator's Schedule editor uses the working snapshot
and its existing programme selector; activity editing and removal remain
explicit actions in the activity details. Changing an activity still follows
the existing draft and publication rules.

## Teaching plans

Open an activity to see its matching lesson plans and resources, or to start a
plan for an editable class. Matching uses the existing shared timetable rule,
including separate periods for the same class and scoped cover access. Opening
a plan uses the existing authenticated curriculum workspace. Parent views do
not show private teaching plans or staff assignment details.

Activity details are tied to the programme and lesson-plan snapshot that opened
them. If a refresh finds that snapshot has changed, the dialog closes with a
prompt to reopen the latest details. Draft editing still uses the existing
version checks before any save.

## Verification

Focused model tests cover week navigation across year and daylight-saving
boundaries, published/draft isolation, actual assignments, class and parent
presentation, plan matching and overlap placement. Browser workflows exercise
the persistent panel, independent browsing, collapse preference, plan handover,
parallel events, role switching and the phone drawer at enlarged text sizes.
CI captures desktop and phone screenshots for visual review. The release pull
request records the exact verified source and private deployment receipt.
