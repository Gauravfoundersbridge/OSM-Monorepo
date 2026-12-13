# Print agent contract (P6-BE-06)

Thermal label printers (Zebra, TSC; 4 × 6 in, ZPL) are driven by a small **print agent**
running on the packing or receiving station PC. The WMS renders the label; the agent only
moves bytes to the printer. Browsers cannot open raw TCP sockets, so the agent exists to
bridge `https://localhost` to `printer-ip:9100`.

Status: contract defined; the agent itself (a signed, auto-updating Node service) is a later
deliverable. Until it exists, choose PDF and print from the browser dialog.

## 1. Getting the label from the WMS

| Caller    | Endpoint                 | Auth                                           |
| --------- | ------------------------ | ---------------------------------------------- |
| Floor app | `POST /floor/print`      | `x-floor-device` + `x-floor-session`           |
| Web app   | `POST /wms/labels/print` | platform token (`wms.read`), body `locationId` |

Request body:

```json
{
  "kind": "bin | sku | putaway | tote",
  "codes": ["A-01-01-01", "A-01-01-02"],
  "format": "zpl | pdf",
  "printerId": "uuid (optional)",
  "copies": 1
}
```

- `codes` are bin codes (`bin`, `tote`), SKU codes (`sku`) or put-away label numbers
  (`putaway`); 1–200 per call; unknown codes → `404` listing them.
- Without `format`: `zpl`, or `pdf` when the chosen printer is `laser_a4`.
- An organisation's default ZPL template for the kind (`label_templates`, variables
  `{{title}} {{barcode}} {{line1}} {{line2}} {{line3}}` plus kind-specific fields) replaces
  the built-in one.

Response:

```json
{
  "format": "zpl",
  "count": 2,
  "printer": {
    "id": "…",
    "name": "Zebra 1",
    "connection": "print_agent",
    "address": "192.168.1.50:9100"
  },
  "contentType": "text/plain",
  "zpl": "^XA…^XZ\n^XA…^XZ"
}
```

For PDF: `"contentType": "application/pdf"` and `"base64": "JVBERi0xLjQ…"` (one 100 × 50 mm
page per label). Every print is audited (`labels.printed`) and stamps the printer's
`last_print_at`.

## 2. Sending it to the printer (agent API)

The calling app (browser or floor PWA) posts the WMS response to the agent on the same machine:

```
POST https://localhost:9443/v1/print
Content-Type: application/json
{ "address": "192.168.1.50:9100", "zpl": "^XA…^XZ", "jobId": "<printer id>:<client uuid>" }
```

- The agent opens TCP to `address`, writes the ZPL bytes, closes. Timeout 5 s.
- `jobId` is idempotent for 10 minutes: a repeated `jobId` is acknowledged without printing
  again (protects against double taps and retries).
- Replies: `200 {"status":"printed"}`, `200 {"status":"duplicate"}`,
  `502 {"status":"failed","reason":"connect ECONNREFUSED"}`.
- `GET https://localhost:9443/v1/health` → `{"version":"x.y.z","printers":[…reachable…]}`
  for the Settings → printer test (P6-FL-05).

## 3. Security

- Listens on `127.0.0.1` only, TLS with a per-install certificate; CORS allows the platform
  origin only.
- Prints only to private-network addresses (RFC 1918) on port 9100; anything else is refused.
- Holds no WMS credentials; it never calls the WMS.
- Signed installer, auto-update from the platform's release channel.

## 4. Failures

The app reports a failed print back to the WMS by marking the printer (`PATCH /wms/printers/:id`
status `faulty`, later a dedicated failure endpoint), so the Devices & hardware screen shows it.
