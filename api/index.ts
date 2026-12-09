import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Express } from 'express';

type NestHandler = (req: IncomingMessage, res: ServerResponse) => void;

let ready: Promise<NestHandler> | null = null;

async function createHandler(): Promise<NestHandler> {
  // Built by `pnpm vercel-build` before the serverless function is bundled.
  // Nest emits CommonJS under apps/api/dist.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mod = require('../apps/api/dist/serverless') as {
    getServer: () => Promise<Express>;
  };
  const server = await mod.getServer();
  return (req, res) => {
    server(req, res);
  };
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (!ready) {
    ready = createHandler();
  }
  const nestHandler = await ready;
  nestHandler(req, res);
}
