# Walk-through of Books payments received and credit notes (B3c) against a running accounting-service.
# Usage (repo root, service running on 3006, migrations run):
#   powershell -ExecutionPolicy Bypass -File docs\accounting\try-payments.ps1
# Uses the first company in Books (needs a GST registration). Adds a customer, an item and
# two invoices of its own, then pays, credits, refunds and voids them.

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
function Step($text) { Write-Host ''; Write-Host "== $text" -ForegroundColor Cyan }
function Rs($paise) { '{0:N2}' -f ($paise / 100) }
function Journal($id) {
  (Call GET "/books/journals/$id").lines | Format-Table accountCode, accountName, @{ n = 'debit'; e = { Rs $_.debitPaise } }, @{ n = 'credit'; e = { Rs $_.creditPaise } } -AutoSize
}
function Invoice($id) {
  $i = Call GET "/books/invoices/$id"
  "$($i.invoiceNo)  total Rs $(Rs $i.totalPaise)  balance Rs $(Rs $i.balancePaise)  $($i.displayStatus)"
}
$run = Get-Date -Format 'HHmmss'
$today = Get-Date -Format 'yyyy-MM-dd'

$entity = (Call GET '/books/entities')[0]
if (-not $entity) { throw 'No company yet: create one first' }
$eid = $entity.id
$accounts = Call GET "/books/accounts?entityId=$eid"
$bank = ($accounts | Where-Object { $_.code -eq '1100' }).id
$cash = ($accounts | Where-Object { $_.code -eq '1150' }).id

Step '1. A Delhi B2B customer, an item at Rs 5,000 + 18%, two posted invoices of 10 each'
$cust = Call POST '/books/contacts' @{ entityId = $eid; displayName = "Nykaa Retail $run"; gstTreatment = 'registered'; gstin = '07AAPFU0939F1ZX'; paymentTermsDays = 30 }
$item = Call POST '/books/items' @{ entityId = $eid; itemType = 'goods'; name = "Face Serum $run"; hsnSac = '33049910'; taxCode = 'GST18'; salesPricePaise = 500000 }
$inv = @()
foreach ($n in 1..2) {
  $r = Call POST '/books/invoices' @{ entityId = $eid; customerId = $cust.id; invoiceDate = $today; post = $true; lines = @(@{ itemId = $item.id; quantity = 10 }) }
  if ($r.failed) { throw $r.error }
  $inv += $r
  Invoice $r.id
}

Step '2. Payment of Rs 80,000 with Rs 50 bank charges and Rs 1,000 TDS: oldest invoice first'
$p = Call POST '/books/payments-received' @{ entityId = $eid; customerId = $cust.id; paymentDate = $today; mode = 'bank_transfer'; referenceNo = "UTR$run"
  depositAccountId = $bank; amountPaise = 8000000; bankChargesPaise = 5000; tdsPaise = 100000 }
if ($p.failed) { throw $p.error }
"$($p.paymentNo)  applied Rs $(Rs $p.appliedPaise)  unapplied Rs $(Rs $p.unappliedPaise)"
$p.applications | Format-Table invoiceNo, @{ n = 'amount'; e = { Rs $_.amountPaise } } -AutoSize
Journal $p.journalId
$inv | ForEach-Object { Invoice $_.id }

Step '3. A bad payment: every problem at once'
(Call POST '/books/payments-received' @{ entityId = $eid; customerId = $cust.id; paymentDate = $today; mode = 'cheque'; depositAccountId = $bank; amountPaise = 100; bankChargesPaise = 200 }).error

Step '4. Rs 50,000 more: Rs 37,000 clears invoice 2, the rest is an advance'
$p2 = Call POST '/books/payments-received' @{ entityId = $eid; customerId = $cust.id; paymentDate = $today; mode = 'upi'; depositAccountId = $bank; amountPaise = 5000000 }
"$($p2.paymentNo)  applied Rs $(Rs $p2.appliedPaise)  advance Rs $(Rs $p2.unappliedPaise)"
$credits = Call GET "/books/receivables/credits?entityId=$eid&customerId=$($cust.id)"
"Customer credit available: Rs $(Rs $credits.totalPaise)"

Step '5. Refund Rs 3,000 of the advance; the payment cannot be voided while the refund stands'
$p2 = Call POST "/books/payments-received/$($p2.id)/refund" @{ date = $today; amountPaise = 300000; accountId = $bank; mode = 'bank_transfer'; referenceNo = "RF$run" }
"refunded Rs $(Rs $p2.refundedPaise), advance left Rs $(Rs $p2.unappliedPaise)"
(Call POST "/books/payments-received/$($p2.id)/void" @{ reason = 'Test' }).error

Step '6. Credit note against invoice 1 for 2 returned pieces (lines copied, then edited)'
$cn = Call POST '/books/credit-notes' @{ entityId = $eid; invoiceId = $inv[0].id; creditNoteDate = $today; reason = 'sales_return' }
$cn = Call PATCH "/books/credit-notes/$($cn.id)" @{ version = $cn.version; lines = @(@{ itemId = $item.id; quantity = 2 }) }
"draft: taxable Rs $(Rs $cn.taxablePaise), IGST Rs $(Rs $cn.igstPaise), total Rs $(Rs $cn.totalPaise), GSTR-1 table $($cn.gstr1Table)"
$cn = Call POST "/books/credit-notes/$($cn.id)/post"
"$($cn.creditNoteNo) $($cn.displayStatus): applied Rs $(Rs $cn.appliedPaise), open Rs $(Rs $cn.balancePaise)"
Journal $cn.journalId
Write-Host '(Invoice 1 was already paid, so the credit stays open; apply it or refund it.)'

Step '7. Refund the credit note from petty cash'
$cn = Call POST "/books/credit-notes/$($cn.id)/refund" @{ date = $today; amountPaise = $cn.balancePaise; accountId = $cash; mode = 'cash' }
"$($cn.creditNoteNo) $($cn.displayStatus), refunded Rs $(Rs $cn.refundedPaise)"

Step '8. A third invoice written off to bad debts, then the write-off undone'
$r = Call POST '/books/invoices' @{ entityId = $eid; customerId = $cust.id; invoiceDate = $today; post = $true; lines = @(@{ itemId = $item.id; quantity = 1 }) }
$w = Call POST "/books/invoices/$($r.id)/write-off" @{ date = $today; reason = 'Customer closed' }
"$($w.invoiceNo) after write-off: balance Rs $(Rs $w.balancePaise)"
$wo = $w.applications | Where-Object { $_.sourceKind -eq 'write_off' }
Journal $wo.journalId
$null = Call POST "/books/receivables/applications/$($wo.id)/undo" @{}
Invoice $r.id

Step '9. Undo the refund, then void payment 2: invoice 2 is owed again'
$refund = (Call GET "/books/payments-received/$($p2.id)").applications | Where-Object { $_.targetKind -eq 'refund' -and $_.status -eq 'active' }
$null = Call POST "/books/receivables/applications/$($refund.id)/undo" @{}
$v = Call POST "/books/payments-received/$($p2.id)/void" @{ reason = 'Entered twice' }
"$($v.paymentNo) $($v.status)"
$inv | ForEach-Object { Invoice $_.id }

Step '10. Lists'
$pl = Call GET "/books/payments-received?entityId=$eid&customerId=$($cust.id)"
"Payments: $($pl.counts | ConvertTo-Json -Compress)"
$cl = Call GET "/books/credit-notes?entityId=$eid&customerId=$($cust.id)"
"Credit notes: $($cl.counts | ConvertTo-Json -Compress)"
