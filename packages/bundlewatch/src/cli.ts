#!/usr/bin/env node

import { ArgumentError, parseCliArgs, UPDATE_MAX_SIZES } from './args.ts';
import { ValidationError } from './errors.ts';
import bundlewatch from './index.ts';
import { loadConfig } from './load-config.ts';
import { logger, paint } from './logger.ts';
import { printReport } from './print-report.ts';
import { updateMaxSizes } from './update-max-sizes.ts';
import { VERSION } from './version.ts';

const HELP = `Usage: bundlewatch [options] <filePathGlobs ...>
       bundlewatch ${UPDATE_MAX_SIZES} [--write] [--headroom <size>] [--config <path>]

Options:
  --config [configFilePath]    file to read instead of automatic configuration discovery
  --max-size [maxSize]         maximum size threshold (e.g. 3kb)
  --compression [compression]  specify which compression algorithm to use
  --normalize [regex]          normalize filenames via regex, any match will be removed
  --no-compare                 check size limits without comparing with a baseline
  --report-json <path>         write size results to a new JSON file
  -V, --version                output the version number
  -h, --help                   output usage information

Commands:
  ${UPDATE_MAX_SIZES}             raise exceeded maxSize values to fit the files already built

  Examples:

   Find bundlewatch.config.* or fall back to package.json
     $ bundlewatch

   Read configuration from a specific file
     $ bundlewatch --config internals/bundlewatch.config.mjs

   Use command line
     $ bundlewatch --max-size 100KB ./src/*.js /lib/*.js

   Check size limits without comparing with a baseline
     $ bundlewatch --no-compare

   Raise exceeded maxSize values in the configuration file
     $ bundlewatch ${UPDATE_MAX_SIZES} --write
`;

const main = async (argv: string[]): Promise<number> => {
  // Only as the first argument: `./update-max-sizes` or `-- update-max-sizes`
  // still checks a file with that name.
  if (argv[0] === UPDATE_MAX_SIZES) return updateMaxSizes(argv.slice(1));

  const { values, positionals } = parseCliArgs(argv);

  if (values.help) {
    logger.log(HELP);
    return 0;
  }
  if (values.version) {
    logger.log(VERSION);
    return 0;
  }

  const loaded = await loadConfig({
    globs: positionals,
    config: values.config,
    maxSize: values['max-size'],
    compression: values.compression,
    normalize: values.normalize,
  });
  // Unlike the other options, --no-compare applies to every configuration source.
  const config = values.compare === false ? { ...loaded, compare: false } : loaded;

  if (!config.files || config.files.length === 0) {
    logger.error(`Configuration missing:
    Run ${paint('italic', 'bundlewatch --help')} for examples and options
    Documentation available at: https://bundlewatch.io/`);
    return 1;
  }

  return printReport(await bundlewatch(config, { reportJson: values['report-json'] }));
};

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  if (error instanceof ValidationError) {
    logger.fatal(error.message);
  } else if (error instanceof ArgumentError) {
    logger.error(`${error.message}\n    Run ${error.helpCommand} for usage`);
  } else {
    logger.fatal('Uncaught exception', error);
  }
  process.exitCode = 1;
}
