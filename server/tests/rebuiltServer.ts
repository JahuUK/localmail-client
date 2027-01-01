/** Run by recovery.test.ts in a new folder with a new encryption key. Prints what is readable after a restore. */
import { globalStorage, UserStorage } from "../storage";
import { restoreBackup } from "../backup";
import { getRecoveryState } from "../recovery";

const addEmail = (userId: string, subject: string) => globalStorage.getUserStorage(userId).createEmail({
  sender: { name: "S", email: "s@example.test" }, to: [], subject, snippet: "", body: "", date: new Date().toISOString(),
  isUnread: false, isStarred: false, folder: "inbox",
});
const subjects = async (storage: UserStorage) => (await storage.getEmails("inbox")).emails.map(e => e.subject).sort();

const user = await globalStorage.createUser({ username: "rebuilt", password: process.env.LOGIN_PASSWORD! });
const other = await globalStorage.createUser({ username: "other", password: "someone else" });
await addEmail(user.id, "already here");
await addEmail(other.id, "another person's");

const result = await restoreBackup(user.id, "data/.tmp/in.zip", process.env.RESTORE_PASSWORD || undefined);
const storage = globalStorage.getUserStorage(user.id);
const mail = await subjects(storage);
const first = (await storage.getEmails("inbox")).emails.find(e => e.subject === "one");
console.log(JSON.stringify({
  result, mail,
  body: first && (await storage.getEmail(first.id))?.body,
  accountPassword: (await storage.getAccounts())[0]?.password,
  othersMail: await subjects(new UserStorage(other.id)),
  recovery: getRecoveryState((await globalStorage.getUser(user.id))!),
  afterRestart: (await new UserStorage(user.id).getEmails("inbox")).total,
}));
process.exit(0);
