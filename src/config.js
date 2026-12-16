import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function readVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
    return pkg.version || '0.0.0';
  } catch {
    return '0.0.0';
  }
}

export const VERSION = readVersion();
export const HOST = '127.0.0.1';
export const PORT = Number(process.env.FLOW_MCP_PORT || 17346);
export const BRIDGE_URL = `http://${HOST}:${PORT}`;
export const WS_PATH = '/ext';
export const HOME_DIR = process.env.FLOW_MCP_HOME || path.join(os.homedir(), '.flow-mcp');
export const OUTPUT_DIR = process.env.FLOW_OUTPUT_DIR || path.join(os.homedir(), 'Downloads', 'flow-mcp');
export const FLOW_ORIGIN = 'https://flow.google.com';
export const RPC_PATH = '/_/AiSandboxAngularFrontend/data/batchexecute';
export const EXTENSION_WS_URL = `ws://${HOST}:${PORT}${WS_PATH}`;

export const TIMEOUTS = {
  rpc: 45_000,
  extDefault: 45_000,
  navReady: 30_000,
  uiReady: 25_000,
  upload: 120_000,
  image: 180_000,
  editImage: 240_000,
  video: 600_000,
  editVideo: 600_000,
};
