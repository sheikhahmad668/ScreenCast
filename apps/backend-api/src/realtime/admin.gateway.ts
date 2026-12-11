import { Logger } from '@nestjs/common';
import { OnGatewayConnection, OnGatewayInit, WebSocketGateway } from '@nestjs/websockets';
import type { Namespace, Socket } from 'socket.io';
import { PERMISSIONS } from '@screencast/shared-types';
import { TokenService } from '../auth/token.service';
import { AccessService } from '../auth/access.service';
import { AdminEvents } from './admin-events.service';

/** Dashboard push channel (namespace /admin). Admins only receive events for their organization. */
@WebSocketGateway({ namespace: '/admin' })
export class AdminGateway implements OnGatewayInit, OnGatewayConnection {
  private readonly log = new Logger('AdminGateway');
  constructor(
    private readonly tokens: TokenService,
    private readonly access: AccessService,
    private readonly events: AdminEvents,
  ) {}

  afterInit(ns: Namespace) {
    this.events.attach(ns);
    ns.use(async (socket, next) => {
      try {
        const token = socket.handshake.auth?.token;
        if (typeof token !== 'string') return next(new Error('UNAUTHENTICATED'));
        const claims = this.tokens.verifyAccess(token);
        const auth = await this.access.resolve(claims.sub, claims.org, claims.sid);
        if (!auth.permissions.has(PERMISSIONS.DEVICES_READ)) return next(new Error('FORBIDDEN'));
        socket.data.orgId = auth.organizationId;
        next();
      } catch {
        next(new Error('UNAUTHENTICATED'));
      }
    });
  }

  async handleConnection(socket: Socket) {
    if (!socket.data.orgId) return socket.disconnect(true);
    await socket.join(`org:${socket.data.orgId}`);
  }
}
