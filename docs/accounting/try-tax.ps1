# Walk-through of the Books tax engine (B2) against a running accounting-service.
# Usage (repo root, service running on 3006, migrations run):
#   powershell -ExecutionPolicy Bypass -File docs\accounting\try-tax.ps1
# Every run creates a new demo company with its own GSTIN, so it can be run many times.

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

# GSTIN check character (same mod-36 scheme the service checks).
function Gstin($first14) {
  $chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'; $sum = 0
  for ($i = 0; $i -lt 14; $i++) {
    $p = $chars.IndexOf($first14[$i]) * $(if ($i % 2 -eq 0) { 1 } else { 2 })
    $sum += [math]::Floor($p / 36) + ($p % 36)
  }
  return $first14 + $chars[(36 - ($sum % 36)) % 36]
}

# A fresh PAN per run: AAAC + 4 digits + K (company), so the GSTIN is new each time.
$digits = '{0:D4}' -f (Get-Random -Minimum 1000 -Maximum 9999)
$pan = "AAACT$($digits)K"
$ownGstin = Gstin "27$($pan)1Z"
$buyerGstin = '07AAPFU0939F1ZX'

Step '1. Create a company (also seeds the standard GST rates)'
$entity = Call POST '/books/entities' @{
  name = "Tax Demo $digits"; legalName = "Tax Demo $digits Private Limited"
  pan = $pan; stateCode = '27'; booksBeginDate = '2026-04-01'
}
if ($entity.failed) { throw "Entity creation failed: $($entity.error)" }
$eid = $entity.id
"Company $($entity.name)  PAN $pan"
Call GET "/books/taxes?entityId=$eid" | Format-Table code, name, kind, @{ n = 'rate %'; e = { $_.rateBp / 100 } }, effectiveFrom -AutoSize

Step '2. GSTIN check: a typo is caught, the right one passes'
$typo = $ownGstin.Substring(0, 14) + $(if ($ownGstin[14] -eq 'A') { 'B' } else { 'A' })
(Call GET "/books/gst/validate-gstin?gstin=$typo") | Format-List valid, problems
(Call GET "/books/gst/validate-gstin?gstin=$ownGstin&pan=$pan") | Format-List gstin, valid, stateName, pan

Step '3. Add the Maharashtra GST registration (e-invoice from 1 Oct 2026, LUT for exports)'
$reg = Call POST '/books/gst/registrations' @{ entityId = $eid; gstin = $ownGstin; effectiveFrom = '2026-04-01'
  einvoiceFrom = '2026-10-01'; lutNumber = 'AD2704260001'; lutValidFrom = '2026-04-01'; lutValidTo = '2027-03-31' }
if ($reg.failed) { throw $reg.error }
"$($reg.gstin)  state $($reg.stateCode)  primary=$($reg.isPrimary)"
"Someone else's GSTIN is refused:"
(Call POST '/books/gst/registrations' @{ entityId = $eid; gstin = $buyerGstin; effectiveFrom = '2026-04-01' }).error

function Gst($body) {
  $r = Call POST '/books/gst/compute' ($body + @{ entityId = $eid; date = '2026-12-09' })
  if ($r.failed) { return $r.error }
  [pscustomobject]@{
    supply = $r.supplyType; table = $r.gstr1Table; taxable = Rs $r.totals.taxablePaise
    CGST = Rs $r.totals.cgstPaise; SGST = Rs $r.totals.sgstPaise; IGST = Rs $r.totals.igstPaise
    roundOff = Rs $r.totals.roundOffPaise; total = Rs $r.totals.totalPaise
    eInvoice = $r.einvoiceRequired; ewayBill = $r.ewayBillRequired; ok = $r.ok
    issues = ($r.issues | ForEach-Object { $_.message }) -join '; '
  }
}

Step '4. GST: website sale in Maharashtra (B2C, same state) -> CGST + SGST'
Gst @{ direction = 'sale'; treatment = 'b2c'; lines = @(@{ quantity = 2; unitPricePaise = 49900; taxCode = 'GST18'; hsnSac = '3304' }) } | Format-List

Step '5. GST: B2B sale to a Delhi buyer -> IGST, GSTR-1 table 4A, e-invoice needed'
Gst @{ direction = 'sale'; treatment = 'b2b'; counterpartyGstin = $buyerGstin
  lines = @(@{ quantity = 150; unitPricePaise = 45000; taxCode = 'GST18'; hsnSac = '33049910' }) } | Format-List

