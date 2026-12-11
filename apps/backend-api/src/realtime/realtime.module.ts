import { Global, Module } from '@nestjs/common';
import { AdminEvents } from './admin-events.service';
import { DeviceHub } from './device-hub.service';
import { CommandDispatcher } from './dispatcher.service';
import { PresenceService } from './presence.service';

/** Core realtime services shared by every module. Gateways live in GatewaysModule. */
@Global()
@Module({ providers: [AdminEvents, DeviceHub, CommandDispatcher, PresenceService], exports: [AdminEvents, DeviceHub, CommandDispatcher, PresenceService] })
export class RealtimeCoreModule {}
