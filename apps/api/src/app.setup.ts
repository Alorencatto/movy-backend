import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { EnvConfig } from './config/env.schema';

export function configureApp(app: INestApplication) {
  const configService = app.get(ConfigService<EnvConfig, true>);
  const corsOrigins = configService.get('CORS_ORIGINS', { infer: true });

  app.setGlobalPrefix('v1');

  app.enableCors({
    origin: corsOrigins,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id', 'X-Dev-User-Id'],
    exposedHeaders: ['X-Request-Id'],
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: {
        enableImplicitConversion: false,
      },
    }),
  );

  const swaggerConfig = new DocumentBuilder()
    .setTitle('Open Gym API')
    .setDescription(
      'Backend MVP for Open Gym (Personal Trainers, Linked Students & Solo Trainees). ' +
        'When AUTH_DISABLED=true (development only), protected routes do not require a Bearer token; ' +
        'use the X-Dev-User-Id header to impersonate an existing user.',
    )
    .setVersion('1.0.0')
    .addBearerAuth()
    .build();

  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('v1/docs', app, document);

  return document;
}
