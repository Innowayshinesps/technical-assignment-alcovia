import { loadConfig, type Config } from "./config.js";
import { ActionLog } from "./data/action-log.js";
import { loadDataset } from "./data/loader.js";
import { Store } from "./data/store.js";

export function buildStore(config: Config): Store {
  return new Store(loadDataset(config.dataDir), new ActionLog(config.actionLogPath));
}

export { loadConfig };
