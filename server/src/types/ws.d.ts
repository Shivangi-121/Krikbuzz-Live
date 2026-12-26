declare module 'ws' {
  import type { EventEmitter } from 'events';
  import type http from 'http';
  import type { Duplex } from 'stream';

  export interface WebSocket {
    readonly readyState: number;
    send(data: string | Buffer, cb?: (err?: Error) => void): void;
    close(code?: number, data?: string): void;
    terminate(): void;
    on(event: 'message', listener: (data: Buffer | ArrayBuffer | Buffer[], isBinary: boolean) => void): this;
    on(event: 'close', listener: (code: number, reason: Buffer) => void): this;
    on(event: 'error', listener: (err: Error) => void): this;
    removeAllListeners(): this;
  }

  export interface WebSocketServerOptions {
    noServer?: boolean;
    maxPayload?: number;
    perMessageDeflate?: boolean;
  }

  export class WebSocketServer extends EventEmitter {
    readonly clients: Set<WebSocket>;
    constructor(options?: WebSocketServerOptions);
    handleUpgrade(
      request: http.IncomingMessage,
      socket: Duplex,
      head: Buffer,
      callback: (client: WebSocket, request: http.IncomingMessage) => void
    ): void;
    close(cb?: (err?: Error) => void): void;
  }

  export const OPEN: number;
}
