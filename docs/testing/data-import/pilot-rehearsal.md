# Full roster import rehearsal

The December 23 workbook copy is the rehearsal source. A read-only scan of the Data base tab found the following gaps.

| Item | What to reconcile |
| --- | --- |
| Guardian contact | 74 of 346 rows with guardian and child names have no usable column R email. Of 319 distinct guardian-name labels across those rows, 51 lack a usable email on all their rows and 3 connect to multiple usable email values. Confirm identities with staff. |
| Birthdate | Column L is blank on 157 of 652 child-name rows, including 24 of the 346 rows with both names. Continuation rows may repeat a child or leave the date blank intentionally. Birthdates are optional in the app. |
| Plan | Column G is blank on 21 of the 346 rows with both names. Verify the plan from the subscription records. |
| Regular time | 515 of 520 rows marked R have an instructor label and usable weekday and time. One of those has an undecided instructor and five other rows lack a complete slot. |
| Twice-monthly weeks | All 17 explicitly labeled twice-monthly rows have a blank week pair. Of those, 13 have an instructor and time to compare against the calendar. |
| Instructor coverage | The 21 labels on complete regular rows are 20 named instructors plus 未定. All 20 match January calendar tabs. Confirm the discrepancy with the 24 active instructors reported in Slack, plus actual working slots, contact details and fee rates. |
| ALA | 10 source rows have instructor, class and child values. Confirm whether this program belongs in the import. |

The counts describe sheet rows and distinct name labels. The final customer count requires identity reconciliation. The current workbook and staff records are needed to reconcile date-specific changes in the booking window.

[December 23 workbook](https://docs.google.com/spreadsheets/d/1_EasH7F8jE3peBasRHtG7DW1hSRppva2qdquiUa0ACo/edit)

1. Export a private CSV copy of Data base. Confirm the applicable week pair for each twice-monthly regular class and enter the two numbers in column P, for example `2-4` for the second and fourth occurrence of its weekday in JST. Review charges and contact details using the source records. The Plan catalog uses the published ¥1,880 rate.
2. Generate a reconciliation report and candidate package from the backend directory.

   ```sh
   npm run pilot:prepare-import -- /private/Data-base.csv 2027-01-01 /private/pilot-rehearsal
   ```

3. Review unresolved source rows in `reconciliation.json`. The command stops before writing a ZIP when it finds ambiguous regular schedules or failed validation. Use a new output directory for each run. Keep the reports and ZIP private. The ZIP contains real personal data and temporary credentials.
4. Review the normalized candidate against the confirmed roster. Supply actual instructor profiles, availability, fee rates and closures, plus dated changes and any outstanding makeup credits required for the booking window. Review logins against the approved pilot roster before enabling access. Package the reviewed normalized CSVs and use the existing admin full replacement import.
5. Rehearse on an isolated database. Compare booked and open slots against the relevant instructor sheets. Verify twice-monthly edits under an invited customer account and apply each spreadsheet change category under an admin account. The operational cutover requires staff sign-off on the live roster and calendar.

The full replacement format accepts optional trailing `twice_monthly` in `plans.csv` and `month_weeks` in `recurring_classes.csv`. The latter requires a confirmed pair for each twice-monthly schedule. Weekly rows can leave the new columns blank.
