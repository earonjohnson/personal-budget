// Run this ONCE to generate your VAPID keys
// node generate-keys.js
const webpush = require('web-push');
const keys = webpush.generateVAPIDKeys();
console.log('\n✅ VAPID Keys Generated!\n');
console.log('Add these to Railway as environment variables:\n');
console.log('VAPID_PUBLIC_KEY=' + keys.publicKey);
console.log('VAPID_PRIVATE_KEY=' + keys.privateKey);
console.log('\nAlso add:');
console.log('VAPID_EMAIL=mailto:your@email.com');
console.log('\n⚠️  Save the private key somewhere safe — you cannot regenerate it');
console.log('    without re-subscribing all devices.\n');
