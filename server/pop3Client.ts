import type { Socket } from "net";
import Pop3 from "node-pop3";

/** Give up when the server has sent nothing for this long. */
const INACTIVITY_TIMEOUT_MS = 60_000;
/** Give up on a whole session after this long, even if data is still trickling in. */
const SESSION_TIMEOUT_MS = 30 * 60_000;

const TERMINATOR = Buffer.from("\r\n.\r\n");
const EMPTY_TERMINATOR = Buffer.from(".\r\n");

export interface Pop3ClientOptions {
  host: string;
  port: number;
  tls: boolean;
  user: string;
  password: string;
  inactivityTimeoutMs?: number;
  sessionTimeoutMs?: number;
}

/**
 * Servers double a dot that starts a line, so it isn't taken for the end of the message.
 * node-pop3 leaves those in, which breaks addresses ("shop..com") wherever the
 * encoding happened to start a new line, and its RETR also garbles text that isn't UTF-8.
 */
export function undoDotStuffing(data: Buffer): Buffer {
  const parts: Buffer[] = [];
  let from = data[0] === 0x2e && data[1] === 0x2e ? 1 : 0;
  for (let at = data.indexOf("\n..", from); at !== -1; at = data.indexOf("\n..", at + 2)) {
    parts.push(data.subarray(from, at + 1));
    from = at + 2;
  }
  parts.push(data.subarray(from));
  return Buffer.concat(parts);
}

/**
 * node-pop3 with every command guaranteed to settle.
 *
 * On its own, node-pop3 leaves a command pending forever when the server goes
 * quiet, when the connection closes mid-command, or when a message's closing
 * "\r\n.\r\n" is split across two packets. Its `timeout` option does not cover
 * a command that is waiting for a reply. It also emits an 'error' event with no
 * listener when the connection resets mid-message, which kills the process.
 *
 * Call close() when finished, whatever happened.
 */
export class Pop3Client extends Pop3 {
  /** Why the connection is unusable, once it is. */
  failure: Error | null = null;

  private readonly inactivityTimeoutMs: number;
  private readonly sessionTimer: NodeJS.Timeout;
  private inactivityTimer: NodeJS.Timeout | undefined;
  private connection: Socket | null = null;
  private heldBytes: Buffer = Buffer.alloc(0);
  private rejectCurrent: ((err: Error) => void) | null = null;

  constructor(options: Pop3ClientOptions) {
    super(options);
    this.inactivityTimeoutMs = options.inactivityTimeoutMs ?? INACTIVITY_TIMEOUT_MS;
    const sessionMs = options.sessionTimeoutMs ?? SESSION_TIMEOUT_MS;
    this.sessionTimer = setTimeout(
      () => this.fail(new Error(`POP3 session exceeded ${sessionMs / 1000}s`)), sessionMs);
    // Command failures reach the caller through the command's own promise.
    this.on("error", () => {});
  }

  /** Connect and authenticate, so that login errors are reported as such. */
  login() { return this.guard(() => this._connect()); }
  UIDL(msgNumber?: string | number) { return this.guard(() => super.UIDL(msgNumber)); }
  LIST(msgNumber?: string | number) { return this.guard(() => super.LIST(msgNumber)); }
  /** The message exactly as it was sent. */
  retrieve(msgNumber: number): Promise<Buffer> {
    return this.guard(async () => {
      await this._connect();
      const [, stream] = await this.command("RETR", msgNumber);
      const chunks: Buffer[] = [];
      for await (const chunk of stream) chunks.push(chunk);
      return undoDotStuffing(Buffer.concat(chunks));
    });
  }
  /** Only the headers, for deciding whether to download the message. */
  headers(msgNumber: number): Promise<string> { return this.guard(() => super.TOP(msgNumber, 0)); }
  DELE(msgNumber: number) { return this.guard(() => super.DELE(msgNumber)); }
  QUIT() { return this.guard(() => super.QUIT()); }

  close(): void {
    this.fail(new Error("POP3 connection closed"));
  }

  async _connect(): Promise<string> {
    if (this.connection) return super._connect();
    // node-pop3 creates the socket synchronously, before its first await.
    const connecting = super._connect();
    const socket = this._socket as Socket | null;
    if (socket) {
      this.connection = socket;
      socket.on("data", () => this.restartInactivityTimer());
      socket.on("error", err => this.fail(err));
      socket.on("close", () => this.fail(new Error("POP3 server closed the connection")));
    }
    return connecting;
  }

  /** Hold back the last few bytes so a terminator split across packets is still seen. */
  _pushStream(buffer: Buffer): void {
    const data = Buffer.concat([this.heldBytes, buffer]);
    if (data.equals(EMPTY_TERMINATOR) || data.subarray(-TERMINATOR.length).equals(TERMINATOR)) {
      this.heldBytes = Buffer.alloc(0);
      super._pushStream(data);
      return;
    }
    const split = Math.max(0, data.length - (TERMINATOR.length - 1));
    this.heldBytes = data.subarray(split);
    if (split > 0) (this._stream as any).push(data.subarray(0, split));
  }

  private guard<T>(command: () => Promise<T>): Promise<T> {
    if (this.failure) return Promise.reject(this.failure);
    return new Promise<T>((resolve, reject) => {
      this.rejectCurrent = reject;
      this.restartInactivityTimer();
      command().then(resolve, reject);
    }).finally(() => {
      this.rejectCurrent = null;
      clearTimeout(this.inactivityTimer);
    });
  }

  private restartInactivityTimer(): void {
    clearTimeout(this.inactivityTimer);
    if (!this.rejectCurrent) return;
    this.inactivityTimer = setTimeout(
      () => this.fail(new Error(`POP3 server stopped responding for ${this.inactivityTimeoutMs / 1000}s`)),
      this.inactivityTimeoutMs);
  }

  private fail(err: Error): void {
    if (this.failure) return;
    this.failure = err;
    clearTimeout(this.sessionTimer);
    clearTimeout(this.inactivityTimer);
    this.rejectCurrent?.(err);
    this.connection?.destroy();
  }
}
