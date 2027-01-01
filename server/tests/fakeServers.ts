import net from "net";

/** Minimal mail servers with switchable faults. No real accounts are involved. */

export interface FakePop3 {
  port: number;
  sessions: number;
  retrieved: number[];
  /** Return true to take over the reply to a command. */
  onCommand?: (line: string, socket: net.Socket) => boolean;
  close: () => Promise<void>;
}

export function message(n: number, body = `Body ${n}`): string {
  return [
    `From: Sender <sender@example.test>`,
    `To: Dummy <dummy@example.test>`,
    `Subject: Message ${n}`,
    `Message-ID: <m${n}@example.test>`,
    `Date: Tue, 29 Dec 2026 10:00:0${n % 10} +0000`,
    ``,
    body,
  ].join("\r\n");
}

function listen(server: net.Server, sockets: Set<net.Socket>) {
  server.on("connection", s => {
    sockets.add(s);
    s.on("error", () => {});
    s.on("close", () => sockets.delete(s));
  });
  return new Promise<number>(resolve =>
    server.listen(0, "127.0.0.1", () => resolve((server.address() as net.AddressInfo).port)));
}

function closer(server: net.Server, sockets: Set<net.Socket>) {
  return () => new Promise<void>(resolve => {
    sockets.forEach(s => s.destroy());
    server.close(() => resolve());
  });
}

export async function startPop3(messages: string[]): Promise<FakePop3> {
  const sockets = new Set<net.Socket>();
  const fake: FakePop3 = { port: 0, sessions: 0, retrieved: [], close: async () => {} };
  const server = net.createServer(socket => {
    fake.sessions++;
    socket.setNoDelay(true);
    if (fake.onCommand?.("CONNECT", socket)) return;
    socket.write("+OK ready\r\n");
    socket.on("data", data => {
      for (const line of data.toString().split("\r\n").filter(Boolean)) {
        if (fake.onCommand?.(line, socket)) continue;
        const [cmd, arg] = line.split(" ");
        if (cmd === "UIDL") {
          socket.write(`+OK\r\n${messages.map((_, i) => `${i + 1} uid${i + 1}\r\n`).join("")}.\r\n`);
        } else if (cmd === "LIST") {
          socket.write(`+OK\r\n${messages.map((m, i) => `${i + 1} ${m.length}\r\n`).join("")}.\r\n`);
        } else if (cmd === "RETR") {
          fake.retrieved.push(Number(arg));
          socket.write(`+OK\r\n${messages[Number(arg) - 1]}\r\n.\r\n`);
        } else if (cmd === "QUIT") {
          socket.end("+OK bye\r\n");
        } else {
          socket.write("+OK\r\n");
        }
      }
    });
  });
  fake.port = await listen(server, sockets);
  fake.close = closer(server, sockets);
  return fake;
}

/**
 * IMAP server holding one message. `onFetch` decides what happens when the
 * client asks for messages; by default the message is delivered.
 */
export async function startImap(onFetch?: (socket: net.Socket) => void) {
  const sockets = new Set<net.Socket>();
  const raw = message(1);
  const server = net.createServer(socket => {
    socket.write("* OK [CAPABILITY IMAP4rev1] ready\r\n");
    socket.on("data", data => {
      for (const line of data.toString().split("\r\n").filter(Boolean)) {
        const [tag, cmd] = line.split(" ");
        const upper = (cmd || "").toUpperCase();
        if (upper === "CAPABILITY") socket.write("* CAPABILITY IMAP4rev1\r\n");
        if (upper === "LIST") socket.write('* LIST (\\HasNoChildren) "/" INBOX\r\n');
        if (upper === "SELECT") socket.write("* FLAGS (\\Seen)\r\n* 1 EXISTS\r\n* 0 RECENT\r\n* OK [UIDVALIDITY 1] ok\r\n* OK [UIDNEXT 2] ok\r\n");
        if (upper === "STATUS") socket.write("* STATUS INBOX (MESSAGES 1)\r\n");
        if (upper === "FETCH") {
          if (onFetch) { onFetch(socket); return; }
          socket.write(`* 1 FETCH (UID 1 BODY[] {${raw.length}}\r\n${raw})\r\n`);
        }
        if (upper === "LOGOUT") { socket.end(`* BYE\r\n${tag} OK done\r\n`); return; }
        socket.write(`${tag} OK done\r\n`);
      }
    });
  });
  const port = await listen(server, sockets);
  return { port, close: closer(server, sockets) };
}

