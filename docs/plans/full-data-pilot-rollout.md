# Full data import and class changes for the pilot

Import the full operational roster before the first release. Give app access to the selected customers and instructors while keeping the full roster and its bookings available to the scheduling engine. During the pilot, staff continue to manage non-pilot activity in Google Sheets, apply those changes from one admin screen, and use Class change history to copy app-originated changes back to the sheet.

## 1. Prepare and import the full dataset

### Confirm the source and mapping

- Use Haru’s December 23, 20:00 JST copy for the rehearsal. Take a fresh cutover copy from the live workbook and record its timestamp in JST. Confirm whether `ALA DB` contributes separate records, overlaps `Data base`, or belongs to a separate program. Agree on which source governs each record type and how to identify inactive accounts.
- Reconcile the instructor roster with Haru. The copy has 20 named instructor calendars for each of December and January. `Data base` has 21 distinct instructor labels across 515 rows marked `R` with a recognized weekday. Haru reported 24 instructors. Resolve aliases and missing calendars against the active roster before assigning availability. Count distinct guardians, children and subscriptions after identity matching.
- Map guardians, children, plans, subscriptions, instructors, meeting details, fee rates, recurring classes, attendance and calendar closures. Use stable source IDs where available and an explicit mapping for ambiguous names or missing contact details. Only send access to approved pilot accounts using verified contact information. Preserve the imported-member behavior that leaves them without a free-trial booking. Confirm that non-pilot users cannot gain access through self-service signup or password reset if those routes are public.
- Verify actual recurring working slots using the instructor calendars and staff confirmation. `Data base` gives recurring bookings. The normalizer can derive slots from those rows, so it needs a verified availability input to expose genuine open slots and account for instructors with no booking rows. Interpret the calendar’s `Time(JP)` column in `Asia/Tokyo` despite the workbook’s `America/Los_Angeles` setting. Verify the calendar year, month and date headers explicitly.
- Check continuation rows, siblings, common names, class codes and off-pattern schedules. Use the official price page for the current plan catalog. The 月2回 plan is ¥1,880 per month for two 25-minute classes. Have staff review workbook rows with a different price before reconciling existing subscriptions with the external payment service.
- Import the twice-monthly plan as recurring classes with two fixed weekday occurrences per month. The workbook’s applicable-weeks field was blank for all 17 explicitly labeled rows. Use the monthly calendars to propose pairs, then have staff confirm the regular pattern where holiday changes, makeups or incomplete rows leave it unclear.

### Support twice-monthly recurring classes

- Admins assign the plan through the existing subscription workflow. Payment remains external. The plan controls the cadence and allowance, and customers use the existing regular-class editor to change the instructor, weekday, time or two week positions. The editor preselects their current pair and previews the dates affected by an edit.
- Represent the pair as two occurrences of the chosen weekday in the calendar month, such as the second and fourth Tuesday in JST. Use one date calculation for previews, class creation, monthly generation and conflict checks. Validate the pair against the subscription and check that edits preserve past classes. Use existing closure and makeup behavior for individual dates.
- Extend the normalized import to carry the plan cadence and confirmed week pair. Report missing or ambiguous pairs for staff review before importing.
- Timebox the first implementation, focused tests and review to a few hours. Verify the recurrence end to end through the existing editor and import before committing to that estimate for rollout.

### Add regression tests

- Extend the [recurring class API suite](../../backend/src/test/api/recurringClasses.test.ts) to cover creating and editing a twice-monthly class. Assert that disjoint week pairs can share a slot, overlapping pairs are rejected, and edits update future dates without duplicating classes or changing past occurrences or the assigned plan.
- Add a monthly generation case using a five-occurrence month and a published closure. Verify the two selected occurrences and the existing closure and makeup behavior. Run the weekly scheduling and [rebooking credit](../../backend/src/test/api/rebooking-credit.test.ts) suites alongside it.
- Extend the [import normalization suite](../../backend/src/test/api/admins/import-normalize.test.ts) and the full import rehearsal to verify that the cadence and week pair survive normalization and import. Cover a missing or invalid pair so it cannot silently become a weekly booking.
- Add admin workflow tests for spreadsheet changes, including a retry, a competing booking and rollback of a combined cancellation and makeup. Use the existing [concurrency](../../backend/src/test/concurrency/schedule-update-vs-booking.test.ts) and [class history](../../backend/src/test/api/class-change-history.test.ts) suites as the starting point.

### Rehearse and cut over

