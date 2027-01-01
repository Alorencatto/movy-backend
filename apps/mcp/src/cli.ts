#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createInterface } from 'node:readline/promises';
import { stdin, stderr, stdout } from 'node:process';
import { SessionManager } from './auth/session-manager';
import { runDoctor } from './doctor';
import { createMovyMcpServer } from './server';
import { createStderrLogger } from './utils/logger';

async function promptText(question: string): Promise<string> {
  const rl = createInterface({ input: stdin, output: stderr });
  try {
    const answer = await rl.question(question);
    return answer.trim();
  } finally {
    rl.close();
  }
}

async function promptHidden(question: string): Promise<string> {
  if (!stdin.isTTY) {
    return promptText(question);
  }
  stderr.write(question);
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding('utf8');

  return new Promise<string>((resolve, reject) => {
    let value = '';
    const onData = (chunk: string) => {
      if (chunk === '\r' || chunk === '\n') {
        cleanup();
        stderr.write('\n');
        resolve(value);
      } else if (chunk === '\u0003') {
        cleanup();
        stderr.write('\n');
        reject(new Error('Cancelado pelo usuário.'));
      } else if (chunk === '\u007f' || chunk === '\b') {
        value = value.slice(0, -1);
      } else {
        value += chunk;
      }
    };
    const cleanup = () => {
      stdin.off('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
    };
    stdin.on('data', onData);
  });
}

async function runLogin(sessionManager: SessionManager): Promise<void> {
  const email = process.env.MOVY_EMAIL?.trim() || (await promptText('E-mail do personal: '));
  const password = process.env.MOVY_PASSWORD || (await promptHidden('Senha: '));
  delete process.env.MOVY_PASSWORD;

  if (!email || !password) {
    stderr.write('E-mail e senha são obrigatórios.\n');
    process.exitCode = 1;
    return;
  }

  const user = await sessionManager.login(email, password);
  stdout.write(
    `Conectado como ${user.name ?? user.email} (${user.email}) — papéis: ${user.roles.join(', ')}\n`,
  );
  stdout.write(
    'Sessão salva no cofre local (apenas refresh token criptografado; senha não gravada).\n',
  );
}

async function runLogout(sessionManager: SessionManager): Promise<void> {
  const result = await sessionManager.logout();
  if (result.hadSession) {
    stdout.write('Sessão MCP encerrada na API e removida do cofre local (painel e app preservados).\n');
  } else {
    stdout.write('Nenhuma sessão MCP local ativa.\n');
  }
}

async function runStatus(sessionManager: SessionManager): Promise<void> {
  const status = await sessionManager.getStatus();
  stdout.write(`${JSON.stringify(status, null, 2)}\n`);
}

async function runDoctorCli(sessionManager: SessionManager): Promise<void> {
  const report = await runDoctor({ sessionManager });
  stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (!report.ok) {
    process.exitCode = 1;
  }
}

async function runServer(sessionManager: SessionManager): Promise<void> {
  const logger = createStderrLogger();
  const oneTimeEmail = process.env.MOVY_EMAIL?.trim();
  const oneTimePassword = process.env.MOVY_PASSWORD;
  // Never keep password in process.env after reading it for one-time login.
  delete process.env.MOVY_PASSWORD;

  await sessionManager.connect(
    oneTimeEmail && oneTimePassword
      ? { email: oneTimeEmail, password: oneTimePassword }
      : undefined,
  );

  const runtime = createMovyMcpServer({
    sessionManager,
    logger,
  });

  const transport = new StdioServerTransport();
  await runtime.server.connect(transport);
  logger.info('mcp.server_started', {
    apiBaseUrl: sessionManager.apiBaseUrl,
    toolCount: runtime.tools.length,
  });
}

async function main(): Promise<void> {
  const command = process.argv[2] ?? 'serve';
  const sessionManager = new SessionManager();

  if (command === 'login') {
    await runLogin(sessionManager);
    return;
  }
  if (command === 'logout') {
    await runLogout(sessionManager);
    return;
  }
  if (command === 'status') {
    await runStatus(sessionManager);
    return;
  }
  if (command === 'doctor') {
    await runDoctorCli(sessionManager);
    return;
  }
  if (command === 'serve' || command === 'start') {
    await runServer(sessionManager);
    return;
  }

  stderr.write(
    `Comando desconhecido: ${command}\nUso: movy-mcp [serve|login|logout|status|doctor]\n`,
  );
  process.exitCode = 1;
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  stderr.write(`Erro: ${message}\n`);
  process.exitCode = 1;
});
