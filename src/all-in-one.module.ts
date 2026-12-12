import { Module } from '@nestjs/common';
import { AppModule } from './app.module';
import { WorkerModule } from './worker.module';

/**
 * The API and the worker in one process. Only for single-instance hosting, such as a
 * free demo where background workers aren't available. In production run them apart.
 */
@Module({ imports: [AppModule, WorkerModule] })
export class AllInOneModule {}