1. Adapt the existing normalizer and limited-import generator to accept the reviewed roster and workbook snapshot. Produce the existing normalized ZIP plus a reconciliation report with source, included and excluded counts and reasons. Review missing or duplicate identities, default or missing fees, unavailable instructors, overlapping slots, unmatched attendees and ambiguous rows. Keep real data and temporary credentials out of the repository.
2. Run the existing full replacement import on a restricted rehearsal database with outbound notifications disabled. Record counts by entity and compare actual classes and bookable slots against January or the agreed first pilot month. Verify that dated class generation respects closures, absences and already-imported occurrences. Repeat the rehearsal from the same source and compare records and schedules.
3. Start with regular classes, as Haru proposed. Reconcile **every future exception in the initial pilot booking window** that can affect availability or an invited customer, including bookings for non-pilot families. Bring across already-booked makeups, customer cancellations and instructor absences from the relevant monthly calendars. Link makeups to their original classes when that affects credits, and have staff resolve ambiguous links and status colors. Limit any historical backfill to records needed for valid outstanding makeup credits. Have staff sign off on the window before opening bookings.
4. Check mobile customer and instructor flows, admin calendars, and the available-slot list. Include a crowded instructor such as Keziah, an instructor outside the initial dataset, an occupied slot belonging to a non-pilot family, a genuine open slot, sibling attendance, twice-monthly classes, cancellations, and an imported customer with no free trial. Check that an invited customer can arrange a makeup with an eligible instructor and that staff can handle the booking if that instructor remains outside the pilot login group.
5. Agree on a short cutover window with staff. Back up the pre-release database, take the fresh copy, rerun the import and reconciliation, and apply spreadsheet changes made after the snapshot. Leave release access closed until Haru or staff approve the results. Invite only the pilot roster and deliver fresh access privately. Once the pilot starts, use individual changes and normal admin screens for operations.

The December copy is suitable for a rehearsal. Cutover needs the live roster, a fresh snapshot, and staff confirmation of the true opening slots and outstanding credits. The existing full replacement import clears operational records and class-change history, so use it before invites go out.

## 2. Add an admin screen for spreadsheet changes

Add **Apply spreadsheet changes** near **Class change history**. Start with an admin-only, single-page workflow that stays open after save and keeps the date or instructor filter for the next entry. Staff use the sheet as their reference, find the customer or slot, select the app record, review the proposed change and apply it. Use upcoming dates and JST by default. Measure this workflow on a typical batch before deciding whether copy-and-paste input would save enough time to implement.

| First-version action | What staff review before applying |
| --- | --- |
| Customer cancellation | The specific class, customer, children, and any resulting makeup credit. |
| Instructor absence or cancellation | The affected date and time, bookings that will be canceled, and whether the slot will be blocked. |
| Makeup booking | The original class or eligible makeup credit, destination instructor and time, and attending children. Provide a single entry for cancellation plus makeup when staff already know the replacement. |

Confirm how the office handles exceptions such as an already-promised makeup with no identifiable credit. Keep weekly schedule and recurring-class edits in the existing admin screens for the first version. Use the same screens for instructor availability changes. Confirm from a sample of daily changes whether staff also routinely create standalone one-off bookings that need to be in the first version.

### Save and reconcile

- Reuse class cancellation, instructor absence and rebooking rules, including conflict checks, slot locking, attendance and makeup credit handling. Validate inputs and roles on the server and recheck the state at save. Show a conflict if a pilot user changes the class or takes the slot between preview and apply. Save cancellation plus makeup together in one transaction. A repeated submission must return the prior result or indicate that the change is already applied, without using a second credit or creating a second booking.
- Record the staff member, affected class IDs, before and after state, and that the change came from the spreadsheet. Keep inbound changes out of the list staff use for outbound reconciliation and its digest. Confirm which direct notifications are appropriate when the spreadsheet change is already communicated and which should still reach pilot users.
- Assign one staff owner per shift to copy app-originated Class change history entries into the sheet and apply pending sheet changes promptly. Apply changes that touch bookable slots before staff promise a competing booking. If both systems changed the same class, show the conflict and have staff resolve it with the latest information from both systems. Agree on who covers bookings involving instructors outside the invited group.
- Test each change type and its resulting availability, attendance and credits. Exercise repeated submissions, a stale preview, competing bookings, and a combined operation that fails mid-save. Check that a non-admin cannot apply changes and that a sheet-originated change does not appear as new work in the history digest. Ask staff to process a realistic day’s changes in rehearsal and time the batch against the current admin workflow.

## Release order

1. Start workbook reconciliation and the admin workflow in parallel after staff confirm the daily change types.
2. Rehearse the full import and a day of changes with Haru or support staff.
3. Refresh the dataset and reconcile the initial booking window. Open pilot access after the schedule and both directions of the staff workflow pass rehearsal.
4. During the pilot, track conflicts, missing slots and time spent copying changes. At full cutover, reconcile outstanding changes and disable the spreadsheet-change entry point.

## Sources

- [Slack rollout discussion](https://pivfk.slack.com/archives/C07PSSYJ1GA/p1796975291397389)
- [December 23 schedule workbook copy](https://docs.google.com/spreadsheets/d/1_EasH7F8jE3peBasRHtG7DW1hSRppva2qdquiUa0ACo/edit)
- [Official pricing](https://aaasobo.org/price)
- [Official annual calendar](https://aaasobo.org/schedule/yealy)
- [Existing import workflow](../data-import-normalization-plan.md)
