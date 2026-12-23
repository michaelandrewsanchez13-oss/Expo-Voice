import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import type { WebSocketServer } from "ws";

const routesByServer = new WeakMap<Server, Map<string, WebSocketServer>>();

/**
 * Mounts multiple noServer WebSocketServers on one HTTP server without letting
 * ws's built-in path check destroy sockets belonging to another route.
 */
export function mountWebSocket(server: Server, path: string, wss: WebSocketServer): void {
  let routes = routesByServer.get(server);
  if (!routes) {
    routes = new Map<string, WebSocketServer>();
    routesByServer.set(server, routes);
    server.on("upgrade", (request: IncomingMessage, socket: Duplex, head: Buffer) => {
      const pathname = requestPathname(request.url);
      const target = routes?.get(pathname);
      if (!target) {
        socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }
      target.handleUpgrade(request, socket, head, (ws) => {
        target.emit("connection", ws, request);
      });
    });
  }
  routes.set(path, wss);
}

function requestPathname(rawUrl: string | undefined): string {
  try {
    return new URL(rawUrl ?? "/", "http://localhost").pathname;
  } catch {
    return rawUrl?.split("?")[0] ?? "/";
  }
}
