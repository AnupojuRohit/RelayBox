const apiKey = process.env.RELAYBOX_API_KEY;
if (!apiKey) throw new Error('Set RELAYBOX_API_KEY');
const response = await fetch('http://localhost:3000/events', {
  method: 'POST',
  headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': 'demo-order-123' },
  body: JSON.stringify({ type: 'order.created', payload: { orderId: '123' } }),
});
console.log(response.status, await response.json());
