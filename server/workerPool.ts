import { Worker } from "worker_threads";
import { randomUUID } from "crypto";

export interface WorkerParsedAttachment {
  id: string;
  filename: string;
  contentType: string;
  size: number;
  cid?: string;
  content: ArrayBuffer;
}

export interface WorkerParseResult {
  email: {
    sender: { name: string; email: string };
    to: Array<{ name: string; email: string }>;
    cc?: Array<{ name: string; email: string }>;
    subject: string;
    snippet: string;
    body: string;
    bodyHtml: string | null;
    date: string;
    isUnread: boolean;
    isStarred: boolean;
    folder: string;
    attachments?: Array<{ id: string; filename: string; contentType: string; size: number; cid?: string }>;
    messageId?: string;
    inReplyTo?: string;
    references?: string;
    isAutoReply?: boolean;
    listUnsubscribeUrl?: string;
    listUnsubscribeMail?: string;
    listUnsubscribeOneClick?: boolean;
  };
  rawAttachments: WorkerParsedAttachment[];
}

// This CJS eval worker runs on a separate OS thread, keeping the main event
// loop (and therefore the HTTP server) fully responsive during email parsing.
// It replicates parseRawEmail + parseListUnsubscribeHeaders from mail.ts so
// all simpleParser CPU work is off the main thread.
const WORKER_CODE = `
const { parentPort } = require('worker_threads');
const { createRequire } = require('module');
const path = require('path');
const { randomUUID } = require('crypto');

const req = createRequire(path.join(process.cwd(), 'package.json'));
const { simpleParser } = req('mailparser');

function parseListUnsubscribe(headers) {
  const result = {};
  try {
    const raw = (headers && typeof headers.get === 'function') ? (headers.get('list-unsubscribe') || '') : '';
    const post = (headers && typeof headers.get === 'function') ? (headers.get('list-unsubscribe-post') || '') : '';
    if (raw) {
      for (const part of raw.split(',').map(p => p.trim())) {
        const m = part.match(/^<(.+)>$/);
        if (!m) continue;
        const v = m[1];
        if ((v.startsWith('https://') || v.startsWith('http://')) && !result.url) result.url = v;
        else if (v.startsWith('mailto:') && !result.mail) result.mail = v.slice(7);
      }
    }
    if (post && post.toLowerCase().includes('list-unsubscribe=one-click')) result.oneClick = true;
  } catch {}
  return result;
}

function isAutoReply(headers, from) {
  const header = name => String((headers && headers.get(name)) || '').toLowerCase();
  const auto = header('auto-submitted');
  return (!!auto && !auto.startsWith('no')) || !!header('x-autoreply') || !!header('x-autorespond')
    || header('precedence') === 'auto_reply' || /^(mailer-daemon|postmaster)@/i.test(from || '');
}

async function parseEmail(rawBuf) {
  const buf = Buffer.isBuffer(rawBuf) ? rawBuf : Buffer.from(rawBuf);
  const parsed = await simpleParser(buf);
  const senderAddr = parsed.from && parsed.from.value && parsed.from.value[0];
  const addressList = (field) => (field ? [].concat(field) : [])
    .flatMap(f => f.value || [])
    .map(a => ({ name: a.name || a.address || '', email: a.address || '' }));
  const ccList = addressList(parsed.cc);
  const bodyText = parsed.text || (parsed.html ? parsed.html.replace(/<[^>]+>/g, '') : '') || '';
  const htmlLower = (parsed.html || '').toLowerCase();
  const rawAtts = [];
  const attMeta = [];
  for (const att of (parsed.attachments || [])) {
    if (!att.content) continue;
    const ct = att.contentType || 'application/octet-stream';
    if (ct.startsWith('message/rfc822')) {
      try {
        const nested = await parseEmail(att.content);
        if (nested) {
          for (const na of nested.rawAttachments) {
            rawAtts.push(na);
            attMeta.push({ id: na.id, filename: na.filename, contentType: na.contentType, size: na.size, ...(na.cid ? { cid: na.cid } : {}) });
          }
        }
      } catch {}
      continue;
    }
    const id = randomUUID();
    const filename = att.filename || 'attachment';
    const size = att.size || att.content.length;
    const rawCid = att.cid;
    let cid;
    if (rawCid) {
      const local = rawCid.split('@')[0].toLowerCase();
      cid = (htmlLower.includes('cid:' + rawCid.toLowerCase()) || htmlLower.includes('cid:' + local)) ? rawCid : undefined;
    }
    rawAtts.push({ id, filename, contentType: ct, size, cid, content: att.content });
    attMeta.push({ id, filename, contentType: ct, size, ...(cid ? { cid } : {}) });
  }
  const unsub = parseListUnsubscribe(parsed.headers);
  return {
    email: {
      sender: { name: (senderAddr && (senderAddr.name || senderAddr.address)) || 'Unknown', email: (senderAddr && senderAddr.address) || '' },
      to: addressList(parsed.to),
      cc: ccList.length > 0 ? ccList : undefined,
      subject: parsed.subject || '(no subject)',
      snippet: bodyText.substring(0, 150).replace(/\\n/g, ' '),
      body: bodyText,
      bodyHtml: parsed.html || null,
      date: (parsed.date || new Date()).toISOString(),
      isUnread: true,
      isStarred: false,
      folder: 'inbox',
      attachments: attMeta.length > 0 ? attMeta : undefined,
      messageId: parsed.messageId || undefined,
      inReplyTo: parsed.inReplyTo || undefined,
      isAutoReply: isAutoReply(parsed.headers, senderAddr && senderAddr.address) || undefined,
      references: [].concat(parsed.references || []).join(' ') || undefined,
      ...(unsub.url ? { listUnsubscribeUrl: unsub.url } : {}),
      ...(unsub.mail ? { listUnsubscribeMail: unsub.mail } : {}),
      ...(unsub.oneClick ? { listUnsubscribeOneClick: true } : {}),
    },
    rawAttachments: rawAtts,
  };
}

parentPort.on('message', async ({ id, buffer }) => {
  try {
    const result = await parseEmail(buffer);
    const transferList = [];
    const serializedAtts = result.rawAttachments.map(att => {
      // new Uint8Array(...).buffer gives us an owned copy safe to transfer zero-copy
      const ab = new Uint8Array(att.content).buffer;
      transferList.push(ab);
      return { id: att.id, filename: att.filename, contentType: att.contentType, size: att.size, cid: att.cid, content: ab };
    });
    parentPort.postMessage({ id, result: { email: result.email, rawAttachments: serializedAtts } }, transferList);
  } catch (err) {
    parentPort.postMessage({ id, error: err.message });
  }
});
`;

