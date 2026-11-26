---
description: How to create and manage a confirmation batch end-to-end
---

# Batch Creation & Management Workflow

This workflow covers the complete lifecycle of a **Confirmation Batch** in the
Balance Confirmation Tool — from creation through email sending.

---

## Step 1 — Pre-requisites (Configuration Must Be Complete)

Before creating a batch, verify the following are configured under **Configuration**:

1. **Email Setup** tab — SMTP/IMAP credentials saved and tested (green ✅ badge).
2. **Profile** tab — Organization Name and Contact Person filled in.
3. **Template** tab — At least one "Initial Confirmation" template exists and is
   customized (email subject, email body, PDF body, balance table, etc.).
4. **Evidence Vault** tab — Evidence Root Path set to a valid folder on your system.

> If any of the above are missing, complete them first. The batch creation flow
> depends on templates being configured.

---

## Step 2 — Open the New Batch Modal

1. Navigate to the **Batches** page from the sidebar.
2. Click **+ New Batch** in the page sub-header (top right).
3. The "Create New Batch" modal opens.

---

## Step 3 — Fill in Batch Details

Fill in the following fields in the modal:

| Field | Description |
|-------|-------------|
| **Client Name** *(required)* | Name of the company/client whose books are being confirmed (e.g. "Acme Corp Pvt Ltd") |
| **Financial Year** *(required)* | Select the relevant FY (e.g. "2025-26"). Dynamically generated from the current calendar year ±1. |
| **Confirmation Date** *(required)* | The "as at" date for the balance confirmation (defaults to today). |
| **Confirmation Type** | Choose Debtors / Creditors / Banks depending on whose balances you are confirming. |
| **Confirmation Template** | Select the initial template to use for this batch (email + PDF). Defaults to the template set in Configuration → Template tab. |
| **Notes** | Optional internal notes about the batch. |

Click **Create Batch** to save. The batch is created in `draft` status and you are
navigated to the batch detail page.

---

## Step 4 — Add Parties (Two Methods)

### Method A — Upload Excel File (Recommended for bulk)

1. On the batch detail page, click **Upload Excel** in the sub-header actions.
2. Drop or select an `.xlsx` file containing party data.
   - Required columns: `Party Name`, `Email`, `Balance Amount`
   - Optional columns: `Balance Type` (Dr/Cr), `GSTIN`, `PAN`, `Address`, `CC Email`
   - Any column matching a **custom merge field** in Configuration → Merge Fields
     will also be parsed and stored per party.
3. The parser shows a preview: `N parties found (M errors)`.
4. Review the detected columns. Click **Import Parties** to bulk-add all valid rows.

> To download the correct template format, click **Download Template** in the upload
> dialog and fill it in.

### Method B — Add Party Manually

1. Click **Add Party** in the sub-header actions.
2. Fill in:
   - Party Name *(required)*
   - Email
   - CC Email (for sending copies to additional recipients)
   - Balance Amount & Balance Type (Dr/Cr)
   - GSTIN
   - PAN
   - Address
3. Click **Add Party** to save.

---

## Step 5 — Verify Parties in the Table

After import/additions, the party table shows all parties with:
- Party Name, Email (+ CC badge if CC set), Balance, Status, Sent Date, Reply Date

Use the **Search** box and **filter chips** (All / Not Sent / Sent / Confirmed /
Disputed) to review the data.

Fix any issues (wrong email, wrong balance) by deleting and re-adding the party,
or via **Edit Party** (if implemented).

---

## Step 6 — Generate PDFs

Before sending emails, generate the confirmation letter PDFs:

1. Click **Generate PDFs** in the sub-header actions.
2. A confirmation dialog shows which template will be used.
3. Click **Generate** to proceed.
4. The system generates one PDF per party using:
   - The batch's linked template (email subject/body, PDF layout, colors, balance
     table, signature block, etc.)
   - The party's name, balance, address, and GSTIN
   - The client / organization profile from Configuration → Profile
5. PDFs are saved to the Evidence Vault folder under `{Evidence Root}/{Client Name}/{Batch ID}/Sent/`.
6. Success toast: "N PDFs created".

> Regenerating PDFs is safe — existing files are overwritten.

---

## Step 7 — Preview Emails (Optional but Recommended)

For any party in the table, click the **✉ mail icon** in the Actions column to
preview the exact email that will be sent to that party:
- To, CC, Subject, Body — with all merge fields resolved for that specific party.

This lets you verify the template is rendering correctly before sending.

---

## Step 8 — Activate the Batch

A batch in **Draft** status cannot send emails. Click **Activate** in the sub-header
to move it to **Active** status. This unlocks the **Send All** button.

> You can send emails from a Draft batch for testing, but activating marks it as
> officially in progress.

---

## Step 9 — Send Emails

1. Click **Send All** in the sub-header actions. Only parties with an email address
   and status `not_sent` or `send_failed` are included.
2. The confirmation dialog shows the count of emails to be sent.
3. Click **Send N Emails**.
4. The system sends each email with the PDF attachment using the configured SMTP
   credentials, with a delay between each (set in Configuration → Delivery & Polling).
5. Party statuses update to `sent` automatically.

---

## Step 10 — Monitor Replies

The IMAP Listener (started from Dashboard or Settings) polls your inbox at the
configured interval and automatically:
- Matches incoming replies to the correct party (via Message-ID threading).
- Updates the party status to `confirmed` or `disputed`.
- Saves the reply PDF to `/Confirmed/` or `/Disputed/` in the Evidence Vault.

You can also manually trigger polling via the **Activity** page → Poll Now button.

---

## Step 11 — Send Reminders

For parties still in `sent` status after some days:

1. Click the **🔔 bell icon** in the Actions column for a specific party, OR
2. Use **Activity** page → Check Reminders (bulk reminder for all overdue parties
   across all active batches, based on reminder schedule in settings).

Reminder emails are sent as **thread replies** (no new subject, no PDF) using the
reminder template configured in Configuration → Template → Reminders tab.

---

## Step 12 — Export Report

Click **Export** in the sub-header to download a CSV report with:
- Party Name, Email, CC, Balance Amount, Balance Type, GSTIN, Address,
  Status, Sent Date, Reply Date, Reminders Sent, Last Reminder Date, Notes

---

## Step 13 — Finalize / Archive

Once all or most parties have responded:
1. Export the final CSV for your records.
2. Review the Evidence Vault folder for all sent/received PDFs.
3. The batch can remain in `active` status for reference, or you can update its
   status to `finalized` via the API.

---

## Key Rules & Notes

- A batch **cannot be deleted** once it is `finalized`.
- Party data (balance, email, GSTIN) determines what goes into the PDF — verify
  it before generating PDFs.
- Changing the `template_id` on a batch after PDFs are generated requires
  **re-generating PDFs** to reflect the new template.
- Custom merge fields from Configuration → Merge Fields only resolve if a matching
  column exists in the imported Excel file, or if a Default Value is set for that
  merge field.
- The **Financial Year** and **Confirmation Date** fields become part of the batch
  record and are used in merge fields (`{{financial_year}}`, `{{confirmation_date}}`).
