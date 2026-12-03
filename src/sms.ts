export default async function sendSms(to: string, message: string): Promise<void> {
  const key = process.env.SMS_API_KEY;
  if (!key) {
    throw new Error('SMS_API_KEY is not configured on the server');
  }
  const url = process.env.SMS_API_URL || 'https://sms.arkesel.com/api/v2/sms/send';
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'api-key': key, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sender: process.env.SMS_SENDER || 'Kanea',
      message,
      recipients: [String(to).replace(/^\+/, '')],
    }),
  });
  if (!res.ok) throw new Error('SMS provider returned ' + res.status);
}
