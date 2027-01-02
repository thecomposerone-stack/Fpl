// Prints screenshots as notices so they can be reviewed without downloading the artifact.
// GitHub keeps 10 notices per step, so pass a range.
const fs = require('fs');
const [from, to] = process.argv.slice(2).map(Number);
for (const f of fs.readdirSync('shots').sort()) {
  const n = parseInt(f, 10);
  if (n >= from && n <= to) {
    console.log(`::notice title=shot-${f}::${fs.readFileSync(`shots/${f}`).toString('base64')}`);
  }
}
