import { pool, deleteUserSessions, findUserByEmail, updateUserPassword } from './db.js';
import { hashPassword } from './password.js';

async function readPassword() {
  if (process.stdin.isTTY) {
    console.error('Pass the new password on standard input, for example:');
    console.error('  read -s -p "New password: " PW; echo');
    console.error('  printf "%s" "$PW" | docker compose exec -T app node server/dist/reset-password.js <email>');
    process.exit(2);
  }
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8').replace(/\r?\n$/, '');
}

const email = process.argv[2]?.trim().toLowerCase() ?? '';
const password = await readPassword();

if (!email) {
  console.error('Usage: node server/dist/reset-password.js <email>  (password on stdin)');
  process.exit(2);
}
if (password.length < 10 || password.length > 200) {
  console.error('Password must be between 10 and 200 characters.');
  process.exit(2);
}

try {
  const user = await findUserByEmail(email);
  if (!user) {
    console.error(`User not found: ${email}`);
    process.exitCode = 1;
  } else {
    await updateUserPassword(user.id, await hashPassword(password));
    await deleteUserSessions(user.id);
    console.log(`Password updated for ${user.email}. All sessions were signed out.`);
  }
} finally {
  await pool.end();
}
