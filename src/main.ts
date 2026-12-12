import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AllInOneModule } from './all-in-one.module';
import { AppModule } from './app.module';
import { configureApp } from './bootstrap';
import { loadConfig } from './config/config';

async function bootstrap(): Promise<void> {
  // RUN_WORKER_IN_API=true also runs the queue worker in this process (single-instance demo hosting).
  const allInOne = process.env.RUN_WORKER_IN_API === 'true';
  const app = configureApp(await NestFactory.create(allInOne ? AllInOneModule : AppModule, { bodyParser: true }));
  const { port } = loadConfig();
  await app.listen(port);
  Logger.log(`API listening on :${port}${allInOne ? ' (worker running in this process)' : ''}`, 'Bootstrap');
}

void bootstrap();
