import { mkdtempSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// Import this first: storage opens ./data as soon as it loads, and tests must
// never touch real mail.
delete process.env.ENCRYPTION_KEY;
process.chdir(mkdtempSync(join(tmpdir(), "localmail-test-")));
