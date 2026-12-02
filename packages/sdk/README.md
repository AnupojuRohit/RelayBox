# @relaybox/sdk

Small TypeScript client for the local RelayBox API.

```ts
import { RelayBox } from '@relaybox/sdk';
const relaybox = new RelayBox({ apiKey: process.env.RELAYBOX_API_KEY! });
const result = await relaybox.events.create(
  { type: 'order.created', payload: { orderId: '123' } },
  { idempotencyKey: 'order-123-created' },
);
console.log(result.event.id, result.deduplicated);
```

Build with `npm run sdk:build`. The key needs `events:write`; read methods require `events:read`, `destinations:read`, or `deliveries:read`. Set `baseUrl` and `timeoutMs` to override defaults. `RelayBoxError` exposes `status` and `code`.
