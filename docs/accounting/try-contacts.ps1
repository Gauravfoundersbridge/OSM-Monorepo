# Walk-through of Books contacts and items (B3a) against a running accounting-service.
# Usage (repo root, service running on 3006, migrations run):
#   powershell -ExecutionPolicy Bypass -File docs\accounting\try-contacts.ps1
# Uses the first company in Books (create one in the web app or with try-books.ps1 first).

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
$run = Get-Date -Format 'HHmmss'

$entity = (Call GET '/books/entities')[0]
if (-not $entity) { throw 'No company yet: create one first (web app or try-books.ps1)' }
$eid = $entity.id
"Company: $($entity.name)"

Step '1. Registered customer: PAN and place of supply come from the GSTIN'
$c = Call POST '/books/contacts' @{ entityId = $eid; displayName = "Nykaa Retail $run"; gstTreatment = 'registered'
  gstin = '07AAPFU0939F1ZX'; email = 'ap@nykaa.example'; paymentTermsDays = 30; creditLimitPaise = 50000000
  billingAddress = @{ line1 = '1 Connaught Place'; city = 'New Delhi'; stateCode = '07'; pincode = '110001' }
  externalRefs = @{ 'oms.customerId' = "c_$run" } }
if ($c.failed) { throw $c.error }
$c | Format-List displayName, gstTreatment, gstin, pan, placeOfSupply, paymentTermsDays, creditLimitPaise, version

Step '2. A bad contact: every problem comes back at once'
(Call POST '/books/contacts' @{ entityId = $eid; displayName = "Bad $run"; gstTreatment = 'registered'; pan = 'AAACG1234'; billingAddress = @{ stateCode = '99' } }).error

Step '3. Vendor: deductee type read from the PAN, MSME details'
$v = Call POST '/books/contacts' @{ entityId = $eid; displayName = "Ravi Logistics $run"; isVendor = $true; gstTreatment = 'unregistered'
  pan = 'ABCPR1234K'; tdsSection = '194C'; msmeType = 'micro'; udyamNumber = 'UDYAM-MH-01-0001234'; billingAddress = @{ stateCode = '27' } }
$v | Format-List displayName, isCustomer, isVendor, pan, deducteeKind, tdsSection, msmeType, placeOfSupply

Step '4. Find the customer by its Order Management id (how modules will link later)'
(Call GET "/books/contacts?entityId=$eid&externalRef=oms.customerId:c_$run").items | Format-Table displayName, gstin -AutoSize

Step '5. Items: goods with HSN and GST 18% (sales account defaults to Sales), a service with SAC'
$i1 = Call POST '/books/items' @{ entityId = $eid; itemType = 'goods'; name = "Face Serum 30ml $run"; sku = "SER-$run"; unit = 'pcs'
  hsnSac = '33049910'; taxCode = 'GST18'; salesPricePaise = 49900; isPurchasable = $true; purchasePricePaise = 18000 }
$i2 = Call POST '/books/items' @{ entityId = $eid; itemType = 'service'; name = "Shipping $run"; hsnSac = '996812'; taxCode = 'GST18'; salesPricePaise = 5000 }
$i1, $i2 | Format-Table name, itemType, hsnSac, taxCode, salesPricePaise, isPurchasable -AutoSize

Step '6. Wrong codes are refused: a service with an HSN, an unknown tax'
(Call POST '/books/items' @{ entityId = $eid; itemType = 'service'; name = "Wrong $run"; hsnSac = '3304'; taxCode = 'GST99' }).error

Step '7. Edit with the version number; an old version is refused (someone else changed it)'
$u = Call PATCH "/books/contacts/$($c.id)" @{ version = $c.version; phone = '+91 98200 00000' }
"Saved, version now $($u.version)"
(Call PATCH "/books/contacts/$($c.id)" @{ version = $c.version; phone = 'x' }).error

Write-Host ''
Write-Host 'Done. Swagger: http://localhost:3006/api-docs (Books · Contacts, Books · Items)' -ForegroundColor Green
