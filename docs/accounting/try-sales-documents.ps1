# Walk-through of Books estimates, sales orders, delivery challans and recurring invoices (B3d)
# against a running accounting-service.
# Usage (repo root, service running on 3006, migrations run):
#   powershell -ExecutionPolicy Bypass -File docs\accounting\try-sales-documents.ps1
# Uses the first company in Books (needs a GST registration). Adds its own customer and item.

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
function Show($d) { "$($d.documentNo) $($d.displayStatus)  total Rs $(Rs $d.totalPaise)  actions: $($d.actions -join ', ')" }
$run = Get-Date -Format 'HHmmss'
$today = Get-Date -Format 'yyyy-MM-dd'

$eid = (Call GET '/books/entities')[0].id
$cust = Call POST '/books/contacts' @{ entityId = $eid; displayName = "Nykaa Retail $run"; gstTreatment = 'registered'; gstin = '07AAPFU0939F1ZX'; paymentTermsDays = 30 }
$item = Call POST '/books/items' @{ entityId = $eid; itemType = 'goods'; name = "Face Serum $run"; hsnSac = '33049910'; taxCode = 'GST18'; salesPricePaise = 500000 }
$lines = @(@{ itemId = $item.id; quantity = 10 })

Step '1. Estimate for 10 serums, valid 15 days, sent (numbered)'
$est = Call POST '/books/sales-documents' @{ entityId = $eid; kind = 'estimate'; customerId = $cust.id; documentDate = $today; expiryDate = (Get-Date).AddDays(15).ToString('yyyy-MM-dd'); issue = $true; lines = $lines }
Show $est
$est = Call POST "/books/sales-documents/$($est.id)/accept"
Show $est

Step '2. Accepted estimate -> sales order (draft), confirmed with the PO number'
$so = Call POST "/books/sales-documents/$($est.id)/convert-to-sales-order"
$so = Call PATCH "/books/sales-documents/$($so.id)" @{ version = $so.version; referenceNo = "PO-$run" }
$so = Call POST "/books/sales-documents/$($so.id)/issue"
Show $so
"Made from $($so.sourceDocumentNo)"

Step '3. Invoice 6 of the 10 now (posted), the rest later'
$part = Call POST "/books/sales-documents/$($so.id)/convert-to-invoice" @{ lines = @(@{ lineId = $so.lines[0].id; quantity = 6 }); post = $true }
"$($part.invoiceNo) $($part.status)  Rs $(Rs $part.totalPaise)  reference $($part.referenceNo)"
Show (Call GET "/books/sales-documents/$($so.id)")
Write-Host '(Too much is refused:)'
(Call POST "/books/sales-documents/$($so.id)/convert-to-invoice" @{ lines = @(@{ lineId = $so.lines[0].id; quantity = 5 }) }).error
$restInv = Call POST "/books/sales-documents/$($so.id)/convert-to-invoice" @{}
"Draft invoice for the rest: quantity $($restInv.lines[0].quantity)"
Show (Call GET "/books/sales-documents/$($so.id)")

Step '4. Delivery challan: samples on approval, then returned'
$dc = Call POST '/books/sales-documents' @{ entityId = $eid; kind = 'challan'; challanType = 'supply_on_approval'; customerId = $cust.id; documentDate = $today; issue = $true; lines = @(@{ itemId = $item.id; quantity = 2 }) }
Show $dc
$dc = Call POST "/books/sales-documents/$($dc.id)/mark-returned" @{ note = 'Not approved' }
Show $dc

Step '5. Recurring invoice: Rs 25,000 + GST on the 1st of every month, posted automatically'
$start = (Get-Date -Day 1).AddMonths(-2).ToString('yyyy-MM-dd')
$rec = Call POST '/books/recurring-invoices' @{ entityId = $eid; name = "Retainer $run"; customerId = $cust.id; frequency = 'monthly'; startDate = $start; action = 'post'
  lines = @(@{ description = 'Monthly retainer'; quantity = 1; unitPricePaise = 2500000; taxCode = 'GST18'; isService = $true; hsnSac = '998311' }) }
if ($rec.failed) { throw $rec.error }
"$($rec.name): next run $($rec.nextRunDate), one invoice Rs $(Rs $rec.totalPaise)"
$rec = Call POST "/books/recurring-invoices/$($rec.id)/run"
"After 'Run now' (catches up missed months): runs $($rec.runsCount), next $($rec.nextRunDate)"
$rec.invoices | Format-Table invoiceNo, invoiceDate, status, @{ n = 'total'; e = { Rs $_.totalPaise } } -AutoSize
$null = Call POST "/books/recurring-invoices/$($rec.id)/stop"

Step '6. Lists'
foreach ($k in 'estimate', 'sales_order', 'challan') {
  "$k : $((Call GET "/books/sales-documents?entityId=$eid&kind=$k&customerId=$($cust.id)").counts | ConvertTo-Json -Compress)"
}
