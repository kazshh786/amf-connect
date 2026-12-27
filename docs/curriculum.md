# Class curriculum and lesson planning

The staff **Curriculum** area stores the teaching plan for each class and academic
year. In the native app, open **Learning → Curriculum**. Parents continue to use
their existing learning, homework and progress screens.

## Classes, bands and modules

Islamic Studies classes A1 and A2 both use the Band A catalogue; B1/B2 use Band B,
and so on through E1/E2. Each class has its own plans and completion record. A
topic taught in A1 does not complete it in A2. The same topic can be planned more
than once for revision, while progress counts each taught catalogue topic once
per class and September–August academic year.

The eight modules use the descriptions supplied by the operator. The supplied
lesson catalogue contains 460 rows across A–F, including separate boys/girls
variants where supplied. Band F is retained as reference data; this release does
not create additional AMF classes. Urdu and Arabic teachers can create custom
plans without attaching an Islamic Studies catalogue topic.

## Plan the year

1. Select the class and academic year.
2. Open **Build year plan** on the web or **Build the year’s plan** in the native app.
3. Select the required topics. Check the appropriate variant where a topic has
   separate boys/girls entries. Existing planned topics remain visible so that
   revision can be intentional.
4. Choose the first Sunday and the teaching pattern: first period, second period,
   or both. Enter holiday or special-programme Sundays to skip.
5. Review the actual dates, periods and topics, then save the batch.

The planner creates up to 120 plans atomically. It leaves existing plans in place
and does not create, publish or change a Sunday programme. Dates must fit within
the selected academic year. Teachers can also leave a plan undated as a topic to
schedule later.

## Prepare an individual lesson

A lesson plan can contain its topic/title, date and teaching period, objectives,
activities, preparation, cover notes, links and uploaded resources. The catalogue
provides separate actions for the band/module, lesson/topic and teaching resource.

For normal teaching, period 1 means the first **Lesson** activity for that class
on the selected Sunday; period 2 means its second. Periods are ordered by start
time, end time and stable activity identifier. A teacher can explicitly bind a
plan to a particular scheduled activity for a free-form or special programme.
The administrator sees matching plan summaries directly in the Sunday programme.

Published duties remain the operational reference when a working draft differs.
For a cover teacher whose timetable contains only part of the day, response-only
period metadata preserves the full programme’s lesson number. The server always
checks cover access against the complete stored published programme.

## Teach, hand over and correct

Use **Mark as taught** to record the actual teaching date and notes for the next
teacher. The date cannot be in the future. If teaching occurred before the planned
date, reschedule first. Completed plans retain the teaching date, completing
account and history. To change a completed plan’s topic or schedule, reopen it
with a reason. Resource and note edits remain possible without erasing the
teaching record.

Updates carry the version that the editor opened. A concurrent change produces a
conflict and requires reloading, rather than silently replacing another teacher’s
work. Deleting a planned lesson removes its uploaded files in the same database
transaction; a taught lesson must be reopened first.

## Who can access a plan?

| Account                                 | Access                                                                                                                       |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Administrator with all-class access     | Plans and resources for every class; may also use the Teacher view                                                           |
| Assigned class teacher                  | Plan, edit and complete lessons for their assigned classes                                                                   |
| Teacher assigned a published cover duty | Read resources and complete the specific matching lesson plans, including a future duty; cannot edit the class’s annual plan |
| Parent-only account                     | No private lesson plans, preparation, cover notes or uploaded teaching files                                                 |

Access is checked again on every upload and download. Removing an assignment
removes that cover access. A cover duty does not grant access to the whole class’s
annual planning library or broaden pupil access. A file deliberately saved to a
teacher’s device cannot be recalled from that external copy.

## Resource storage

Supported uploads are PDF, DOCX, XLSX, PPTX, PNG, JPEG, GIF, WebP, UTF-8 text and CSV.
Each file is limited to **8 MiB**, each plan to **20 files**, and the initial private
library to **128 MiB**. Larger media and other formats can be linked with an HTTP
or HTTPS URL. File extension/type checks do not claim antivirus scanning.

Files are stored in the separate private `amf.lesson_files` table. File bytes are
excluded from the application state and bootstrap responses. Authenticated
downloads have attachment disposition, content sniffing disabled and no-store
caching. Database transactions keep the file, metadata, plan version and history
consistent. The native app uses an authenticated request and an app-private cache
for opening or saving a file; that cache is cleared on leaving the curriculum
workspace. No public resource URL is generated.

Apply `db/curriculum.sql` as part of the normal migration flow and then the final
`db/production-role.sql` privilege pass. Do not expose the `amf` schema to the
Supabase Data API. Use the updated recovery helper for snapshots that include the
ninth table; the recovery runbook documents the supported archive bounds.

## Tarbiyah link evidence and gaps

The catalogue retains all supplied lesson titles and source line numbers. Actual
URLs were matched against Tarbiyah’s public sitemaps and downloads archive
headings, including legacy spelling and numbering anomalies. This establishes
that the link was publicly listed, not that a signed-in lesson or file was opened.
Tarbiyah may require the teacher’s own account.

- All 48 band/module course URLs are listed.
- 440 of the 460 supplied rows have an unambiguous direct lesson URL.
- 458 have an unambiguous teaching-resource URL.
- Twenty lesson links and the two Band F module 6 lesson 7 resource variants
  remain unresolved. The correct band/module course is the fallback.
- The supplied list omits Band C module 7, lesson 6C-06 and lesson 5E-05. Their
  content is not invented; the catalogue identifies these gaps.

Evidence, candidate links and catalogue checks live in
[`packages/curriculum/`](../packages/curriculum/README.md). Updating the catalogue
must preserve stable IDs and existing class plans. No authenticated course body,
book or teaching-resource content is bundled with the app.

## Verification boundaries

The automated checks cover class/year isolation, teacher/parent permissions,
exact cover duties, version conflicts, atomic bulk saves, completion/reopen
history, file validation, quotas, durable storage and file deletion. Browser
flows exercise annual planning and authenticated downloads. Native tests cover
date generation across daylight-saving changes, class progress and stale resource
contexts; native exports verify bundling for both platforms.

Signed native distribution and physical-device testing are separate release
steps. Planning a lesson does not mark it taught, send a message, assign a teacher
or publish the Sunday programme.
