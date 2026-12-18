import { type FileResult, STATUSES } from '@bundlewatch/core';

import type { BundlewatchResult } from './index.ts';
import { logger, paint } from './logger.ts';

const printResults = (fullResults: FileResult[]): void => {
  logger.log('');
  for (const result of fullResults) {
    const filePath = `${paint('italic', result.filePath)}:`;
    if (result.error) {
      logger.log(`${paint('red', 'ERROR')} ${filePath} ${result.error}`);
    } else if (result.status === STATUSES.FAIL) {
      logger.log(`${paint('redBright', 'FAIL')} ${filePath} ${result.message}`);
    } else if (result.status === STATUSES.WARN) {
      logger.log(`${paint('yellowBright', 'WARN')} ${filePath} ${result.message}`);
    } else {
      logger.log(`${paint('greenBright', 'PASS')} ${filePath} ${result.message}`);
    }
  }
  logger.log('');
};

export const printReport = (results: BundlewatchResult): number => {
  if (results.url) {
    logger.log('');
    logger.log(`${paint('cyanBright', 'Result breakdown at:')} ${results.url}`);
  }
  printResults(results.fullResults);

  if (results.status === STATUSES.FAIL) {
    logger.log(paint('redBright', 'bundlewatch FAIL'));
    logger.log(results.summary);
    logger.log('');
    return 1;
  }
  if (results.status === STATUSES.WARN) {
    logger.log(paint('redBright', 'bundlewatch WARN'));
    logger.log(results.summary);
    logger.log('');
    return 0;
  }
  logger.log(paint('greenBright', 'bundlewatch PASS'));
  logger.log(results.summary);
  logger.log('');
  return 0;
};
