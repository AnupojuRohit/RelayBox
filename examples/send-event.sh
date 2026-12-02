#!/usr/bin/env sh
curl -i http://localhost:3000/events \
  -H "Authorization: Bearer ${RELAYBOX_API_KEY}" \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: demo-order-123' \
  -d '{"type":"order.created","payload":{"orderId":"123"}}'
