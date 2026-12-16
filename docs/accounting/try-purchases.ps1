# Walk-through of Books purchases (B4) against a running accounting-service: purchase order,
# goods received, bill from the order, a price difference refused then accepted, payment made,
# vendor credit, expense, payment run with its bank file, and a warehouse receipt sent twice.
# Usage (repo root, service running on 3006, migrations run):
#   powershell -ExecutionPolicy Bypass -File docs\accounting\try-purchases.ps1
# Uses the first company in Books that has a GST registration (or creates a test company with
# one). Adds its own vendor and item. The bank file is saved in %TEMP%\books-try.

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
$out = Join-Path $env:TEMP 'books-try'
New-Item -ItemType Directory -Force -Path $out | Out-Null
$daysAgo = { param($days) (Get-Date).AddDays(-$days).ToString('yyyy-MM-dd') }
$accounts = @(Must GET "/books/accounts?entityId=$eid")
$bank = ($accounts | Where-Object { $_.code -eq '1100' } | Select-Object -First 1).id
$card = ($accounts | Where-Object { $_.systemKey -eq 'credit_cards' } | Select-Object -First 1).id
$officeExp = ($accounts | Where-Object { $_.systemKey -eq 'other_expenses' } | Select-Object -First 1).id

$vendor = Must POST '/books/contacts' @{ entityId = $eid; displayName = "Pack Co $run"; gstTreatment = 'registered'; gstin = '07AAPFU0939F1ZX'; isVendor = $true; isCustomer = $false; paymentTermsDays = 30; msmeType = 'micro'; udyamNumber = 'UDYAM-DL-01-0001234'; bankAccountName = 'Pack Co Pvt Ltd'; bankAccountNumber = '50100012345678'; bankIfsc = 'HDFC0001234'; email = "ap$run@example.com" }
$item = Must POST '/books/items' @{ entityId = $eid; itemType = 'goods'; name = "Serum Bottle $run"; sku = "BOT-$run"; hsnSac = '39233090'; taxCode = 'GST18'; isPurchasable = $true; purchasePricePaise = 2000; externalRefs = @{ 'wms.skuId' = "WMS-$run" } }
"Vendor: $($vendor.displayName) (micro enterprise, Delhi: IGST)"

Step '1. Purchase order for 1,000 bottles at Rs 20, issued'
$po = Must POST '/books/purchase-orders' @{ entityId = $eid; vendorId = $vendor.id; poDate = (& $daysAgo 20); issue = $true; lines = @(@{ itemId = $item.id; quantity = 1000 }) }
"$($po.poNo) $($po.displayStatus)  total Rs $(Rs $po.totalPaise)"

Step '2. 600 received (Dr Inventory, Cr GRNI)'
$rec = Must POST "/books/purchase-orders/$($po.id)/receive" @{ date = (& $daysAgo 18); lines = @(@{ lineId = $po.lines[0].id; quantity = 600 }) }
"$($rec.receiveNo)  value Rs $(Rs $rec.valuePaise)"
"Order now: $((Must GET "/books/purchase-orders/$($po.id)").displayStatus)"

Step '3. Bill from the order (the vendor''s number), posted: three-way match'
$bill = Must POST "/books/purchase-orders/$($po.id)/convert-to-bill" @{ billNo = "PK-$run-1"; date = (& $daysAgo 17) }
$bill = Must POST "/books/bills/$($bill.id)/post" @{}
"Bill $($bill.billNo): $($bill.matchStatus), payable Rs $(Rs $bill.payablePaise), due $($bill.dueDate), MSME pay-by $($bill.msmeDueDate)"

