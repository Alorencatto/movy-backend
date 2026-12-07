import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';

async function exportOpenApi(): Promise<void> {
  const app = await NestFactory.create(AppModule, { logger: false });
  const document = configureApp(app);
  const outputPath = path.resolve(__dirname, '..', 'openapi.json');
  await writeFile(outputPath, JSON.stringify(document, null, 2) + '\n', 'utf8');
  await app.close();
  console.log(`Exported OpenAPI specification to ${outputPath}`);
}

exportOpenApi().catch((error) => {
  console.error('Failed to export OpenAPI specification:', error);
  process.exit(1);
});
