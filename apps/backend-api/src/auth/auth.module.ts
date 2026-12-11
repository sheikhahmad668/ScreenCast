import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { TokenService } from './token.service';
import { AccessService } from './access.service';
import { AuthGuard } from './auth.guard';
import { ApiKeysService } from '../apikeys/apikeys.service';

@Global()
@Module({
  controllers: [AuthController],
  providers: [AuthService, TokenService, AccessService, ApiKeysService, { provide: APP_GUARD, useClass: AuthGuard }],
  exports: [AuthService, TokenService, AccessService, ApiKeysService],
})
export class AuthModule {}
