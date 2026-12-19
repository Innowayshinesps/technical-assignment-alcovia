import { createApp } from "./http/app.js";
import { buildStore, loadConfig } from "./bootstrap.js";

const config = loadConfig();
const store = buildStore(config);
const app = createApp(store, { quiet: config.quiet });

const server = app.listen(config.port, () => {
  console.log(
    JSON.stringify({
      t: "listening",
      port: config.port,
      now: store.now.toISOString(),
      actions_log: config.actionLogPath,
      data_quality_notes: store.quality.length,
    }),
  );
  if (!config.quiet) for (const q of store.quality) console.log(JSON.stringify({ t: "data_quality", note: q }));
});

const shutdown = () => server.close(() => process.exit(0));
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