// Shared pending-job map — keyed by unique job ID so any worker can resolve any job.
const pending = new Map<string, {
  worker: Worker;
  resolve: (v: WorkerParseResult) => void;
  reject: (e: Error) => void;
}>();

const POOL_SIZE = 2;
/** A message that takes longer than this to parse is given up on. */
const PARSE_TIMEOUT_MS = 2 * 60_000;

const pool: (Worker | undefined)[] = new Array(POOL_SIZE).fill(undefined);
let _rr = 0;

function getWorker(slot: number): Worker {
  const existing = pool[slot];
  if (existing) return existing;
  const w = new Worker(WORKER_CODE, { eval: true });
  pool[slot] = w;
  w.on("message", (msg: { id: string; result?: WorkerParseResult; error?: string }) => {
    const job = pending.get(msg.id);
    if (!job) return;
    pending.delete(msg.id);
    if (msg.error) job.reject(new Error(msg.error));
    else if (msg.result) job.resolve(msg.result);
    else job.reject(new Error("Worker returned empty result"));
  });
  w.on("error", (err) => console.error("[email-worker] crashed:", err.message));
  // A dead worker never answers, so fail its jobs and let the next parse start
  // a new one. Otherwise the fetch waiting on it would never finish.
  w.on("exit", () => {
    if (pool[slot] === w) pool[slot] = undefined;
    pending.forEach((job, id) => {
      if (job.worker !== w) return;
      pending.delete(id);
      job.reject(new Error("Email parser stopped unexpectedly"));
    });
  });
  return w;
}

/**
 * Parse a raw RFC 2822 email buffer on a worker thread.
 * Returns a fully-structured result; attachment content is zero-copy transferred.
 */
export function parseEmailInWorker(buffer: Buffer): Promise<WorkerParseResult> {
  const worker = getWorker(_rr++ % POOL_SIZE);
  let timer: NodeJS.Timeout | undefined;
  return new Promise<WorkerParseResult>((resolve, reject) => {
    const id = randomUUID();
    pending.set(id, { worker, resolve, reject });
    timer = setTimeout(() => { worker.terminate(); }, PARSE_TIMEOUT_MS);
    // new Uint8Array(buffer).buffer copies the data into an owned ArrayBuffer
    // that can be transferred to the worker thread without copying on the wire.
    const ab = new Uint8Array(buffer).buffer;
    worker.postMessage({ id, buffer: ab }, [ab]);
  }).finally(() => clearTimeout(timer));
}
