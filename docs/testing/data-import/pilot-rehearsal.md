# Full roster import rehearsal

The December 23 workbook copy is the rehearsal source. A read-only scan found 515 regular-slot rows under 21 distinct instructor labels, 346 rows with a guardian and child name, and 74 of those with no usable email in the expected column. These are source-row counts. The workbook also has 20 instructor calendars per month and 17 rows labeled twice monthly with a blank applicable-weeks field. Reconcile aliases, inactive rows, the separately listed 24-person instructor roster and the ALA program scope before totaling customers or teachers.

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
