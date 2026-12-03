/**
 * supabase-js builds a realtime client even when it is never used, and that throws on
 * Node < 22 (no built-in WebSocket). ProjectPulse opens no realtime channels, so server
 * code gets a placeholder transport that would only fail if something tried to connect.
 */
class NoWebSocket {
  constructor() {
    throw new Error("Realtime needs Node.js 22 or newer.");
  }
}

export const serverRealtime =
  typeof globalThis.WebSocket === "undefined" ? { realtime: { transport: NoWebSocket as unknown as typeof WebSocket } } : {};
