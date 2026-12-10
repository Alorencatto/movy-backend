import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { ErrorCode } from '@open-gym/domain';
import type { Request, Response } from 'express';
import { AppException } from '../errors/app.exception';

interface RequestWithId extends Request {
  requestId?: string;
}

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<RequestWithId>();
    const requestId = request.requestId ?? 'unknown';

    if (exception instanceof AppException) {
      response.status(exception.getStatus()).json({
        error: {
          code: exception.code,
          message: exception.message,
          ...(exception.details ? { details: exception.details } : {}),
          requestId,
        },
      });
      return;
    }

    if (exception instanceof ThrottlerException) {
      response.status(HttpStatus.TOO_MANY_REQUESTS).json({
        error: {
          code: ErrorCode.RATE_LIMIT_EXCEEDED,
          message: 'Too many requests. Please try again later.',
          requestId,
        },
      });
      return;
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      const code = this.mapStatusToCode(status);

      let message = exception.message;
      let details: Record<string, unknown> | undefined;

      if (typeof body === 'object' && body !== null) {
        const record = body as Record<string, unknown>;
        if (Array.isArray(record.message)) {
          message = 'Validation failed.';
          details = { issues: record.message };
        } else if (typeof record.message === 'string') {
          message = record.message;
        }
      }

      response.status(status).json({
        error: {
          code,
          message,
          ...(details ? { details } : {}),
          requestId,
        },
      });
      return;
    }

    // Never expose internal error details, stack traces, or DB errors to clients
    const requestPath = request.url?.split('?')[0];
    // Database errors can contain input values. Keep questionnaire content out of runtime logs.
    const errMessage = /\/anamnesis\/?$/.test(requestPath ?? '')
      ? 'Anamnesis request failed.'
      : exception instanceof Error
        ? exception.message
        : 'Unknown error';
    this.logger.error(
      JSON.stringify({
        event: 'unhandled_exception',
        requestId,
        path: requestPath,
        method: request.method,
        errorName: exception instanceof Error ? exception.name : typeof exception,
        message: errMessage,
      }),
    );

    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      error: {
        code: ErrorCode.INTERNAL_ERROR,
        message: 'An unexpected internal error occurred.',
        requestId,
      },
    });
  }

  private mapStatusToCode(status: number): string {
    switch (status) {
      case HttpStatus.BAD_REQUEST:
        return ErrorCode.VALIDATION_ERROR;
      case HttpStatus.UNAUTHORIZED:
        return ErrorCode.UNAUTHORIZED;
      case HttpStatus.FORBIDDEN:
        return ErrorCode.FORBIDDEN;
      case HttpStatus.NOT_FOUND:
        return ErrorCode.NOT_FOUND;
      case HttpStatus.CONFLICT:
        return ErrorCode.IDEMPOTENCY_CONFLICT;
      case HttpStatus.PAYLOAD_TOO_LARGE:
        return ErrorCode.PAYLOAD_TOO_LARGE;
      case HttpStatus.TOO_MANY_REQUESTS:
        return ErrorCode.RATE_LIMIT_EXCEEDED;
      default:
        return ErrorCode.INTERNAL_ERROR;
    }
  }
}
