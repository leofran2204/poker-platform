import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// O teste roda em ambiente "node": só o que o TableSocket usa do navegador.
class FakeWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 3;
  readyState = FakeWebSocket.CONNECTING;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(public url: string) {
    sockets.push(this);
  }
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.readyState = FakeWebSocket.CLOSED;
  }
}
const sockets: FakeWebSocket[] = [];

vi.mock("./client", () => ({
  createWsTicket: vi.fn(async () => ({ ticket: "t" })),
  createWatchTicket: vi.fn(async () => ({ ticket: "w" })),
}));

beforeEach(() => {
  sockets.length = 0;
  vi.stubGlobal("WebSocket", FakeWebSocket);
  vi.stubGlobal("window", {
    location: { protocol: "https:", host: "mesa.test" },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    setInterval: vi.fn(() => 1),
    clearInterval: vi.fn(),
    setTimeout: vi.fn(() => 2),
    clearTimeout: vi.fn(),
  });
  vi.stubGlobal("navigator", { onLine: true });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function openSocket() {
  const { TableSocket } = await import("./ws");
  const sock = new TableSocket("mesa-1", {});
  await sock.connect();
  const ws = sockets[0];
  ws.readyState = FakeWebSocket.OPEN;
  ws.onopen?.();
  return { sock, ws };
}

describe("TableSocket", () => {
  it("pede a foto da mesa ao abrir a conexão", async () => {
    const { ws } = await openSocket();
    expect(ws.sent.map((m) => JSON.parse(m).type)).toEqual(["get_table_info"]);
  });

  it("jogada com a conexão aberta sai e devolve true", async () => {
    const { sock, ws } = await openSocket();
    expect(sock.sendAction("call", 0)).toBe(true);
    expect(JSON.parse(ws.sent.at(-1)!)).toEqual({ type: "action", action: "call", amount: 0 });
  });

  it("jogada com a conexão caída devolve false e não fica guardada", async () => {
    const { sock, ws } = await openSocket();
    ws.readyState = FakeWebSocket.CLOSED;
    const before = ws.sent.length;
    expect(sock.sendAction("call", 0)).toBe(false);
    ws.readyState = FakeWebSocket.OPEN;
    ws.onopen?.();
    const types = ws.sent.slice(before).map((m) => JSON.parse(m).type);
    expect(types).not.toContain("action");
  });
});
