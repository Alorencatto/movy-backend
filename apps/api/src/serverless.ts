import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ExpressAdapter } from '@nestjs/platform-express';
import express, { type Express } from 'express';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';

let cachedServer: Express | null = null;

/**
 * Cached NestJS bootstrap for Vercel Node serverless (one warm instance per isolate).
 */
export async function getServer(): Promise<Express> {
  if (cachedServer) {
    return cachedServer;
  }

  const expressApp = express();
  const app = await NestFactory.create(AppModule, new ExpressAdapter(expressApp), {
    bufferLogs: true,
  });
  configureApp(app);
  app.enableShutdownHooks();
  await app.init();
  cachedServer = expressApp;
  return expressApp;
}
