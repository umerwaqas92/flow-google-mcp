#!/usr/bin/env node
import { VERSION, OUTPUT_DIR } from './config.js';
import { FlowError } from './errors.js';
import { bridgeClient, ensureBridge } from './ext-client.js';

const HELP = `Google Flow CLI + MCP bridge (unofficial)  v${VERSION}

USAGE
  flow <command> [arguments] [options]

MEDIA COMMANDS
  flow status                               Check bridge, extension, Flow tab, account and credits
  flow credits                              Show the current Flow credit balance
  flow projects [--limit N]                 List Flow projects
  flow create-project <title>               Create an empty Flow project
  flow media <project_id>                   List items and media in a project
  flow image <prompt>                       Generate image(s) in Flow's manual composer (0 credits)
      [--project ID] [--new-project] [--aspect 16:9] [--model nano3|nano2|nano2-lite]
      [--thinking low|medium|high] [--count 1-4] [--out PATH] [--timeout-ms MS]
      Reuses the Flow project open in your Flow tab (otherwise saved default/newest project);
      creates a project only when none exists or with --new-project.
  flow video <prompt>                       Generate a video (text-to-video, or image-to-video with --image)
      [--image PATH] [--project ID] [--new-project] [--type ingredients|frames]
      [--aspect 16:9|9:16] [--model veo-lite|omni] [--resolution 360p|720p]
      [--duration SECONDS] [--length SECONDS] [--count 1-4] [--max-credits N]
      [--out PATH] [--timeout-ms MS]
      Reuses the Flow project open in your Flow tab (otherwise saved default/newest project);
      creates a project only when none exists or with --new-project.
      SPENDS FLOW CREDITS (defaults: Veo 3.1 Lite, 720p, 8s, 16:9, x1 ≈ 10 credits)
      Omni 1.2 Flash supports 360p/720p and Length 3-15s (15s 360p x1 ≈ 20 credits);
      Veo 3.1 Lite is fixed at 720p 8s. --image uploads a local image: with --type frames
      it becomes the Start frame; with --type ingredients it is attached via the "+" (Add
      ingredients) picker as a reference image. With --image and no --type, frames is used.
  flow edit-image <prompt> --image PATH     Edit a local image with Flow Agent (0 credits, image quota)
      [--max-credits N] [--out PATH] [--timeout-ms MS]
  flow edit-video <prompt> --video PATH     Edit a local video with Flow Agent (SPENDS CREDITS, agent picks model)
      [--max-credits N] [--out PATH] [--timeout-ms MS]   (default cap 50 credits; agent approval is automatic)
  flow extend-video <prompt> --video PATH   Extend a local video with Flow Agent (SPENDS CREDITS)
      [--max-credits N] [--out PATH] [--timeout-ms MS]   (default cap 50 credits; agent approval is automatic)
  flow download <media_id>                  Download a Flow media item by mediaId
      [--kind image|video] [--out PATH]

BRIDGE COMMANDS
  flow bridge                               Run the local bridge in the foreground (Ctrl+C to stop)
  flow bridge --status                      Show bridge status
  flow bridge stop                          Stop a background bridge

GLOBAL OPTIONS
  --json            Print machine-readable JSON
  --out PATH        Output file (single result) or directory (multiple results)
  -h, --help        Show help
  -v, --version     Show version

Default output folder: ${OUTPUT_DIR}

SETUP
  1. Load the unpacked extension from flow-google-mcp/extension in Chrome:
     chrome://extensions -> enable Developer mode -> Load unpacked -> choose the extension folder.
  2. Keep Chrome open and signed in at https://flow.google.com/.
  3. Run "flow status". The CLI starts the local bridge automatically.

Examples
  flow image "A minimalist watercolor paper boat on a calm lake at sunrise" --aspect 16:9 --count 1
  flow video "Slow cinematic drone shot over a misty pine forest at sunrise" --model veo-lite --max-credits 12
  flow video "The paper boat gently rocks as ripples spread" --image ./boat.jpg --model veo-lite
  flow video "The camera pushes in as rain streams down the window" --type ingredients --image ./nook.jpg --model omni --resolution 360p --duration 15
  flow edit-video "Make the colors warmer and add a gentle film grain" --video ./clip.mp4
`;

