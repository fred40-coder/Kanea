// Sends one SMS. The request below follows Arkesel's v2 API as I recall it:
// check your provider's current docs, and swap this function for Hubtel or mNotify if you prefer.
module.exports = async function sendSms(to, message) {
  const key = process.env.SMS_API_KEY;
  if (!key) {
    console.log(`[SMS not sent, SMS_API_KEY is empty] to ${to}: ${message}`);
    return;
  }
  const res = await fetch('https://sms.arkesel.com/api/v2/sms/send', {
    method: 'POST',
    headers: { 'api-key': key, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sender: process.env.SMS_SENDER || 'Kanea',
      message,
      recipients: [String(to).replace(/^\+/, '')],
    }),
  });
  if (!res.ok) throw new Error('SMS provider returned ' + res.status);
};