Step '4. The other 400 arrive; billed at Rs 21: refused, then accepted with a note'
$null = Must POST "/books/purchase-orders/$($po.id)/receive" @{ date = (& $daysAgo 10) }
$line = (Must GET "/books/purchase-orders/$($po.id)").lines[0]
$billBody = @{ entityId = $eid; vendorId = $vendor.id; billNo = "PK-$run-2"; billDate = (& $daysAgo 9); purchaseOrderId = $po.id; post = $true; lines = @(@{ itemId = $item.id; quantity = 400; unitPricePaise = 2100; purchaseOrderLineId = $line.id }) }
Write-Host '(Refused:)'
(Call POST '/books/bills' $billBody).error
$billBody.acceptVariance = $true
$billBody.varianceNote = 'Price rise agreed by phone'
$bill2 = Must POST '/books/bills' $billBody
"Bill $($bill2.billNo): $($bill2.matchStatus); Rs 400 above the order goes to purchase price variance"
Write-Host '(The same bill number again is refused:)'
(Call POST '/books/bills' $billBody).error

Step '5. Pay Rs 20,000: oldest bill first, the rest of it on the next'
$pay = Must POST '/books/payments-made' @{ entityId = $eid; vendorId = $vendor.id; paymentDate = (& $daysAgo 5); mode = 'bank_transfer'; paidThroughAccountId = $bank; amountPaise = 2000000 }
"$($pay.paymentNo)  applied Rs $(Rs $pay.appliedPaise), advance Rs $(Rs $pay.unappliedPaise)"
$pay.applications | Format-Table billNo, @{ n = 'amount'; e = { Rs $_.amountPaise } } -AutoSize

Step '6. 20 bottles returned: vendor credit against the second bill'
$vc = Must POST '/books/vendor-credits' @{ entityId = $eid; billId = $bill2.id; creditDate = (& $daysAgo 4); reason = 'purchase_return'; lines = @(@{ itemId = $item.id; quantity = 20; unitPricePaise = 2100 }); post = $true }
"$($vc.creditNo)  Rs $(Rs $vc.totalPaise), set against $($vc.billNo)"

Step '7. Expense on the company card, with GST'
if ($card -and $officeExp) {
  $exp = Must POST '/books/expenses' @{ entityId = $eid; expenseDate = (& $daysAgo 3); expenseAccountId = $officeExp; paidThroughAccountId = $card; vendorId = $vendor.id; amountPaise = 100000; taxCode = 'GST18'; description = 'Sample boxes'; isService = $false; hsnSac = '48191010' }
  "Expense Rs $(Rs $exp.totalPaise) (input GST Rs $(Rs $exp.itcPaise))"
}

Step '8. Payment run for what is still due, approved, bank file, paid'
$runDoc = Must POST '/books/payment-runs' @{ entityId = $eid; paymentDate = (& $daysAgo 0); paidThroughAccountId = $bank; bills = @(@{ billId = $bill2.id }) }
"$($runDoc.runNo)  Rs $(Rs $runDoc.totalPaise), $($runDoc.items.Count) bill(s)"
$runDoc = Must POST "/books/payment-runs/$($runDoc.id)/approve"
$file = Join-Path $out "payment-run-$run.csv"
try { Invoke-WebRequest -Uri "$base/books/payment-runs/$($runDoc.id)/bank-file" -Headers $h -OutFile $file -UseBasicParsing; "Bank file: $file" }
catch { Write-Host $_.ErrorDetails.Message -ForegroundColor Red; exit 1 }
$runDoc = Must POST "/books/payment-runs/$($runDoc.id)/pay" @{ referenceNo = "BULK-$run" }
"Run $($runDoc.status); second bill now: $((Must GET "/books/bills/$($bill2.id)").displayStatus)"

Step '9. The warehouse sends a goods receipt twice: booked once'
$grn = @{ entityId = $eid; vendorId = $vendor.id; receiveDate = (& $daysAgo 0); source = 'wms'; externalId = "GRN-$run"; lines = @(@{ sku = "WMS-$run"; quantity = 25; unitCostPaise = 2000 }) }
$first = Must POST '/books/purchase-receives' $grn
$second = Must POST '/books/purchase-receives' $grn
"First: $($first.receiveNo). Second call: same receipt $($second.receiveNo), alreadyRecorded = $($second.alreadyRecorded)"

Write-Host ''
Write-Host 'Done.' -ForegroundColor Green
