const { performance } = require('node:perf_hooks');
const { withLoading } = require('./loading');

const db2Label = 'DB2 for i (AS400)';
const databaseColumnWidth = db2Label.length + 1;

function supportsColor(stream) {
  return stream.isTTY && process.env.TERM !== 'dumb' && !('NO_COLOR' in process.env) && process.env.FORCE_COLOR !== '0';
}

function dryRunLoading(message, action) {
  if (!supportsColor(process.stderr)) {
    process.stderr.write(message + '\n');
    return action();
  }
  return withLoading(message, action);
}

function elapsed(startedAt) {
  return `${(performance.now() - startedAt).toFixed(1)} ms`;
}

function printSummary(passed, duration, timingLabel = 'Total time') {
  const stream = passed ? process.stdout : process.stderr;
  const outcome = passed ? 'All database connectivity checks passed.' : 'Database connectivity check failed.';
  const message = `Result: ${outcome} ${timingLabel}: ${duration}.`;
  stream.write((supportsColor(stream) ? `\x1b[${passed ? '1;32' : '1;31'}m${message}\x1b[0m` : message) + '\n');
  process.stdout.write('No data was changed.\n');
}

async function dryRun({ connectOracle, connectDb2, log = console.log, errorLog = console.error, formatError = error => error.message, cli = false, loading = cli ? dryRunLoading : (_message, action) => action() }) {
  const startedAt = performance.now();
  let failed = false;
  const color = (code, text, stream = process.stdout) =>
    supportsColor(stream) ? `\x1b[${code}m${text}\x1b[0m` : text;
  log('');
  log(color('1;36', 'BankStream | Database Connectivity Check'));
  log(color('90', '---------------------------------------'));
  log(color('90', 'Mode: Dry run (read-only)'));
  log('');
  for (const [label, connect, check] of [
    ['Oracle', connectOracle, connection => connection.execute('SELECT 1 FROM DUAL')],
    [db2Label, connectDb2, connection => connection.query('SELECT 1 FROM SYSIBM.SYSDUMMY1')]
  ]) {
    const paddedLabel = label.padEnd(databaseColumnWidth);
    const checkStartedAt = performance.now();
    let connection;
    try {
      await loading('Checking ' + label + ' connectivity...', async () => {
        connection = await connect();
        await check(connection);
      });
      const duration = cli ? ` (${elapsed(checkStartedAt)})` : '';
      log(`  ${color('1;32', '[PASS]')} ${color('1', paddedLabel)} Connection and query verified${duration}`);
    } catch (error) {
      failed = true;
      const duration = cli ? ` (${elapsed(checkStartedAt)})` : '';
      errorLog(color('31', `  [FAIL] ${paddedLabel} ${formatError(error)}${duration}`, process.stderr));
    } finally {
      if (connection) {
        const closeStartedAt = performance.now();
        try { await loading('Closing ' + label + ' connection...', () => connection.close()); } catch (error) {
          failed = true;
          const message = cli ? `  [FAIL] ${paddedLabel} Close failed: ${formatError(error)} (${elapsed(closeStartedAt)})`
            : `${label} close: FAILED (${formatError(error)})`;
          errorLog(color('31', message, process.stderr));
        }
      }
    }
  }
  log('');
  if (cli) printSummary(!failed, elapsed(startedAt));
  if (failed) throw new Error('One or more database connectivity checks failed');
  if (cli) return;
  log(color('1;32', 'Result: All database connectivity checks passed.'));
  log(color('90', 'No data was changed.'));
  log('');
}

module.exports = { dryRun, db2Label, databaseColumnWidth, dryRunLoading, supportsColor, printSummary, elapsed };
