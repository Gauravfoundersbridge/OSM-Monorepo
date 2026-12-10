# Walk-through of Books invoices (B3b) against a running accounting-service.
# Usage (repo root, service running on 3006, migrations run):
#   powershell -ExecutionPolicy Bypass -File docs\accounting\try-invoices.ps1
# Uses the first company in Books. It needs a GST registration (Tax settings → GST
# Registrations in the web app, or try-tax.ps1); it adds a customer and items of its own.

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
$run = Get-Date -Format 'HHmmss'
$today = Get-Date -Format 'yyyy-MM-dd'

$entity = (Call GET '/books/entities')[0]
if (-not $entity) { throw 'No company yet: create one first' }
$eid = $entity.id
$reg = (Call GET "/books/gst/registrations?entityId=$eid") | Where-Object { $_.isPrimary }
if (-not $reg) { throw 'Add a GST registration first (web app: Tax settings → GST Registrations)' }
"Company: $($entity.name), GSTIN $($reg.gstin) (state $($reg.stateCode))"

Step '1. A Delhi B2B customer (Net 30, credit limit Rs 50,000) and two items'
$cust = Call POST '/books/contacts' @{ entityId = $eid; displayName = "Nykaa Retail $run"; gstTreatment = 'registered'
  gstin = '07AAPFU0939F1ZX'; paymentTermsDays = 30; creditLimitPaise = 5000000 }
$serum = Call POST '/books/items' @{ entityId = $eid; itemType = 'goods'; name = "Face Serum $run"; hsnSac = '33049910'; taxCode = 'GST18'; salesPricePaise = 49900; unit = 'pcs' }
$ship = Call POST '/books/items' @{ entityId = $eid; itemType = 'service'; name = "Shipping $run"; hsnSac = '996812'; taxCode = 'GST18'; salesPricePaise = 5000 }
"$($cust.displayName) · $($serum.name) Rs $(Rs $serum.salesPricePaise) · $($ship.name) Rs $(Rs $ship.salesPricePaise)"

Step '2. Draft: 100 serums (Rs 49 off) + shipping; GST, place of supply and due date fill in'
$d = Call POST '/books/invoices' @{ entityId = $eid; customerId = $cust.id; invoiceDate = $today; referenceNo = "PO-$run"
  lines = @( @{ itemId = $serum.id; quantity = 100; discountPaise = 4900 }, @{ itemId = $ship.id; quantity = 1 } ) }
if ($d.failed) { throw $d.error }
[pscustomobject]@{ status = $d.displayStatus; number = $d.invoiceNo; treatment = $d.gstTreatment; placeOfSupply = $d.placeOfSupply
  taxable = Rs $d.taxablePaise; IGST = Rs $d.igstPaise; CGST = Rs $d.cgstPaise; roundOff = Rs $d.roundOffPaise; total = Rs $d.totalPaise
  due = $d.dueDate; table = $d.gstr1Table; eInvoice = $d.einvoiceRequired } | Format-List
$d.lines | Format-Table lineNo, description, hsnSac, quantity, @{ n = 'price'; e = { Rs $_.unitPricePaise } }, @{ n = 'taxable'; e = { Rs $_.taxablePaise } }, @{ n = 'amount'; e = { Rs $_.amountPaise } } -AutoSize

Step '3. Post it: above the credit limit, so refused...'
(Call POST "/books/invoices/$($d.id)/post" @{}).error

Step '4. ...then posted with the override: number and journal'
$p = Call POST "/books/invoices/$($d.id)/post" @{ overrideCreditLimit = $true }
"$($p.invoiceNo)  status=$($p.displayStatus)  total Rs $(Rs $p.totalPaise)  journal $($p.journalNo)"
$j = Call GET "/books/journals/$($p.journalId)"
$j.lines | Format-Table accountCode, accountName, @{ n = 'debit'; e = { Rs $_.debitPaise } }, @{ n = 'credit'; e = { Rs $_.creditPaise } } -AutoSize

Step '5. A posted invoice cannot be edited'
(Call PATCH "/books/invoices/$($p.id)" @{ version = $p.version; referenceNo = 'x' }).error

Step '6. Clone it into a new draft, then void the original with a reason'
$c = Call POST "/books/invoices/$($p.id)/clone"
"Clone: $($c.displayStatus), total Rs $(Rs $c.totalPaise)"
$v = Call POST "/books/invoices/$($p.id)/void" @{ reason = 'Raised twice' }
"Voided: $($v.displayStatus), balance Rs $(Rs $v.balancePaise); journal now $((Call GET "/books/journals/$($p.journalId)").status)"

Step '7. Invoice list tabs'
$list = Call GET "/books/invoices?entityId=$eid"
$list.counts | Format-List
$list.items | Select-Object -First 5 | Format-Table invoiceNo, invoiceDate, customerName, @{ n = 'total'; e = { Rs $_.totalPaise } }, @{ n = 'balance'; e = { Rs $_.balancePaise } }, displayStatus -AutoSize

Write-Host ''
Write-Host 'Done. Swagger: http://localhost:3006/api-docs (Books · Invoices)' -ForegroundColor Green
