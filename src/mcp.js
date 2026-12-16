#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { VERSION } from './config.js';
import { FlowError } from './errors.js';
import { bridgeClient, ensureBridge } from './ext-client.js';

const INSTRUCTIONS = `Google Flow MCP (unofficial) lets you create media on flow.google.com using the user's own signed-in Chrome session and Flow credits.

Before doing anything else, call flow_status. If the extension or worker tab is not connected or signed in, tell the user to load the extension from flow-google-mcp/extension in Chrome (chrome://extensions -> Developer mode -> Load unpacked) and keep Chrome open and signed in at https://flow.google.com/.

Tools:
- flow_status: check the bridge, extension, signed-in account and credits.
- flow_credits: read the current credit balance.
- flow_projects / flow_create_project / flow_project_media: browse projects and media.
- flow_generate_image: create an image in Flow's manual composer (0 credits; uses daily image quota).
- flow_generate_video: text-to-video, or image-to-video when image_path is given. SPENDS FLOW CREDITS. Mirrors Flow's own video settings: video_type (ingredients or frames), aspect (16:9/9:16), model (veo-lite or omni), resolution (360p or 720p), duration_seconds (Omni Length slider 3-15s; Veo fixed 8s), count (1-4). Defaults: Veo 3.1 Lite, 720p, 8s, 16:9, one clip (~10 credits). Omni 1.2 Flash supports 360p/720p and 3-15s (15s 360p x1 = 20 credits; shorter costs less). Pass max_credits to enforce a cap; if the user has not authorized spending, ask first.
- flow_edit_image: edit an uploaded image with Flow Agent (0 credits; uses image quota).
- flow_edit_video / flow_extend_video: upload a local video and let Flow Agent edit/extend it. SPENDS FLOW CREDITS and the final model is chosen by Flow Agent. Flow Agent's on-screen approval (e.g. "Generate 1 video, costing 24 credits?") is accepted automatically only when the quoted cost is within max_credits (default cap 50); otherwise the tool rejects it with CREDIT_LIMIT and spends nothing. Ask the user first and report estimatedCredits/creditsSpent.
- flow_download_media: download a generated media item by mediaId.

Generation project reuse: flow_generate_image and flow_generate_video reuse the Flow project already open in the user's Flow tab, else the saved default, else the newest project. They only create a new project when none exists, or when new_project=true is passed (or an explicit project_id). Do not create a new project per call unless the user asks for one.

Outputs are saved to disk (default ~/Downloads/flow-mcp) and the tools return absolute file paths plus mediaIds. You do not need to re-download them. Long video generations can take several minutes; call the tool once and wait for its result rather than starting duplicate jobs.`;

const IMAGE_ASPECTS = ['8:1', '4:1', '21:9', '16:9', '3:2', '4:3', '5:4', '1:8', '1:4', '9:16', '2:3', '3:4', '4:5', '1:1'];

const server = new McpServer(
  { name: 'flow-google-mcp', version: VERSION },
  { instructions: INSTRUCTIONS },
);

function textResult(result) {
  return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
}

function errorResult(error) {
  const payload = error instanceof FlowError
    ? { ok: false, error: error.toJSON() }
    : { ok: false, error: { code: 'FLOW_ERROR', message: error?.message || String(error) } };
  return { isError: true, content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }] };
}

async function runTool(tool, args = {}) {
  try {
    await ensureBridge({ quiet: true });
    const result = await bridgeClient.call(tool, args);
    return textResult(result);
  } catch (error) {
    return errorResult(error);
  }
}

function register(name, config, tool, mapArgs = (a) => a) {
  server.registerTool(name, config, async (args) => runTool(tool, mapArgs(args || {})));
}

register('flow_status', {
  title: 'Google Flow status',
  description: 'Check whether the local bridge, Chrome extension, Flow worker tab and signed-in Google account are ready. Also returns the current Flow credit balance. Call this first.',
  inputSchema: {},
}, 'status');

register('flow_credits', {
  title: 'Google Flow credits',
  description: 'Read the current Flow credit balance from the signed-in account.',
  inputSchema: {},
}, 'credits');

register('flow_projects', {
  title: 'List Flow projects',
  description: 'List Flow projects for the signed-in account, newest first.',
  inputSchema: {
    limit: z.number().int().min(1).max(100).optional().describe('Maximum number of projects to return (default 30).'),
    page_token: z.string().optional().describe('Pagination token returned by a previous call.'),
  },
}, 'projects');

register('flow_create_project', {
  title: 'Create a Flow project',
  description: 'Create a new empty Flow project. Most generation tools create a project automatically, so this is only needed to pre-create one.',
  inputSchema: {
    title: z.string().min(1).max(120).describe('Project title.'),
  },
}, 'create_project', (a) => ({ title: a.title }));

register('flow_project_media', {
  title: 'List Flow project media',
  description: 'List the items (images/videos) and media records in a Flow project. Use this to inspect a project after a generation or find mediaIds.',
  inputSchema: {
    project_id: z.string().describe('Flow project UUID (for example from flow_projects or a generation result).'),
  },
}, 'project_media', (a) => ({ project_id: a.project_id }));

