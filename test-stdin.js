// Pipe test — verifies readLine() handles \r\n (Windows) and \n (Unix)
import { ask, write } from './lib/stdin.js';

// When stdin is piped (non-interactive), readLine reads the piped bytes.
// This simulates what happens when the user types "y\n", "6\n", "f\n".
const inputs = ['y', '6', 'f', 'q', ''];
for (const expected of inputs) {
  const got = await ask(`prompt> `);
  const pass = got === expected;
  write(`${pass ? '✅' : '❌'} expected="${expected}" got="${got}"\n`);
}
