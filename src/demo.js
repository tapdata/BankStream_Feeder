require('dotenv').config();
const { performance } = require('node:perf_hooks');
const { withLoading } = require('./loading');
const { getExecutionMode } = require('./execution-mode');
const { parseRealtimeArgs, helpText } = require('./cli');

async function main() {
  const mode = process.argv[2] || 'realtime';
  if (!['realtime', 'dry-run'].includes(mode)) throw new Error('Usage: npm run realtime -- [options]');
  if (mode === 'dry-run' && process.argv.length > 3) throw new Error('Usage: npm run dry-run');
  const realtimeOptions = mode === 'realtime' ? parseRealtimeArgs(process.argv.slice(3)) : null;
  if (realtimeOptions?.help) { console.log(helpText); return; }
  if (getExecutionMode() === 'remote') {
    if (mode === 'dry-run') {
      const { db2Label, databaseColumnWidth, dryRunLoading, supportsColor, printSummary, elapsed } = require('./dry-run');
      const startedAt = performance.now();
      let result;
      try {
        result = await dryRunLoading('Checking remote database connectivity...', () => require('./remote-client').createRemoteClient().execute('dryRun'));
      } catch (error) {
        printSummary(false, elapsed(startedAt), 'Remote request time');
        throw error;
      }
      const duration = elapsed(startedAt);
      for (const line of result.output) {
        const isError = line.stream === 'stderr';
        const stream = isError ? process.stderr : process.stdout;
        let text = line.text.replace(/\x1b\[[0-9;]*m/g, '');
        if (text === 'Result: All database connectivity checks passed.' || text === 'No data was changed.') continue;
        text = text.replace(/^(Oracle|Db2 for i(?: \(AS400\))?) close: FAILED \((.*)\)$/is, '  [FAIL] $1 Close failed: $2');
        text = text.replace(/^(  \[(?:PASS|FAIL)\] )(Oracle|Db2 for i(?: \(AS400\))?) +/i,
          (_match, prefix, label) => `${prefix}${(label.toLowerCase() === 'oracle' ? 'Oracle' : db2Label).padEnd(databaseColumnWidth)} `);
        if (text && supportsColor(stream)) {
          const color = isError || /\[FAIL\]|FAILED/.test(text) ? '31'
            : /\[PASS\]|connection: OK|^Result:.*passed/.test(text) ? '1;32'
            : /^BankStream/.test(text) ? '1;36' : '90';
          text = `\x1b[${color}m${text}\x1b[0m`;
        }
        (isError ? console.error : console.log)(text);
      }
      printSummary(result.passed, duration, 'Remote request time');
      if (!result.passed) process.exitCode = 1;
      return;
    }
    const { help, ...options } = realtimeOptions;
    process.exitCode = await require('./remote-realtime').runRemoteRealtime({ client: require('./remote-client').createRemoteClient(), options, loading: withLoading });
    return;
  }
  const { config, validate: validateConfig } = require('./config');
  const { connect, connectDb2, connectOracle } = require('./db');
  const { createRealtimeService } = require('./realtime');
  validateConfig(mode);
  if (mode === 'dry-run') {
    await require('./dry-run').dryRun({ connectOracle: () => connectOracle(config), connectDb2: () => connectDb2(config), cli: true });
    return;
  }
  const {db2,oracle}=await withLoading('Connecting to Db2 and Oracle for the realtime workload...', () => connect(config));
  const controller = new AbortController();
  const stop=()=>controller.abort();
  process.once('SIGINT',stop); process.once('SIGTERM',stop);
  try {
    await createRealtimeService(config,{signal:controller.signal, loading: withLoading}).realtime(db2,oracle,realtimeOptions);
  } finally {
    process.removeListener('SIGINT',stop); process.removeListener('SIGTERM',stop);
    try{await withLoading('Closing Db2 connection...', () => db2.close());}finally{await withLoading('Closing Oracle connection...', () => oracle.close());}
  }
}
main().catch(e=>{ console.error(`BankStream failed: ${e.message}`); process.exitCode=1; });
