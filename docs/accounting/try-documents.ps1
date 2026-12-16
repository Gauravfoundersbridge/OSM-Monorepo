# Walk-through of Books PDFs, statements, sending, payment reminders and import/export (B3e)
# against a running accounting-service.
# Usage (repo root, service running on 3006, migrations run):
#   powershell -ExecutionPolicy Bypass -File docs\accounting\try-documents.ps1
# Uses the first company in Books that has a GST registration (or creates a test company with
# one). Adds its own customers and item. PDFs and CSVs are saved in %TEMP%\books-try.

$ErrorActionPreference = 'Stop'
$base = 'http://localhost:3006'
$h = @{ 'x-organisation-id' = '00000000-0000-4000-8000-000000000001'; 'x-user-id' = 'satyam' }

function Call($method, $path, $body) {
  $req = @{ Method = $method; Uri = "$base$path"; Headers = $h; ContentType = 'application/json' }
  if ($body) { $req.Body = ($body | ConvertTo-Json -Depth 20) }
  try { return Invoke-RestMethod @req }
  catch {
    $msg = $_.ErrorDetails.Message
    if (-not $msg) { $msg = $_.Exception.Message }
    return [pscustomobject]@{ failed = $true; error = $msg }
  }
}
# Same as Call, but stops the walk-through with the service's message when the call fails.
function Must($method, $path, $body) {
  $r = Call $method $path $body
  if ($r -and $r.failed) {
    Write-Host "FAILED: $method $path" -ForegroundColor Red
    Write-Host $r.error -ForegroundColor Red
    exit 1
  }
  return $r
}
function Step($text) { Write-Host ''; Write-Host "== $text" -ForegroundColor Cyan }
function Rs($paise) { '{0:N2}' -f ($paise / 100) }
$run = Get-Date -Format 'HHmmss'
$today = Get-Date -Format 'yyyy-MM-dd'

$entities = @(Must GET '/books/entities')
if (-not $entities.Count) { throw 'No company yet: create one first' }
# Sales need the company's GSTIN: use the first company that has one.
$eid = $null
foreach ($e in $entities) {
  $regs = @(Must GET "/books/gst/registrations?entityId=$($e.id)")
  if ($regs.Count) { $eid = $e.id; "Company: $($e.name), GSTIN $($regs[0].gstin)"; break }
}
if (-not $eid) {
  # None has a GSTIN: make a test company with one (found and reused on the next run).
  $e = Must POST '/books/entities' @{ name = "Try Sales $run"; legalName = 'Try Sales Private Limited'; pan = 'AAACG1234K'; stateCode = '27'; booksBeginDate = '2026-04-01' }
  $null = Must POST '/books/gst/registrations' @{ entityId = $e.id; gstin = '27AAACG1234K1ZT'; effectiveFrom = '2026-04-01' }
  $eid = $e.id
  "Company: $($e.name) (created for this walk-through), GSTIN 27AAACG1234K1ZT"
}
# Downloads a PDF or CSV into the output folder (stops with the service's message on failure).
$out = Join-Path $env:TEMP 'books-try'
New-Item -ItemType Directory -Force -Path $out | Out-Null
function Save($path, $name) {
  $file = Join-Path $out $name
  try { Invoke-WebRequest -Uri "$base$path" -Headers $h -OutFile $file -UseBasicParsing }
  catch {
    Write-Host "FAILED: GET $path" -ForegroundColor Red
    Write-Host $_.ErrorDetails.Message -ForegroundColor Red
    exit 1
  }
  "Saved $file ($((Get-Item $file).Length) bytes)"
}
$dateAgo = { param($days) (Get-Date).AddDays(-$days).ToString('yyyy-MM-dd') }

$cust = Must POST '/books/contacts' @{ entityId = $eid; displayName = "Mail Me Stores $run"; gstTreatment = 'registered'; gstin = '07AAPFU0939F1ZX'; email = "accounts$run@example.com"; phone = '+91 98765 43210'; paymentTermsDays = 30 }
$item = Must POST '/books/items' @{ entityId = $eid; itemType = 'goods'; name = "Face Serum $run"; hsnSac = '33049910'; taxCode = 'GST18'; salesPricePaise = 500000 }
$accounts = @(Must GET "/books/accounts?entityId=$eid")
$bank = ($accounts | Where-Object { $_.code -eq '1100' } | Select-Object -First 1).id

