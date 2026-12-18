# twenty7 Tech Verizon Rep Ordering Site

Public ordering site for Verizon reps. Reps pick Primary FWA and/or Backup/Nonstandard routers in one flow, optionally choose their twenty7 Tech agent, enter customer and shipping details, and submit an order request.

Primary FWA devices are the $0 catalog. Backup/Nonstandard devices are quoted at the backup price, or the primary price when no backup price exists. The saved order and webhook still use `tier` values `free` and `paid`. Final pricing is confirmed by twenty7 Tech when the order is processed.

The site is a single public ordering flow for Verizon reps. Internal agent tools stay in the existing agent portal.

## Run locally

```bash
npm install
npm run dev
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000).

Orders are stored in a local SQLite database at `data/orders.sqlite`. Reference IDs start at `VZR-1001`.

When `DATABASE_URL` is set, the same app stores orders in Postgres instead. That is how published hosting keeps orders after a restart.

## Environment variables

| Name | Required | Purpose |
|---|---|---|
| `AGENT_PORTAL_WEBHOOK_URL` | No | Overrides the default Apps Script endpoint. |
| `AGENT_PORTAL_WEBHOOK_SECRET` | No | Shared with the Apps Script property `PORTAL_WEBHOOK_SECRET`. Sent as `X-Portal-Secret`, as JSON field `secret`, and as `?secret=`. |
| `DATABASE_URL` | Published hosting | Postgres connection string supplied by the host. |
| `SQLITE_PATH` | No | Override the local SQLite file path. |

When `AGENT_PORTAL_WEBHOOK_URL` is unset, orders are posted to the default twenty7 Tech Apps Script endpoint. The order still saves, and the customer still gets a confirmation, if delivery fails. Delivery status is stored on the order as `sent` or `failed`. A repeated submit with the same idempotency key returns only the request ID.

Agent email addresses are mapped only on the server and included in the webhook payload. They are never shown in the public UI.

## Webhook payload

```json
{
  "requestId": "VZR-1001",
  "createdAt": "2026-12-18T19:00:00.000Z",
  "orderKind": "MIXED",
  "recommendRouter": false,
  "assignedAgent": { "name": "Eric", "email": "eric@twenty7tech.com" },
  "verizonRep": { "name": "Alex Rep", "email": "alex@example.com", "phone": "" },
  "customer": { "company": "Acme", "contactName": "Jamie", "email": "jamie@acme.example", "phone": "" },
  "shippingAddress": {
    "firstName": "Jamie",
    "lastName": "Lee",
    "street": "100 Main St",
    "line2": "",
    "city": "Sioux Falls",
    "state": "SD",
    "zip": "57104",
    "country": "US"
  },
  "shippingOption": "FREE",
  "items": [
    {
      "model": "CR202 Lite",
      "manufacturer": "InHand",
      "displayName": "InHand CR202 Lite",
      "tier": "free",
      "pricingScenario": null,
      "quantity": 1,
      "unitPrice": 0,
      "lineTotal": 0
    }
  ],
  "hardwareSubtotal": 0,
  "shippingCost": 0,
  "orderTotal": 0,
  "notes": "",
  "pricingScenario": "Primary",
  "webhookStatus": "sent"
}
```

`orderKind` is `FREE`, `PAID`, or `MIXED`. `shippingOption` is `FREE` or `OVERNIGHT`.

## Google Apps Script `doPost(e)`

Add this to the twenty7 Tech Agent Portal Apps Script project. Set script property `PORTAL_WEBHOOK_SECRET` to the same value as `AGENT_PORTAL_WEBHOOK_SECRET`. Deploy as a web app that executes as the owner and allows anyone to POST.

Incoming requests are written to a `Rep Order Requests` sheet. If the Verizon rep selected an agent, the same row is also written to a sheet named for that agent, creating the sheet if needed.

```javascript
const REQUEST_HEADERS = [
  'Received At',
  'Request ID',
  'Order Kind',
  'Assigned Agent',
  'Agent Email',
  'Verizon Rep Name',
  'Verizon Rep Email',
  'Verizon Rep Phone',
  'Company',
  'Customer Contact',
  'Customer Email',
  'Customer Phone',
  'Ship To',
  'Shipping Option',
  'Shipping Cost',
  'Hardware Subtotal',
  'Order Total',
  'Recommend Router',
  'Items',
  'Notes',
  'Pricing Scenario',
  'Raw JSON'
];

