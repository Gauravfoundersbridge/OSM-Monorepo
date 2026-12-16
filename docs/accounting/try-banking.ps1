# Walk-through of Books banking (B5) against a running accounting-service: two bank accounts with
# opening balances, an HDFC and an ICICI statement imported (and the HDFC one again: nothing
# duplicated), a rule for rent, a customer receipt matched to its invoice, a vendor payment matched
# to its bill, a transfer between the two banks, a loan EMI split into principal and interest, bank
# charges with GST, and the April reconciliation reaching a zero difference.
# Usage (repo root, service running on 3006, migrations run):
#   powershell -ExecutionPolicy Bypass -File docs\accounting\try-banking.ps1
# Uses the first company in Books. Every run adds its own accounts, contacts and documents
# (names end with the run time), so it can be run again.

$ErrorActionPreference = 'Stop'
$base = 'http://localhost:3006'
$h = @{ 'x-organisation-id' = '00000000-0000-4000-8000-000000000001'; 'x-user-id' = 'satyam' }

function Call($method, $path, $body) {
  $req = @{ Method = $method; Uri = "$base$path"; Headers = $h; ContentType = 'application/json; charset=utf-8' }
  if ($body) { $req.Body = [Text.Encoding]::UTF8.GetBytes(($body | ConvertTo-Json -Depth 20)) }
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
# GSTIN check character (the 15th), so the bank can be a registered vendor.
function Gstin($first14) {
  $chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'; $sum = 0
  for ($i = 0; $i -lt 14; $i++) {
    $p = $chars.IndexOf($first14[$i]) * $(if ($i % 2 -eq 0) { 1 } else { 2 })
    $sum += [math]::Floor($p / 36) + ($p % 36)
  }
  return $first14 + $chars[(36 - ($sum % 36)) % 36]
}
$run = Get-Date -Format 'HHmmss'
$fixtures = Join-Path $PSScriptRoot '..\..\app\backend\accounting-service\test\fixtures'

$entities = @(Must GET '/books/entities')
if (-not $entities.Count) { throw 'No company yet: create one first (try-books.ps1)' }
$eid = $entities[0].id
"Company: $($entities[0].name)"
$key = @{}
foreach ($a in @(Must GET "/books/accounts?entityId=$eid")) { if ($a.systemKey) { $key[$a.systemKey] = $a.id } }

# The statement lines of an account, by a word of their narration.
function Lines($bankId) {
  $found = @{}
  foreach ($t in (Must GET "/books/bank-accounts/$bankId/transactions?pageSize=100").items) {
    foreach ($w in 'BEAUTY', 'RENT', 'PACKRIGHT', 'RAZORPAY', 'TRF', 'EMI', 'SMS', 'INTEREST', 'HDFC0000001', 'SWIFT') {
      if ($t.narration -like "*$w*") { $found[$w] = $t }
    }
  }
  return $found
}
function Card($bankId) {
  $a = Must GET "/books/bank-accounts/$bankId"
  "  $($a.ledgerCode) $($a.name): in books Rs $(Rs $a.booksBalancePaise), bank says Rs $(if ($null -ne $a.bankBalancePaise) { Rs $a.bankBalancePaise } else { '-' }), uncategorised $($a.uncategorisedCount), last reconciled $($a.lastReconciledOn)"
}

Step '1. Bank accounts with their opening balance (only the last 4 digits of the number are kept)'
$hdfc = Must POST '/books/bank-accounts' @{ entityId = $eid; name = "HDFC Current $run"; bankName = 'HDFC Bank'; type = 'current'; accountNoLast4 = '1234'; ifsc = 'HDFC0000001'; statementParser = 'hdfc'; openingBalancePaise = 50000000; openingDate = '2026-04-01' }
$icici = Must POST '/books/bank-accounts' @{ entityId = $eid; name = "ICICI Current $run"; bankName = 'ICICI Bank'; type = 'current'; accountNoLast4 = '4321'; statementParser = 'icici'; openingBalancePaise = 2500000; openingDate = '2026-04-01' }
Card $hdfc.id
Card $icici.id

Step '2. Import the HDFC April statement: preview, import, and import again'
$csv = Get-Content (Join-Path $fixtures 'hdfc-statement.csv') -Raw
$p = Must POST "/books/bank-accounts/$($hdfc.id)/statements" @{ fileName = 'hdfc-april.csv'; content = $csv; preview = $true }
"  Preview: $($p.rowsRead) lines read, $($p.rowsNew) new, $($p.from) to $($p.to) (nothing saved yet)"
$i1 = Must POST "/books/bank-accounts/$($hdfc.id)/statements" @{ fileName = 'hdfc-april.csv'; content = $csv }
"  Imported: $($i1.rowsNew) new lines, closing balance Rs $(Rs $i1.closingBalancePaise)"
$i2 = Must POST "/books/bank-accounts/$($hdfc.id)/statements" @{ fileName = 'hdfc-april-again.csv'; content = $csv }
"  Same file again: $($i2.rowsNew) new, $($i2.rowsDuplicate) duplicates left out"
$ic = Must POST "/books/bank-accounts/$($icici.id)/statements" @{ fileName = 'icici-april.csv'; content = (Get-Content (Join-Path $fixtures 'icici-statement.csv') -Raw) }
"  ICICI: $($ic.rowsNew) new lines (the bank's header lines above the table are skipped)"
Card $hdfc.id

Step '3. A rule: narration contains RENT -> Rent expense; it only suggests until confirmed'
$rule = Must POST '/books/bank-rules' @{ entityId = $eid; name = "Monthly rent $run"; bankAccountId = $hdfc.id; direction = 'debit'; conditions = @{ narrationContains = @('RENT') }; action = @{ kind = 'categorise'; accountId = $key['rent'] } }
$L = Lines $hdfc.id
"  Suggestion on the rent line: $($L['RENT'].suggestions[0].label)"
$b = @(Must POST '/books/bank-transactions/bulk' @{ action = 'apply_rule'; ids = @($L['RENT'].id) })
"  Confirmed: $($b[0].ok)"

Step '4. Money in from a customer: matched to its invoice, recorded as a payment received'
$cust = Must POST '/books/contacts' @{ entityId = $eid; displayName = "Beauty Mart $run"; isCustomer = $true; gstTreatment = 'consumer'; billingAddress = @{ stateCode = '27' } }
$inv = Must POST '/books/invoices' @{ entityId = $eid; customerId = $cust.id; invoiceDate = '2026-04-01'; post = $true; lines = @(@{ description = 'Face serum'; quantity = 100; unitPricePaise = 60000; taxCode = 'GST18' }) }
"  Invoice $($inv.invoiceNo) for Rs $(Rs $inv.totalPaise)"
$L = Lines $hdfc.id
$s = $L['BEAUTY'].suggestions | Where-Object { $_.kind -eq 'invoice' } | Select-Object -First 1
"  Suggested: $($s.label) (confidence $($s.confidence))"
$alloc = @($s.targets | ForEach-Object { @{ documentId = $_.id; amountPaise = $_.amountPaise } })
$null = Must POST "/books/bank-transactions/$($L['BEAUTY'].id)/receive-payment" @{ customerId = $s.contactId; allocations = $alloc }
"  Invoice balance now Rs $(Rs (Must GET "/books/invoices/$($inv.id)").balancePaise)"

Step '5. Money out to a vendor: matched to the bill, recorded as a payment made'
$ven = Must POST '/books/contacts' @{ entityId = $eid; displayName = "PackRight Bottles $run"; isCustomer = $false; isVendor = $true; gstTreatment = 'unregistered' }
$bill = Must POST '/books/bills' @{ entityId = $eid; vendorId = $ven.id; billNo = "PRB-$run"; billDate = '2026-04-01'; post = $true; lines = @(@{ description = 'Serum bottles'; quantity = 1; unitPricePaise = 1486800; taxCode = 'GST18' }) }
$null = Must POST "/books/bank-transactions/$($L['PACKRIGHT'].id)/make-payment" @{ vendorId = $ven.id; allocations = @(@{ documentId = $bill.id; amountPaise = 1486800 }) }
"  Bill $($bill.billNo) balance now Rs $(Rs (Must GET "/books/bills/$($bill.id)").balancePaise)"

Step '6. Transfer HDFC -> ICICI: the line in both statements matched at once'
$I = Lines $icici.id
$null = Must POST "/books/bank-transactions/$($L['TRF'].id)/transfer" @{ toBankAccountId = $icici.id; counterpartTransactionId = $I['HDFC0000001'].id }
"  Both lines matched; one Contra journal"

Step '7. Loan of Rs 5,00,000 at 12% for 24 months: the EMI line is split by the schedule'
$loan = Must POST '/books/loans' @{ entityId = $eid; name = "HDFC term loan $run"; lender = 'HDFC Bank'; principalPaise = 50000000; annualRateBp = 1200; tenureMonths = 24; firstEmiDate = '2026-04-15'; bankAccountId = $hdfc.id }
"  EMI Rs $(Rs $loan.emiPaise); first one: principal Rs $(Rs $loan.installments[0].principalPaise) + interest Rs $(Rs $loan.installments[0].interestPaise); loan account $($loan.loanAccountName)"
$null = Must POST "/books/bank-transactions/$($L['EMI'].id)/loan-emi" @{ loanId = $loan.id }
$loan = Must GET "/books/loans/$($loan.id)"
"  Paid $($loan.paidCount) EMI; principal still owed Rs $(Rs $loan.outstandingPrincipalPaise)"

Step '8. Bank charges with GST (input tax credit needs the bank as a registered vendor), interest, gateway payout'
$bank = Must POST '/books/contacts' @{ entityId = $eid; displayName = "HDFC Bank $run"; isCustomer = $false; isVendor = $true; gstTreatment = 'registered'; gstin = (Gstin '27AAACH2702H1Z') }
$sms = Must POST "/books/bank-transactions/$($L['SMS'].id)/categorise" @{ contactId = $bank.id; lines = @(@{ accountId = $key['bank_charges']; amountPaise = 2360; taxCode = 'GST18'; isService = $true }) }
$exp = Must GET "/books/expenses/$($sms.documentId)"
"  SMS charges Rs 23.60 = Rs $(Rs $exp.amountPaise) + GST Rs $(Rs $exp.itcPaise) (credit)"
$null = Must POST "/books/bank-transactions/$($L['INTEREST'].id)/categorise" @{ lines = @(@{ accountId = $key['interest_income']; amountPaise = 123400 }) }
$null = Must POST "/books/bank-transactions/$($L['RAZORPAY'].id)/categorise" @{ lines = @(@{ accountId = $key['customer_advances']; amountPaise = 9800000; description = 'Gateway payout' }) }
Card $hdfc.id

Step '9. Reconcile April: statement closing Rs 4,81,605.40'
$rec = Must POST "/books/bank-accounts/$($hdfc.id)/reconciliations" @{ periodEnd = '2026-04-30'; statementClosingPaise = 48160540 }
"  $($rec.periodStart) to $($rec.periodEnd): cleared Rs $(Rs $rec.summary.clearedPaise), difference Rs $(Rs $rec.summary.differencePaise)"
$done = Must POST "/books/bank-reconciliations/$($rec.id)/complete"
"  Status: $($done.status)"
Card $hdfc.id

Step '10. A reconciled line is locked'
$r = Call POST "/books/bank-transactions/$($L['RENT'].id)/unmatch"
if ($r.failed) { "  Unmatch refused, as it should be: $($r.error)" } else { Write-Host '  Unmatch was allowed: not expected' -ForegroundColor Red }

Write-Host ''
Write-Host "Done. Open http://localhost:3006/api (Books · Banking) or the Banking screens to look around." -ForegroundColor Green
