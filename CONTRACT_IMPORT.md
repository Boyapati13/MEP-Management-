# Starting a project from a contract

In Projects choose New project. Select the contract, bill of quantities and programme together in the file picker. The laptop reads them locally. Choose up to five files of at most 12 MB each. Use PDF, DOCX, XLSX, CSV, UTF-8 text, PNG or JPEG. The server runs local English OCR on images and PDF pages with fewer than 28 text characters. Check the preview against the signed document.

Review the extracted fields before saving. The first file takes precedence for conflicting labels. Dates with slashes are day/month/year. Prefer ISO dates. In the absence of labeled contract dates, the preview suggests the earliest and latest task dates. Verify the customer link. A single exact match can be selected automatically. An unmatched name is preserved as text and does not create a contact.

## Table formats

In Excel use separate visible sheets for project data, BOQ and programme. Save formula results in the workbook. Use one field and value per row on the project sheet. For example, use Project name, Project code, Client, Main contractor, Consultant, Location, Contract type, Start date, End date, Scope of work, Budget and Currency. In text files put a colon between the label and its value.

| Item | Description | Unit | Qty | Rate | Amount |
|---|---|---|---|---|---|
| A1 | Example cable | m | 8 | 2.50 | 20.00 |

| Task | Start | Finish |
|---|---|---|
| Example installation | 2030-01-03 | 2030-01-08 |

Use unique item references. Check the preview for missing, repeated or misaligned rows. Edit or exclude rows before saving. A blank amount can be calculated from quantity and rate during extraction. Recheck totals after manual edits. Missing price fields remain unverified and are stored as zero with a note. Verify currency against the company currency. No conversion or financial posting is performed.

Save creates the project, private project attachments, BOQ and scheduled tasks together. Users with project access may be able to read attachments. Reusing the same file bytes in another import in this company is blocked. Renamed or re-exported documents with different contents require manual duplicate review.

## Limits

Up to 2,000 rows per register and 300 pages per PDF. Split long scans into smaller files. OCR has a 25-page and approximate 65-second processing budget per document. Pages with a text header and a scanned body may need external OCR. Free-form prose, complex tables, continuation pages and merged cells may require a corrected source file. Review any summary tasks, rate-only items and sheet references. Add Task ID and Predecessors columns to the schedule. Separate multiple task IDs with commas or semicolons. Explicit finish-to-start references such as 12FS are supported. IDs must be unique. Check dates manually, as the importer does not shift dates or infer dependency links from task order. Assignment and pricing require source data. It creates new projects and does not update existing projects.