function doPost(e) {
  try {
    const expected = PropertiesService.getScriptProperties().getProperty('PORTAL_WEBHOOK_SECRET') || '';
    const provided = (e && e.parameter && e.parameter.secret) || '';
    const headerSecret = readHeaderSecret_(e);
    const payload = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const bodySecret = payload && payload.secret ? String(payload.secret) : '';
    if (expected && headerSecret !== expected && provided !== expected && bodySecret !== expected) {
      return json_({ ok: false, error: 'unauthorized' });
    }
    delete payload.secret;
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const queue = getOrCreateSheet_(ss, 'Rep Order Requests');
    const row = requestRow_(payload);
    queue.appendRow(row);

    const agentName = payload.assignedAgent && payload.assignedAgent.name
      ? String(payload.assignedAgent.name).trim()
      : '';
    if (agentName && agentName !== 'Not sure / Any available agent' && agentName !== 'Other') {
      const agentSheet = getOrCreateSheet_(ss, agentName);
      agentSheet.appendRow(row);
    }

    return json_({ ok: true, requestId: payload.requestId || '' });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  }
}

function readHeaderSecret_(e) {
  // Apps Script web apps do not always expose custom headers on e.
  // Prefer the JSON body fallback below if your deployment strips X-Portal-Secret.
  if (e && e.headers) {
    return e.headers['X-Portal-Secret'] || e.headers['x-portal-secret'] || '';
  }
  return '';
}

function getOrCreateSheet_(ss, name) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
  }
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(REQUEST_HEADERS);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function requestRow_(payload) {
  const address = payload.shippingAddress || {};
  const shipTo = [
    [address.firstName, address.lastName].filter(Boolean).join(' '),
    address.street,
    address.line2,
    [address.city, address.state, address.zip].filter(Boolean).join(' '),
    address.country
  ].filter(Boolean).join(', ');

  const items = (payload.items || []).map(function (item) {
    return [
      item.quantity + 'x',
      item.manufacturer,
      item.model,
      item.tier,
      item.pricingScenario || '',
      '$' + item.unitPrice
    ].join(' ');
  }).join(' | ');

  return [
    payload.createdAt || new Date().toISOString(),
    payload.requestId || '',
    payload.orderKind || '',
    (payload.assignedAgent && payload.assignedAgent.name) || '',
    (payload.assignedAgent && payload.assignedAgent.email) || '',
    (payload.verizonRep && payload.verizonRep.name) || '',
    (payload.verizonRep && payload.verizonRep.email) || '',
    (payload.verizonRep && payload.verizonRep.phone) || '',
    (payload.customer && payload.customer.company) || '',
    (payload.customer && payload.customer.contactName) || '',
    (payload.customer && payload.customer.email) || '',
    (payload.customer && payload.customer.phone) || '',
    shipTo,
    payload.shippingOption || '',
    payload.shippingCost || 0,
    payload.hardwareSubtotal || 0,
    payload.orderTotal || 0,
    payload.recommendRouter ? 'Yes' : 'No',
    items,
    payload.notes || '',
    payload.pricingScenario || '',
    JSON.stringify(payload)
  ];
}

function json_(value) {
  return ContentService
    .createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}
```

Google Apps Script web apps often cannot read custom request headers. If `X-Portal-Secret` does not arrive, keep the secret check and also accept the same secret as a `secret` query parameter on the webhook URL, for example:

`https://script.google.com/macros/s/DEPLOYMENT_ID/exec?secret=YOUR_SECRET`

The ordering site sends the secret as `X-Portal-Secret`, as JSON field `secret`, and as the `secret` query parameter whenever `AGENT_PORTAL_WEBHOOK_SECRET` is set. The snippet above removes `secret` from the payload before writing the sheet.

## Production build

```bash
npm run build
npm start
```