const ALIASES = { '-h': 'help', '-v': 'version', '-o': 'out' };

function parseArgv(argv) {
  const positional = [];
  const options = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') { positional.push(...argv.slice(i + 1)); break; }
    if (arg.startsWith('-') && arg !== '-') {
      const eq = arg.indexOf('=');
      let key = arg.startsWith('--') ? arg.slice(2, eq === -1 ? undefined : eq) : arg.slice(1, eq === -1 ? undefined : eq);
      key = ALIASES[key] || key;
      if (key === 'json' || key === 'help' || key === 'version' || key === 'fg' || key === 'foreground' || key === 'new-project') {
        options[key] = true;
        continue;
      }
      let value;
      if (eq !== -1) value = arg.slice(eq + 1);
      else if (i + 1 < argv.length && !(argv[i + 1].startsWith('--') && argv[i + 1].length > 2)) value = argv[++i];
      else value = true;
      options[key] = value;
    } else {
      positional.push(arg);
    }
  }
  return { positional, options };
}

function optNumber(opts, key) {
  if (opts[key] === undefined) return undefined;
  const n = Number(opts[key]);
  if (!Number.isFinite(n)) throw new FlowError(`--${key} must be a number.`, { code: 'BAD_ARGUMENT' });
  return n;
}

function requireOpt(opts, key) {
  const v = opts[key];
  if (typeof v !== 'string' || !v) throw new FlowError(`--${key} is required for this command.`, { code: 'BAD_ARGUMENT' });
  return v;
}

