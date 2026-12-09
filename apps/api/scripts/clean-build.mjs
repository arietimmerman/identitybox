import { rmSync } from 'node:fs';

// Removed/moved sources must not leave executable JavaScript in the output tree.
rmSync(new URL('../dist/', import.meta.url), { recursive: true, force: true });
