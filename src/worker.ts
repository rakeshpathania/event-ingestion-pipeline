import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { configureApp } from './bootstrap';
import { loadConfig } from './config/config';
import { WorkerModule } from './worker.module';

async function bootstrap(): Promise<void> {
  const app = configureApp(await NestFactory.create(WorkerModule));
  const { workerMetricsPort, queue } = loadConfig();
  await app.listen(workerMetricsPort);
  Logger.log(`Worker consuming "${queue.name}" (concurrency ${queue.concurrency}); metrics on :${workerMetricsPort}`, 'Bootstrap');
}

void bootstrap();