function printJson(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function printHuman(tool, result) {
  if (tool === 'status') {
    const ext = result.extension || {};
    console.log(`Extension:  ${result.extension ? 'connected' : 'not connected'}${ext.version ? ` (v${ext.version})` : ''}`);
    if (result.worker) console.log(`Worker tab: ${result.worker.url}`);
    if (result.account?.email) console.log(`Account:    ${result.account.email}`);
    if (result.credits !== null && result.credits !== undefined) console.log(`Credits:    ${result.credits}`);
    if (result.ok) {
      console.log('Status:     ready');
    } else {
      console.log(`Status:     ${result.loginRequired ? 'sign-in required' : 'not ready'}`);
      if (result.message) console.log(`Detail:     ${result.message}`);
      if (result.hint) console.log(`Hint:       ${result.hint}`);
    }
    return;
  }
  if (tool === 'credits') { console.log(`${result.credits} credits`); return; }
  if (tool === 'projects') {
    if (!result.projects.length) { console.log('No projects found.'); return; }
    for (const p of result.projects) {
      console.log(`${p.id}  ${p.updatedAt ? p.updatedAt.slice(0, 16).replace('T', ' ') : '—'}  ${p.title || '(untitled)'}`);
    }
    if (result.nextPageToken) console.log(`\nNext page token: ${result.nextPageToken}`);
    return;
  }
  if (tool === 'project_media') {
    if (!result.items.length) console.log('No items in this project.');
    for (const item of result.items) {
      const tags = [item.kind, item.dims ? item.dims.join('x') : null, item.ready ? null : 'processing'].filter(Boolean).join(', ');
      console.log(`${item.mediaId}  ${tags ? `[${tags}] ` : ''}${item.caption || ''}`);
    }
    const extra = result.media.filter((m) => !result.items.some((i) => i.mediaId === m.mediaId));
    if (extra.length) {
      console.log('\nOther media:');
      for (const m of extra) console.log(`${m.mediaId}  [${m.kind}${m.dims ? `, ${m.dims.join('x')}` : ''}] ${m.caption || m.prompt || ''}`.trim());
    }
    return;
  }
  if (tool === 'create_project' || tool === 'createProject') {
    console.log(`Created project ${result.id} — ${result.title}`); return;
  }
  if (tool === 'download_media') {
    console.log(`Saved ${result.path} (${result.bytes} bytes, ${result.kind})`); return;
  }
  if (result && Array.isArray(result.files)) {
    console.log(`Saved ${result.files.length} file(s) to disk:`);
    for (const f of result.files) {
      const dims = f.dims ? `, ${f.dims.join('x')}` : '';
      console.log(`  ${f.path} (${f.bytes} bytes, ${f.kind}${dims})`);
    }
    console.log(`Project: ${result.projectId}${result.projectTitle ? ` (${result.projectTitle})` : ''}${result.projectSource ? ` [${result.projectSource}]` : ''}`);
    if (typeof result.creditsSpent === 'number') {
      console.log(`Credits spent: ${result.creditsSpent}${typeof result.creditsAfter === 'number' ? ` (balance now ${result.creditsAfter})` : ''}`);
    }
    if (result.estimatedCredits !== null && result.estimatedCredits !== undefined) console.log(`Flow estimate: ${result.estimatedCredits} credits`);
    if (result.warning) console.log(`Warning: ${result.warning}`);
    return;
  }
  printJson(result);
}

function printError(tool, error) {
  const flowError = error instanceof FlowError;
  console.error(`Error${flowError ? ` [${error.code}]` : ''}: ${error?.message || String(error)}`);
  if (flowError && error.hint) console.error(`Hint: ${error.hint}`);
  if (flowError && error.details !== undefined) {
    let text;
    try { text = JSON.stringify(error.details); } catch { text = String(error.details); }
    if (text && text !== '{}') console.error(`Details: ${text.length > 1800 ? `${text.slice(0, 1800)}…` : text}`);
  }
  if (tool === 'bridge') { /* bridge errors already printed */ }
}

async function runTool(tool, args, { json }) {
  await ensureBridge();
  const result = await bridgeClient.call(tool, args);
  if (json) printJson(result); else printHuman(tool, result);
  return result;
}

async function main() {
  const raw = process.argv.slice(2);
  if (!raw.length) { console.log(HELP); return 0; }
  const { positional, options } = parseArgv(raw);
  const command = positional[0];
  const rest = positional.slice(1);
  const json = options.json === true;

  if (options.help || command === 'help') {
    if (command && command !== 'help' && options.help) {
      console.log(HELP);
    } else {
      console.log(HELP);
    }
    return 0;
  }
  if (options.version || command === 'version') { console.log(VERSION); return 0; }

  if (command === 'bridge') {
    if (options.status || rest[0] === 'status') {
      const health = await bridgeClient.health(2000);
      if (!health) { console.error('Flow bridge is not running.'); return 1; }
      if (json) printJson(health);
      else {
        console.log(`Bridge: http://127.0.0.1:${health.port} (v${health.version})`);
        console.log(`Extension: ${health.extensionConnected ? `connected${health.extension?.version ? ` (v${health.extension.version})` : ''}` : 'not connected'}`);
      }
      return 0;
    }
    if (rest[0] === 'stop') {
      const res = await bridgeClient.shutdown();
      if (!res) { console.error('Flow bridge is not running.'); return 1; }
      console.log('Flow bridge stopped.');
      return 0;
    }
    const existing = await bridgeClient.health(1200);
    if (existing?.ok) {
      console.log(`Flow bridge is already running on http://127.0.0.1:${existing.port} (use "flow bridge stop" to stop it).`);
      return 0;
    }
    await import('./bridge.js');
    return null; // keep process alive via bridge server
  }

  let tool;
  let args = {};
  switch (command) {
    case 'status': tool = 'status'; break;
    case 'credits': tool = 'credits'; break;
    case 'projects':
      tool = 'projects';
      args = { limit: optNumber(options, 'limit'), page_token: typeof options['page-token'] === 'string' ? options['page-token'] : undefined };
      break;
    case 'create-project':
      tool = 'create_project';
      args = { title: rest.join(' ').trim() };
      if (!args.title) throw new FlowError('A project title is required.', { code: 'BAD_ARGUMENT' });
      break;
    case 'media':
      tool = 'project_media';
      args = { project_id: rest[0] };
      if (!args.project_id) throw new FlowError('Usage: flow media <project_id>', { code: 'BAD_ARGUMENT' });
      break;
    case 'download':
      tool = 'download_media';
      args = {
        media_id: rest[0],
        out: typeof options.out === 'string' ? options.out : undefined,
        kind: typeof options.kind === 'string' ? options.kind : undefined,
      };
      if (!args.media_id) throw new FlowError('Usage: flow download <media_id> [--out PATH]', { code: 'BAD_ARGUMENT' });
      break;
    case 'image':
      tool = 'generate_image';
      args = {
        prompt: rest.join(' ').trim(),
        project_id: strOpt(options, 'project'),
        new_project: options['new-project'] === true ? true : undefined,
        aspect: strOpt(options, 'aspect'),
        model: strOpt(options, 'model'),
        thinking: strOpt(options, 'thinking'),
        count: optNumber(options, 'count'),
        out: strOpt(options, 'out'),
        timeout_ms: optNumber(options, 'timeout-ms'),
      };
      if (!args.prompt) throw new FlowError('Usage: flow image <prompt> [options]', { code: 'BAD_ARGUMENT' });
      break;
    case 'video':
      tool = 'generate_video';
      args = {
        prompt: rest.join(' ').trim(),
        image_path: strOpt(options, 'image'),
        project_id: strOpt(options, 'project'),
        new_project: options['new-project'] === true ? true : undefined,
        video_type: strOpt(options, 'type') ?? strOpt(options, 'video-type'),
        aspect: strOpt(options, 'aspect'),
        model: strOpt(options, 'model'),
        resolution: strOpt(options, 'resolution'),
        duration_seconds: optNumber(options, 'duration') ?? optNumber(options, 'length'),
        count: optNumber(options, 'count'),
        max_credits: optNumber(options, 'max-credits'),
        out: strOpt(options, 'out'),
        timeout_ms: optNumber(options, 'timeout-ms'),
      };
      if (!args.prompt) throw new FlowError('Usage: flow video <prompt> [--image PATH] [options]', { code: 'BAD_ARGUMENT' });
      break;
    case 'edit-image':
      tool = 'edit_image';
      args = {
        prompt: rest.join(' ').trim(),
        file: requireOpt(options, 'image'),
        max_credits: optNumber(options, 'max-credits'),
        out: strOpt(options, 'out'),
        timeout_ms: optNumber(options, 'timeout-ms'),
      };
      if (!args.prompt) throw new FlowError('Usage: flow edit-image <prompt> --image PATH', { code: 'BAD_ARGUMENT' });
      break;
    case 'edit-video':
      tool = 'edit_video';
      args = {
        prompt: rest.join(' ').trim(),
        file: requireOpt(options, 'video'),
        max_credits: optNumber(options, 'max-credits'),
        out: strOpt(options, 'out'),
        timeout_ms: optNumber(options, 'timeout-ms'),
      };
      if (!args.prompt) throw new FlowError('Usage: flow edit-video <prompt> --video PATH', { code: 'BAD_ARGUMENT' });
      break;
    case 'extend-video':
      tool = 'extend_video';
      args = {
        prompt: rest.join(' ').trim(),
        file: requireOpt(options, 'video'),
        max_credits: optNumber(options, 'max-credits'),
        out: strOpt(options, 'out'),
        timeout_ms: optNumber(options, 'timeout-ms'),
      };
      if (!args.prompt) throw new FlowError('Usage: flow extend-video <prompt> --video PATH', { code: 'BAD_ARGUMENT' });
      break;
    default:
      console.error(`Unknown command: ${command}\n`);
      console.error(HELP);
      return 2;
  }

  // Drop undefined values so tools see simple objects.
  args = Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined));
  try {
    const result = await runTool(tool, args, { json });
    if (tool === 'status' && result && result.ok === false) return 1;
    return 0;
  } catch (error) {
    if (json) printJson({ ok: false, error: error instanceof FlowError ? error.toJSON() : { code: 'FLOW_ERROR', message: error?.message || String(error) } });
    else printError(tool, error);
    return 1;
  }
}

function strOpt(options, key) {
  const v = options[key];
  if (v === undefined) return undefined;
  if (v === true) throw new FlowError(`--${key} needs a value.`, { code: 'BAD_ARGUMENT' });
  return String(v);
}

main()
  .then((code) => { if (typeof code === 'number') process.exitCode = code; })
  .catch((error) => {
    printError(null, error);
    process.exitCode = 1;
  });
