'use strict';

const { loadConfig } = require('./config');
const { WebhookDatabase } = require('./database');
const { DeliveryWorker } = require('./worker');

const config = loadConfig();
const database = new WebhookDatabase(config.databasePath);
const worker = new DeliveryWorker(database, config);
worker.start();
console.log(`Webhook 投递工作器已启动，并发数：${config.workerConcurrency}`);

const shutdown = () => {
  worker.stop();
  database.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