register('flow_download_media', {
  title: 'Download Flow media',
  description: 'Download one generated media item by mediaId from Flow to a local file. Images and videos are saved at full quality. Returns the absolute file path.',
  inputSchema: {
    media_id: z.string().describe('Flow media UUID.'),
    out: z.string().optional().describe('Optional output file path or existing directory. Defaults to ~/Downloads/flow-mcp.'),
    kind: z.enum(['image', 'video']).optional().describe('Optional hint for the media type. Usually auto-detected.'),
  },
}, 'download_media', (a) => ({ media_id: a.media_id, out: a.out, kind: a.kind }));

register('flow_generate_image', {
  title: 'Generate a Flow image',
  description: 'Create image(s) from a text prompt in Flow\'s manual composer using the user\'s signed-in session. Images spend 0 Flow credits but count against the account\'s daily image quota. Each generated image is downloaded and its absolute file path returned. By default the image is added to the Flow project already open in the user\'s Flow tab (or the saved default/latest project); a new project is only created when none exists or when new_project=true. Typical time: 20-60 seconds.',
  inputSchema: {
    prompt: z.string().min(1).describe('Detailed text prompt describing the image to create.'),
    project_id: z.string().optional().describe('Existing Flow project UUID to add the image to. Omit to reuse the project open in the Flow tab, saved default, or newest project.'),
    new_project: z.boolean().optional().describe('Force creating a new Flow project and use it (set the returned project_id as the new default). Default false: reuse the current project.'),
    aspect: z.enum(IMAGE_ASPECTS).optional().describe('Aspect ratio (default: keep Flow\'s current setting, usually 9:16).'),
    model: z.string().optional().describe('Image model alias: nano3, nano2, or nano2-lite. Omit to keep Flow\'s current model.'),
    thinking: z.enum(['low', 'medium', 'high']).optional().describe('Thinking level (optional).'),
    count: z.number().int().min(1).max(4).optional().describe('Number of images, 1-4 (default 1).'),
    out: z.string().optional().describe('Output file path (single image) or directory. Defaults to ~/Downloads/flow-mcp.'),
    timeout_ms: z.number().int().min(10_000).max(900_000).optional().describe('Optional generation timeout in milliseconds.'),
  },
}, 'generate_image', (a) => a);

register('flow_generate_video', {
  title: 'Generate a Flow video (spends credits)',
  description: 'Generate a video from a text prompt in Flow\'s manual composer. By default the video is added to the Flow project already open in the user\'s Flow tab (or the saved default/latest project); a new project is only created when none exists or when new_project=true. image_path attaches a local image: with video_type "frames" it becomes the Start frame (image-to-video), and with video_type "ingredients" it is attached through the "+" (Add ingredients to the prompt box) picker as a reference image. Exposes Flow\'s video settings: video_type (ingredients or frames), aspect (16:9/9:16), model (veo-lite or omni), resolution (360p or 720p), duration_seconds (Omni Length slider 3-15s; Veo fixed 8s) and count (1-4). SPENDS FLOW CREDITS: defaults are Veo 3.1 Lite, 720p, 8s, 16:9, x1 (about 10 credits). Omni 1.2 Flash supports 360p/720p and 3-15s lengths (e.g. 15s 360p x1 = 20 credits; shorter clips cost less). The result reports estimatedCredits and creditsSpent. Ask the user before spending unless they already authorized it. Typical time: 1-4 minutes.',
  inputSchema: {
    prompt: z.string().min(1).describe('Text prompt describing the video or the motion.'),
    image_path: z.string().optional().describe('Absolute path to a local image (PNG/JPG/WebP) to attach in the manual composer. With video_type "frames" it is uploaded as the Start frame (image-to-video). With video_type "ingredients" it is uploaded through the "+" (Add ingredients to the prompt box) picker as a reference ingredient. Omit for prompt-only text-to-video.'),
    video_type: z.enum(['ingredients', 'frames']).optional().describe('Flow video type: "ingredients" (Ingredients mode; prompt-only, or attaches image_path as a reference via the "+" picker) or "frames" (Frames mode; uses image_path as the Start frame). Default: frames when image_path is given, otherwise ingredients.'),
    project_id: z.string().optional().describe('Existing Flow project UUID to add the video to. Omit to reuse the project open in the Flow tab, saved default, or newest project.'),
    new_project: z.boolean().optional().describe('Force creating a new Flow project and use it (set the returned project_id as the new default). Default false: reuse the current project.'),
    aspect: z.enum(['16:9', '9:16']).optional().describe('Aspect ratio (default 16:9).'),
    model: z.enum(['veo-lite', 'omni']).optional().describe('Video model alias: veo-lite (Veo 3.1 Lite, default, fixed 720p 8s, ~10 credits) or omni (Omni 1.2 Flash, 360p/720p, 3-15s Length slider, 15s 360p x1 = 20 credits).'),
    resolution: z.enum(['360p', '720p']).optional().describe('Video resolution: 360p or 720p. Omni 1.2 Flash supports both; Veo 3.1 Lite is fixed at 720p. Default 360p for omni, 720p for veo-lite.'),
    duration_seconds: z.number().int().min(1).max(60).optional().describe('Video length in seconds (Flow\'s "Length" slider). Omni 1.2 Flash accepts 3-15 (credits scale with length; 15s 360p x1 ≈ 20 credits). Veo 3.1 Lite is fixed at 8s. Omit to keep Flow\'s current Length setting for Omni; defaults to 8s for veo-lite.'),
    count: z.number().int().min(1).max(4).optional().describe('Number of videos, 1-4 (default 1). Each costs credits.'),
    max_credits: z.number().int().min(0).optional().describe('Refuse to start if Flow\'s displayed credit estimate exceeds this number.'),
    out: z.string().optional().describe('Output file path (single video) or directory. Defaults to ~/Downloads/flow-mcp.'),
    timeout_ms: z.number().int().min(10_000).max(3_600_000).optional().describe('Optional generation timeout in milliseconds.'),
  },
}, 'generate_video', (a) => a);

