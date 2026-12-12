import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { AnamnesisModule } from './anamnesis/anamnesis.module';
import { AuthModule } from './auth/auth.module';
import { CalendarModule } from './calendar/calendar.module';
import { ChatModule } from './chat/chat.module';
import { JwtAuthGuard } from './common/auth/jwt-auth.guard';
import { RolesGuard } from './common/auth/roles.guard';
import { GlobalExceptionFilter } from './common/filters/http-exception.filter';
import { RequestLoggingMiddleware } from './common/middleware/request-id.middleware';
import { AppThrottlerGuard, type RateLimitRequestLike } from './common/throttler/app-throttler.guard';
import { type EnvConfig, validateEnv } from './config/env.schema';
import { DatabaseModule } from './database/database.module';
import { EmailModule } from './email/email.module';
import { ExercisesModule } from './exercises/exercises.module';
import { HealthMetricsModule } from './health-metrics/health-metrics.module';
import { HealthModule } from './health/health.module';
import { HistoryModule } from './history/history.module';
import { StravaModule } from './integrations/strava/strava.module';
import { MediaModule } from './media/media.module';
import { NotificationsModule } from './notifications/notifications.module';
import { RelationshipsModule } from './relationships/relationships.module';
import { RoutinesModule } from './routines/routines.module';
import { RunsModule } from './runs/runs.module';
import { SharingModule } from './sharing/sharing.module';
import { StudiosModule } from './studios/studios.module';
import { UsersModule } from './users/users.module';
import { WorkoutCompletionsModule } from './workout-completions/workout-completions.module';
import { WorkoutSessionsModule } from './workout-sessions/workout-sessions.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateEnv,
    }),
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService<EnvConfig, true>) => {
        const ipLimit = configService.get('THROTTLE_LIMIT', { infer: true });
        const userLimit =
          configService.get('USER_THROTTLE_LIMIT', { infer: true }) ?? Math.max(ipLimit, 300);
        return [
          {
            ttl: configService.get('THROTTLE_TTL_SECONDS', { infer: true }) * 1000,
            limit: (context) => {
              const req = context.switchToHttp().getRequest<RateLimitRequestLike>();
              return req.user?.id ? userLimit : ipLimit;
            },
          },
        ];
      },
    }),
    DatabaseModule,
    EmailModule,
    NotificationsModule,
    HealthModule,
    AuthModule,
    UsersModule,
    RelationshipsModule,
    StudiosModule,
    CalendarModule,
    WorkoutCompletionsModule,
    ExercisesModule,
    MediaModule,
    RoutinesModule,
    WorkoutSessionsModule,
    RunsModule,
    StravaModule,
    HistoryModule,
    SharingModule,
    ChatModule,
    HealthMetricsModule,
    AnamnesisModule,
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: AppThrottlerGuard,
    },
    {
      provide: APP_GUARD,
      useClass: RolesGuard,
    },
    {
      provide: APP_FILTER,
      useClass: GlobalExceptionFilter,
    },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestLoggingMiddleware).forRoutes('*');
  }
}
