# Walk-through of the Books ledger core (B0 + B1) against a running accounting-service.
# Usage (repo root, service running on 3006):
#   powershell -ExecutionPolicy Bypass -File docs\accounting\try-books.ps1
# Every run creates a new demo legal entity, so it can be run many times.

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

Step '1. Health'
Call GET '/health' | Format-List

Step '2. Create a legal entity (seeds chart of accounts, FY 2026-27, JV series)'
$entity = Call POST '/books/entities' @{
  name = "Demo Brand $(Get-Date -Format 'HHmmss')"; legalName = 'Demo Brand Private Limited'
  pan = 'AAACD1234K'; stateCode = '27'; booksBeginDate = '2026-04-01'
}
if ($entity.failed) { throw "Entity creation failed: $($entity.error)" }
$eid = $entity.id
"Entity $($entity.name)  id=$eid  accounts seeded=$($entity.accountsSeeded)  $($entity.fiscalYear.name) ($($entity.fiscalYear.periods) periods)"

$accounts = Call GET "/books/accounts?entityId=$eid"
$id = @{}; foreach ($a in $accounts) { $id[$a.code] = $a.id }
"Sample accounts:"
$accounts | Where-Object { $_.code -in '1100','1211','2203','3000','4020','6710' } | Format-Table code, name, accountType, systemKey -AutoSize

function Line($code, $dr, $cr) { @{ accountId = $id[$code]; debitPaise = $dr; creditPaise = $cr } }

Step '3. Post opening capital: Dr Bank 2,00,000 / Cr Share capital'
$j1 = Call POST '/books/journals' @{ entityId = $eid; journalDate = '2026-04-01'; narration = 'Capital introduced'; post = $true
  lines = @( (Line '1100' 20000000 0), (Line '3000' 0 20000000) ) }
"$($j1.journalNo)  status=$($j1.status)  total=Rs $(Rs $j1.totalDebitPaise)"

Step '4. Save rent as draft, then post it: Dr Rent 50,000 / Cr Bank'
$draft = Call POST '/books/journals' @{ entityId = $eid; journalDate = '2026-04-05'; narration = 'April rent'
  lines = @( (Line '6710' 5000000 0), (Line '1100' 0 5000000) ) }
"Draft: status=$($draft.status) journalNo=$($draft.journalNo)"
$j2 = Call POST "/books/journals/$($draft.id)/post"
"Posted: $($j2.journalNo) status=$($j2.status)"

Step '5. Try an unbalanced journal (must be refused)'
$bad = Call POST '/books/journals' @{ entityId = $eid; journalDate = '2026-04-06'; post = $true
  lines = @( (Line '6710' 1000 0), (Line '1100' 0 999) ) }
"Refused: $($bad.error)"

Step '6. Posting rule: oms.order.invoiced (marketplace) -> receivable / sales / IGST'
$rule = Call POST '/books/posting/rules' @{ entityId = $eid; eventType = 'oms.order.invoiced'; name = 'Marketplace sale'
  effectiveFrom = '2026-04-01'; conditions = @{ 'data.channel_kind' = 'marketplace' }
  template = @{ narration = 'Invoice {{data.invoice_no}} ({{data.platform}})'; date = 'data.invoice_date'
    lines = @(
      @{ account = 'marketplace_receivable.{{data.platform}}'; side = 'debit'; amount = 'data.total_paise' },
      @{ account = 'sales_revenue.marketplace'; side = 'credit'; amount = 'data.taxable_paise' },
      @{ account = 'output_gst.igst'; side = 'credit'; amount = 'data.igst_paise'; optional = $true }
    ) } }
"Rule $($rule.name) v$($rule.version) id=$($rule.id)"

Step '7. Send an Amazon invoice event (1,180 = 1,000 + 18% IGST)'
$event = @{ id = [guid]::NewGuid().ToString(); type = 'oms.order.invoiced'; entity_id = $eid
  occurred_at = '2026-06-05T10:00:00+05:30'; aggregate = @{ kind = 'order'; id = 'ORD-1001' }
  data = @{ channel_kind = 'marketplace'; platform = 'Amazon'; invoice_no = 'INV-1001'; invoice_date = '2026-06-05'
    total_paise = 118000; taxable_paise = 100000; igst_paise = 18000 } }
$r1 = Call POST '/books/posting/events' $event
"First send : outcome=$($r1.outcome) journal=$($r1.journalId)"
$r2 = Call POST '/books/posting/events' $event
"Second send: outcome=$($r2.outcome) (same event is never posted twice)"
$auto = Call GET "/books/journals/$($r1.journalId)"
$auto.lines | Format-Table accountCode, accountName, debitPaise, creditPaise -AutoSize