Step '1. A posted invoice dated 40 days ago (due 10 days ago), printed as a PDF'
$inv = Must POST '/books/invoices' @{ entityId = $eid; customerId = $cust.id; invoiceDate = (& $dateAgo 40); post = $true; lines = @(@{ itemId = $item.id; quantity = 2 }) }
"$($inv.invoiceNo)  total Rs $(Rs $inv.totalPaise)  due $($inv.dueDate)"
Save "/books/invoices/$($inv.id)/pdf" "invoice-$run.pdf"

Step '2. Part payment and its receipt PDF'
$pay = Must POST '/books/payments-received' @{ entityId = $eid; customerId = $cust.id; paymentDate = (& $dateAgo 20); mode = 'bank_transfer'; depositAccountId = $bank; amountPaise = 500000; allocations = @(@{ invoiceId = $inv.id; amountPaise = 500000 }) }
"$($pay.paymentNo)  Rs $(Rs $pay.amountPaise)"
Save "/books/payments-received/$($pay.id)/pdf" "receipt-$run.pdf"

Step '3. Statement of account for the last 60 days (screen, PDF, CSV for Excel)'
$q = "entityId=$eid&from=$(& $dateAgo 60)&to=$(& $dateAgo 0)"
$st = Must GET "/books/statements/$($cust.id)?$q"
"Opening Rs $(Rs $st.openingPaise)  invoiced Rs $(Rs $st.invoicedPaise)  received Rs $(Rs $st.receivedPaise)  closing Rs $(Rs $st.closingPaise)"
$st.rows | Format-Table date, type, number, @{ n = 'debit'; e = { Rs $_.debitPaise } }, @{ n = 'credit'; e = { Rs $_.creditPaise } }, @{ n = 'balance'; e = { Rs $_.balancePaise } } -AutoSize
Save "/books/statements/$($cust.id)/pdf?$q" "statement-$run.pdf"
Save "/books/statements/$($cust.id)/csv?$q" "statement-$run.csv"

Step '4. Email the invoice: draft from the template, then send (recorded in the sending log)'
$draft = Must GET "/books/messages/draft?entityId=$eid&channel=email&documentKind=invoice&documentId=$($inv.id)"
"To: $($draft.to -join ', ')"
"Subject: $($draft.subject)"
$msg = Must POST '/books/messages' @{ entityId = $eid; channel = 'email'; documentKind = 'invoice'; documentId = $inv.id }
"Message status: $($msg.status) (stays 'queued' until email delivery is connected)"
Write-Host '(A wrong address is refused:)'
(Call POST '/books/messages' @{ entityId = $eid; channel = 'email'; documentKind = 'invoice'; documentId = $inv.id; to = @('not-an-email') }).error

Step '5. Payment reminder 7 days after the due date, run now'
$rules = @(Must GET "/books/reminder-rules?entityId=$eid")
if (-not ($rules | Where-Object { $_.daysOffset -eq 7 })) { $null = Must POST '/books/reminder-rules' @{ entityId = $eid; daysOffset = 7 } }
$r = Must POST '/books/reminders/run' @{ entityId = $eid }
"Reminders queued: $($r.queued), customers with no email: $($r.noContact), failed: $($r.failed)"
@(Must GET "/books/invoices/$($inv.id)/reminders") | Format-Table ruleName, remindedOn, outcome -AutoSize

Step '6. Export invoices to CSV (opens in Excel)'
Save "/books/exports/invoices?entityId=$eid" "invoices-$run.csv"

Step '7. Import customers from CSV: check first, then import the good rows'
$csv = "Display Name,GST Treatment,GSTIN,Email`r`nPurplle $run,registered,07AAPFU0939F1ZX,ap@purplle.example`r`nWalk-in $run,wholesale,,not-an-email"
$check = Must POST '/books/imports/customers' @{ entityId = $eid; csv = $csv; commit = $false }
"Rows: $($check.total), good: $($check.valid), with problems: $($check.invalid)"
$check.rows | Where-Object { $_.problems.Count } | ForEach-Object { "  line $($_.row) $($_.name): $($_.problems -join '; ')" }
$done = Must POST '/books/imports/customers' @{ entityId = $eid; csv = $csv; commit = $true; skipInvalid = $true }
"Imported: $($done.created)"

Write-Host ''
Write-Host "Done. Files are in $out" -ForegroundColor Green
