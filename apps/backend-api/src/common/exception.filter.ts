import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import type { Response } from 'express';

/** Consistent error shape: { code, message, ... }. Internal details never leak to clients. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly log = new Logger('Errors');
  catch(exception: unknown, host: ArgumentsHost) {
    if (host.getType() !== 'http') return;
    const res = host.switchToHttp().getResponse<Response>();
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      if (typeof body === 'object' && body && 'code' in body) return res.status(status).json(body);
      const message = typeof body === 'string' ? body : ((body as { message?: string | string[] }).message ?? exception.message);
      const code = status === 429 ? 'RATE_LIMITED' : status === 404 ? 'NOT_FOUND' : status === 400 ? 'BAD_REQUEST' : HttpStatus[status] ?? 'ERROR';
      return res.status(status).json({ code, message: Array.isArray(message) ? message.join('; ') : status === 429 ? 'Too many requests. Slow down and try again shortly.' : message });
    }
    const err = exception as { code?: string; message?: string };
    if (err?.code === 'P2025') return res.status(404).json({ code: 'NOT_FOUND', message: 'Resource not found' });
    this.log.error(err?.message ?? String(exception), (exception as Error)?.stack);
    const dbDown = /ECONNREFUSED|Can't reach database|connection/i.test(err?.message ?? '');
    return res
      .status(dbDown ? HttpStatus.SERVICE_UNAVAILABLE : HttpStatus.INTERNAL_SERVER_ERROR)
      .json(dbDown ? { code: 'DATABASE_UNAVAILABLE', message: 'The service is temporarily unavailable. Please retry shortly.' } : { code: 'INTERNAL_ERROR', message: 'Something went wrong on our side. The error was logged.' });
  }
}