Step '8. An event with no rule becomes an exception (never a plug)'
$noRule = Call POST '/books/posting/events' @{ id = [guid]::NewGuid().ToString(); type = 'oms.refund.executed'; entity_id = $eid
  occurred_at = '2026-06-06T10:00:00+05:30'; data = @{ amount_paise = 5000 } }
"outcome=$($noRule.outcome) reason=$($noRule.reason)"
(Call GET '/books/posting/exceptions?status=open').items | Select-Object -First 3 | Format-Table eventType, reason, detail -AutoSize

Step '9. Reverse the rent journal'
$rev = Call POST "/books/journals/$($j2.id)/reverse" @{ reason = 'Booked twice' }
"Reversal $($rev.journalNo): $($rev.narration)"

Step '10. Trial balance FY 2026-27'
$tb = Call GET "/books/reports/trial-balance?entityId=$eid&from=2026-04-01&to=2027-03-31"
$tb.rows | Format-Table code, name, @{n='Debit';e={Rs $_.closingDebitPaise}}, @{n='Credit';e={Rs $_.closingCreditPaise}} -AutoSize
"Totals: Dr $(Rs $tb.totals.closingDebitPaise)  Cr $(Rs $tb.totals.closingCreditPaise)  balanced=$($tb.balanced)"

Step '11. General ledger of Bank'
$gl = Call GET "/books/reports/general-ledger?entityId=$eid&accountId=$($id['1100'])&from=2026-04-01&to=2027-03-31"
$gl.rows | Format-Table journalDate, journalNo, narration, @{n='Dr';e={Rs $_.debitPaise}}, @{n='Cr';e={Rs $_.creditPaise}}, @{n='Balance';e={Rs $_.balancePaise}} -AutoSize

Step '12. Chart of accounts with balances (Zoho view)'
$withBal = Call GET "/books/accounts?entityId=$eid&withBalances=true&asOf=2027-03-31"
$withBal | Where-Object { $_.balancePaise -ne 0 } | Format-Table code, name, @{n='Balance (Dr+)';e={Rs $_.balancePaise}} -AutoSize

Step '13. Journal template: salary with amounts filled in when used'
$tpl = Call POST '/books/journal-templates' @{ entityId = $eid; name = 'Monthly salary'; narration = 'Salary for the month'
  lines = @( (Line '6700' 0 0), (Line '1100' 0 0) ) }
$sal = Call POST "/books/journal-templates/$($tpl.id)/use" @{ journalDate = '2026-04-30'; post = $true
  amounts = @( @{ debitPaise = 6000000; creditPaise = 0 }, @{ debitPaise = 0; creditPaise = 6000000 } ) }
"Template '$($tpl.name)' -> $($sal.journalNo) $($sal.narration) Rs $(Rs $sal.totalDebitPaise)"

Step '14. Recurring journal: warehouse rent on the last day of every month, auto-posted'
$rec = Call POST '/books/recurring-journals' @{ entityId = $eid; name = 'Warehouse rent'; frequency = 'monthly'
  startDate = '2026-07-31'; endDate = '2027-03-31'; autoPost = $true
  journal = @{ narration = 'Warehouse rent'; lines = @( (Line '6710' 2000000 0), (Line '1100' 0 2000000) ) } }
"Profile '$($rec.name)' next run $($rec.nextRunDate)"
$run = Call POST '/books/recurring-journals/run-due' @{ asOf = '2026-09-30' }
"Run up to 2026-09-30: posted=$($run.posted) drafts=$($run.drafts) failed=$($run.failed)   (Jul 31, Aug 31, Sep 30)"
$again = Call POST '/books/recurring-journals/run-due' @{ asOf = '2026-09-30' }
"Run again: posted=$($again.posted) (never twice for the same date)"
$detail = Call GET "/books/recurring-journals/$($rec.id)"
"Next run: $($detail.nextRunDate)  runs so far: $($detail.runsCount)"

Step '15. Ledger lookups other modules use'
$amz = Call GET "/books/ledger/balance?entityId=$eid&account=marketplace_receivable.amazon"
"Amazon receivable ($($amz.code)) balance today: Rs $(Rs $amz.balancePaise) $($amz.side)"

Write-Host ''
Write-Host "Done. Entity id: $eid" -ForegroundColor Green