Step '6. GST: export under LUT -> no tax (zero-rated), table 6A'
Gst @{ direction = 'sale'; treatment = 'export_under_lut'; lines = @(@{ taxableValuePaise = 25000000; taxCode = 'GST18'; hsnSac = '33049910' }) } | Format-List

Step '7. GST: freight from an unregistered transporter under reverse charge (we pay 5%)'
Gst @{ direction = 'purchase'; treatment = 'b2c'; reverseCharge = $true; placeOfSupply = '27'
  lines = @(@{ taxableValuePaise = 2000000; taxCode = 'GST5'; isService = $true; hsnSac = '996511' }) } | Format-List

Step '8. Rate change: GST12 becomes 5% from 1 Dec 2026; November documents keep 12%'
$gst12 = (Call GET "/books/taxes?entityId=$eid") | Where-Object { $_.code -eq 'GST12' }
Call POST "/books/taxes/$($gst12.id)/revise" @{ effectiveFrom = '2026-12-01'; rateBp = 500 } | Out-Null
foreach ($d in '2026-11-30', '2026-12-01') {
  $r = Call POST '/books/gst/compute' @{ entityId = $eid; date = $d; direction = 'sale'; treatment = 'b2c'; lines = @(@{ taxableValuePaise = 100000; taxCode = 'GST12' }) }
  "$d : tax on Rs 1,000 = Rs $(Rs $r.totals.taxPaise)"
}

Step '9. TDS sections in force today'
Call GET '/books/tds/sections' | Format-Table section, name, @{ n = 'indiv %'; e = { $_.rateIndividualBp / 100 } }, @{ n = 'others %'; e = { $_.rateOtherBp / 100 } }, @{ n = 'limit Rs'; e = { Rs $_.limitPaise } }, mode -AutoSize

Step '10. TDS 194C on a courier partner: two small bills, then the year crosses Rs 1 lakh'
function Bill($amount, $date) {
  $r = Call POST '/books/tds/deductions' @{ entityId = $eid; deducteeName = 'Ravi Logistics'; pan = 'ABCPR1234K'
    deducteeKind = 'individual_huf'; section = '194C'; date = $date; amountPaise = $amount; sourceKind = 'bill' }
  if ($r.failed) { return $r.error }
  "$date  bill Rs $(Rs $amount)  -> TDS Rs $(Rs $r.tdsPaise)  ($($r.reason), on Rs $(Rs $r.taxableBasePaise))"
}
Bill 2500000 '2026-05-10'
Bill 2800000 '2026-07-10'
Bill 5000000 '2026-09-01'
Bill 1000000 '2026-10-01'

Step '11. Threshold tracker and register for FY 2026-27'
Call GET "/books/tds/thresholds?entityId=$eid&fy=2026-27" | Format-Table section, deducteeName, deductions, @{ n = 'paid Rs'; e = { Rs $_.basePaise } }, @{ n = 'TDS Rs'; e = { Rs $_.tdsPaise } }, @{ n = 'limit Rs'; e = { Rs $_.limitPaise } }, status -AutoSize
$reg26 = Call GET "/books/tds/deductions?entityId=$eid&fy=2026-27"
"Register: $($reg26.total) rows, paid Rs $(Rs $reg26.totals.basePaise), TDS Rs $(Rs $reg26.totals.tdsPaise)"

Step '12. Lower deduction certificate: CA firm at 2% up to Rs 1 lakh, then 10%'
Call POST '/books/tds/certificates' @{ entityId = $eid; deducteeName = 'Mehta and Co'; pan = 'AABFM1234C'; section = '194J(b)'
  certificateNo = "LDC-$digits"; rateBp = 200; limitPaise = 10000000; validFrom = '2026-04-01'; validTo = '2027-03-31' } | Out-Null
foreach ($amt in 8000000, 5000000) {
  $r = Call POST '/books/tds/deductions' @{ entityId = $eid; deducteeName = 'Mehta and Co'; pan = 'AABFM1234C'; deducteeKind = 'firm'; section = '194J(b)'; date = '2026-11-15'; amountPaise = $amt }
  "Fee Rs $(Rs $amt) -> TDS Rs $(Rs $r.tdsPaise) ($($r.reason))"
}

Step '13. Marketplace GST TCS on Rs 1 lakh of Amazon sales within the state (0.5%)'
Call POST '/books/tds/tcs/gst' @{ date = '2026-12-09'; netTaxablePaise = 10000000; supplyType = 'intra' } | Format-List

Write-Host ''
Write-Host 'Done. Swagger: http://localhost:3006/api-docs (sections Books · GST, Taxes, TDS and TCS)' -ForegroundColor Green