register('flow_edit_image', {
  title: 'Edit an image with Flow Agent (uses image quota)',
  description: 'Upload a local image to Flow\'s "Edit Image" quick flow and apply a natural-language edit with Flow Agent. Spends 0 Flow credits but uses the image quota. Returns the edited image path(s). Typical time: 30-60 seconds.',
  inputSchema: {
    prompt: z.string().min(1).describe('Describe the edit to apply to the uploaded image.'),
    image_path: z.string().describe('Absolute path to a local image file.'),
    max_credits: z.number().int().min(0).optional().describe('Refuse any Flow Agent approval request above this many credits (default 50; images normally cost 0).'),
    out: z.string().optional().describe('Output file path or directory. Defaults to ~/Downloads/flow-mcp.'),
    timeout_ms: z.number().int().min(10_000).max(900_000).optional().describe('Optional generation timeout in milliseconds.'),
  },
}, 'edit_image', (a) => ({ prompt: a.prompt, file: a.image_path, max_credits: a.max_credits, out: a.out, timeout_ms: a.timeout_ms }));

register('flow_edit_video', {
  title: 'Edit a video with Flow Agent (spends credits)',
  description: 'Upload a local video (mp4, m4v, mov, 3gp or avi) to Flow\'s "Edit Video" quick flow and apply a natural-language edit with Flow Agent. SPENDS FLOW CREDITS; Flow Agent selects the model, so cost is not known before starting (report creditsSpent afterwards). Ask the user before spending. Typical time: 1-5 minutes.',
  inputSchema: {
    prompt: z.string().min(1).describe('Describe how the uploaded video should be edited.'),
    video_path: z.string().describe('Absolute path to a local video file.'),
    max_credits: z.number().int().min(0).optional().describe('Maximum credits Flow Agent may ask for; above this the request is rejected (default 50).'),
    out: z.string().optional().describe('Output file path or directory. Defaults to ~/Downloads/flow-mcp.'),
    timeout_ms: z.number().int().min(10_000).max(3_600_000).optional().describe('Optional generation timeout in milliseconds.'),
  },
}, 'edit_video', (a) => ({ prompt: a.prompt, file: a.video_path, max_credits: a.max_credits, out: a.out, timeout_ms: a.timeout_ms }));

register('flow_extend_video', {
  title: 'Extend a video with Flow Agent (spends credits)',
  description: 'Upload a local video to Flow\'s "Extend Video" quick flow and describe what happens next. SPENDS FLOW CREDITS; Flow Agent selects the model, so cost is not known before starting (report creditsSpent afterwards). Ask the user before spending. Typical time: 1-5 minutes.',
  inputSchema: {
    prompt: z.string().min(1).describe('Describe what should happen next to continue the clip.'),
    video_path: z.string().describe('Absolute path to a local video file.'),
    max_credits: z.number().int().min(0).optional().describe('Maximum credits Flow Agent may ask for; above this the request is rejected (default 50).'),
    out: z.string().optional().describe('Output file path or directory. Defaults to ~/Downloads/flow-mcp.'),
    timeout_ms: z.number().int().min(10_000).max(3_600_000).optional().describe('Optional generation timeout in milliseconds.'),
  },
}, 'extend_video', (a) => ({ prompt: a.prompt, file: a.video_path, max_credits: a.max_credits, out: a.out, timeout_ms: a.timeout_ms }));

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  // Start the local bridge if needed. Do not write to stdout: it carries MCP JSON-RPC.
  ensureBridge({ quiet: true }).catch((error) => {
    console.error('[flow-mcp] Could not auto-start the local bridge:', error?.message || error);
  });
}

main().catch((error) => {
  console.error('[flow-mcp] Fatal error:', error);
  process.exit(1);
});
