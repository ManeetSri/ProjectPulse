/** A small SMTP server on this machine, so the real Nodemailer code can be exercised without any provider. */
import { createServer, type Socket } from "node:net";
import type { AddressInfo } from "node:net";

export type Received = { from: string; to: string[]; raw: string };
export type Behaviour = {
  password?: string;
  /** Replies to use instead of success, consumed in order. */
  greeting?: string[];
  rcpt?: string[];
  data?: string[];
  /** Take the message, then hang up without answering. */
  dropAfterData?: boolean;
};

export async function startSmtp(behaviour: Behaviour = {}) {
  const messages: Received[] = [];
  const greetings: string[] = [];
  let connections = 0;
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    connections++;
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket)).on("error", () => {});
    const say = (line: string) => { if (!socket.destroyed) socket.write(`${line}\r\n`); };
    let buffer = "", inData = false, envelope: { from: string; to: string[] } = { from: "", to: [] };
    say(behaviour.greeting?.shift() ?? "220 test ready");
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      for (;;) {
        if (inData) {
          const end = buffer.indexOf("\r\n.\r\n");
          if (end < 0) return;
          messages.push({ ...envelope, raw: buffer.slice(0, end).replace(/^\.\./gm, ".") });
          buffer = buffer.slice(end + 5);
          inData = false;
          if (behaviour.dropAfterData) return void socket.destroy();
          say(behaviour.data?.shift() ?? "250 2.0.0 accepted");
          continue;
        }
        const at = buffer.indexOf("\r\n");
        if (at < 0) return;
        const line = buffer.slice(0, at);
        buffer = buffer.slice(at + 2);
        const command = line.slice(0, 4).toUpperCase();
        if (command === "EHLO") { greetings.push(line.slice(5)); say("250-test\r\n250 AUTH PLAIN LOGIN"); }
        else if (command === "AUTH") {
          const given = Buffer.from(line.split(" ")[2] ?? "", "base64").toString().split("\0")[2];
          say(given === (behaviour.password ?? "abcdabcdabcdabcd") ? "235 2.7.0 ok" : "535 5.7.8 Username and Password not accepted for secret.account@gmail.com");
        } else if (command === "MAIL") { envelope = { from: line.match(/<([^>]*)>/)![1], to: [] }; say("250 ok"); }
        else if (command === "RCPT") {
          const reply = behaviour.rcpt?.shift();
          if (!reply) envelope.to.push(line.match(/<([^>]*)>/)![1]);
          say(reply ?? "250 ok");
        } else if (command === "DATA") { inData = true; say("354 go ahead"); }
        else if (command === "QUIT") { say("221 bye"); socket.end(); }
        else say("250 ok");
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    port, messages, greetings,
    connections: () => connections,
    env: { SMTP_HOST: "127.0.0.1", SMTP_PORT: String(port), SMTP_SECURE: "false", SMTP_USER: "sender@gmail.com", SMTP_PASS: "abcdabcdabcdabcd", SMTP_FROM: "ProjectPulse <sender@gmail.com>" },
    close: () => new Promise<void>((resolve) => { for (const s of sockets) s.destroy(); server.close(() => resolve()); }),
  };
}

/** The headers and decoded body of every part of a received message. */
export function parts(raw: string) {
  return raw.split(/\r\n--[^\r\n]+/).map((part) => {
    const at = part.indexOf("\r\n\r\n");
    const head = (at < 0 ? part : part.slice(0, at)).replace(/\r\n[ \t]+/g, " ");
    let body = at < 0 ? "" : part.slice(at + 4);
    if (/Content-Transfer-Encoding: base64/i.test(head)) body = Buffer.from(body.replace(/\s+/g, ""), "base64").toString("utf8");
    else if (/Content-Transfer-Encoding: quoted-printable/i.test(head)) body = Buffer.from(body.replace(/=\r\n/g, "").replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), "latin1").toString("utf8");
    return { head, body };
  });
}
