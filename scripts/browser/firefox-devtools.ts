/// <reference types="node" />
// A client of Firefox's remote debugging protocol, the one its DevTools speak:
// JSON packets, each prefixed by its length and a colon, sent to an actor and
// answered by it in order. Packets with a `type` are events, dropped unless
// something waits for them. https://firefox-source-docs.mozilla.org/devtools/backend/protocol.html

import { connect, type Socket } from "node:net";

export type Packet = Record<string, unknown> & { from: string; error?: string; message?: string };

/** How long a request may wait for its answer, in milliseconds. */
const PATIENCE = 10_000;

export class DevTools {
  readonly #socket: Socket;
  readonly #waiting = new Map<string, Waiter[]>();
  #buffer = Buffer.alloc(0);
  #closed: Error | null = null;

  private constructor(socket: Socket) {
    this.#socket = socket;
    socket.on("data", (data) => this.#receive(data));
    const fail = (error?: Error) => {
      this.#closed ??= error ?? new Error("Firefox DevTools: the connection closed");
      for (const queue of this.#waiting.values())
        for (const waiter of queue) waiter.fail(this.#closed);
      this.#waiting.clear();
    };
    socket.on("error", fail);
    socket.on("close", () => fail());
  }

  /** Connects to the server listening on the Unix socket at `path`, once it has said hello. */
  static async connect(path: string): Promise<DevTools> {
    const client = new DevTools(connect(path));
    try {
      await client.#wait("root", "hello");
    } catch (error) {
      client.close();
      throw error;
    }
    return client;
  }

  /** Sends `type` to the actor `to` and resolves with its answer; rejects on an error answer. */
  request(to: string, type: string, args: Record<string, unknown> = {}): Promise<Packet> {
    const answer = this.#wait(to, type);
    const json = JSON.stringify({ to, type, ...args });
    if (!this.#closed) this.#socket.write(`${Buffer.byteLength(json)}:${json}`);
    return answer;
  }

  /** The actors and the process of the tab showing `url`. */
  async target(url: string): Promise<Target> {
    const { tabs } = (await this.request("root", "listTabs")) as Packet & {
      tabs: { actor: string; url: string }[];
    };
    const tab = tabs.find((candidate) => candidate.url === url);
    if (!tab) throw new Error(`Firefox DevTools: no tab at ${url}`);
    const { frame } = (await this.request(tab.actor, "getTarget")) as Packet & {
      frame: Target;
    };
    return frame;
  }

  /**
   * Runs `code` with the browser's own privileges (`Cu`, `Services`) in the
   * process `id`, a tab's as its target names it (`processID`), and resolves
   * once it has run; rejects if it throws.
   */
  async runPrivileged(id: number, code: string): Promise<void> {
    const { processes } = (await this.request("root", "listProcesses")) as Packet & {
      processes: { actor: string; id: number }[];
    };
    const descriptor = processes.find((candidate) => candidate.id === id);
    if (!descriptor) throw new Error(`Firefox DevTools: no process ${id}`);
    const { process } = (await this.request(descriptor.actor, "getTarget")) as Packet & {
      process: { consoleActor: string };
    };
    const { consoleActor } = process;
    // Answered at once, and told of in an event once it has run.
    const [{ hasException, exceptionMessage }] = await Promise.all([
      this.#wait(consoleActor, "evaluationResult", `${consoleActor} evaluationResult`),
      this.request(consoleActor, "evaluateJSAsync", { text: code }),
    ]);
    if (hasException) throw new Error(`Firefox DevTools: ${code}: ${exceptionMessage}`);
  }

  close(): void {
    this.#socket.destroy();
  }

  /**
   * The next answer from `from`, failing on an error answer, a closed connection, or a wait too
   * long; with `key`, the actor and an event's type, that event.
   */
  #wait(from: string, what: string, key = from): Promise<Packet> {
    return new Promise((resolve, reject) => {
      if (this.#closed) return reject(this.#closed);
      const timer = setTimeout(() => {
        this.close();
        reject(new Error(`Firefox DevTools ${from} ${what}: no answer in ${PATIENCE} ms`));
      }, PATIENCE);
      const queue = this.#waiting.get(key) ?? [];
      queue.push({
        take: (packet) => {
          clearTimeout(timer);
          if (packet.error)
            reject(
              new Error(
                `Firefox DevTools ${from} ${what}: ${packet.error} ${packet.message ?? ""}`,
              ),
            );
          else resolve(packet);
        },
        fail: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      this.#waiting.set(key, queue);
    });
  }

  #receive(data: Buffer): void {
    this.#buffer = Buffer.concat([this.#buffer, data]);
    for (;;) {
      const colon = this.#buffer.indexOf(":");
      if (colon < 0) return;
      const length = Number(this.#buffer.subarray(0, colon).toString());
      if (this.#buffer.length < colon + 1 + length) return;
      const packet = JSON.parse(this.#buffer.subarray(colon + 1, colon + 1 + length).toString());
      this.#buffer = this.#buffer.subarray(colon + 1 + length);
      const key = packet.type ? `${packet.from} ${packet.type}` : packet.from;
      this.#waiting.get(key)?.shift()?.take(packet);
    }
  }
}

/** A tab's target, of which these are used. */
interface Target {
  processID: number;
  accessibilityActor: string;
}

interface Waiter {
  take(packet: Packet): void;
  fail(error: Error): void;
}
