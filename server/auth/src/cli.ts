// Run by the OWNER on the Pi: docker exec -it frost-nav-auth node src/cli.ts enroll
// He types his own username and password and scans the QR with his authenticator app. Nothing is printed except the QR.
// Add --show-secret to also print the code as text for KeePassXC / Frost Keys. Other commands: sessions <user>, revoke <user>.
import { createInterface } from 'node:readline';
import QRCode from 'qrcode';
import { Auth, newTotp, openDb, secretDisplay } from './core.ts';

const DATA = process.env.AUTH_DATA ?? '/data';
const auth = new Auth(openDb(`${DATA}/auth.db`));

function ask(q: string, hidden = false): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) (rl as any)._writeToOutput = (s: string) => { if (s.includes(q)) process.stdout.write(s); };
    rl.question(q, (a) => { rl.close(); if (hidden) process.stdout.write('\n'); resolve(a); });
  });
}

const args = process.argv.slice(2);
const showSecret = args.includes('--show-secret');
const [cmd, arg] = args.filter((a) => a !== '--show-secret');
if (cmd === 'enroll') {
  const username = (await ask('Choose a username: ')).trim().toLowerCase();
  const p1 = await ask('Choose a password (12+ characters): ', true);
  const p2 = await ask('Type it again: ', true);
  if (p1 !== p2) { console.error('Passwords differ. Nothing saved.'); process.exit(1); }
  const totp = newTotp(username);
  console.log('\nScan this with your authenticator app (Aegis, Google Authenticator, 2FAS...):\n');
  console.log(await QRCode.toString(totp.toString(), { type: 'terminal', small: true }));
  if (showSecret) console.log(secretDisplay(totp, true));
  const code = (await ask('Enter the 6-digit code the app shows now: ')).replace(/\s/g, '');
  if (totp.validate({ token: code, window: 1 }) === null) { console.error('That code was wrong. Nothing saved. Run enroll again.'); process.exit(1); }
  await auth.createUser(username, p1, totp.secret.base32);
  console.log('Saved. Any old logins for this username were signed out.');
} else if (cmd === 'sessions' && arg) {
  console.table(auth.listSessions(arg).map((s: any) => ({ created: new Date(s.created).toISOString(), expires: new Date(s.expires).toISOString(), revoked: !!s.revoked, device: s.device })));
} else if (cmd === 'revoke' && arg) {
  console.log(`Signed out ${auth.revokeAll(arg)} login(s) for ${arg}.`);
} else {
  console.log('Usage: node src/cli.ts enroll [--show-secret] | sessions <user> | revoke <user>');
}