/** IMAP server holding these messages, oldest first. */
export async function startImapMailbox(messages: { text: string; arrived: Date }[]) {
  const sockets = new Set<net.Socket>();
  const months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
  const internalDate = (d: Date) => `${String(d.getUTCDate()).padStart(2, "0")}-${months[d.getUTCMonth()]}-${d.getUTCFullYear()} ${d.toISOString().slice(11, 19)} +0000`;
  const server = net.createServer(socket => {
    socket.write("* OK [CAPABILITY IMAP4rev1] ready\r\n");
    let buffer = "";
    socket.on("data", data => {
      buffer += data.toString();
      const lines = buffer.split("\r\n");
      buffer = lines.pop()!;
      for (const line of lines) {
        const [tag, cmd = "", set = ""] = line.split(" ");
        const upper = cmd.toUpperCase();
        if (upper === "CAPABILITY") socket.write("* CAPABILITY IMAP4rev1\r\n");
        if (upper === "LIST") socket.write('* LIST (\\HasNoChildren) "/" INBOX\r\n');
        if (upper === "SELECT") socket.write(`* FLAGS (\\Seen)\r\n* ${messages.length} EXISTS\r\n* OK [UIDVALIDITY 1] ok\r\n* OK [UIDNEXT 999] ok\r\n`);
        if (upper === "STATUS") socket.write(`* STATUS INBOX (MESSAGES ${messages.length})\r\n`);
        if (upper === "FETCH") {
          const wanted = set.split(",").flatMap(part => {
            const [from, to = from] = part.split(":").map(n => (n === "*" ? messages.length : Number(n)));
            return Array.from({ length: to - from + 1 }, (_, i) => from + i);
          });
          for (const seq of wanted) {
            const { text, arrived } = messages[seq - 1];
            const id = /^Message-ID: (.*)$/m.exec(text)![1].trim();
            const body = line.includes("BODY") ? ` BODY[] {${text.length}}\r\n${text}` : "";
            socket.write(`* ${seq} FETCH (UID ${seq} INTERNALDATE "${internalDate(arrived)}" ENVELOPE (NIL "x" NIL NIL NIL NIL NIL NIL NIL "${id}")${body})\r\n`);
          }
        }
        if (upper === "LOGOUT") { socket.end(`* BYE\r\n${tag} OK done\r\n`); return; }
        socket.write(`${tag} OK done\r\n`);
      }
    });
  });
  const port = await listen(server, sockets);
  return { port, close: closer(server, sockets) };
}

export interface FakeSmtp {
  port: number;
  /** Raw source of every accepted message. */
  received: string[];
  recipients: string[];
  /** When set, every message is refused with this reply. */
  refuse?: string;
  close: () => Promise<void>;
}

export async function startSmtp(): Promise<FakeSmtp> {
  const sockets = new Set<net.Socket>();
  const fake: FakeSmtp = { port: 0, received: [], recipients: [], close: async () => {} };
  const server = net.createServer(socket => {
    let buffer = "";
    let inData = false;
    socket.write("220 ready\r\n");
    socket.on("data", data => {
      buffer += data.toString();
      while (true) {
        const end = buffer.indexOf(inData ? "\r\n.\r\n" : "\r\n");
        if (end === -1) return;
        const text = buffer.slice(0, end);
        buffer = buffer.slice(end + (inData ? 5 : 2));
        if (inData) {
          inData = false;
          fake.received.push(text);
          socket.write("250 accepted\r\n");
        } else if (/^EHLO/i.test(text)) socket.write("250-fake\r\n250 AUTH PLAIN\r\n");
        else if (/^AUTH/i.test(text)) socket.write("235 ok\r\n");
        else if (/^MAIL/i.test(text) && fake.refuse) socket.write(`${fake.refuse}\r\n`);
        else if (/^DATA/i.test(text)) { inData = true; socket.write("354 go\r\n"); }
        else if (/^QUIT/i.test(text)) socket.end("221 bye\r\n");
        else {
          if (/^RCPT/i.test(text)) fake.recipients.push(text.match(/<(.+?)>/)![1]);
          socket.write("250 ok\r\n");
        }
      }
    });
  });
  fake.port = await listen(server, sockets);
  fake.close = closer(server, sockets);
  return fake;
}
