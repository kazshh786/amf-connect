# Role-based onboarding and help

The web portal gives administrators, teachers and parents their own guided
introduction and task library. A first-visit welcome appears on Overview without
blocking the workspace. The user chooses when to start or dismiss it. The
permanent **Help & tutorials** navigation item and top-bar **Help** control keep
the instructions available afterwards.

## Coverage

The catalogue has 51 guides and 203 steps:

| Workspace     | Guides | Steps |
| ------------- | -----: | ----: |
| Administrator |     24 |   102 |
| Teacher       |     18 |    71 |
| Parent        |      9 |    30 |

Administrator guidance covers Sunday preparation, revisions and publication;
staff confirmations, arrival and cover; accounts, classes and families;
registers; class and annual lesson planning; private resources and handover;
homework and assessments; leave; finance; announcements and delivery records;
messaging; reports; organisation settings and public pages.

Teacher guidance covers the published Sunday, attendance and availability,
assigned classes, registers, Tarbiyah bands and modules, lesson preparation,
year planning, files and links, cover handover, teaching completion and
reopening, learning updates, leave, announcements and messages. Parent guidance
covers their linked children, absence reporting, calendar, published learning,
fees and receipts, announcements, messages and account access.

Administrators and teachers each have four staff-email guides: connecting and
managing their own existing mailbox; reading, searching and organising mail;
composing, replying and forwarding; and saving drafts and understanding send
outcomes. They explain the difference between AMF-saved Drafts and the mail
server's Mailbox drafts, current-folder related messages, partial acceptance,
explicit editing after a definite rejection, uncertain sends and separate
Sent-copy failures. Parent workspaces have no
staff-mail guide. An administrator role does not grant access to another
person's mailbox.

Each role also has account-access guidance. The sign-in page includes a separate
public disclosure explaining invitation setup, password recovery and how to
ask administration for access. Guides follow the current screen labels and do
not claim unavailable features such as parent online checkout.

## Following a guide

Starting a guide opens its first authorised page and shows an in-page coach.
Previous and Next move through the instructions and relevant pages. The coach
can be collapsed or paused; a saved position can be resumed from Help. The
current page's guide is available from **Help with this page**. The library can
be searched and filtered by topic.

Guides use the existing workspace navigation and do not send API commands.
Following Next does not save a form, publish a programme, record attendance,
complete a lesson or send a message. A user working along with a guide still
chooses the real page's action when ready. Guide completion means the tutorial
has been read, and is explicitly separate from operational completion.

The coach is suspended while the application shows a modal, mobile navigation
or the phone calendar drawer. Its place is retained so users can work with the
actual form. A guide can only target pages available to the current workspace.
Existing server permissions remain authoritative.

## Accounts, roles and saved progress

Progress is stored in this browser under a versioned account-and-role key. Only
tutorial identifiers, a completed-guide list, a resume step and the welcome
dismissal preference are stored. No authentication data or Madrassa records are
copied into tutorial storage. Administrators who also teach get separate guides
and progress for their two workspaces.

Switching accounts or workspaces ends the active walkthrough. Returning offers
an explicit resume; it does not automatically start a saved tour. Unknown,
cross-role, malformed and old-version stored guide identifiers are discarded.
When storage is blocked, the tutorial remains usable for the current visit.
Progress is not synchronised between devices.

Reset tutorial progress requires confirmation and resets only the current
account/workspace's tutorial state. It does not change application records or
other workspace preferences.

## Accessibility and verification

The coach is nonmodal and uses the existing Material 3 text roles. Its controls
wrap at narrow widths and enlarged text sizes. Explicit guide actions move
focus to the new step or appropriate return control; the initial welcome does
not take focus. Visible targets have a restrained outline, with the page used
as a fallback when a shell target is unavailable. Reduced-motion preferences
are respected.

Focused content tests check role partitioning, identifiers, navigation coverage
and factual capability boundaries. Progress tests exercise corrupt input,
versioning, role isolation and minimal serialisation. Browser workflows cover
welcome dismissal, resume and completion, account/workspace changes, contextual
help, real-form suspension, reset, storage failure, narrow screens, 200% text,
keyboard focus and zero tutorial-originated business writes. CI retains review
screenshots; the release pull request records the verified source and private
deployment receipt.
